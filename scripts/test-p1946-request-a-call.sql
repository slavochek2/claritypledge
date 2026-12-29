-- P1946: behaviour test for call requests and missed-call emails. Runs in ONE transaction and ROLLS BACK. TEST DB only.
--   scripts/test-p1946-request-a-call.sh [--with-migration]
-- The alert clock is injected; its fixtures live ~400 days ahead, so real calls and messages cannot interfere.

BEGIN;

-- become u (NULL: nobody signed in), as the browser does
CREATE FUNCTION pg_temp.act(u uuid) RETURNS void LANGUAGE sql AS $f$
  SELECT set_config('request.jwt.claims', CASE WHEN u IS NULL THEN '' ELSE json_build_object('sub', u, 'role', 'authenticated')::text END, true);
$f$;
-- the error a statement raises as u with the authenticated role, or 'ok'
CREATE FUNCTION pg_temp.try(u uuid, q text) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE m text;
BEGIN
  PERFORM pg_temp.act(u);
  BEGIN
    SET LOCAL ROLE authenticated;
    EXECUTE q;
    RESET ROLE;
    RETURN 'ok';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS m = MESSAGE_TEXT;
    RETURN m;
  END;
END;
$f$;
-- a finished call in chat c by u: rang for `rang`, ended at `at`
CREATE FUNCTION pg_temp.call(c uuid, u uuid, at timestamptz, rang interval, why text, answered boolean DEFAULT false) RETURNS uuid LANGUAGE sql AS $f$
  INSERT INTO public.chat_calls (conversation_id, started_by, started_at, ends_at, ring_until, answered_at, ended_at, end_reason)
  VALUES (c, u, at - rang, at + interval '1 hour', at - rang + interval '45 seconds', CASE WHEN answered THEN at - rang + interval '1 second' END, at, why)
  RETURNING id;
$f$;
CREATE FUNCTION pg_temp.dm(a uuid, b uuid) RETURNS uuid LANGUAGE sql AS $f$
  INSERT INTO public.chat_conversations (kind, dm_user_a, dm_user_b) VALUES ('dm', LEAST(a, b), GREATEST(a, b)) RETURNING id;
$f$;
-- a call request by u in chat c at `at`
CREATE FUNCTION pg_temp.ask(c uuid, u uuid, at timestamptz) RETURNS uuid LANGUAGE sql AS $f$
  UPDATE public.chat_messages SET call_request = false WHERE conversation_id = c AND author_id = u AND call_request;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at, call_request)
  VALUES (c, u, 'Can you call me? Suggested topic: tonight', at, true) RETURNING id;
$f$;
-- why a call got no email, 'mailed', or null while undecided
CREATE FUNCTION pg_temp.why(k uuid) RETURNS text LANGUAGE sql AS $f$
  SELECT COALESCE(d.dropped_reason, 'mailed') FROM public.message_alert_calls d WHERE d.call_id = k;
$f$;

DO $t$
DECLARE
  T timestamptz := date_trunc('minute', now()) + interval '400 days';
  a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); x uuid := gen_random_uuid(); ag uuid := gen_random_uuid();
  ppl uuid[]; p uuid[] := '{}'; u uuid; c uuid; c_ax uuid; c_ag uuid; c_g uuid; c_m uuid; cc uuid[] := '{}'; k uuid; k2 uuid; k3 uuid; ks uuid[] := '{}';
  r public.chat_messages; r2 public.chat_messages; cl uuid := gen_random_uuid();
  v jsonb; v_txt text; n integer; e uuid; e2 uuid; m1 uuid; m2 uuid; rec record; sid uuid; i integer;
  k87 text := 'B' || repeat('A', 86); k22 text := repeat('A', 22);
