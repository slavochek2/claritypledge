-- P1810 — behaviour test for the message-alert rule, cadence and claims, and their use of P1815's
-- stop and mute tables (P1815's migration must be applied first).
-- Runs in ONE transaction and ROLLS BACK: no fixture survives. TEST DB only.
--   scripts/selfhosted/run-test-sql.sh < scripts/test-p1810-message-alerts.sql
-- Prints a row {"result":"P1810 ALL PASS"} or raises on the first failed assertion.
--
-- The clock is injected: every rule function takes p_now, and the fixtures live ~400 days in the
-- future, so the 30-day lookback can never see a real TEST message and real data cannot interfere.

BEGIN;

DO $t$
DECLARE
  T   timestamptz := date_trunc('minute', now()) + interval '400 days';
  -- people
  a uuid := gen_random_uuid();  -- Anna: writes most messages
  b uuid := gen_random_uuid();  -- Bob: event participant
  c uuid := gen_random_uuid();  -- Carol: event participant, mutes the event chat
  h uuid := gen_random_uuid();  -- the host (no RSVP row)
  x uuid := gen_random_uuid();  -- blocked by Bob, event participant
  n uuid := gen_random_uuid();  -- Nina: not in the event
  r uuid := gen_random_uuid();  -- Rita: reads in time
  g uuid := gen_random_uuid();  -- Greg: never visits (the ladder)
  l uuid := gen_random_uuid();  -- left the event
  j uuid := gen_random_uuid();  -- joined the event late
  s uuid := gen_random_uuid();  -- Sam: stops via the unsubscribe page
  q uuid := gen_random_uuid();  -- Quinn: release, due-list and hand-over checks
  pia uuid := gen_random_uuid(); -- Pia: paused, still gets fast emails; owns a Mirror chat
  ev uuid := gen_random_uuid();
  c_ev uuid; c_an uuid; c_ar uuid; c_ag uuid; c_ah uuid; c_ac uuid; c_as uuid; c_bx uuid; c_aq uuid; c_ap uuid; c_mir uuid;
  m uuid; m2 uuid; m3 uuid; root_b uuid;
  e1 uuid; e2 uuid;
  v_n integer; v_txt text; v_ok boolean;
  cl record; st record; t0 timestamptz;
BEGIN
  INSERT INTO auth.users (id, instance_id, aud, role, email, email_confirmed_at, created_at, updated_at)
  SELECT u, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'p1810t-' || left(u::text, 8) || '@example.invalid', now(), now(), now()
    FROM unnest(ARRAY[a, b, c, h, x, n, r, g, l, j, s, q, pia]) u;
  INSERT INTO public.profiles (id, name, email, slug)
  SELECT u, 'P1810 ' || left(u::text, 4), 'p1810t-' || left(u::text, 8) || '@example.invalid', 'p1810t-' || left(u::text, 8)
    FROM unnest(ARRAY[a, b, c, h, x, n, r, g, l, j, s, q, pia]) u;

  -- settings for the test: on, launch start well before the fixtures, roomy ceiling
  UPDATE public.message_alert_settings
     SET enabled = true, alerts_since = T - interval '60 days', daily_ceiling = 1000;

  -- the event starts at T + 2h, hosted by h; the fast window (3 h) is open from T - 1h
  INSERT INTO public.events (id, slug, title, description, location, datetime, status, is_hidden, host_id)
  VALUES (ev, 'zz-p1810-' || left(ev::text, 8), 'ZZP1810 hike', 'x', 'x', T + interval '2 hours', 'upcoming', false, h);
  INSERT INTO public.event_rsvps (event_id, profile_id, rsvped_at)
  SELECT ev, u, T - interval '10 days' FROM unnest(ARRAY[a, b, c, x, l]) u;
  INSERT INTO public.event_rsvps (event_id, profile_id, rsvped_at) VALUES (ev, j, T - interval '1 hour');
  SELECT id INTO c_ev FROM public.chat_conversations WHERE kind = 'event' AND event_id = ev;
  IF c_ev IS NULL THEN
    INSERT INTO public.chat_conversations (kind, event_id) VALUES ('event', ev) RETURNING id INTO c_ev;
  END IF;
  DELETE FROM public.event_rsvps WHERE event_id = ev AND profile_id = l;   -- l left

  INSERT INTO public.chat_conversations (kind, dm_user_a, dm_user_b) VALUES ('dm', LEAST(a, n), GREATEST(a, n)) RETURNING id INTO c_an;
  INSERT INTO public.chat_conversations (kind, dm_user_a, dm_user_b) VALUES ('dm', LEAST(a, r), GREATEST(a, r)) RETURNING id INTO c_ar;
  INSERT INTO public.chat_conversations (kind, dm_user_a, dm_user_b) VALUES ('dm', LEAST(a, g), GREATEST(a, g)) RETURNING id INTO c_ag;
  INSERT INTO public.chat_conversations (kind, dm_user_a, dm_user_b) VALUES ('dm', LEAST(a, h), GREATEST(a, h)) RETURNING id INTO c_ah;
  INSERT INTO public.chat_conversations (kind, dm_user_a, dm_user_b) VALUES ('dm', LEAST(a, c), GREATEST(a, c)) RETURNING id INTO c_ac;
  INSERT INTO public.chat_conversations (kind, dm_user_a, dm_user_b) VALUES ('dm', LEAST(a, s), GREATEST(a, s)) RETURNING id INTO c_as;
  INSERT INTO public.chat_conversations (kind, dm_user_a, dm_user_b) VALUES ('dm', LEAST(b, x), GREATEST(b, x)) RETURNING id INTO c_bx;
  INSERT INTO public.chat_conversations (kind, dm_user_a, dm_user_b) VALUES ('dm', LEAST(a, q), GREATEST(a, q)) RETURNING id INTO c_aq;

  -- ── 1. Grace delay, then exactly one email, naming the message ─────────────────────────────
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at)
    VALUES (c_an, a, 'hello Nina', T - interval '20 minutes') RETURNING id INTO m;
  SELECT count(*) INTO v_n FROM public.message_alerts_due(T) d WHERE d.profile_id = n;
  IF v_n <> 0 THEN RAISE EXCEPTION 'FAIL 1a: due before the grace delay'; END IF;
  SELECT count(*) INTO v_n FROM public.message_alert_claim(n, T);
  IF v_n <> 0 THEN RAISE EXCEPTION 'FAIL 1b: claimed before the grace delay'; END IF;
  SELECT count(*) INTO v_n FROM public.message_alerts_due(T + interval '15 minutes') d WHERE d.profile_id = n;
  IF v_n <> 1 THEN RAISE EXCEPTION 'FAIL 1c: not due after the grace delay'; END IF;
  SELECT * INTO cl FROM public.message_alert_claim(n, T + interval '15 minutes');
  IF cl.email_id IS NULL OR cl.cadence <> 'normal' OR cl.item_count <> 1 THEN
    RAISE EXCEPTION 'FAIL 1d: expected one normal email with one item, got % % %', cl.email_id, cl.cadence, cl.item_count;
  END IF;
  e1 := cl.email_id;
  SELECT count(*) INTO v_n FROM public.message_alert_claim(n, T + interval '16 minutes');
  IF v_n <> 0 THEN RAISE EXCEPTION 'FAIL 1e: a second claim went through'; END IF;
  IF NOT public.message_alert_begin_send(e1, T + interval '16 minutes') THEN RAISE EXCEPTION 'FAIL 1f: begin_send refused'; END IF;
  SELECT count(*), min(l.dm_other_name) INTO v_n, v_txt FROM public.message_alert_email_items_live(e1) l;
  IF v_n <> 1 THEN RAISE EXCEPTION 'FAIL 1g: live items %', v_n; END IF;
  SELECT envelope.to_email INTO v_txt FROM public.message_alert_email_envelope(e1) envelope;
  IF v_txt IS DISTINCT FROM 'p1810t-' || left(n::text, 8) || '@example.invalid' THEN RAISE EXCEPTION 'FAIL 1h: envelope address'; END IF;
  IF public.message_alert_finish(e1, 'sent', 'prov-1', NULL, T + interval '16 minutes') <> 'sent' THEN RAISE EXCEPTION 'FAIL 1i'; END IF;
  -- first email of a person is flagged (it carries the one-line "why you get this")
  IF NOT (SELECT is_first FROM public.message_alert_emails WHERE id = e1) THEN RAISE EXCEPTION 'FAIL 1j: is_first'; END IF;
  -- Nina never wrote in that 1:1: the email must not carry the text
  IF (SELECT bool_or(recipient_wrote_here) FROM public.message_alert_email_items_live(e1)) THEN
    RAISE EXCEPTION 'FAIL 1k: first-contact DM marked as replied';
  END IF;

  -- ── 2. Read before the grace delay ends: no email ────────────────────────────────────────────
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at)
    VALUES (c_ar, a, 'hello Rita', T - interval '40 minutes');
  INSERT INTO public.chat_member_state (conversation_id, profile_id, last_read_at) VALUES (c_ar, r, T - interval '35 minutes');
  SELECT count(*) INTO v_n FROM public.message_alert_claim(r, T);
  IF v_n <> 0 THEN RAISE EXCEPTION 'FAIL 2: read message emailed'; END IF;
  -- marking it unread by hand never makes it alertable
  UPDATE public.chat_member_state SET manual_unread = true WHERE conversation_id = c_ar AND profile_id = r;
  SELECT count(*) INTO v_n FROM public.message_alert_claim(r, T);
  IF v_n <> 0 THEN RAISE EXCEPTION 'FAIL 2b: manual unread made it alertable'; END IF;

  -- ── 3. One a day; later messages wait and appear once, only if still unread ────────────────
  UPDATE public.message_alert_state SET last_visit_at = T + interval '30 minutes' WHERE profile_id = n;  -- Nina responded
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at)
    VALUES (c_an, a, 'second', T + interval '1 hour') RETURNING id INTO m2;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at)
    VALUES (c_an, a, 'third', T + interval '2 hours') RETURNING id INTO m3;
  SELECT count(*) INTO v_n FROM public.message_alert_claim(n, T + interval '3 hours');
  IF v_n <> 0 THEN RAISE EXCEPTION 'FAIL 3a: second email inside 24 h'; END IF;
  -- Nina reads up to 'second' (and 'hello Nina'), not 'third'
  INSERT INTO public.chat_member_state (conversation_id, profile_id, last_read_at) VALUES (c_an, n, T + interval '1 hour 30 minutes')
    ON CONFLICT (conversation_id, profile_id) DO UPDATE SET last_read_at = EXCLUDED.last_read_at;
  SELECT * INTO cl FROM public.message_alert_claim(n, T + interval '1 day 16 minutes');
  IF cl.email_id IS NULL OR cl.item_count <> 1 THEN RAISE EXCEPTION 'FAIL 3b: next-day email % items', cl.item_count; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.message_alert_items WHERE email_id = cl.email_id AND message_id = m3) THEN
    RAISE EXCEPTION 'FAIL 3c: the unread message is not the one listed';
  END IF;
  -- ── 4. Never in two emails ───────────────────────────────────────────────────────────────────
  SELECT count(*) INTO v_n FROM public.message_alert_items WHERE profile_id = n AND message_id = m;
  IF v_n <> 1 THEN RAISE EXCEPTION 'FAIL 4: message listed % times', v_n; END IF;

  -- ── 5. Fast window: host, 10 min before start, after an email the evening before ───────────
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at)
    VALUES (c_ah, a, 'rides tomorrow?', T - interval '14 hours');
  SELECT * INTO cl FROM public.message_alert_claim(h, T - interval '13 hours');
  IF cl.cadence IS DISTINCT FROM 'normal' THEN RAISE EXCEPTION 'FAIL 5a: evening email %', cl.cadence; END IF;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at)
    VALUES (c_ah, a, 'I am 10 minutes late', T + interval '1 hour 50 minutes');
  -- the due list keeps a person whose normal cool-down is running when a fast-eligible item waits
  IF NOT EXISTS (SELECT 1 FROM public.message_alerts_due(T + interval '1 hour 56 minutes') d WHERE d.profile_id = h) THEN
    RAISE EXCEPTION 'FAIL 5h: fast-eligible host left out of the due list';
  END IF;
  SELECT * INTO cl FROM public.message_alert_claim(h, T + interval '1 hour 56 minutes');
  IF cl.cadence IS DISTINCT FROM 'fast' THEN RAISE EXCEPTION 'FAIL 5b: host did not get the fast email before the start (%)', cl.cadence; END IF;
  -- one hour apart
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at)
    VALUES (c_ah, a, 'parking where?', T + interval '1 hour 57 minutes');
  SELECT count(*) INTO v_n FROM public.message_alert_claim(h, T + interval '2 hours 10 minutes');
  IF v_n <> 0 THEN RAISE EXCEPTION 'FAIL 5c: fast emails less than an hour apart'; END IF;
  SELECT count(*) INTO v_n FROM public.message_alert_claim(h, T + interval '2 hours 57 minutes');
  IF v_n <> 1 THEN RAISE EXCEPTION 'FAIL 5d: second fast email after an hour'; END IF;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at)
    VALUES (c_ah, a, 'where are you', T + interval '3 hours'), (c_ah, a, 'and now', T + interval '5 hours');
  SELECT count(*) INTO v_n FROM public.message_alert_claim(h, T + interval '3 hours 58 minutes');
  IF v_n <> 1 THEN RAISE EXCEPTION 'FAIL 5e: third fast email'; END IF;
  SELECT count(*) INTO v_n FROM public.message_alert_claim(h, T + interval '5 hours 30 minutes');
  IF v_n <> 0 THEN RAISE EXCEPTION 'FAIL 5f: a fourth fast email in one window'; END IF;
  -- outside the fast window, a direct message to someone NOT in the event never goes fast
  IF EXISTS (SELECT 1 FROM public.message_alert_emails WHERE profile_id = n AND cadence = 'fast') THEN
    RAISE EXCEPTION 'FAIL 5g: fast email for a person outside the event';
  END IF;

  -- ── 6. Chatter never uses the fast window; a reply alerts once, not twice ───────────────────
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at)
    VALUES (c_ev, b, 'I have two seats', T - interval '3 hours') RETURNING id INTO root_b;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at, reply_to_id, thread_root_id)
    VALUES (c_ev, c, 'me please', T - interval '2 hours', root_b, root_b) RETURNING id INTO m;
  SELECT count(*), min(trigger) INTO v_n, v_txt FROM public._message_alert_candidates('email', T) WHERE profile_id = b AND message_id = m;
  IF v_n <> 1 OR v_txt <> 'reply' THEN RAISE EXCEPTION 'FAIL 6a: reply listed % times as %', v_n, v_txt; END IF;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at)
    VALUES (c_ev, a, 'see you all', T + interval '1 hour') RETURNING id INTO m2;
  INSERT INTO public.message_alert_state (profile_id, last_normal_sent_at, last_visit_at) VALUES (c, T, T + interval '1 minute');
  -- Carol has a reply-free chatter item and a recent normal email: chatter must wait, not go fast
  SELECT count(*) INTO v_n FROM public.message_alert_claim(c, T + interval '1 hour 40 minutes');
  IF v_n <> 0 THEN RAISE EXCEPTION 'FAIL 6b: chatter went out in the fast cadence'; END IF;

  -- ── 7. Muted chat: nothing from it; other chats still do ────────────────────────────────────
  INSERT INTO public.chat_alert_mutes (profile_id, conversation_id) VALUES (c, c_ev);
  IF EXISTS (SELECT 1 FROM public._message_alert_candidates('email', T + interval '2 hours') WHERE profile_id = c AND conversation_id = c_ev) THEN
    RAISE EXCEPTION 'FAIL 7a: muted chat still alerts';
  END IF;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES (c_ac, a, 'direct to Carol', T);
  IF NOT EXISTS (SELECT 1 FROM public._message_alert_candidates('email', T + interval '2 hours') WHERE profile_id = c AND conversation_id = c_ac) THEN
    RAISE EXCEPTION 'FAIL 7b: muting one chat silenced another';
  END IF;

  -- ── 8. Blocked pair, non-member, removed registrant, the author ─────────────────────────────
  INSERT INTO public.chat_blocks (blocker_id, blocked_id) VALUES (b, x);
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at, reply_to_id)
    VALUES (c_ev, x, 'reply from a blocked person', T - interval '1 hour', root_b) RETURNING id INTO m3;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES (c_bx, x, 'dm from a blocked person', T - interval '1 hour');
  IF EXISTS (SELECT 1 FROM public._message_alert_candidates('email', T) WHERE profile_id = b AND (message_id = m3 OR conversation_id = c_bx)) THEN
    RAISE EXCEPTION 'FAIL 8a: blocked author alerts';
  END IF;
  IF EXISTS (SELECT 1 FROM public._message_alert_candidates('email', T + interval '2 hours') WHERE profile_id IN (n, l) AND conversation_id = c_ev) THEN
    RAISE EXCEPTION 'FAIL 8b: a non-member or a removed registrant is alerted';
  END IF;
  IF EXISTS (SELECT 1 FROM public._message_alert_candidates('email', T + interval '2 hours') c2
              JOIN public.chat_messages mm ON mm.id = c2.message_id WHERE mm.author_id = c2.profile_id) THEN
    RAISE EXCEPTION 'FAIL 8c: an author is alerted about their own message';
  END IF;
  -- the host is alerted about chatter (host counts as a participant)
  IF NOT EXISTS (SELECT 1 FROM public._message_alert_candidates('email', T + interval '2 hours') WHERE profile_id = h AND message_id = m2) THEN
    RAISE EXCEPTION 'FAIL 8d: host gets no chatter';
  END IF;

  -- ── 9. Nothing written before the person joined ─────────────────────────────────────────────
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES (c_ev, a, 'before J', T - interval '90 minutes') RETURNING id INTO m;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES (c_ev, a, 'after J', T - interval '30 minutes') RETURNING id INTO m3;
  IF EXISTS (SELECT 1 FROM public._message_alert_candidates('email', T) WHERE profile_id = j AND message_id = m) THEN
    RAISE EXCEPTION 'FAIL 9a: alert about a message from before joining';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public._message_alert_candidates('email', T) WHERE profile_id = j AND message_id = m3) THEN
    RAISE EXCEPTION 'FAIL 9b: no alert about a message after joining';
  END IF;

  -- ── 10. Exclusions: deleted, system, transcription, no author, before the launch start ──────
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at, deleted_at)
    VALUES (c_ag, a, NULL, T - interval '2 hours', T - interval '1 hour') RETURNING id INTO m;
  IF EXISTS (SELECT 1 FROM public._message_alert_candidates('email', T) WHERE message_id = m) THEN RAISE EXCEPTION 'FAIL 10a: deleted'; END IF;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at, system_kind)
    VALUES (c_ag, a, 'call', T - interval '2 hours', 'call') RETURNING id INTO m;
  IF EXISTS (SELECT 1 FROM public._message_alert_candidates('email', T) WHERE message_id = m) THEN RAISE EXCEPTION 'FAIL 10b: system row'; END IF;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at, is_transcription)
    VALUES (c_ev, a, 'spoken words', T - interval '2 hours', true) RETURNING id INTO m;
  IF EXISTS (SELECT 1 FROM public._message_alert_candidates('email', T) WHERE message_id = m) THEN RAISE EXCEPTION 'FAIL 10c: transcription'; END IF;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at, reply_to_id)
    VALUES (c_ev, NULL, 'an answer with no author', T - interval '2 hours', root_b) RETURNING id INTO m;
  IF EXISTS (SELECT 1 FROM public._message_alert_candidates('email', T) WHERE message_id = m) THEN RAISE EXCEPTION 'FAIL 10d: no author'; END IF;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at)
    VALUES (c_ag, a, 'before launch', T - interval '70 days') RETURNING id INTO m;
  UPDATE public.message_alert_settings SET lookback_days = 90;
  IF EXISTS (SELECT 1 FROM public._message_alert_candidates('email', T) WHERE message_id = m) THEN RAISE EXCEPTION 'FAIL 10e: before launch start'; END IF;
  UPDATE public.message_alert_settings SET lookback_days = 30;
  -- launch: turning alerts on stamps alerts_since; so does every later turn from off to on (nothing
  -- written while alerts were off is ever emailed); turning on while already on keeps the stamp
  UPDATE public.message_alert_settings SET enabled = false, alerts_since = NULL;
  PERFORM public.message_alerts_set_enabled(true);
  IF (SELECT alerts_since FROM public.message_alert_settings) IS NULL THEN RAISE EXCEPTION 'FAIL 10f: alerts_since not stamped'; END IF;
  PERFORM public.message_alerts_set_enabled(false);
  UPDATE public.message_alert_settings SET alerts_since = T - interval '60 days';
  PERFORM public.message_alerts_set_enabled(true);
  IF (SELECT alerts_since FROM public.message_alert_settings) IS DISTINCT FROM now() THEN
    RAISE EXCEPTION 'FAIL 10g: re-enabling kept the old start, so the off period would be emailed';
  END IF;
  UPDATE public.message_alert_settings SET alerts_since = T - interval '60 days';
  PERFORM public.message_alerts_set_enabled(true);
  IF (SELECT alerts_since FROM public.message_alert_settings) <> T - interval '60 days' THEN
    RAISE EXCEPTION 'FAIL 10h: turning on while on moved the start';
  END IF;

  -- ── 11. The ladder: 3, 7, 14 days, then a last "paused" email and no more; a visit resets ──
  t0 := T;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES (c_ag, a, 'g1', t0);
  SELECT * INTO cl FROM public.message_alert_claim(g, t0 + interval '31 minutes');
  IF cl.email_id IS NULL THEN RAISE EXCEPTION 'FAIL 11a: first email'; END IF;
  t0 := t0 + interval '31 minutes';
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES (c_ag, a, 'g2', t0 + interval '1 hour');
  SELECT count(*) INTO v_n FROM public.message_alert_claim(g, t0 + interval '1 day 1 hour');
  IF v_n <> 0 THEN RAISE EXCEPTION 'FAIL 11b: ignored person mailed again after 1 day'; END IF;
  SELECT count(*) INTO v_n FROM public.message_alert_claim(g, t0 + interval '3 days');
  IF v_n <> 1 THEN RAISE EXCEPTION 'FAIL 11c: no email after 3 days'; END IF;
  t0 := t0 + interval '3 days';
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES (c_ag, a, 'g3', t0 + interval '1 hour');
  SELECT count(*) INTO v_n FROM public.message_alert_claim(g, t0 + interval '6 days 23 hours');
  IF v_n <> 0 THEN RAISE EXCEPTION 'FAIL 11d: before 7 days'; END IF;
  SELECT count(*) INTO v_n FROM public.message_alert_claim(g, t0 + interval '7 days');
  IF v_n <> 1 THEN RAISE EXCEPTION 'FAIL 11e: no email after 7 days'; END IF;
  t0 := t0 + interval '7 days';
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES (c_ag, a, 'g4', t0 + interval '1 hour');
  SELECT count(*) INTO v_n FROM public.message_alert_claim(g, t0 + interval '13 days');
  IF v_n <> 0 THEN RAISE EXCEPTION 'FAIL 11f: before 14 days'; END IF;
  SELECT * INTO cl FROM public.message_alert_claim(g, t0 + interval '14 days');
  IF cl.email_id IS NULL OR (SELECT is_paused_notice FROM public.message_alert_emails WHERE id = cl.email_id) THEN
    RAISE EXCEPTION 'FAIL 11g: the 14-day email (not yet the paused one)';
  END IF;
  t0 := t0 + interval '14 days';
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES (c_ag, a, 'g5', t0 + interval '1 hour');
  SELECT * INTO cl FROM public.message_alert_claim(g, t0 + interval '14 days');
  IF cl.email_id IS NULL OR NOT (SELECT is_paused_notice FROM public.message_alert_emails WHERE id = cl.email_id) THEN
    RAISE EXCEPTION 'FAIL 11h: the last email does not say alerts are paused';
  END IF;
  t0 := t0 + interval '14 days';
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES (c_ag, a, 'g6', t0 + interval '1 hour');
  SELECT count(*) INTO v_n FROM public.message_alert_claim(g, t0 + interval '29 days');
  IF v_n <> 0 THEN RAISE EXCEPTION 'FAIL 11i: emailed while paused'; END IF;
  -- a visit (the real RPC, as the signed-in person) clears the pause and the streak
  PERFORM set_config('request.jwt.claims', json_build_object('sub', g, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  PERFORM public.note_clarity_visit();
  RESET ROLE;
  SELECT * INTO st FROM public.message_alert_state WHERE profile_id = g;
  IF st.paused_at IS NOT NULL OR st.ignored_streak <> 0 THEN RAISE EXCEPTION 'FAIL 11j: visit did not reset'; END IF;
  -- (the RPC stamps real now(); move it to the simulated visit time)
  UPDATE public.message_alert_state SET last_visit_at = t0 + interval '29 days' WHERE profile_id = g;
  SELECT count(*) INTO v_n FROM public.message_alert_claim(g, t0 + interval '29 days 1 hour');
  IF v_n <> 1 THEN RAISE EXCEPTION 'FAIL 11k: no email after the visit'; END IF;
  t0 := t0 + interval '29 days 1 hour';
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES (c_ag, a, 'g7', t0 + interval '1 hour');
  UPDATE public.message_alert_state SET last_visit_at = t0 + interval '2 hours' WHERE profile_id = g;
  SELECT count(*) INTO v_n FROM public.message_alert_claim(g, t0 + interval '1 day');
  IF v_n <> 1 THEN RAISE EXCEPTION 'FAIL 11l: a responding person is not back on one a day'; END IF;

  -- ── 12. Caps fail closed; the ceiling defers, never drops; personal first ──────────────────
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES (c_as, a, 'hello Sam', T);
  UPDATE public.message_alert_settings SET daily_ceiling = NULL;
  v_ok := false;
  BEGIN
    PERFORM public.message_alert_claim(s, T + interval '1 hour');
  EXCEPTION WHEN raise_exception THEN v_ok := true;
  END;
  IF NOT v_ok THEN RAISE EXCEPTION 'FAIL 12a: a NULL ceiling did not fail closed'; END IF;
  IF EXISTS (SELECT 1 FROM public.message_alert_items WHERE profile_id = s) THEN RAISE EXCEPTION 'FAIL 12b: claimed despite failure'; END IF;
  UPDATE public.message_alert_settings SET daily_ceiling =
    (SELECT count(*) FROM public.message_alert_emails WHERE created_at > T + interval '1 hour' - interval '24 hours' AND status <> 'cancelled');
  SELECT count(*) INTO v_n FROM public.message_alert_claim(s, T + interval '1 hour');
  IF v_n <> 0 OR EXISTS (SELECT 1 FROM public.message_alert_items WHERE profile_id = s) THEN RAISE EXCEPTION 'FAIL 12c: sent over the ceiling'; END IF;
  UPDATE public.message_alert_settings SET daily_ceiling = 1000;
  -- personal items are listed first in the due order
  IF EXISTS (
    WITH d AS (SELECT row_number() OVER () AS rn, * FROM public.message_alerts_due(T + interval '1 hour'))
    SELECT 1 FROM d d1 JOIN d d2 ON d2.rn > d1.rn WHERE NOT d1.personal AND d2.personal) THEN
    RAISE EXCEPTION 'FAIL 12d: chatter ordered before a personal item';
  END IF;
  SELECT * INTO cl FROM public.message_alert_claim(s, T + interval '1 hour');
  IF cl.email_id IS NULL THEN RAISE EXCEPTION 'FAIL 12e: deferred item never sent'; END IF;
  e2 := cl.email_id;

  -- ── 13. A P1815 Stop for 'messages' wins, even over an email already claimed ────────────────
  INSERT INTO public.email_kind_stops (profile_id, preference) VALUES (s, 'messages');
  IF public.message_alert_begin_send(e2, T + interval '1 hour') THEN RAISE EXCEPTION 'FAIL 13a: a stopped person was sent the claimed email'; END IF;
  IF (SELECT status FROM public.message_alert_emails WHERE id = e2) <> 'cancelled' THEN RAISE EXCEPTION 'FAIL 13b: not cancelled'; END IF;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES (c_as, a, 'after stop', T + interval '2 hours');
  IF EXISTS (SELECT 1 FROM public._message_alert_candidates('email', T + interval '1 day') WHERE profile_id = s) THEN
    RAISE EXCEPTION 'FAIL 13c: candidates after Stop';
  END IF;

  -- ── 14. Kill switch: nothing due, nothing claimed, a claimed email is not handed over ───────
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES (c_ar, a, 'kill switch', T + interval '3 hours');
  SELECT * INTO cl FROM public.message_alert_claim(r, T + interval '4 hours');
  IF cl.email_id IS NULL THEN RAISE EXCEPTION 'FAIL 14a: setup claim'; END IF;
  PERFORM public.message_alerts_set_enabled(false);
  IF public.message_alert_begin_send(cl.email_id, T + interval '4 hours') THEN RAISE EXCEPTION 'FAIL 14b: handed over with the switch off'; END IF;
  IF EXISTS (SELECT 1 FROM public.message_alert_items WHERE email_id = cl.email_id) THEN RAISE EXCEPTION 'FAIL 14c: cancelled items not released'; END IF;
  IF EXISTS (SELECT 1 FROM public.message_alerts_due(T + interval '5 hours')) THEN RAISE EXCEPTION 'FAIL 14d: due with the switch off'; END IF;
  SELECT count(*) INTO v_n FROM public.message_alert_claim(r, T + interval '5 hours');
  IF v_n <> 0 THEN RAISE EXCEPTION 'FAIL 14e: claimed with the switch off'; END IF;
  PERFORM public.message_alerts_set_enabled(true);

  -- ── 15. Send outcomes: refused retries then releases; unknown is never retried or released ──
  -- (Rita's cancelled email never reached the provider: it gave back the cool-down it took)
  IF (SELECT last_normal_sent_at FROM public.message_alert_state WHERE profile_id = r) IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL 15-: a cancelled email kept its cool-down';
  END IF;
  UPDATE public.message_alert_state SET last_normal_sent_at = NULL WHERE profile_id = r;
  SELECT * INTO cl FROM public.message_alert_claim(r, T + interval '1 day 5 hours');
  IF cl.email_id IS NULL THEN RAISE EXCEPTION 'FAIL 15a: setup'; END IF;
  e1 := cl.email_id;
  PERFORM public.message_alert_begin_send(e1, T + interval '1 day 5 hours');
  IF public.message_alert_finish(e1, 'rejected', NULL, '400', T + interval '1 day 5 hours') <> 'retry' THEN RAISE EXCEPTION 'FAIL 15b'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.message_alerts_pass_start(T + interval '1 day 5 hours 6 minutes') p WHERE p.email_id = e1) THEN
    RAISE EXCEPTION 'FAIL 15c: refused email not offered for retry';
  END IF;
  PERFORM public.message_alert_begin_send(e1, T + interval '1 day 5 hours 6 minutes');
  PERFORM public.message_alert_finish(e1, 'rejected', NULL, '400', T + interval '1 day 5 hours 6 minutes');
  PERFORM public.message_alert_begin_send(e1, T + interval '1 day 6 hours');
  IF public.message_alert_finish(e1, 'rejected', NULL, '400', T + interval '1 day 6 hours') <> 'failed' THEN RAISE EXCEPTION 'FAIL 15d: not failed after 3'; END IF;
  IF EXISTS (SELECT 1 FROM public.message_alert_items WHERE email_id = e1) THEN RAISE EXCEPTION 'FAIL 15e: failed items not released'; END IF;
  -- unknown
  UPDATE public.message_alert_state SET last_normal_sent_at = NULL WHERE profile_id = r;
  SELECT * INTO cl FROM public.message_alert_claim(r, T + interval '1 day 7 hours');
  IF cl.email_id IS NULL THEN RAISE EXCEPTION 'FAIL 15f: released items not claimable again'; END IF;
  PERFORM public.message_alert_begin_send(cl.email_id, T + interval '1 day 7 hours');
  -- a pass that never reported back becomes unknown, is never offered again and keeps its items
  PERFORM 1 FROM public.message_alerts_pass_start(T + interval '1 day 7 hours 11 minutes');
  IF (SELECT status FROM public.message_alert_emails WHERE id = cl.email_id) <> 'unknown' THEN RAISE EXCEPTION 'FAIL 15g: stuck not unknown'; END IF;
  IF EXISTS (SELECT 1 FROM public.message_alerts_pass_start(T + interval '2 days') p WHERE p.email_id = cl.email_id) THEN RAISE EXCEPTION 'FAIL 15h: unknown retried'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.message_alert_items WHERE email_id = cl.email_id) THEN RAISE EXCEPTION 'FAIL 15i: unknown released'; END IF;

  -- ── 16. The client side: mute through P1815's table rules; no client reaches the sender ─────
  PERFORM set_config('request.jwt.claims', json_build_object('sub', n, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.chat_alert_mutes (profile_id, conversation_id) VALUES (n, c_an);
  v_ok := false;
  BEGIN
    INSERT INTO public.chat_alert_mutes (profile_id, conversation_id) VALUES (n, c_ev);
  EXCEPTION WHEN insufficient_privilege THEN v_ok := true;
  END;
  SELECT count(*) INTO v_n FROM public.chat_alert_mutes;
  RESET ROLE;
  IF NOT v_ok THEN RAISE EXCEPTION 'FAIL 16a: muted a chat without access'; END IF;
  IF v_n <> 1 THEN RAISE EXCEPTION 'FAIL 16b: own mutes visible % (expected 1)', v_n; END IF;
  v_ok := false;
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.message_alert_claim(n, T); EXCEPTION WHEN insufficient_privilege THEN v_ok := true; END;
  RESET ROLE;
  IF NOT v_ok THEN RAISE EXCEPTION 'FAIL 16c: a client reached message_alert_claim'; END IF;
  v_ok := false;
  SET LOCAL ROLE anon;
  BEGIN PERFORM public.note_clarity_visit(); EXCEPTION WHEN insufficient_privilege THEN v_ok := true; END;
  RESET ROLE;
  IF NOT v_ok THEN RAISE EXCEPTION 'FAIL 16d: anon reached note_clarity_visit'; END IF;

  -- ── 17. An email nobody received never pauses anyone or uses up the first-email line ────────
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES (c_aq, a, 'hello Quinn', T - interval '40 minutes');
  SELECT * INTO cl FROM public.message_alert_claim(q, T);
  IF cl.email_id IS NULL OR NOT (SELECT is_first FROM public.message_alert_emails WHERE id = cl.email_id) THEN RAISE EXCEPTION 'FAIL 17-: setup'; END IF;
  IF NOT public.message_alert_cancel(cl.email_id, 'test') THEN RAISE EXCEPTION 'FAIL 17a: cancel of a claimed email refused'; END IF;
  IF (SELECT first_alert_at FROM public.message_alert_state WHERE profile_id = q) IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL 17b: a cancelled first email used up the first-email line';
  END IF;
  SELECT * INTO st FROM public.message_alert_state WHERE profile_id = q;
  IF st.last_normal_sent_at IS NOT NULL OR st.ignored_streak <> 0 THEN
    RAISE EXCEPTION 'FAIL 17i: a cancelled first email kept its cool-down or ladder step';
  END IF;
  -- the email that would pause Quinn (4 ignored in a row) ends without reaching the provider
  UPDATE public.message_alert_state
     SET last_normal_sent_at = T - interval '15 days', ignored_streak = 3, last_visit_at = NULL,
         first_alert_at = T - interval '60 days', paused_at = NULL
   WHERE profile_id = q;
  SELECT * INTO cl FROM public.message_alert_claim(q, T + interval '1 hour');
  IF cl.email_id IS NULL OR NOT (SELECT is_paused_notice FROM public.message_alert_emails WHERE id = cl.email_id) THEN
    RAISE EXCEPTION 'FAIL 17c: setup of the paused notice';
  END IF;
  IF NOT public.message_alert_begin_send(cl.email_id, T + interval '1 hour') THEN RAISE EXCEPTION 'FAIL 17d: begin_send'; END IF;
  IF public.message_alert_finish(cl.email_id, 'not_sent', NULL, 'test', T + interval '1 hour') IS DISTINCT FROM 'cancelled' THEN
    RAISE EXCEPTION 'FAIL 17e: not_sent did not cancel';
  END IF;
  IF EXISTS (SELECT 1 FROM public.message_alert_items WHERE email_id = cl.email_id) THEN RAISE EXCEPTION 'FAIL 17f: not_sent kept its items'; END IF;
  SELECT * INTO st FROM public.message_alert_state WHERE profile_id = q;
  IF st.paused_at IS NOT NULL THEN RAISE EXCEPTION 'FAIL 17g: paused by a notice that was never sent'; END IF;
  IF st.first_alert_at <> T - interval '60 days' THEN RAISE EXCEPTION 'FAIL 17h: first_alert_at changed'; END IF;
  IF st.last_normal_sent_at <> T - interval '15 days' OR st.ignored_streak <> 3 THEN
    RAISE EXCEPTION 'FAIL 17j: the unsent notice moved the ladder (% / %)', st.last_normal_sent_at, st.ignored_streak;
  END IF;

  -- ── 18. The due list leaves out people the ladder holds back, and honours the allowlist ─────
  -- Quinn's last normal email went at T + 1h, 3 ignored before it, no visit since: the next waits 14 days
  UPDATE public.message_alert_state SET last_normal_sent_at = T + interval '1 hour', ignored_streak = 3, paused_at = NULL
   WHERE profile_id = q;
  IF EXISTS (SELECT 1 FROM public.message_alerts_due(T + interval '2 hours') d WHERE d.profile_id = q) THEN
    RAISE EXCEPTION 'FAIL 18a: a person inside the cool-down is due';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.message_alerts_due(T + interval '15 days 2 hours') d WHERE d.profile_id = q) THEN
    RAISE EXCEPTION 'FAIL 18b: not due after the cool-down';
  END IF;
  UPDATE public.message_alert_state SET paused_at = T WHERE profile_id = q;
  IF EXISTS (SELECT 1 FROM public.message_alerts_due(T + interval '15 days 2 hours') d WHERE d.profile_id = q) THEN
    RAISE EXCEPTION 'FAIL 18c: a paused person is due';
  END IF;
  UPDATE public.message_alert_state SET paused_at = NULL WHERE profile_id = q;
  IF EXISTS (SELECT 1 FROM public.message_alerts_due(T + interval '15 days 2 hours', ARRAY['nobody@example.invalid']) d WHERE d.profile_id = q) THEN
    RAISE EXCEPTION 'FAIL 18d: the allowlist let another address through';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.message_alerts_due(T + interval '15 days 2 hours',
                   ARRAY['p1810t-' || left(q::text, 8) || '@example.invalid']) d WHERE d.profile_id = q) THEN
    RAISE EXCEPTION 'FAIL 18e: the allowlist dropped a listed address';
  END IF;

  -- ── 19. Muting or reading after the claim stops the hand-over ──────────────────────────────
  UPDATE public.message_alert_state SET last_normal_sent_at = NULL, ignored_streak = 0 WHERE profile_id = q;
  SELECT * INTO cl FROM public.message_alert_claim(q, T + interval '2 hours');
  IF cl.email_id IS NULL THEN RAISE EXCEPTION 'FAIL 19-: setup'; END IF;
  INSERT INTO public.chat_alert_mutes (profile_id, conversation_id) VALUES (q, c_aq);
  IF public.message_alert_begin_send(cl.email_id, T + interval '2 hours') THEN RAISE EXCEPTION 'FAIL 19a: muted after claim, still handed over'; END IF;
  IF (SELECT status FROM public.message_alert_emails WHERE id = cl.email_id) <> 'cancelled' THEN RAISE EXCEPTION 'FAIL 19b: not cancelled'; END IF;
  DELETE FROM public.chat_alert_mutes WHERE profile_id = q;
  UPDATE public.message_alert_state SET last_normal_sent_at = NULL WHERE profile_id = q;
  SELECT * INTO cl FROM public.message_alert_claim(q, T + interval '3 hours');
  IF cl.email_id IS NULL THEN RAISE EXCEPTION 'FAIL 19c: setup'; END IF;
  INSERT INTO public.chat_member_state (conversation_id, profile_id, last_read_at) VALUES (c_aq, q, T + interval '3 hours');
  IF public.message_alert_begin_send(cl.email_id, T + interval '3 hours') THEN RAISE EXCEPTION 'FAIL 19d: read after claim, still handed over'; END IF;

  -- ── 20. A late 'sent' settles an unknown email; cancel never touches an attempt in flight ────
  SELECT id INTO e2 FROM public.message_alert_emails WHERE profile_id = r AND status = 'unknown' LIMIT 1;
  IF public.message_alert_finish(e2, 'sent', 'prov-late', NULL, T + interval '1 day 8 hours') IS DISTINCT FROM 'sent' THEN
    RAISE EXCEPTION 'FAIL 20a: a late sent was dropped';
  END IF;
  IF public.message_alert_finish(e2, 'rejected', NULL, '400', T + interval '1 day 8 hours') IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL 20b: finish recorded an outcome on a sent email';
  END IF;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES (c_aq, a, 'in flight', T + interval '3 hours 30 minutes');
  UPDATE public.message_alert_state SET last_normal_sent_at = NULL WHERE profile_id = q;
  SELECT * INTO cl FROM public.message_alert_claim(q, T + interval '4 hours 30 minutes');
  IF cl.email_id IS NULL OR NOT public.message_alert_begin_send(cl.email_id, T + interval '4 hours 30 minutes') THEN RAISE EXCEPTION 'FAIL 20-: setup'; END IF;
  IF public.message_alert_cancel(cl.email_id, 'test') THEN RAISE EXCEPTION 'FAIL 20c: cancel released an email in sending'; END IF;
  IF (SELECT status FROM public.message_alert_emails WHERE id = cl.email_id) <> 'sending' THEN RAISE EXCEPTION 'FAIL 20d: status moved'; END IF;

  -- ── 21. Health: stale once no pass ran for 30 minutes while alerts are on ──────────────────
  UPDATE public.message_alert_settings SET last_pass_at = T;
  IF NOT (SELECT hh.stale FROM public.message_alerts_health(T + interval '31 minutes') hh) THEN RAISE EXCEPTION 'FAIL 21a: not stale'; END IF;
  IF (SELECT hh.stale FROM public.message_alerts_health(T + interval '5 minutes') hh) THEN RAISE EXCEPTION 'FAIL 21b: stale too early'; END IF;

  -- ── 23. A paused person still gets fast emails; a Mirror chat never alerts ──────────────────
  INSERT INTO public.event_rsvps (event_id, profile_id, rsvped_at) VALUES (ev, pia, T - interval '5 days');
  INSERT INTO public.chat_conversations (kind, dm_user_a, dm_user_b) VALUES ('dm', LEAST(a, pia), GREATEST(a, pia)) RETURNING id INTO c_ap;
  INSERT INTO public.message_alert_state (profile_id, last_normal_sent_at, ignored_streak, paused_at, first_alert_at)
  VALUES (pia, T - interval '2 days', 4, T - interval '2 days', T - interval '30 days');
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at)
    VALUES (c_ap, a, 'meet at the gate?', T + interval '30 minutes');
  IF NOT EXISTS (SELECT 1 FROM public.message_alerts_due(T + interval '36 minutes') d WHERE d.profile_id = pia) THEN
    RAISE EXCEPTION 'FAIL 23a: a paused person with a fast item is not due';
  END IF;
  SELECT * INTO cl FROM public.message_alert_claim(pia, T + interval '36 minutes');
  IF cl.cadence IS DISTINCT FROM 'fast' THEN RAISE EXCEPTION 'FAIL 23b: paused person got no fast email (%)', cl.cadence; END IF;
  IF (SELECT paused_at FROM public.message_alert_state WHERE profile_id = pia) IS NULL THEN
    RAISE EXCEPTION 'FAIL 23c: a fast email ended the pause';
  END IF;
  -- Mirror: Pia writes in her own Mirror; a reply there by someone else never alerts her
  INSERT INTO public.chat_conversations (kind, owner_id) VALUES ('mirror', pia) RETURNING id INTO c_mir;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at)
    VALUES (c_mir, pia, 'note to self', T - interval '3 hours') RETURNING id INTO m;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at, reply_to_id)
    VALUES (c_mir, a, 'a reply in a mirror', T - interval '2 hours', m);
  IF EXISTS (SELECT 1 FROM public._message_alert_candidates('email', T + interval '1 day', pia) cc WHERE cc.conversation_id = c_mir) THEN
    RAISE EXCEPTION 'FAIL 23d: a Mirror chat produced an alert candidate';
  END IF;

  -- ── 22. The one-person rule is the full rule, filtered ──────────────────────────────────────
  IF NOT EXISTS (SELECT 1 FROM public._message_alert_candidates('email', T + interval '2 hours', b)) THEN RAISE EXCEPTION 'FAIL 22-: setup'; END IF;
  IF EXISTS ((SELECT message_id FROM public._message_alert_candidates('email', T + interval '2 hours', b)
              EXCEPT SELECT message_id FROM public._message_alert_candidates('email', T + interval '2 hours') WHERE profile_id = b)
             UNION ALL
             (SELECT message_id FROM public._message_alert_candidates('email', T + interval '2 hours') WHERE profile_id = b
              EXCEPT SELECT message_id FROM public._message_alert_candidates('email', T + interval '2 hours', b))) THEN
    RAISE EXCEPTION 'FAIL 22: the one-person rule differs from the full rule';
  END IF;
END;
$t$;

SELECT 'P1810 ALL PASS' AS result;

ROLLBACK;
