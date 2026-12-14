-- P1812: behaviour test for browser push registrations, the push channel of P1810's rule, claims and call pushes.
-- Runs in ONE transaction and ROLLS BACK: no fixture survives and no request leaves. TEST DB only.
--   scripts/selfhosted/run-test-sql.sh < scripts/test-p1812-phone-alerts.sql
-- Before the migration is applied, run it inside the same transaction: scripts/test-p1812-phone-alerts.sh --with-migration
-- The clock is injected; the fixtures live ~400 days ahead, so real messages cannot interfere.

BEGIN;

DO $t$
DECLARE
  T  timestamptz := date_trunc('minute', now()) + interval '400 days';
  a  uuid := gen_random_uuid();  -- Anna: writes, calls
  b  uuid := gen_random_uuid();  -- Bob: browser, in the event
  c  uuid := gen_random_uuid();  -- Carol: browser, in the event, mutes it
  x  uuid := gen_random_uuid();  -- Xan: browser, in the event, blocked Anna
  h  uuid := gen_random_uuid();  -- host: browser
  n  uuid := gen_random_uuid();  -- Nina: in the event, no browser
  j  uuid := gen_random_uuid();  -- Jo: browser, joins late
  d  uuid := gen_random_uuid();  -- Dan: browser, session ends
  z  uuid := gen_random_uuid();  -- Zoe: not in the event, browser
  ppl uuid[]; u uuid;
  ev uuid := gen_random_uuid();
  c_ev uuid; c_ab uuid; c_ad uuid; c_ax uuid; c_call uuid;
  m uuid; m2 uuid; root_b uuid; sid uuid; v jsonb; i jsonb; v_n integer; call uuid; v_ok boolean;
  k87 text := 'B' || repeat('A', 86);
  k22 text := repeat('A', 22);
  ep text := 'https://fcm.googleapis.com/fcm/send/p1812-';