BEGIN
  FOR i IN 1..46 LOOP p := p || gen_random_uuid(); END LOOP;
  ppl := ARRAY[a, b, x, ag] || p;
  INSERT INTO auth.users (id, instance_id, aud, role, email, email_confirmed_at, created_at, updated_at)
  SELECT q, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p1946t-' || q || '@example.invalid', now(), now(), now() FROM unnest(ppl) q;
  INSERT INTO public.profiles (id, name, email, slug)
  SELECT q, 'P1946 ' || left(q::text, 4), 'p1946t-' || q || '@example.invalid', 'p1946t-' || q FROM unnest(ppl) q;
  c := pg_temp.dm(a, b);

  -- ══ A. The request ══════════════════════════════════════════════════════════════════════════
  PERFORM pg_temp.act(a);
  SET LOCAL ROLE authenticated;
  r := public.request_chat_call(c, E'  Let''s try the\n listening exercise ', cl);
  RESET ROLE;
  IF r.body <> 'Can you call me? Suggested topic: Let''s try the listening exercise' OR NOT r.call_request OR r.thread_root_id IS NOT NULL
     OR r.system_kind IS NOT NULL OR r.kind <> 'message' OR r.author_id <> a THEN RAISE EXCEPTION 'FAIL A1: %', to_jsonb(r); END IF;
  -- a retry returns the same row
  SET LOCAL ROLE authenticated;
  r2 := public.request_chat_call(c, 'something else', cl);
  RESET ROLE;
  IF r2.id <> r.id OR r2.body <> r.body THEN RAISE EXCEPTION 'FAIL A2: a retry made another request'; END IF;
  -- one in 7 days, also after a delete, with the date in the detail
  IF pg_temp.try(a, format('SELECT public.request_chat_call(%L)', c)) <> 'chat: call already requested' THEN RAISE EXCEPTION 'FAIL A3: a second request within 7 days'; END IF;
  PERFORM pg_temp.act(a);
  PERFORM public.delete_chat_message(r.id);
  IF pg_temp.try(a, format('SELECT public.request_chat_call(%L)', c)) <> 'chat: call already requested' THEN RAISE EXCEPTION 'FAIL A4: a delete reset the 7 days'; END IF;
  PERFORM pg_temp.act(a);
  v := public.chat_call_request_state(c);
  IF v ->> 'last_id' IS NOT NULL OR (v ->> 'next_at')::timestamptz <> r.created_at + interval '7 days' THEN RAISE EXCEPTION 'FAIL A5: state after a delete: %', v; END IF;
  -- after 7 days: a new one, and only it has the button
  UPDATE public.chat_messages SET created_at = now() - interval '7 days 1 second' WHERE id = r.id;
  v := public.chat_call_request_state(c);
  IF v ->> 'next_at' IS NOT NULL THEN RAISE EXCEPTION 'FAIL A6: %', v; END IF;
  SET LOCAL ROLE authenticated;
  r2 := public.request_chat_call(c);
  RESET ROLE;
  IF r2.body <> 'Can you call me?' OR NOT r2.call_request OR (SELECT call_request FROM public.chat_messages WHERE id = r.id) THEN RAISE EXCEPTION 'FAIL A7: the older request kept the button'; END IF;
  -- the other person's own request does not take mine away
  PERFORM pg_temp.act(b);
  SET LOCAL ROLE authenticated;
  r := public.request_chat_call(c, repeat('x', 200));
  RESET ROLE;
  IF NOT r.call_request OR NOT (SELECT call_request FROM public.chat_messages WHERE id = r2.id) THEN RAISE EXCEPTION 'FAIL A8: two people asking'; END IF;
  -- 201 characters
  c_ax := pg_temp.dm(a, x);
  IF pg_temp.try(a, format('SELECT public.request_chat_call(%L, %L)', c_ax, repeat('x', 201))) <> 'chat: call request too long' THEN RAISE EXCEPTION 'FAIL A9: 201 characters'; END IF;
  -- the id of an ordinary message never becomes a request
  PERFORM pg_temp.act(a);
  cl := gen_random_uuid();
  PERFORM public.send_chat_message(c_ax, 'Can you call me?', NULL, NULL, NULL, NULL, cl);
  IF pg_temp.try(a, format('SELECT public.request_chat_call(%L, NULL, %L)', c_ax, cl)) <> 'chat: client id already used' THEN RAISE EXCEPTION 'FAIL A10: an ordinary message was marked'; END IF;
  IF EXISTS (SELECT 1 FROM public.chat_messages WHERE conversation_id = c_ax AND call_request) THEN RAISE EXCEPTION 'FAIL A11: marked by an ordinary send'; END IF;

  -- ══ B. Editing ══════════════════════════════════════════════════════════════════════════════
  PERFORM pg_temp.act(b);
  IF (public.edit_chat_message(r.id, 'tonight?')).body <> 'Can you call me? Suggested topic: tonight?' THEN RAISE EXCEPTION 'FAIL B1: the line'; END IF;
  IF (public.edit_chat_message(r.id, 'Can you call me? Suggested topic: tomorrow')).body <> 'Can you call me? Suggested topic: tomorrow' THEN RAISE EXCEPTION 'FAIL B2: an older app sends the whole text'; END IF;
  SELECT * INTO r FROM public.edit_chat_message(r.id, '');
  IF r.body <> 'Can you call me?' OR NOT r.call_request THEN RAISE EXCEPTION 'FAIL B3: an empty line'; END IF;
  IF pg_temp.try(b, format('SELECT public.edit_chat_message(%L, %L)', r.id, repeat('y', 201))) <> 'chat: call request too long' THEN RAISE EXCEPTION 'FAIL B4: 201 on edit'; END IF;
  IF pg_temp.try(b, format('SELECT public.edit_chat_message(%L, %L)', r.id, repeat('y', 200))) <> 'ok' THEN RAISE EXCEPTION 'FAIL B5: 200 on edit'; END IF;
  -- a tag counts as the name people read, not as its token
  v_txt := format('<@%s|Tag>', a);
  IF pg_temp.try(b, format('SELECT public.edit_chat_message(%L, %L)', r.id, repeat('y', 195) || ' ' || v_txt)) <> 'ok' THEN RAISE EXCEPTION 'FAIL B5b: a tag in a full line'; END IF;
  IF pg_temp.try(b, format('SELECT public.edit_chat_message(%L, %L)', r.id, repeat('y', 196) || ' ' || v_txt)) <> 'chat: call request too long' THEN RAISE EXCEPTION 'FAIL B5c: 201 with a tag'; END IF;
  -- an ordinary message edited to the words of a request stays ordinary
  PERFORM pg_temp.act(a);
  SELECT * INTO r2 FROM public.send_chat_message(c_ax, 'hello');
  SELECT * INTO r2 FROM public.edit_chat_message(r2.id, 'Can you call me?');
  IF r2.call_request OR r2.body <> 'Can you call me?' THEN RAISE EXCEPTION 'FAIL B6: an edit made a request'; END IF;
  -- a forward or a quote of a request is plain
  SELECT * INTO r2 FROM public.forward_chat_message(r.id, c_ax);
  IF r2.call_request THEN RAISE EXCEPTION 'FAIL B7: a forward has the mark'; END IF;
  SELECT * INTO r2 FROM public.send_chat_message(c, 'about this', r.id);
  IF r2.call_request THEN RAISE EXCEPTION 'FAIL B8: a quote has the mark'; END IF;
  -- a direct write
  IF pg_temp.try(a, format('UPDATE public.chat_messages SET call_request = true WHERE id = %L', r2.id)) NOT LIKE 'permission denied%' THEN RAISE EXCEPTION 'FAIL B9: a direct update'; END IF;
  IF pg_temp.try(a, format('INSERT INTO public.chat_messages (conversation_id, author_id, body, call_request) VALUES (%L, %L, ''x'', true)', c, a)) NOT LIKE 'permission denied%' THEN RAISE EXCEPTION 'FAIL B10: a direct insert'; END IF;

  -- ══ C. Where it is refused ══════════════════════════════════════════════════════════════════
  SELECT id INTO c_m FROM public.chat_conversations WHERE kind = 'mirror' AND owner_id = a;
  IF c_m IS NULL THEN INSERT INTO public.chat_conversations (kind, owner_id) VALUES ('mirror', a) RETURNING id INTO c_m; END IF;
  IF pg_temp.try(a, format('SELECT public.request_chat_call(%L)', c_m)) = 'ok' THEN RAISE EXCEPTION 'FAIL C1: the mirror took a request'; END IF;
  -- every group-like chat is refused by its kind; access is asked first, so the caller is a real member here
  FOR rec IN SELECT DISTINCT ON (q.kind) q.id, q.kind, z.uid FROM public.chat_conversations q
              CROSS JOIN LATERAL (SELECT e1.host_id AS uid FROM public.events e1 WHERE e1.id = q.event_id
                                  UNION ALL SELECT m.user_id FROM public.membership m WHERE m.org_id = q.org_id AND m.accepted_at IS NOT NULL
                                  UNION ALL SELECT cm.profile_id FROM public.chat_circle_members cm WHERE cm.conversation_id = q.id) z
              WHERE q.kind IN ('event', 'group', 'circle') AND z.uid IS NOT NULL AND public._chat_access_since(q.id, z.uid) IS NOT NULL
              ORDER BY q.kind LOOP
    IF pg_temp.try(rec.uid, format('SELECT public.request_chat_call(%L)', rec.id)) <> 'chat: a call can only be requested in a one-to-one chat' THEN
      RAISE EXCEPTION 'FAIL C2: a % chat: %', rec.kind, pg_temp.try(rec.uid, format('SELECT public.request_chat_call(%L)', rec.id));
    END IF;
    ks := ks || rec.id;
  END LOOP;
  IF cardinality(ks) < 2 THEN RAISE EXCEPTION 'FAIL C2b: only % kinds of group chat were tried', cardinality(ks); END IF;
  ks := '{}';
  c_ag := pg_temp.dm(a, ag);
  INSERT INTO public.agent_accounts (profile_id, subject_key, operator_name) VALUES (ag, 'p1946t-' || ag, 'x');
  IF pg_temp.try(a, format('SELECT public.request_chat_call(%L)', c_ag)) <> 'chat: a call can only be requested in a one-to-one chat' THEN RAISE EXCEPTION 'FAIL C3: an agent'; END IF;
  PERFORM pg_temp.act(a);
  IF public.chat_call_request_state(c_ag) <> '{"offered": false}'::jsonb THEN RAISE EXCEPTION 'FAIL C4: offered with an agent'; END IF;
  -- not in the chat: the same words as a chat that does not exist
  v_txt := pg_temp.try(x, format('SELECT public.request_chat_call(%L)', c));
  IF v_txt <> 'chat: conversation not available' OR v_txt <> pg_temp.try(x, format('SELECT public.request_chat_call(%L)', gen_random_uuid())) THEN RAISE EXCEPTION 'FAIL C5: %', v_txt; END IF;
  IF pg_temp.try(x, format('SELECT public.chat_call_request_state(%L)', c)) <> 'chat: conversation not available' THEN RAISE EXCEPTION 'FAIL C6: state for a stranger'; END IF;
  IF pg_temp.try(NULL, format('SELECT public.request_chat_call(%L)', c)) = 'ok' THEN RAISE EXCEPTION 'FAIL C7: nobody signed in'; END IF;
  INSERT INTO public.chat_blocks (blocker_id, blocked_id) VALUES (x, a);
  IF pg_temp.try(a, format('SELECT public.request_chat_call(%L)', c_ax)) <> 'chat: cannot message this person' THEN RAISE EXCEPTION 'FAIL C8: blocked'; END IF;
  DELETE FROM public.chat_blocks WHERE blocker_id = x AND blocked_id = a;
  UPDATE public.chat_conversations SET dm_user_a = CASE WHEN dm_user_a = x THEN NULL ELSE dm_user_a END, dm_user_b = CASE WHEN dm_user_b = x THEN NULL ELSE dm_user_b END WHERE id = c_ax;
  IF pg_temp.try(a, format('SELECT public.request_chat_call(%L)', c_ax)) <> 'chat: this person is no longer available' THEN RAISE EXCEPTION 'FAIL C9: a deleted account'; END IF;

  -- ══ D. An ordinary alert ════════════════════════════════════════════════════════════════════
  UPDATE public.message_alert_settings SET enabled = true, alerts_since = '-infinity', daily_ceiling = 100000, push_enabled = true,
         missed_call_enabled = true, missed_call_since = T - interval '30 days', missed_call_daily_ceiling = 100000;
  DELETE FROM public.chat_member_state WHERE conversation_id = c AND profile_id = b;
  IF NOT EXISTS (SELECT 1 FROM public._message_alert_candidates('email', now() + interval '1 minute', b) q JOIN public.chat_messages m ON m.id = q.message_id WHERE m.call_request AND m.author_id = a) THEN
    RAISE EXCEPTION 'FAIL D1: a request sends no alert';
  END IF;

  -- ══ D2. A request wakes the email job, and only while its emails are on ══════════════════════
  UPDATE public.message_alert_settings SET missed_call_enabled = true;
  PERFORM vault.create_secret('https://p1946-' || a || '.invalid/alerts', q) FROM unnest(ARRAY['send_message_alerts_url', 'dispatch_event_emails_cron_secret', 'dispatch_event_emails_anon_key']) q
    WHERE NOT EXISTS (SELECT 1 FROM vault.secrets sx WHERE sx.name = q);
  -- counted by this address: other jobs of the server queue here too
  SELECT decrypted_secret INTO v_txt FROM vault.decrypted_secrets WHERE name = 'send_message_alerts_url';
  SELECT count(*) INTO n FROM net.http_request_queue q WHERE q.url = v_txt;
  k := pg_temp.dm(p[41], p[42]);
  PERFORM pg_temp.act(p[41]);
  SET LOCAL ROLE authenticated;
  r := public.request_chat_call(k, 'wake', NULL);
  RESET ROLE;
  IF (SELECT count(*) FROM net.http_request_queue q WHERE q.url = v_txt AND convert_from(q.body, 'UTF8')::jsonb = '{"wait": 10}') <> n + 1 THEN RAISE EXCEPTION 'FAIL D3: the job was not woken'; END IF;
  UPDATE public.message_alert_settings SET missed_call_enabled = false;
  PERFORM pg_temp.act(p[42]);
  SET LOCAL ROLE authenticated;
  r := public.request_chat_call(k, 'quiet', NULL);
  RESET ROLE;
  IF (SELECT count(*) FROM net.http_request_queue q WHERE q.url = v_txt) <> n + 1 THEN RAISE EXCEPTION 'FAIL D4: woken with the switch off'; END IF;
  UPDATE public.message_alert_settings SET missed_call_enabled = true;
  -- the call cannot be made: the request stands
  ALTER FUNCTION public._message_alerts_post(integer) RENAME TO _message_alerts_post_gone;
  k := pg_temp.dm(p[43], p[44]);
  PERFORM pg_temp.act(p[43]);
  SET LOCAL ROLE authenticated;
  r := public.request_chat_call(k, 'still sent', NULL);
  RESET ROLE;
  ALTER FUNCTION public._message_alerts_post_gone(integer) RENAME TO _message_alerts_post;
  IF NOT r.call_request THEN RAISE EXCEPTION 'FAIL D5'; END IF;

  -- ══ E. What can ring me ═════════════════════════════════════════════════════════════════════
  UPDATE public.chat_call_settings SET founder_only = false;
  UPDATE public.chat_conversations SET calls_enabled = true WHERE id = c;
  PERFORM pg_temp.act(a);
  v := public.chat_call_request_state(c);
  IF v ->> 'phone' <> 'false' OR v ->> 'browsers' <> '0' THEN RAISE EXCEPTION 'FAIL E1: %', v; END IF;
  sid := gen_random_uuid();
  INSERT INTO auth.sessions (id, user_id, created_at, updated_at) VALUES (sid, a, now(), now());
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', a, 'role', 'authenticated', 'session_id', sid)::text, true);
  PERFORM public.register_push_token(p_token => 'p1946-phone-' || a, p_shell => 'capacitor', p_app_version => '1.0', p_rings => false, p_messages => true);
  PERFORM public.register_web_push('https://fcm.googleapis.com/fcm/send/p1946-d-' || a, k87, k22, 'desktop');
  PERFORM public.register_web_push('https://web.push.apple.com/p1946-i-' || a, k87, k22, 'ios');
  v := public.chat_call_request_state(c);
  IF v ->> 'phone' <> 'false' OR v ->> 'browsers' <> '2' OR v ->> 'browsers_not_ios' <> '1' THEN RAISE EXCEPTION 'FAIL E2: a messages-only phone counted: %', v; END IF;
  PERFORM public.register_push_token(p_token => 'p1946-phone-' || a, p_shell => 'capacitor', p_app_version => '1.0', p_rings => true, p_messages => true);
  v := public.chat_call_request_state(c);
  IF v ->> 'phone' <> 'true' OR cardinality(public._chat_call_push_tokens(a)) <> 1 THEN RAISE EXCEPTION 'FAIL E3: %', v; END IF;
  UPDATE public.chat_conversations SET calls_enabled = false WHERE id = c;
  IF (public.chat_call_request_state(c)) ->> 'phone' <> 'false' THEN RAISE EXCEPTION 'FAIL E4: calls are off in this chat'; END IF;
  UPDATE public.chat_conversations SET calls_enabled = true WHERE id = c;
  UPDATE auth.sessions SET not_after = now() - interval '1 minute' WHERE id = sid;
  v := public.chat_call_request_state(c);
  IF v ->> 'phone' <> 'false' OR v ->> 'browsers' <> '0' THEN RAISE EXCEPTION 'FAIL E5: a signed-out device counted: %', v; END IF;

  -- ══ F. Which calls are mailed. p[2n-1] calls p[2n]; every chat is its own case ══════════════
  FOR i IN 1..20 LOOP cc := cc || pg_temp.dm(p[2*i-1], p[2*i]); END LOOP;
  ks := ARRAY[
    pg_temp.call(cc[1], p[1], T, '45 seconds', 'missed'),
    pg_temp.call(cc[2], p[3], T, '0', 'busy'),
    pg_temp.call(cc[3], p[5], T, '5 seconds', 'cancelled'),
    pg_temp.call(cc[4], p[7], T, '4.9 seconds', 'cancelled'),
    pg_temp.call(cc[5], p[9], T, '20 seconds', 'declined'),
    pg_temp.call(cc[6], p[11], T, '60 seconds', 'hung_up', true),
    pg_temp.call(cc[7], p[13], T, '45 seconds', 'budget'),    -- ended unanswered for any other reason
    pg_temp.call(cc[8], p[15], T, '45 seconds', 'missed'),    -- opened the chat after
    pg_temp.call(cc[9], p[17], T, '45 seconds', 'missed'),    -- had it open before
    pg_temp.call(cc[10], p[19], T, '45 seconds', 'missed'),   -- wrote back
    pg_temp.call(cc[11], p[21], T, '45 seconds', 'missed'),   -- the caller wrote again
    pg_temp.call(cc[12], p[23], T, '45 seconds', 'missed'),   -- talked since
    pg_temp.call(cc[13], p[25], T, '45 seconds', 'missed'),   -- muted
    pg_temp.call(cc[14], p[27], T, '45 seconds', 'missed'),   -- archived
    pg_temp.call(cc[15], p[29], T, '45 seconds', 'missed'),   -- blocked
    pg_temp.call(cc[16], p[31], T, '45 seconds', 'missed'),   -- message emails off
    pg_temp.call(cc[17], p[33], T, '45 seconds', 'missed')];  -- a normal alert already went out today
  INSERT INTO public.chat_member_state (conversation_id, profile_id, last_read_at, archived) VALUES
    (cc[8], p[16], T, false), (cc[9], p[18], T - interval '1 second', false), (cc[14], p[28], NULL, true);
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES
    (cc[10], p[20], 'cannot talk now', T - interval '10 seconds'), (cc[11], p[21], 'call me back', T + interval '1 minute');
  PERFORM pg_temp.call(cc[12], p[24], T + interval '3 minutes', '1 minute', 'hung_up', true);
  INSERT INTO public.chat_alert_mutes (profile_id, conversation_id) VALUES (p[26], cc[13]);
  INSERT INTO public.chat_blocks (blocker_id, blocked_id) VALUES (p[29], p[30]);
  INSERT INTO public.email_kind_stops (profile_id, preference) VALUES (p[32], 'messages');
  INSERT INTO public.message_alert_state (profile_id, last_normal_sent_at) VALUES (p[34], T - interval '2 hours');

  -- not before 5 minutes
  SELECT count(*) INTO n FROM public.message_alert_claim_missed_calls(T + interval '4 minutes 59 seconds');
  IF n <> 0 OR EXISTS (SELECT 1 FROM public.message_alert_calls d WHERE d.call_id = ANY (ks)) THEN RAISE EXCEPTION 'FAIL F0: decided before 5 minutes'; END IF;
  PERFORM * FROM public.message_alert_claim_missed_calls(T + interval '5 minutes');
  FOR i IN 1..17 LOOP
    v_txt := (ARRAY['mailed', 'mailed', 'mailed', 'cancelled at once', 'declined', 'answered', 'mailed', 'chat opened', 'mailed', 'wrote back',
                    'mailed', 'talked since', 'muted', 'archived', 'blocked', 'message emails off', 'mailed'])[i];
    IF pg_temp.why(ks[i]) IS DISTINCT FROM v_txt THEN RAISE EXCEPTION 'FAIL F%: expected %, got %', i, v_txt, pg_temp.why(ks[i]); END IF;
  END LOOP;
  -- a second pass sends nothing more
  SELECT count(*) INTO n FROM public.message_alert_claim_missed_calls(T + interval '5 minutes');
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL F18: a second pass claimed % emails', n; END IF;
  -- the one who was called gets it, and it names the caller
  SELECT email_id INTO e FROM public.message_alert_calls WHERE call_id = ks[1];
  IF (SELECT profile_id FROM public.message_alert_emails WHERE id = e) <> p[2] THEN RAISE EXCEPTION 'FAIL F19: sent to the wrong side'; END IF;
  SELECT * INTO rec FROM public.message_alert_missed_calls_live(e, T + interval '5 minutes');
  IF rec.caller_id IS DISTINCT FROM p[1] OR rec.conversation_id <> cc[1] OR rec.started_at <> T - interval '45 seconds' THEN RAISE EXCEPTION 'FAIL F20: %', rec; END IF;
  IF (SELECT cadence FROM public.message_alert_email_envelope(e)) <> 'missed_call' THEN RAISE EXCEPTION 'FAIL F21: envelope'; END IF;
  -- the message shown with the caller's follow-up
  IF NOT EXISTS (SELECT 1 FROM public.message_alert_items it JOIN public.message_alert_calls d ON d.email_id = it.email_id WHERE d.call_id = ks[11]) THEN RAISE EXCEPTION 'FAIL F22: the follow-up is not in the email'; END IF;

  -- ══ G. The hour, the total, several calls, the age, the switch ══════════════════════════════
  -- two calls before the tick: one email that lists both; the newer one is under 5 minutes old
  k := pg_temp.call(cc[18], p[35], T, '45 seconds', 'missed');
  k2 := pg_temp.call(cc[18], p[35], T + interval '3 minutes', '45 seconds', 'missed');
  SELECT * INTO rec FROM public.message_alert_claim_missed_calls(T + interval '5 minutes') q;
  e := rec.email_id;
  IF rec.call_count <> 2 OR (SELECT count(*) FROM public.message_alert_missed_calls_live(e, T + interval '5 minutes')) <> 2 THEN RAISE EXCEPTION 'FAIL G1: %', rec; END IF;
  -- another in the hour is dropped, whoever of the two called, and never comes back
  k := pg_temp.call(cc[18], p[35], T + interval '20 minutes', '45 seconds', 'missed');
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES (cc[18], p[35], 'are you there', T + interval '21 minutes') RETURNING id INTO m1;
  k2 := pg_temp.call(cc[18], p[36], T + interval '22 minutes', '45 seconds', 'missed');
  -- the same caller, someone else: theirs goes out
  c_g := pg_temp.dm(p[35], p[40]);
  k3 := pg_temp.call(c_g, p[35], T + interval '20 minutes', '45 seconds', 'missed');
  PERFORM * FROM public.message_alert_claim_missed_calls(T + interval '30 minutes');
  IF pg_temp.why(k) IS DISTINCT FROM 'one an hour' OR pg_temp.why(k2) IS DISTINCT FROM 'one an hour' OR pg_temp.why(k3) IS DISTINCT FROM 'mailed' THEN RAISE EXCEPTION 'FAIL G2: % % %', pg_temp.why(k), pg_temp.why(k2), pg_temp.why(k3); END IF;
  IF EXISTS (SELECT 1 FROM public.message_alert_items WHERE message_id = m1) THEN RAISE EXCEPTION 'FAIL G3: a dropped call took a message along'; END IF;
  SELECT count(*) INTO n FROM public.message_alert_claim_missed_calls(T + interval '70 minutes');
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL G4: a dropped call came back'; END IF;
  -- the total: at 20 the 21st is dropped, and missed-call emails do not use up the normal alerts' total
  SELECT count(*) INTO n FROM public.message_alert_emails WHERE cadence = 'missed_call' AND status <> 'cancelled' AND created_at > T - interval '1 day';
  UPDATE public.message_alert_settings SET missed_call_daily_ceiling = n;
  k := pg_temp.call(cc[19], p[37], T + interval '2 hours', '45 seconds', 'missed');
  PERFORM * FROM public.message_alert_claim_missed_calls(T + interval '125 minutes');
  IF pg_temp.why(k) IS DISTINCT FROM 'daily total' THEN RAISE EXCEPTION 'FAIL G5: %', pg_temp.why(k); END IF;
  UPDATE public.message_alert_settings SET missed_call_daily_ceiling = NULL;
  BEGIN
    PERFORM * FROM public.message_alert_claim_missed_calls(T + interval '125 minutes');
    RAISE EXCEPTION 'FAIL G6: no total set, and it did not stop';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
  END;
  UPDATE public.message_alert_settings SET missed_call_daily_ceiling = 100000;
  IF (SELECT column_default FROM information_schema.columns WHERE table_name = 'message_alert_settings' AND column_name = 'missed_call_daily_ceiling') <> '20'
     OR (SELECT column_default FROM information_schema.columns WHERE table_name = 'message_alert_settings' AND column_name = 'missed_call_enabled') <> 'false' THEN RAISE EXCEPTION 'FAIL G7: the defaults'; END IF;
  -- older than an hour, and older than the switch
  k := pg_temp.call(cc[19], p[37], T + interval '3 hours', '45 seconds', 'missed');
  PERFORM * FROM public.message_alert_claim_missed_calls(T + interval '4 hours 1 second');
  IF pg_temp.why(k) IS DISTINCT FROM 'older than an hour' THEN RAISE EXCEPTION 'FAIL G8: %', pg_temp.why(k); END IF;
  k := pg_temp.call(cc[19], p[37], T + interval '5 hours', '45 seconds', 'missed');
  UPDATE public.message_alert_settings SET missed_call_since = T + interval '5 hours 1 second';
  PERFORM * FROM public.message_alert_claim_missed_calls(T + interval '5 hours 6 minutes');
  IF pg_temp.why(k) IS DISTINCT FROM 'before the switch' THEN RAISE EXCEPTION 'FAIL G9: %', pg_temp.why(k); END IF;
  k := pg_temp.call(cc[20], p[39], T + interval '5 hours 5 minutes', '20 minutes', 'missed'); -- rang before it, ended by a late sweep after it
  PERFORM * FROM public.message_alert_claim_missed_calls(T + interval '5 hours 11 minutes', ARRAY['p1946t-' || p[40] || '@example.invalid']);
  IF pg_temp.why(k) IS DISTINCT FROM 'before the switch' THEN RAISE EXCEPTION 'FAIL G9b: %', pg_temp.why(k); END IF;
  -- off: nothing is decided; turning it on stamps the start, turning it on again does not
  UPDATE public.message_alert_settings SET missed_call_enabled = false, missed_call_since = NULL;
  k := pg_temp.call(cc[19], p[37], T + interval '6 hours', '45 seconds', 'missed');
  SELECT count(*) INTO n FROM public.message_alert_claim_missed_calls(T + interval '6 hours 6 minutes');
  IF n <> 0 OR pg_temp.why(k) IS NOT NULL THEN RAISE EXCEPTION 'FAIL G10: the switch is off'; END IF;
  SELECT * INTO rec FROM public.message_alerts_set_missed_calls(true);
  IF NOT rec.missed_call_enabled OR rec.missed_call_since IS DISTINCT FROM now() THEN RAISE EXCEPTION 'FAIL G11: %', rec; END IF;
  UPDATE public.message_alert_settings SET missed_call_since = T - interval '30 days';
  IF (SELECT q.missed_call_since FROM public.message_alerts_set_missed_calls(true) q) <> T - interval '30 days' THEN RAISE EXCEPTION 'FAIL G12: turning it on twice moved the start'; END IF;
  -- off production: only the listed people; the others stay undecided
  k := pg_temp.call(cc[19], p[37], T + interval '8 hours', '45 seconds', 'missed');
  k2 := pg_temp.call(cc[20], p[39], T + interval '8 hours', '45 seconds', 'missed');
  PERFORM * FROM public.message_alert_claim_missed_calls(T + interval '8 hours 6 minutes', ARRAY['p1946t-' || p[38] || '@example.invalid']);
  IF pg_temp.why(k) IS DISTINCT FROM 'mailed' OR pg_temp.why(k2) IS NOT NULL THEN RAISE EXCEPTION 'FAIL G13: % %', pg_temp.why(k), pg_temp.why(k2); END IF;

  -- it rang at 8, and the sweep that ends calls came back at 10: too old to mail, and a visit in between counts
  k := pg_temp.call(cc[19], p[37], T + interval '10 hours', '2 hours', 'missed');
  PERFORM * FROM public.message_alert_claim_missed_calls(T + interval '10 hours 6 minutes', ARRAY['p1946t-' || p[38] || '@example.invalid']);
  IF pg_temp.why(k) IS DISTINCT FROM 'older than an hour' THEN RAISE EXCEPTION 'FAIL G14: %', pg_temp.why(k); END IF;
  k := pg_temp.call(cc[18], p[35], T + interval '10 hours', '30 minutes', 'missed');
  INSERT INTO public.chat_member_state (conversation_id, profile_id, last_read_at) VALUES (cc[18], p[36], T + interval '9 hours 45 minutes')
    ON CONFLICT (conversation_id, profile_id) DO UPDATE SET last_read_at = EXCLUDED.last_read_at;
  PERFORM * FROM public.message_alert_claim_missed_calls(T + interval '10 hours 6 minutes', ARRAY['p1946t-' || p[36] || '@example.invalid']);
  IF pg_temp.why(k) IS DISTINCT FROM 'chat opened' THEN RAISE EXCEPTION 'FAIL G15: %', pg_temp.why(k); END IF;
  -- ══ H. One email, not two ═══════════════════════════════════════════════════════════════════
  -- p[1] writes and calls p[2]; b (another chat of p[2]) writes too. Everything is a day later, so no limit is in the way.
  T := T + interval '2 days';
  c_g := pg_temp.dm(b, p[2]);
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES (cc[1], p[1], 'shall we talk', T - interval '1 hour') RETURNING id INTO m1;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES (c_g, b, 'other chat', T - interval '1 hour') RETURNING id INTO m2;
  k := pg_temp.call(cc[1], p[1], T, '45 seconds', 'missed');
  SELECT q.email_id INTO e FROM public.message_alert_claim_missed_calls(T + interval '5 minutes', ARRAY['p1946t-' || p[2] || '@example.invalid']) q;
  -- H0: room for exactly one normal alert; the missed-call email just made must not use it up
  UPDATE public.message_alert_settings SET daily_ceiling = 1 + (SELECT count(*) FROM public.message_alert_emails em WHERE em.cadence NOT IN ('missed_call', 'call_request') AND em.status <> 'cancelled' AND em.created_at > T + interval '5 minutes' - interval '24 hours');
  SELECT q.email_id INTO e2 FROM public.message_alert_claim(p[2], T + interval '5 minutes') q;
  IF e2 IS NULL THEN RAISE EXCEPTION 'FAIL H0: missed-call emails used up the normal total'; END IF;
  UPDATE public.message_alert_settings SET daily_ceiling = 100000;
  IF (SELECT email_id FROM public.message_alert_items WHERE message_id = m1 AND profile_id = p[2]) IS DISTINCT FROM e
     OR (SELECT email_id FROM public.message_alert_items WHERE message_id = m2 AND profile_id = p[2]) IS DISTINCT FROM e2 THEN RAISE EXCEPTION 'FAIL H1: % %', e, e2; END IF;
  IF (SELECT count(*) FROM public.message_alert_email_items_live(e)) <> 1 THEN RAISE EXCEPTION 'FAIL H2: the message is not shown'; END IF;
  -- first contact: p[2] never wrote there, so the words are to be left out
  IF (SELECT recipient_wrote_here FROM public.message_alert_email_items_live(e)) THEN RAISE EXCEPTION 'FAIL H3: first contact'; END IF;
  -- a normal alert that is claimed but not handed over gives up its message of that chat
  T := T + interval '2 days';
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES (cc[2], p[3], 'hello', T - interval '1 hour') RETURNING id INTO m1;
  SELECT q.email_id INTO e2 FROM public.message_alert_claim(p[4], T) q;
  IF e2 IS NULL THEN RAISE EXCEPTION 'FAIL H4: control: no normal alert'; END IF;
  k := pg_temp.call(cc[2], p[3], T, '0', 'busy');
  SELECT q.email_id INTO e FROM public.message_alert_claim_missed_calls(T + interval '5 minutes', ARRAY['p1946t-' || p[4] || '@example.invalid']) q;
  IF (SELECT email_id FROM public.message_alert_items WHERE message_id = m1) IS DISTINCT FROM e OR public.message_alert_begin_send(e2, T + interval '5 minutes') THEN RAISE EXCEPTION 'FAIL H5: two emails for one chat'; END IF;
  IF NOT public.message_alert_begin_send(e, T + interval '5 minutes') THEN RAISE EXCEPTION 'FAIL H6: the missed-call email was refused'; END IF;
  -- refused by the provider three times: failed, and the message is free again
  IF public.message_alert_finish(e, 'rejected', NULL, 'x', T + interval '5 minutes') <> 'retry' OR NOT public.message_alert_begin_send(e, T + interval '10 minutes')
     OR public.message_alert_finish(e, 'rejected', NULL, 'x', T + interval '10 minutes') <> 'retry' OR NOT public.message_alert_begin_send(e, T + interval '20 minutes')
     OR public.message_alert_finish(e, 'rejected', NULL, 'x', T + interval '20 minutes') <> 'failed' THEN RAISE EXCEPTION 'FAIL H7: the retries'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public._message_alert_candidates('email', T + interval '1 hour', p[4]) q WHERE q.message_id = m1) THEN RAISE EXCEPTION 'FAIL H8: the message was lost'; END IF;
  -- opened between the claim and the hand-over: cancelled
  k := pg_temp.call(cc[3], p[5], T, '45 seconds', 'missed');
  SELECT q.email_id INTO e FROM public.message_alert_claim_missed_calls(T + interval '5 minutes', ARRAY['p1946t-' || p[6] || '@example.invalid']) q;
  INSERT INTO public.chat_member_state (conversation_id, profile_id, last_read_at) VALUES (cc[3], p[6], T + interval '5 minutes');
  IF e IS NULL OR public.message_alert_begin_send(e, T + interval '6 minutes') THEN RAISE EXCEPTION 'FAIL H9: sent though the chat was opened'; END IF;
  IF (SELECT status FROM public.message_alert_emails WHERE id = e) <> 'cancelled' THEN RAISE EXCEPTION 'FAIL H9b: not cancelled'; END IF;
  -- held up for over an hour: never sent; its own switch turned off: never sent
  k := pg_temp.call(cc[7], p[13], T, '45 seconds', 'missed');
  SELECT q.email_id INTO e FROM public.message_alert_claim_missed_calls(T + interval '5 minutes', ARRAY['p1946t-' || p[14] || '@example.invalid']) q;
  IF e IS NULL OR public.message_alert_begin_send(e, T + interval '61 minutes') THEN RAISE EXCEPTION 'FAIL H10: sent after an hour'; END IF;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES (cc[9], p[17], 'are you there', T - interval '1 hour') RETURNING id INTO m1;
  k := pg_temp.call(cc[9], p[17], T, '45 seconds', 'missed');
  SELECT q.email_id INTO e FROM public.message_alert_claim_missed_calls(T + interval '5 minutes', ARRAY['p1946t-' || p[18] || '@example.invalid']) q;
  UPDATE public.message_alert_settings SET missed_call_enabled = false;
  IF e IS NULL OR public.message_alert_begin_send(e, T + interval '6 minutes') THEN RAISE EXCEPTION 'FAIL H11: sent with its switch off'; END IF;
  IF (SELECT status FROM public.message_alert_emails WHERE id = e) <> 'cancelled'
     OR NOT EXISTS (SELECT 1 FROM public._message_alert_candidates('email', T + interval '1 hour', p[18]) q WHERE q.message_id = m1) THEN RAISE EXCEPTION 'FAIL H11b: a cancelled email kept its message'; END IF;
  -- told that message emails have stopped: the call is mailed, the message is not
  UPDATE public.message_alert_settings SET missed_call_enabled = true;
  INSERT INTO public.message_alert_state (profile_id, paused_at) VALUES (p[20], T - interval '3 days') ON CONFLICT (profile_id) DO UPDATE SET paused_at = EXCLUDED.paused_at;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES (cc[10], p[19], 'one more thing', T - interval '1 hour') RETURNING id INTO m1;
  IF NOT EXISTS (SELECT 1 FROM public._message_alert_candidates('email', T, p[20]) q WHERE q.message_id = m1) THEN RAISE EXCEPTION 'FAIL H11c: control: no message waits'; END IF;
  k := pg_temp.call(cc[10], p[19], T, '45 seconds', 'missed');
  SELECT * INTO rec FROM public.message_alert_claim_missed_calls(T + interval '5 minutes', ARRAY['p1946t-' || p[20] || '@example.invalid']) q;
  IF rec.email_id IS NULL OR rec.item_count <> 0 THEN RAISE EXCEPTION 'FAIL H11d: %', rec; END IF;
  -- the notice itself is still waiting to go out: its message moves over as for anybody else
  INSERT INTO public.message_alert_state (profile_id, paused_at) VALUES (p[22], T) ON CONFLICT (profile_id) DO UPDATE SET paused_at = EXCLUDED.paused_at;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES (cc[11], p[21], 'and one here', T - interval '1 hour') RETURNING id INTO m1;
  INSERT INTO public.message_alert_emails (profile_id, cadence, created_at, is_paused_notice) VALUES (p[22], 'normal', T, true) RETURNING id INTO e2;
  INSERT INTO public.message_alert_items (profile_id, message_id, email_id, conversation_id, trigger) SELECT q.profile_id, q.message_id, e2, q.conversation_id, q.trigger FROM public._message_alert_candidates('email', T, p[22]) q WHERE q.message_id = m1;
  k := pg_temp.call(cc[11], p[21], T, '45 seconds', 'missed');
  SELECT * INTO rec FROM public.message_alert_claim_missed_calls(T + interval '5 minutes', ARRAY['p1946t-' || p[22] || '@example.invalid']) q;
  IF (SELECT email_id FROM public.message_alert_items WHERE message_id = m1) IS DISTINCT FROM rec.email_id OR rec.email_id IS NULL THEN RAISE EXCEPTION 'FAIL H11e: %', rec; END IF;
  -- only missed-call emails on: no message goes along, and they still go out
  UPDATE public.message_alert_settings SET missed_call_enabled = true, enabled = false;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES (cc[20], p[39], 'hi', T) RETURNING id INTO m1;
  k := pg_temp.call(cc[20], p[39], T, '45 seconds', 'missed');
  SELECT * INTO rec FROM public.message_alert_claim_missed_calls(T + interval '5 minutes', ARRAY['p1946t-' || p[40] || '@example.invalid']) q;
  IF rec.item_count <> 0 OR NOT public.message_alert_begin_send(rec.email_id, T + interval '5 minutes') THEN RAISE EXCEPTION 'FAIL H12: %', rec; END IF;

  -- ══ I. The email to the person who was asked. p[2n-1] asks p[2n] ════════════════════════════
  UPDATE public.message_alert_settings SET enabled = true, missed_call_enabled = true, missed_call_since = T - interval '30 days';
  T := T + interval '2 days';
  m1 := pg_temp.ask(cc[1], p[1], T);
  -- what somebody set stands in the way (set up in F and H)
  FOR i IN 1..5 LOOP
    k := pg_temp.ask(cc[(ARRAY[13, 14, 15, 16, 10])[i]], p[2 * (ARRAY[13, 14, 15, 16, 10])[i] - 1], T);
    v_txt := (ARRAY['muted', 'archived', 'blocked', 'message emails off', 'paused'])[i];
    IF public._message_alert_request_refusal(k) IS DISTINCT FROM v_txt THEN RAISE EXCEPTION 'FAIL I1: expected %, got %', v_txt, public._message_alert_request_refusal(k); END IF;
  END LOOP;
  -- they called, they wrote back, they opened the chat, it was deleted
  k := pg_temp.ask(cc[9], p[17], T); PERFORM pg_temp.call(cc[9], p[18], T + interval '2 minutes', '45 seconds', 'missed');
  IF public._message_alert_request_refusal(k) IS DISTINCT FROM 'called since' THEN RAISE EXCEPTION 'FAIL I2a: %', public._message_alert_request_refusal(k); END IF;
  k := pg_temp.ask(cc[5], p[9], T); INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES (cc[5], p[10], 'later', T + interval '1 minute');
  IF public._message_alert_request_refusal(k) IS DISTINCT FROM 'wrote back' THEN RAISE EXCEPTION 'FAIL I2b: %', public._message_alert_request_refusal(k); END IF;
  k := pg_temp.ask(cc[8], p[15], T); UPDATE public.chat_member_state SET last_read_at = T WHERE conversation_id = cc[8] AND profile_id = p[16];
  IF public._message_alert_request_refusal(k) IS DISTINCT FROM 'chat opened' THEN RAISE EXCEPTION 'FAIL I2c: %', public._message_alert_request_refusal(k); END IF;
  k := pg_temp.ask(cc[12], p[23], T); UPDATE public.chat_messages SET deleted_at = T, body = NULL WHERE id = k;
  IF public._message_alert_request_refusal(k) IS DISTINCT FROM 'not a request any more' THEN RAISE EXCEPTION 'FAIL I2d: %', public._message_alert_request_refusal(k); END IF;

  SELECT count(*) INTO n FROM public.message_alert_claim_requests(T + interval '5 minutes', ARRAY['nobody@example.invalid']);
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL I3b: a person who is not listed'; END IF;
  SELECT count(*) INTO n FROM public.message_alert_claim_requests(T + interval '4 seconds');
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL I3: taken before somebody in the chat could read it'; END IF;
  SELECT count(*) INTO n FROM public.message_alert_claim_requests(T + interval '5 seconds');
  IF n <> 1 THEN RAISE EXCEPTION 'FAIL I4: % emails for one good request', n; END IF;
  SELECT count(*) INTO n FROM public.message_alert_claim_requests(T + interval '6 minutes');
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL I5: a second pass claimed again'; END IF;
  SELECT id INTO e FROM public.message_alert_emails WHERE request_id = m1;
  SELECT * INTO rec FROM public.message_alert_email_envelope(e);
  IF rec.profile_id IS DISTINCT FROM p[2] OR rec.cadence <> 'call_request' OR (SELECT message_id FROM public.message_alert_request_live(e)) IS DISTINCT FROM m1
     OR NOT EXISTS (SELECT 1 FROM public.message_alert_email_items_live(e) q WHERE q.message_id = m1) THEN RAISE EXCEPTION 'FAIL I6: %', rec; END IF;
  -- no normal alert for it, and the asker reads "sent" only once it was
  IF EXISTS (SELECT 1 FROM public._message_alert_candidates('email', T + interval '1 hour', p[2]) q WHERE q.message_id = m1) THEN RAISE EXCEPTION 'FAIL I7: mailed twice'; END IF;
  PERFORM pg_temp.act(p[1]);
  IF NOT public.message_alert_begin_send(e, T + interval '5 minutes') THEN RAISE EXCEPTION 'FAIL I8: not handed over'; END IF;
  IF (public.chat_call_request_state(cc[1])) ->> 'emailed' <> 'false' THEN RAISE EXCEPTION 'FAIL I8b: called sent too early'; END IF;
  PERFORM public.message_alert_finish(e, 'sent', 'mg', NULL, T + interval '6 minutes');
  IF (public.chat_call_request_state(cc[1])) ->> 'emailed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'FAIL I9: the asker is not told'; END IF;
  PERFORM pg_temp.act(p[25]);
  v := public.chat_call_request_state(cc[13]);
  IF v ->> 'emailed' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'FAIL I10: %', v; END IF;

  -- opened between the claim and the hand-over: cancelled, not made again, and free for the normal alert
  m1 := pg_temp.ask(cc[2], p[3], T);
  SELECT q.email_id INTO e FROM public.message_alert_claim_requests(T + interval '5 minutes', ARRAY['p1946t-' || p[4] || '@example.invalid']) q;
  INSERT INTO public.chat_member_state (conversation_id, profile_id, last_read_at) VALUES (cc[2], p[4], T) ON CONFLICT (conversation_id, profile_id) DO UPDATE SET last_read_at = T;
  IF e IS NULL OR public.message_alert_begin_send(e, T + interval '6 minutes') THEN RAISE EXCEPTION 'FAIL I11: % sent though the chat was opened', e; END IF;
  IF (SELECT status FROM public.message_alert_emails WHERE id = e) <> 'cancelled' THEN RAISE EXCEPTION 'FAIL I11b: not cancelled'; END IF;
  UPDATE public.chat_member_state SET last_read_at = NULL WHERE conversation_id = cc[2] AND profile_id = p[4];
  SELECT count(*) INTO n FROM public.message_alert_claim_requests(T + interval '10 minutes', ARRAY['p1946t-' || p[4] || '@example.invalid']);
  IF n <> 0 OR NOT EXISTS (SELECT 1 FROM public._message_alert_candidates('email', T + interval '1 hour', p[4]) q WHERE q.message_id = m1) THEN RAISE EXCEPTION 'FAIL I12: made twice, or lost'; END IF;
  -- already in a normal alert: no email of its own
  m1 := pg_temp.ask(cc[17], p[33], T - interval '1 hour');
  SELECT q.email_id INTO e2 FROM public.message_alert_claim(p[34], T) q;
  IF (SELECT email_id FROM public.message_alert_items WHERE message_id = m1) IS DISTINCT FROM e2 OR e2 IS NULL THEN RAISE EXCEPTION 'FAIL I13: control'; END IF;
  SELECT count(*) INTO n FROM public.message_alert_claim_requests(T, ARRAY['p1946t-' || p[34] || '@example.invalid']);
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL I13: a normal alert has it already'; END IF;
  -- a normal alert is not reported to the asker
  IF NOT public.message_alert_begin_send(e2, T) THEN RAISE EXCEPTION 'FAIL I13b: control'; END IF;
  PERFORM public.message_alert_finish(e2, 'sent', 'mg', NULL, T);
  PERFORM pg_temp.act(p[33]);
  IF (public.chat_call_request_state(cc[17])) ->> 'emailed' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'FAIL I13c: a normal alert was reported'; END IF;
  -- a missed call before it is handed over takes the request along: one email
  m1 := pg_temp.ask(cc[18], p[35], T);
  SELECT q.email_id INTO e FROM public.message_alert_claim_requests(T + interval '5 minutes', ARRAY['p1946t-' || p[36] || '@example.invalid']) q;
  k := pg_temp.call(cc[18], p[35], T + interval '1 minute', '45 seconds', 'missed');
  SELECT q.email_id INTO e2 FROM public.message_alert_claim_missed_calls(T + interval '6 minutes', ARRAY['p1946t-' || p[36] || '@example.invalid']) q;
  IF e IS NULL OR e2 IS NULL OR (SELECT email_id FROM public.message_alert_items WHERE message_id = m1) IS DISTINCT FROM e2 THEN RAISE EXCEPTION 'FAIL I14: % %', e, e2; END IF;
  -- one daily total with missed calls; over it the request waits, and goes out when there is room
  m1 := pg_temp.ask(cc[19], p[37], T);
  UPDATE public.message_alert_settings SET missed_call_daily_ceiling = (SELECT count(*) FROM public.message_alert_emails em WHERE em.cadence IN ('missed_call', 'call_request') AND em.status <> 'cancelled' AND em.created_at > T + interval '5 minutes' - interval '24 hours');
  SELECT count(*) INTO n FROM public.message_alert_claim_requests(T + interval '5 minutes', ARRAY['p1946t-' || p[38] || '@example.invalid']);
  UPDATE public.message_alert_settings SET missed_call_daily_ceiling = 100000, missed_call_enabled = false;
  SELECT n + count(*) INTO n FROM public.message_alert_claim_requests(T + interval '5 minutes', ARRAY['p1946t-' || p[38] || '@example.invalid']);
  UPDATE public.message_alert_settings SET missed_call_enabled = true, missed_call_since = T + interval '1 second';
  SELECT n + count(*) INTO n FROM public.message_alert_claim_requests(T + interval '5 minutes', ARRAY['p1946t-' || p[38] || '@example.invalid']);
  UPDATE public.message_alert_settings SET missed_call_since = T - interval '30 days';
  SELECT n + count(*) INTO n FROM public.message_alert_claim_requests(T + interval '2 hours', ARRAY['p1946t-' || p[38] || '@example.invalid']);
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL I15: total, switch, start or age'; END IF;
  SELECT q.email_id INTO e FROM public.message_alert_claim_requests(T + interval '119 minutes', ARRAY['p1946t-' || p[38] || '@example.invalid']) q;
  IF e IS NULL THEN RAISE EXCEPTION 'FAIL I16: it did not wait'; END IF;
  UPDATE public.message_alert_settings SET missed_call_enabled = false;
  IF public.message_alert_begin_send(e, T + interval '119 minutes') THEN RAISE EXCEPTION 'FAIL I17: sent with the switch off'; END IF;
  UPDATE public.message_alert_settings SET missed_call_enabled = true;

  -- the chat's other unread message goes along and is not mailed again; three refusals free both for the normal alert
  c_g := pg_temp.dm(p[1], p[4]);
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES (c_g, p[1], 'are you around', T - interval '1 hour') RETURNING id INTO m2;
  m1 := pg_temp.ask(c_g, p[1], T);
  SELECT * INTO rec FROM public.message_alert_claim_requests(T + interval '5 minutes', ARRAY['p1946t-' || p[4] || '@example.invalid']) q;
  e := rec.email_id;
  IF rec.item_count IS DISTINCT FROM 2 OR (SELECT count(*) FROM public.message_alert_items WHERE email_id = e AND message_id IN (m1, m2)) <> 2
     OR EXISTS (SELECT 1 FROM public._message_alert_candidates('email', T + interval '1 hour', p[4]) q WHERE q.conversation_id = c_g) THEN RAISE EXCEPTION 'FAIL I18: %', rec; END IF;
  FOR i IN 1..3 LOOP
    IF NOT public.message_alert_begin_send(e, T + i * interval '30 minutes') THEN RAISE EXCEPTION 'FAIL I19: attempt %', i; END IF;
    v_txt := public.message_alert_finish(e, 'rejected', NULL, 'x', T + i * interval '30 minutes');
  END LOOP;
  IF v_txt <> 'failed' OR (SELECT count(*) FROM public._message_alert_candidates('email', T + interval '110 minutes', p[4]) q WHERE q.message_id IN (m1, m2)) <> 2
     OR EXISTS (SELECT 1 FROM public.message_alert_claim_requests(T + interval '110 minutes', ARRAY['p1946t-' || p[4] || '@example.invalid'])) THEN RAISE EXCEPTION 'FAIL I20: %', v_txt; END IF;

  -- asked, then rang two minutes later: the request waits for the call, whose email takes it along
  c_g := pg_temp.dm(p[3], p[6]);
  m1 := pg_temp.ask(c_g, p[3], T);
  k := pg_temp.call(c_g, p[3], T + interval '2 minutes 45 seconds', '45 seconds', 'missed');
  UPDATE public.chat_calls SET ended_at = NULL, end_reason = NULL WHERE id = k;
  SELECT count(*) INTO n FROM public.message_alert_claim_requests(T + interval '5 minutes', ARRAY['p1946t-' || p[6] || '@example.invalid']);
  UPDATE public.chat_calls SET ended_at = T + interval '2 minutes 45 seconds', end_reason = 'missed' WHERE id = k;
  -- also when the call is over 5 minutes old and still undecided
  SELECT n + count(*) INTO n FROM public.message_alert_claim_requests(T + interval '6 minutes', ARRAY['p1946t-' || p[6] || '@example.invalid']);
  SELECT n + count(*) INTO n FROM public.message_alert_claim_requests(T + interval '8 minutes', ARRAY['p1946t-' || p[6] || '@example.invalid']);
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL I21: it did not wait for the call'; END IF;
  SELECT q.email_id INTO e FROM public.message_alert_claim_missed_calls(T + interval '8 minutes', ARRAY['p1946t-' || p[6] || '@example.invalid']) q;
  IF e IS NULL OR (SELECT email_id FROM public.message_alert_items WHERE message_id = m1) IS DISTINCT FROM e THEN RAISE EXCEPTION 'FAIL I22: the call left the request behind'; END IF;
  IF NOT public.message_alert_begin_send(e, T + interval '8 minutes') THEN RAISE EXCEPTION 'FAIL I22b: control'; END IF;
  PERFORM public.message_alert_finish(e, 'sent', 'mg', NULL, T + interval '8 minutes');
  PERFORM pg_temp.act(p[3]);
  IF (public.chat_call_request_state(c_g)) ->> 'emailed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'FAIL I22c: the asker is not told'; END IF;
  -- the same email 2 hours or more after the request says nothing
  UPDATE public.message_alert_emails SET created_at = T + interval '2 hours' WHERE id = e;
  IF (public.chat_call_request_state(c_g)) ->> 'emailed' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'FAIL I33: a later missed call shows'; END IF;
  UPDATE public.message_alert_emails SET created_at = T + interval '8 minutes' WHERE id = e;
  -- a call dropped without an email (cancelled at once) lets the request go out on its own
  c_g := pg_temp.dm(p[3], p[8]);
  m1 := pg_temp.ask(c_g, p[3], T);
  k := pg_temp.call(c_g, p[3], T + interval '2 minutes', '3 seconds', 'cancelled');
  PERFORM * FROM public.message_alert_claim_missed_calls(T + interval '8 minutes', ARRAY['p1946t-' || p[8] || '@example.invalid']);
  SELECT count(*) INTO n FROM public.message_alert_claim_requests(T + interval '8 minutes', ARRAY['p1946t-' || p[8] || '@example.invalid']);
  IF n <> 1 THEN RAISE EXCEPTION 'FAIL I23: the request was lost with the call'; END IF;
  -- nobody answered, then asked: not while it still rings, then one email about the request and none about the call
  c_g := pg_temp.dm(p[41], p[44]);
  k := pg_temp.call(c_g, p[41], T, '45 seconds', 'missed');
  UPDATE public.chat_calls SET ended_at = NULL, end_reason = NULL WHERE id = k;
  m1 := pg_temp.ask(c_g, p[41], T + interval '1 minute');
  SELECT count(*) INTO n FROM public.message_alert_claim_requests(T + interval '70 seconds', ARRAY['p1946t-' || p[44] || '@example.invalid']);
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL I34: mailed while it still rings'; END IF;
  UPDATE public.chat_calls SET ended_at = T, end_reason = 'missed' WHERE id = k;
  SELECT q.email_id INTO e FROM public.message_alert_claim_requests(T + interval '70 seconds', ARRAY['p1946t-' || p[44] || '@example.invalid']) q;
  IF NOT public.message_alert_begin_send(e, T + interval '70 seconds') THEN RAISE EXCEPTION 'FAIL I35: not handed over'; END IF;
  SELECT count(*) INTO n FROM public.message_alert_claim_missed_calls(T + interval '6 minutes', ARRAY['p1946t-' || p[44] || '@example.invalid']);
  IF e IS NULL OR n <> 0 OR pg_temp.why(k) IS DISTINCT FROM 'asked since' THEN RAISE EXCEPTION 'FAIL I35: % % %', e, n, pg_temp.why(k); END IF;
  -- the same, but the request's email is not handed over yet: the call's email has both, and the other one is not sent
  c_g := pg_temp.dm(p[42], p[43]);
  k := pg_temp.call(c_g, p[42], T, '45 seconds', 'missed');
  m1 := pg_temp.ask(c_g, p[42], T + interval '1 minute');
  SELECT q.email_id INTO e FROM public.message_alert_claim_requests(T + interval '70 seconds', ARRAY['p1946t-' || p[43] || '@example.invalid']) q;
  SELECT q.email_id INTO e2 FROM public.message_alert_claim_missed_calls(T + interval '6 minutes', ARRAY['p1946t-' || p[43] || '@example.invalid']) q;
  IF e IS NULL OR e2 IS NULL OR (SELECT email_id FROM public.message_alert_items WHERE message_id = m1) IS DISTINCT FROM e2
     OR EXISTS (SELECT 1 FROM public.message_alert_email_items_live(e)) THEN RAISE EXCEPTION 'FAIL I36: % %', e, e2; END IF;
  -- told about a missed call, then asked: an hour's wait
  c_g := pg_temp.dm(p[5], p[8]);
  k := pg_temp.call(c_g, p[5], T, '45 seconds', 'missed');
  PERFORM * FROM public.message_alert_claim_missed_calls(T + interval '5 minutes', ARRAY['p1946t-' || p[8] || '@example.invalid']);
  IF pg_temp.why(k) IS DISTINCT FROM 'mailed' THEN RAISE EXCEPTION 'FAIL I24: control: %', pg_temp.why(k); END IF;
  m1 := pg_temp.ask(c_g, p[5], T + interval '6 minutes');
  SELECT count(*) INTO n FROM public.message_alert_claim_requests(T + interval '64 minutes', ARRAY['p1946t-' || p[8] || '@example.invalid']);
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL I24: no wait after a missed-call email'; END IF;
  SELECT count(*) INTO n FROM public.message_alert_claim_requests(T + interval '66 minutes', ARRAY['p1946t-' || p[8] || '@example.invalid']);
  IF n <> 1 THEN RAISE EXCEPTION 'FAIL I25: it never went out'; END IF;

  -- the notice that alerts stop is made in the same pass: the request still goes out. A pause from before stops it, unless its
  -- notice has not gone out
  c_g := pg_temp.dm(p[7], p[12]);
  m1 := pg_temp.ask(c_g, p[7], T);
  SELECT q.email_id INTO e FROM public.message_alert_claim_requests(T + interval '5 minutes', ARRAY['p1946t-' || p[12] || '@example.invalid']) q;
  INSERT INTO public.message_alert_emails (profile_id, cadence, created_at, is_paused_notice) VALUES (p[12], 'normal', T + interval '5 minutes', true) RETURNING id INTO e2;
  INSERT INTO public.message_alert_state (profile_id, paused_at) VALUES (p[12], T + interval '5 minutes') ON CONFLICT (profile_id) DO UPDATE SET paused_at = EXCLUDED.paused_at;
  UPDATE public.message_alert_emails SET status = 'sent' WHERE id = e2;
  IF NOT public.message_alert_begin_send(e, T + interval '6 minutes') THEN RAISE EXCEPTION 'FAIL I26: mailed by nobody'; END IF;
  m1 := pg_temp.ask(pg_temp.dm(p[9], p[12]), p[9], T + interval '10 minutes');
  IF public._message_alert_request_refusal(m1) IS DISTINCT FROM 'paused' THEN RAISE EXCEPTION 'FAIL I27: %', public._message_alert_request_refusal(m1); END IF;
  UPDATE public.message_alert_emails SET status = 'retry' WHERE id = e2;
  IF public._message_alert_request_refusal(m1) IS NOT NULL THEN RAISE EXCEPTION 'FAIL I28: %', public._message_alert_request_refusal(m1); END IF;

  -- normal alerts off: a missed call still takes the request along, whether or not its own email is made already; other messages stay
  UPDATE public.message_alert_settings SET enabled = false;
  FOR i IN 1..2 LOOP
    c_g := pg_temp.dm(p[9], p[2 * i + 4]);
    INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES (c_g, p[9], 'are you around', T - interval '1 hour') RETURNING id INTO m2;
    m1 := pg_temp.ask(c_g, p[9], T);
    IF i = 1 AND NOT EXISTS (SELECT 1 FROM public.message_alert_claim_requests(T + interval '5 minutes', ARRAY['p1946t-' || p[6] || '@example.invalid'])) THEN RAISE EXCEPTION 'FAIL I29: control'; END IF;
    k := pg_temp.call(c_g, p[9], T + interval '1 minute', '45 seconds', 'missed');
    SELECT * INTO rec FROM public.message_alert_claim_missed_calls(T + interval '6 minutes', ARRAY['p1946t-' || p[2 * i + 4] || '@example.invalid']) q;
    IF rec.item_count IS DISTINCT FROM 1 OR (SELECT email_id FROM public.message_alert_items WHERE message_id = m1) IS DISTINCT FROM rec.email_id
       OR EXISTS (SELECT 1 FROM public.message_alert_items WHERE message_id = m2) THEN RAISE EXCEPTION 'FAIL I30 (%): %', i, rec; END IF;
  END LOOP;
  -- ══ J. The sign-in link in the request's email ══════════════════════════════════════════════
  c_g := pg_temp.dm(p[45], p[46]);
  m1 := pg_temp.ask(c_g, p[45], now());
  INSERT INTO public.message_alert_emails (profile_id, cadence, status, request_id) VALUES (p[46], 'call_request', 'sending', m1) RETURNING id INTO e;
  -- filed only for a request email that is being sent; the person comes from that email
  INSERT INTO public.message_alert_emails (profile_id, cadence, status) VALUES (p[46], 'normal', 'sending') RETURNING id INTO e2;
  IF public.chat_call_request_link_add(e2, repeat('a', 64), 'p1946t-' || p[46] || '@example.invalid') THEN RAISE EXCEPTION 'FAIL J1: a link for another kind of email'; END IF;
  UPDATE public.message_alert_emails SET status = 'sent' WHERE id = e;
  IF public.chat_call_request_link_add(e, repeat('a', 64), 'p1946t-' || p[46] || '@example.invalid') THEN RAISE EXCEPTION 'FAIL J2: a link for an email that is not being sent'; END IF;
  UPDATE public.message_alert_emails SET status = 'sending' WHERE id = e;
  UPDATE public.profiles SET is_admin = false WHERE is_admin; -- there can be only one; rolled back with the rest
  UPDATE public.profiles SET is_admin = true WHERE id = p[46];
  IF public.chat_call_request_link_add(e, repeat('a', 64), 'p1946t-' || p[46] || '@example.invalid') THEN RAISE EXCEPTION 'FAIL J3c: a link for an admin'; END IF;
  UPDATE public.profiles SET is_admin = false WHERE id = p[46];
  IF NOT public.chat_call_request_link_add(e, repeat('a', 64), 'p1946t-' || p[46] || '@example.invalid') THEN RAISE EXCEPTION 'FAIL J3: not filed'; END IF;
  IF public.chat_call_request_link_add(e, repeat('c', 64), 'before-p1946t-' || p[46] || '@example.invalid') THEN RAISE EXCEPTION 'FAIL J3b: a link for an email that goes to an older address'; END IF;
  -- sent again: the newer link replaces the older one
  IF NOT public.chat_call_request_link_add(e, repeat('b', 64), 'p1946t-' || p[46] || '@example.invalid') THEN RAISE EXCEPTION 'FAIL J4: a second try'; END IF;
  IF EXISTS (SELECT 1 FROM public.chat_call_request_link_read(repeat('a', 64))) THEN RAISE EXCEPTION 'FAIL J5: the older link still works'; END IF;
  UPDATE public.profiles SET avatar_url = 'https://pictures.invalid/a.png', avatar_color = '#10B981' WHERE id = p[45];
  SELECT * INTO rec FROM public.chat_call_request_link_read(repeat('b', 64));
  IF rec.state <> 'ok' OR rec.conversation_id <> c_g OR rec.profile_id <> p[46] OR rec.asker_name IS DISTINCT FROM (SELECT name FROM public.profiles WHERE id = p[45])
     OR rec.asker_avatar_url IS DISTINCT FROM 'https://pictures.invalid/a.png' OR rec.asker_avatar_color IS DISTINCT FROM '#10B981' THEN RAISE EXCEPTION 'FAIL J6: %', rec; END IF;
  IF (SELECT expires_at - created_at FROM public.chat_call_request_links WHERE email_id = e) <> interval '7 days' THEN RAISE EXCEPTION 'FAIL J7: not 7 days'; END IF;
  -- no client role reaches it
  FOREACH v_txt IN ARRAY ARRAY['SELECT public.chat_call_request_link_spend(repeat(''b'', 64))', 'SELECT * FROM public.chat_call_request_link_read(repeat(''b'', 64))',
                               'SELECT * FROM public.chat_call_request_links', format('SELECT public.chat_call_request_link_add(%L, repeat(''c'', 64), ''x'')', e)] LOOP
    IF pg_temp.try(p[46], v_txt) NOT LIKE 'permission denied%' THEN RAISE EXCEPTION 'FAIL J8: % gave %', v_txt, pg_temp.try(p[46], v_txt); END IF;
  END LOOP;
  -- each reason it stops working: neither read as ok nor spent, and working again once the reason is gone
  FOR rec IN SELECT * FROM (VALUES
      ('gone', format('UPDATE public.chat_messages SET deleted_at = now(), body = NULL WHERE id = %L', m1), format('UPDATE public.chat_messages SET deleted_at = NULL, body = ''Can you call me?'' WHERE id = %L', m1)),
      ('gone', format('UPDATE public.chat_messages SET call_request = false WHERE id = %L', m1), format('UPDATE public.chat_messages SET call_request = true WHERE id = %L', m1)),
      ('gone', format('INSERT INTO public.chat_blocks (blocker_id, blocked_id) VALUES (%L, %L)', p[45], p[46]), format('DELETE FROM public.chat_blocks WHERE blocker_id = %L', p[45])),
      ('gone', format('INSERT INTO public.chat_blocks (blocker_id, blocked_id) VALUES (%L, %L)', p[46], p[45]), format('DELETE FROM public.chat_blocks WHERE blocker_id = %L', p[46])),
      ('restricted', format('UPDATE public.profiles SET is_admin = true WHERE id = %L', p[46]), format('UPDATE public.profiles SET is_admin = false WHERE id = %L', p[46])),
      ('restricted', format('UPDATE auth.users SET email = ''moved-'' || email WHERE id = %L', p[46]), format('UPDATE auth.users SET email = substr(email, 7) WHERE id = %L', p[46])),
      ('expired', format('UPDATE public.chat_call_request_links SET expires_at = now() WHERE email_id = %L', e), format('UPDATE public.chat_call_request_links SET expires_at = now() + interval ''7 days'' WHERE email_id = %L', e))
    ) q(want, doit, undo) LOOP
    PERFORM pg_temp.act(NULL);
    EXECUTE rec.doit;
    SELECT state INTO v_txt FROM public.chat_call_request_link_read(repeat('b', 64));
    IF v_txt IS DISTINCT FROM rec.want THEN RAISE EXCEPTION 'FAIL J9: % after %', v_txt, rec.doit; END IF;
    IF public.chat_call_request_link_spend(repeat('b', 64)) IS NOT NULL THEN RAISE EXCEPTION 'FAIL J10: signed in after %', rec.doit; END IF;
    EXECUTE rec.undo;
    SELECT state INTO v_txt FROM public.chat_call_request_link_read(repeat('b', 64));
    IF v_txt <> 'ok' THEN RAISE EXCEPTION 'FAIL J11: % after %', v_txt, rec.undo; END IF;
  END LOOP;
  -- once, and then no newer link takes its place
  IF public.chat_call_request_link_spend(repeat('b', 64)) IS DISTINCT FROM p[46] THEN RAISE EXCEPTION 'FAIL J12: not signed in'; END IF;
  IF public.chat_call_request_link_spend(repeat('b', 64)) IS NOT NULL THEN RAISE EXCEPTION 'FAIL J13: used twice'; END IF;
  SELECT state INTO v_txt FROM public.chat_call_request_link_read(repeat('b', 64));
  IF v_txt <> 'used' THEN RAISE EXCEPTION 'FAIL J14: %', v_txt; END IF;
  IF public.chat_call_request_link_add(e, repeat('d', 64), 'p1946t-' || p[46] || '@example.invalid') THEN RAISE EXCEPTION 'FAIL J15: a used link was replaced'; END IF;
  -- the message really gone takes its link with it
  DELETE FROM public.chat_messages WHERE id = m1;
  IF EXISTS (SELECT 1 FROM public.chat_call_request_links WHERE token_hash = repeat('b', 64)) THEN RAISE EXCEPTION 'FAIL J16: the link outlived its request'; END IF;
END;
$t$;

SELECT 'P1946 ALL PASS' AS result;

ROLLBACK;
