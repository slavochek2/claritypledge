-- P1930: behaviour test for phones that take messages. Runs in ONE transaction and ROLLS BACK. TEST DB only.
--   scripts/test-p1930-app-message-notifications.sh [--with-migration]
-- The clock is injected; the fixtures live ~400 days ahead, so real messages cannot interfere.

BEGIN;

DO $t$
DECLARE
  T timestamptz := date_trunc('minute', now()) + interval '400 days';
  a uuid := gen_random_uuid();  -- Anna writes and calls
  b uuid := gen_random_uuid();  -- Bob: an app that takes both, an Android browser, a computer
  o uuid := gen_random_uuid();  -- Olga: only an old app version
  s uuid := gen_random_uuid();  -- Sam: only the app, calls turned off, and an Android browser
  e uuid := gen_random_uuid();  -- Eve: the app takes both, her sign-in ends
  ppl uuid[] := ARRAY[a, b, o, s, e]; u uuid; sid uuid; v jsonb; i jsonb; v_ok boolean; m_o uuid;
  c_b uuid; c_o uuid; c_s uuid; c_e uuid;
  k87 text := 'B' || repeat('A', 86); k22 text := repeat('A', 22);
  ep text := 'https://fcm.googleapis.com/fcm/send/p1930-';
BEGIN
  INSERT INTO auth.users (id, instance_id, aud, role, email, email_confirmed_at, created_at, updated_at)
  SELECT q, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p1930t-' || left(q::text, 8) || '@example.invalid', now(), now(), now() FROM unnest(ppl) q;
  INSERT INTO public.profiles (id, name, email, slug)
  SELECT q, 'P1930 ' || left(q::text, 4), 'p1930t-' || left(q::text, 8) || '@example.invalid', 'p1930t-' || left(q::text, 8) FROM unnest(ppl) q;

  -- ── 1. Registering, as the real caller ─────────────────────────────────────────────────────
  FOREACH u IN ARRAY ARRAY[b, o, s, e] LOOP
    sid := gen_random_uuid();
    INSERT INTO auth.sessions (id, user_id, created_at, updated_at) VALUES (sid, u, now(), now());
    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', u, 'role', 'authenticated', 'session_id', sid)::text, true);
    SET LOCAL ROLE authenticated;
    -- by name, as the page calls it; Olga's old app sends three arguments
    IF u = o THEN PERFORM public.register_push_token(p_token => 'p1930-phone-' || u, p_shell => 'capacitor', p_app_version => '1.0');
    ELSE PERFORM public.register_push_token(p_token => 'p1930-phone-' || u, p_shell => 'capacitor', p_app_version => '1.0', p_rings => u <> s, p_messages => true); END IF;
    IF u IN (b, s) THEN PERFORM public.register_web_push(ep || 'android-' || u, k87, k22, 'android'); END IF;
    IF u = b THEN PERFORM public.register_web_push(ep || 'desktop-' || u, k87, k22, 'desktop'); END IF;
    RESET ROLE;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM public.push_registrations WHERE user_id = o AND rings AND NOT messages) THEN RAISE EXCEPTION 'FAIL 1a: the old call changed meaning'; END IF;
  v_ok := false;
  BEGIN PERFORM public.register_push_token('p1930-phone-neither-xxxxx', 'capacitor', '1.0', false, false);
  EXCEPTION WHEN SQLSTATE '22023' THEN v_ok := true; END;
  IF NOT v_ok THEN RAISE EXCEPTION 'FAIL 1b: a phone that takes nothing was registered'; END IF;
  PERFORM set_config('request.jwt.claims', '', true);

  -- ── 2. Calls: only phones that ring, and a phone that does not ring hides no browser ───────
  IF cardinality(public._chat_call_push_tokens(b)) <> 1 OR cardinality(public._chat_call_push_tokens(o)) <> 1 THEN RAISE EXCEPTION 'FAIL 2a: a ringing phone is missing'; END IF;
  IF public._chat_call_push_tokens(s) <> '{}' THEN RAISE EXCEPTION 'FAIL 2b: a phone with calls off would be rung'; END IF;
  UPDATE public.message_alert_settings SET push_enabled = true, push_since = T - interval '50 minutes';
  IF jsonb_array_length(public._chat_call_push_browsers(s)) <> 1 THEN RAISE EXCEPTION 'FAIL 2c: call notice missing in the browser'; END IF;
  IF jsonb_array_length(public._chat_call_push_browsers(b)) <> 1 THEN RAISE EXCEPTION 'FAIL 2d: control: the app rings, so only the computer'; END IF;

  -- ── 3. Messages ────────────────────────────────────────────────────────────────────────────
  INSERT INTO public.chat_conversations (kind, dm_user_a, dm_user_b) VALUES ('dm', LEAST(a, b), GREATEST(a, b)) RETURNING id INTO c_b;
  INSERT INTO public.chat_conversations (kind, dm_user_a, dm_user_b) VALUES ('dm', LEAST(a, o), GREATEST(a, o)) RETURNING id INTO c_o;
  INSERT INTO public.chat_conversations (kind, dm_user_a, dm_user_b) VALUES ('dm', LEAST(a, s), GREATEST(a, s)) RETURNING id INTO c_s;
  INSERT INTO public.chat_conversations (kind, dm_user_a, dm_user_b) VALUES ('dm', LEAST(a, e), GREATEST(a, e)) RETURNING id INTO c_e;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at)
    SELECT c, a, 'hello', T - interval '1 minute' FROM unnest(ARRAY[c_b, c_s, c_e]) c;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES (c_o, a, 'hello', T - interval '1 minute') RETURNING id INTO m_o;
  UPDATE auth.sessions SET not_after = now() - interval '1 minute' WHERE user_id = e;

  UPDATE public.message_alert_settings SET push_enabled = false;
  IF public.message_push_claim(100, T) <> '[]'::jsonb THEN RAISE EXCEPTION 'FAIL 3a: sent while the switch is off'; END IF;
  UPDATE public.message_alert_settings SET push_enabled = true;
  v := public.message_push_claim(100, T);

  SELECT x INTO i FROM jsonb_array_elements(v) x WHERE x ->> 'conversation_id' = c_b::text;
  IF i -> 'phones' IS DISTINCT FROM jsonb_build_array('p1930-phone-' || b) OR i ->> 'for' IS DISTINCT FROM b::text THEN RAISE EXCEPTION 'FAIL 3b: Bob''s phone: %', i; END IF;
  IF jsonb_array_length(i -> 'web') <> 1 OR i -> 'web' -> 0 ->> 'endpoint' <> ep || 'desktop-' || b THEN RAISE EXCEPTION 'FAIL 3c: Bob''s browsers: %', i -> 'web'; END IF;
  SELECT x INTO i FROM jsonb_array_elements(v) x WHERE x ->> 'conversation_id' = c_s::text;
  IF i -> 'phones' IS DISTINCT FROM jsonb_build_array('p1930-phone-' || s) OR i -> 'web' <> '[]'::jsonb THEN RAISE EXCEPTION 'FAIL 3d: Sam: %', i; END IF;
  -- the old app: nothing sent, and the message is not marked as notified
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v) x WHERE x ->> 'conversation_id' = c_o::text)
     OR EXISTS (SELECT 1 FROM public.message_push_items WHERE message_id = m_o) THEN RAISE EXCEPTION 'FAIL 3e: the old app was sent a message'; END IF;
  -- the ended sign-in
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v) x WHERE x ->> 'conversation_id' = c_e::text) THEN RAISE EXCEPTION 'FAIL 3f: an ended session got a message'; END IF;
  IF public.message_push_claim(100, T) <> '[]'::jsonb THEN RAISE EXCEPTION 'FAIL 3g: sent twice'; END IF;

  -- ── 4. The Messages channel turned off: the Android browser takes over ─────────────────────
  UPDATE public.push_registrations SET messages = false WHERE user_id = b AND kind = 'fcm';
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES (c_b, a, 'again', T + interval '20 minutes');
  v := public.message_push_claim(100, T + interval '21 minutes');
  SELECT x INTO i FROM jsonb_array_elements(v) x WHERE x ->> 'conversation_id' = c_b::text;
  IF i -> 'phones' <> '[]'::jsonb OR jsonb_array_length(i -> 'web') <> 2 THEN RAISE EXCEPTION 'FAIL 4: %', i; END IF;

  -- the drop takes the named phones, never a browser with the same words, and no app user may call it
  PERFORM public.message_push_drop_phones(ARRAY['p1930-phone-' || o, ep || 'desktop-' || b]);
  IF EXISTS (SELECT 1 FROM public.push_registrations WHERE user_id = o) OR NOT EXISTS (SELECT 1 FROM public.push_registrations WHERE user_id = b AND platform = 'desktop')
     OR has_function_privilege('authenticated', 'public.message_push_drop_phones(text[])', 'EXECUTE') THEN RAISE EXCEPTION 'FAIL 4b: dropping phones'; END IF;

  -- ── 5. Mute and block (control: the same chat was sent in 3) ───────────────────────────────
  INSERT INTO public.chat_alert_mutes (profile_id, conversation_id) VALUES (s, c_s);
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES (c_s, a, 'muted', T + interval '40 minutes');
  IF EXISTS (SELECT 1 FROM public._message_push_due(T + interval '41 minutes') q WHERE q.profile_id = s) THEN RAISE EXCEPTION 'FAIL 5a: muted chat'; END IF;
  DELETE FROM public.chat_alert_mutes WHERE profile_id = s;
  IF NOT EXISTS (SELECT 1 FROM public._message_push_due(T + interval '41 minutes') q WHERE q.profile_id = s) THEN RAISE EXCEPTION 'FAIL 5b: control: unmuted is due'; END IF;
  INSERT INTO public.chat_blocks (blocker_id, blocked_id) VALUES (s, a);
  IF EXISTS (SELECT 1 FROM public._message_push_due(T + interval '41 minutes') q WHERE q.profile_id = s) THEN RAISE EXCEPTION 'FAIL 5c: blocked sender'; END IF;
END;
$t$;

SELECT 'P1930 ALL PASS' AS result;
ROLLBACK;