BEGIN
  ppl := ARRAY[a, b, c, x, h, n, j, d, z];
  INSERT INTO auth.users (id, instance_id, aud, role, email, email_confirmed_at, created_at, updated_at)
  SELECT q, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'p1812t-' || left(q::text, 8) || '@example.invalid', now(), now(), now() FROM unnest(ppl) q;
  INSERT INTO public.profiles (id, name, email, slug)
  SELECT q, 'P1812 ' || left(q::text, 4), 'p1812t-' || left(q::text, 8) || '@example.invalid', 'p1812t-' || left(q::text, 8)
    FROM unnest(ppl) q;

  -- ── 1. Registering, as the real caller ─────────────────────────────────────────────────────
  FOREACH u IN ARRAY ARRAY[b, c, x, h, j, d, z] LOOP
    sid := gen_random_uuid();
    INSERT INTO auth.sessions (id, user_id, created_at, updated_at) VALUES (sid, u, now(), now());
    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', u, 'role', 'authenticated', 'session_id', sid)::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.register_web_push(ep || u, k87, k22, 'desktop');
    RESET ROLE;
  END LOOP;
  SELECT count(*) INTO v_n FROM public.push_registrations r WHERE r.kind = 'webpush' AND r.user_id = ANY (ppl);
  IF v_n <> 7 THEN RAISE EXCEPTION 'FAIL 1a: % browsers registered, expected 7', v_n; END IF;

  -- refusals (Zoe's session is still the caller)
  DECLARE bad text; BEGIN
    FOREACH bad IN ARRAY ARRAY[
      'http://fcm.googleapis.com/fcm/send/abcdefghijkl', 'https://evil.example/fcm/send/abcdefghijkl',
      'https://fcm.googleapis.com.evil.example/send/abcdef', 'https://evil-push.apple.com.example/abcdefghij',
      'https://fcm.googleapis.com:8443/fcm/send/abcdefgh', 'https://x' || '@' || 'fcm.googleapis.com/fcm/send/abcdefgh',
      'https://notify.windows.com.evil.example/abcdefghi', 'https://evilnotify.windows.com/abcdefghijklmno'] LOOP
      v_ok := false;
      BEGIN PERFORM public.register_web_push(bad, k87, k22, 'desktop');
      EXCEPTION WHEN SQLSTATE '22023' THEN v_ok := true; END;
      IF NOT v_ok THEN RAISE EXCEPTION 'FAIL 1b: accepted %', bad; END IF;
    END LOOP;
    FOREACH bad IN ARRAY ARRAY[
      'https://updates.push.services.mozilla.com/wpush/v2/abcdefgh', 'https://web.push.apple.com/QABCDEFGHIJKL',
      'https://wns2-par02p.notify.windows.com/w/?token=abc%2bdef'] LOOP
      IF NOT public._push_endpoint_ok(bad) THEN RAISE EXCEPTION 'FAIL 1c: refused %', bad; END IF;
    END LOOP;
  END;
  -- an account keeps ten browsers, and browsers never push an Android phone out
  INSERT INTO public.push_registrations (token, user_id, session_id, shell, updated_at)
    VALUES ('p1812-phone-token-' || z, z, sid, 'capacitor', now() - interval '1 day');
  FOR v_n IN 1..12 LOOP PERFORM public.register_web_push(ep || 'many-' || v_n, k87, k22, 'desktop'); END LOOP;
  IF (SELECT count(*) FROM public.push_registrations WHERE user_id = z AND kind = 'webpush') <> 10 THEN RAISE EXCEPTION 'FAIL 1d: limit'; END IF;
  PERFORM public.register_push_token('p1812-phone-token-second-' || z, 'capacitor', '1.0');
  IF (SELECT count(*) FROM public.push_registrations WHERE user_id = z AND kind = 'fcm') <> 2 THEN RAISE EXCEPTION 'FAIL 1e: phone dropped'; END IF;
  IF (SELECT count(*) FROM public.push_registrations WHERE user_id = z AND kind = 'webpush') <> 10 THEN RAISE EXCEPTION 'FAIL 1f: browsers dropped'; END IF;
  -- dropping dead browsers takes only the browsers named, never a phone
  PERFORM public.web_push_drop(ARRAY[ep || 'many-12', ep || 'many-11', 'p1812-phone-token-' || z]);
  IF (SELECT count(*) FROM public.push_registrations WHERE user_id = z AND kind = 'webpush') <> 8
     OR (SELECT count(*) FROM public.push_registrations WHERE user_id = z AND kind = 'fcm') <> 2 THEN RAISE EXCEPTION 'FAIL 1h: drop'; END IF;
  -- another person on the same browser takes the endpoint
  PERFORM public.register_web_push(ep || 'shared', k87, k22, 'desktop');
  sid := (SELECT s.id FROM auth.sessions s WHERE s.user_id = h LIMIT 1);
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', h, 'role', 'authenticated', 'session_id', sid)::text, true);
  PERFORM public.register_web_push(ep || 'shared', k87, k22, 'desktop');
  IF (SELECT r.user_id FROM public.push_registrations r WHERE r.token = ep || 'shared') <> h THEN RAISE EXCEPTION 'FAIL 1g: endpoint did not move'; END IF;
  DELETE FROM public.push_registrations WHERE token = ep || 'shared';
  -- back to the server role: with a signed-in caller, chat_stamp_rsvp_time would restamp the fixtures' join times
  PERFORM set_config('request.jwt.claims', '', true);

  -- ── 2. The event window, mute, block, join time ────────────────────────────────────────────
  INSERT INTO public.events (id, slug, title, description, location, datetime, status, is_hidden, host_id)
  VALUES (ev, 'zz-p1812-' || left(ev::text, 8), 'ZZP1812 hike', 'x', 'x', T + interval '20 hours', 'upcoming', false, h);
  INSERT INTO public.event_rsvps (event_id, profile_id, rsvped_at)
  SELECT ev, q, T - interval '10 days' FROM unnest(ARRAY[a, b, c, x, n]) q;
  INSERT INTO public.event_rsvps (event_id, profile_id, rsvped_at) VALUES (ev, j, T - interval '30 seconds');
  SELECT id INTO c_ev FROM public.chat_conversations WHERE kind = 'event' AND event_id = ev;
  IF c_ev IS NULL THEN INSERT INTO public.chat_conversations (kind, event_id) VALUES ('event', ev) RETURNING id INTO c_ev; END IF;
  INSERT INTO public.chat_alert_mutes (profile_id, conversation_id) VALUES (c, c_ev);
  INSERT INTO public.chat_blocks (blocker_id, blocked_id) VALUES (x, a);
  UPDATE public.message_alert_settings SET push_enabled = false, push_since = T - interval '50 minutes';  -- only the switch stops it

  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at)
    VALUES (c_ev, a, 'I need a ride', T - interval '1 minute') RETURNING id INTO m;
  IF public.message_push_claim(100, T) <> '[]'::jsonb THEN RAISE EXCEPTION 'FAIL 2a: pushed while the switch is off'; END IF;
  PERFORM public.message_push_set_enabled(true);
  UPDATE public.message_alert_settings SET push_since = T - interval '50 minutes';
  IF EXISTS (SELECT 1 FROM public._message_push_due(T - interval '40 seconds') q WHERE q.conversation_id = c_ev) THEN
    RAISE EXCEPTION 'FAIL 2b: due before the 30 seconds'; END IF;
  v := public.message_push_claim(100, T);
  -- Bob and the host; not Anna (author), Carol (muted), Xan (blocked), Nina (no browser), Jo (joined later), Zoe (outside)
  SELECT count(*) INTO v_n FROM public.message_push_items WHERE message_id = m;
  IF v_n <> 2 OR NOT EXISTS (SELECT 1 FROM public.message_push_items WHERE message_id = m AND profile_id = b)
     OR NOT EXISTS (SELECT 1 FROM public.message_push_items WHERE message_id = m AND profile_id = h) THEN
    RAISE EXCEPTION 'FAIL 2c: wrong recipients: %', (SELECT string_agg(CASE pi.profile_id WHEN a THEN 'Anna' WHEN b THEN 'Bob'
      WHEN c THEN 'Carol' WHEN x THEN 'Xan' WHEN h THEN 'host' WHEN n THEN 'Nina' WHEN j THEN 'Jo' WHEN d THEN 'Dan' WHEN z THEN 'Zoe' END, ',')
      FROM public.message_push_items pi WHERE pi.message_id = m); END IF;
  IF jsonb_array_length(v) <> 2 THEN RAISE EXCEPTION 'FAIL 2d: % pushes', jsonb_array_length(v); END IF;
  i := v -> 0;
  IF i ->> 'body' <> 'I need a ride' OR i ->> 'event_title' <> 'ZZP1812 hike' OR (i ->> 'count')::int <> 1
     OR jsonb_array_length(i -> 'web') <> 1 OR i -> 'web' -> 0 ->> 'auth' <> k22 THEN RAISE EXCEPTION 'FAIL 2e: %', i - 'web'; END IF;
  IF public.message_push_claim(100, T) <> '[]'::jsonb THEN RAISE EXCEPTION 'FAIL 2f: pushed twice'; END IF;

  -- ── 3. Ten minutes: later messages go together, unless read ────────────────────────────────
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES
    (c_ev, a, 'second', T + interval '2 minutes'), (c_ev, a, 'third', T + interval '3 minutes');
  IF EXISTS (SELECT 1 FROM public._message_push_due(T + interval '9 minutes') q WHERE q.profile_id IN (b, h)) THEN
    RAISE EXCEPTION 'FAIL 3a: second push inside 10 minutes'; END IF;
  INSERT INTO public.chat_member_state (conversation_id, profile_id, last_read_at) VALUES (c_ev, h, T + interval '4 minutes')
    ON CONFLICT (conversation_id, profile_id) DO UPDATE SET last_read_at = EXCLUDED.last_read_at;
  v := public.message_push_claim(100, T + interval '10 minutes');
  IF EXISTS (SELECT 1 FROM public.message_push_sends WHERE profile_id = h AND created_at = T + interval '10 minutes') THEN
    RAISE EXCEPTION 'FAIL 3b: pushed to someone who read'; END IF;
  SELECT e INTO i FROM jsonb_array_elements(v) e WHERE e -> 'web' -> 0 ->> 'endpoint' = ep || b;
  IF i ->> 'body' IS DISTINCT FROM 'third' OR (i ->> 'count')::int <> 2 THEN RAISE EXCEPTION 'FAIL 3c: folded push %', i - 'web'; END IF;
  -- Jo joined before these two, so Jo gets them (control for 2c)
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v) e WHERE e -> 'web' -> 0 ->> 'endpoint' = ep || j) THEN
    RAISE EXCEPTION 'FAIL 3d: the late joiner got nothing'; END IF;

  -- ── 4. Outside the window: chatter never, a reply always ───────────────────────────────────
  UPDATE public.events SET datetime = T + interval '5 days' WHERE id = ev;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at)
    VALUES (c_ev, b, 'root by Bob', T + interval '30 minutes') RETURNING id INTO root_b;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES (c_ev, h, 'chatter', T + interval '31 minutes');
  IF EXISTS (SELECT 1 FROM public._message_push_due(T + interval '35 minutes') q WHERE q.conversation_id = c_ev) THEN
    RAISE EXCEPTION 'FAIL 4a: chatter pushed outside the window'; END IF;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at, reply_to_id)
    VALUES (c_ev, h, 'a reply', T + interval '32 minutes', root_b) RETURNING id INTO m2;
  SELECT count(*) INTO v_n FROM public._message_push_due(T + interval '35 minutes') q WHERE q.conversation_id = c_ev;
  IF v_n <> 1 OR (SELECT q.profile_id FROM public._message_push_due(T + interval '35 minutes') q WHERE q.conversation_id = c_ev) <> b THEN
    RAISE EXCEPTION 'FAIL 4b: a reply reached % people', v_n; END IF;
  -- the email channel still has its own 7-day window and is not touched by push claims
  UPDATE public.message_alert_settings SET alerts_since = T - interval '1 hour';
  IF NOT EXISTS (SELECT 1 FROM public._message_alert_candidates('email', T + interval '35 minutes', j) q WHERE q.trigger = 'chatter') THEN
    RAISE EXCEPTION 'FAIL 4c: email chatter changed'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public._message_alert_candidates('email', T + interval '1 minute', b) q WHERE q.message_id = m) THEN
    RAISE EXCEPTION 'FAIL 4d: a pushed message left the email list'; END IF;

  -- ── 5. Direct messages, first contact, an email stop, an ended session ─────────────────────
  INSERT INTO public.chat_conversations (kind, dm_user_a, dm_user_b) VALUES ('dm', LEAST(a, b), GREATEST(a, b)) RETURNING id INTO c_ab;
  INSERT INTO public.chat_conversations (kind, dm_user_a, dm_user_b) VALUES ('dm', LEAST(a, d), GREATEST(a, d)) RETURNING id INTO c_ad;
  INSERT INTO public.email_kind_stops (profile_id, preference) VALUES (b, 'messages');
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES
    (c_ab, a, 'hello Bob', T + interval '50 minutes'), (c_ad, a, 'hello Dan', T + interval '50 minutes');
  UPDATE auth.sessions SET not_after = now() - interval '1 minute' WHERE user_id = d;   -- expired, nobody signed out
  v := public.message_push_claim(100, T + interval '51 minutes');
  SELECT e INTO i FROM jsonb_array_elements(v) e WHERE e ->> 'conversation_id' = c_ab::text;
  IF i IS NULL THEN RAISE EXCEPTION 'FAIL 5a: a direct message did not push (the email stop is email''s)'; END IF;
  IF (i ->> 'recipient_wrote_here')::boolean THEN RAISE EXCEPTION 'FAIL 5b: first contact not marked'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v) e WHERE e ->> 'conversation_id' = c_ad::text) THEN RAISE EXCEPTION 'FAIL 5c: ended session got a push'; END IF;
  IF EXISTS (SELECT 1 FROM public.push_registrations WHERE user_id = d) THEN RAISE EXCEPTION 'FAIL 5d: dead registration kept'; END IF;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES
    (c_ab, b, 'hi', T + interval '52 minutes'), (c_ab, a, 'how are you', T + interval '62 minutes');
  v := public.message_push_claim(100, T + interval '63 minutes');
  SELECT e INTO i FROM jsonb_array_elements(v) e WHERE e ->> 'conversation_id' = c_ab::text;
  IF NOT (i ->> 'recipient_wrote_here')::boolean THEN RAISE EXCEPTION 'FAIL 5e: answered chat still first contact'; END IF;

  -- ── 6. Off and on again: nothing written while off is pushed ───────────────────────────────
  PERFORM public.message_push_set_enabled(false);
  PERFORM public.message_push_set_enabled(true);
  IF (SELECT push_since FROM public.message_alert_settings) <> now() THEN RAISE EXCEPTION 'FAIL 6: start not restamped'; END IF;

  -- ── 7. Calls ───────────────────────────────────────────────────────────────────────────────
  INSERT INTO public.push_registrations (token, user_id, session_id, shell)
    SELECT 'p1812-bobs-phone-' || b, b, s.id, 'capacitor' FROM auth.sessions s WHERE s.user_id = b;
  INSERT INTO public.push_registrations (token, user_id, session_id, shell, kind, p256dh, auth_secret, platform)
    SELECT ep || 'bob-android', b, s.id, 'browser', 'webpush', k87, k22, 'android' FROM auth.sessions s WHERE s.user_id = b;
  IF public._chat_call_push_tokens(b) <> ARRAY['p1812-bobs-phone-' || b] THEN RAISE EXCEPTION 'FAIL 7a: a browser in the phone list'; END IF;
  v := public._chat_call_push_browsers(b);
  IF jsonb_array_length(v) <> 1 OR v -> 0 ->> 'endpoint' <> ep || b THEN RAISE EXCEPTION 'FAIL 7b: %', v; END IF;
  DELETE FROM public.push_registrations WHERE user_id = b AND kind = 'fcm';
  IF jsonb_array_length(public._chat_call_push_browsers(b)) <> 2 THEN RAISE EXCEPTION 'FAIL 7c: Android browser left out without the app'; END IF;
  PERFORM public.message_push_set_enabled(false);
  IF public._chat_call_push_browsers(b) <> '[]'::jsonb THEN RAISE EXCEPTION 'FAIL 7d: call push with the switch off'; END IF;
  PERFORM public.message_push_set_enabled(true);
  INSERT INTO public.chat_calls (conversation_id, started_by, ring_until, ends_at) VALUES (c_ab, a, now() + interval '45 seconds', now() + interval '1 hour') RETURNING id INTO call;
  v := public.chat_call_push_ring(call, sha256('x'::bytea));
  IF v IS NULL OR jsonb_array_length(v -> 'web') <> 2 THEN RAISE EXCEPTION 'FAIL 7e: ring %', v; END IF;
  UPDATE public.chat_calls SET ended_at = now(), end_reason = 'missed' WHERE id = call;
  v := public.chat_call_push_stop(call);
  IF v ->> 'reason' <> 'missed' OR jsonb_array_length(v -> 'web') <> 2 OR (v ->> 'web_unnamed')::boolean THEN RAISE EXCEPTION 'FAIL 7f: stop %', v; END IF;
  INSERT INTO public.chat_blocks (blocker_id, blocked_id) VALUES (b, a);
  IF NOT (public.chat_call_push_stop(call) ->> 'web_unnamed')::boolean THEN RAISE EXCEPTION 'FAIL 7g: blocked caller named'; END IF;

  -- ── 8. The job runs as it will on schedule, and the sweep keeps what a lookback can see ─────
  PERFORM public.message_push_tick();
  PERFORM public.push_registrations_sweep();
END;
$t$;

SELECT 'P1812 ALL PASS' AS result;
ROLLBACK;
