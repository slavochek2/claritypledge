-- P1521: behaviour test for tagging a person in a chat. ONE transaction, ROLLS BACK: no fixture survives. TEST DB only.
--   scripts/test-p1521-chat-mentions.sh [--with-migration]
-- Prints {"result":"P1521 ALL PASS"} or raises on the first failed assertion. The alert clock is injected, as in P1810's test.
BEGIN;

CREATE FUNCTION pg_temp.as_user(u uuid) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', CASE WHEN u IS NULL THEN '' ELSE json_build_object('sub', u, 'role', 'authenticated')::text END, true);
$$;
CREATE FUNCTION pg_temp.tok(u uuid, n text) RETURNS text LANGUAGE sql AS $$ SELECT '<@' || u || '|' || n || '>' $$;
CREATE FUNCTION pg_temp.unseen(u uuid, m uuid) RETURNS boolean LANGUAGE sql AS $$
  SELECT EXISTS (SELECT 1 FROM public.chat_mentions WHERE profile_id = u AND message_id = m AND seen_at IS NULL) $$;

DO $t$
DECLARE
  T timestamptz := now() + interval '400 days';
  a uuid := gen_random_uuid(); -- Anna, writes
  b uuid := gen_random_uuid(); -- Bob, tagged
  l uuid := gen_random_uuid(); -- "Bob Lee": overlaps Bob's name
  x uuid := gen_random_uuid(); -- blocks Anna
  z uuid := gen_random_uuid(); -- in no chat
  w uuid := gen_random_uuid(); -- left the custom group
  cir uuid; dm uuid; ev uuid := gen_random_uuid(); c_ev uuid; og uuid; c_gr uuid;
  m uuid; m2 uuid; root uuid; r public.chat_messages; n integer; txt text; e1 uuid;
BEGIN
  INSERT INTO auth.users (id, instance_id, aud, role, email, email_confirmed_at, created_at, updated_at)
  SELECT u, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p1521t-' || left(u::text, 8) || '@example.invalid', now(), now(), now()
    FROM unnest(ARRAY[a, b, l, x, z, w]) u;
  INSERT INTO public.profiles (id, name, email, slug)
  SELECT v.id, v.nm, 'p1521t-' || left(v.id::text, 8) || '@example.invalid', 'p1521t-' || left(v.id::text, 8)
    FROM (VALUES (a, 'Anna A'), (b, 'Bob'), (l, 'Bob Lee'), (x, 'Xan'), (z, 'Zoe'), (w, 'Wim')) v(id, nm);
  INSERT INTO public.chat_conversations (kind, created_by) VALUES ('circle', a) RETURNING id INTO cir;
  INSERT INTO public.chat_circle_members (conversation_id, profile_id, joined_at, left_at, way)
  SELECT cir, u, now() - interval '1 day', CASE WHEN u = w THEN now() END, 'host' FROM unnest(ARRAY[a, b, l, x, w]) u;
  INSERT INTO public.chat_conversations (kind, dm_user_a, dm_user_b) VALUES ('dm', LEAST(a, b), GREATEST(a, b)) RETURNING id INTO dm;
  INSERT INTO public.events (id, slug, title, description, location, datetime, status, is_hidden, host_id)
  VALUES (ev, 'zz-p1521-' || left(ev::text, 8), 'ZZP1521 hike', 'x', 'x', T + interval '60 days', 'upcoming', false, a);
  INSERT INTO public.event_rsvps (event_id, profile_id, rsvped_at) SELECT ev, u, now() - interval '1 day' FROM unnest(ARRAY[b, l]) u;
  SELECT id INTO c_ev FROM public.chat_conversations WHERE kind = 'event' AND event_id = ev;
  IF c_ev IS NULL THEN INSERT INTO public.chat_conversations (kind, event_id) VALUES ('event', ev) RETURNING id INTO c_ev; END IF;
  INSERT INTO public.chat_blocks (blocker_id, blocked_id) VALUES (x, a);

  -- 1. Who the picker offers, as the real role
  PERFORM pg_temp.as_user(a); SET LOCAL ROLE authenticated;
  SELECT string_agg(p.name, ',' ORDER BY p.name) INTO txt FROM public.chat_mention_people(cir) p;
  IF txt IS DISTINCT FROM 'Bob,Bob Lee,Xan' THEN RAISE EXCEPTION 'FAIL 1a: %', txt; END IF;
  SELECT string_agg(p.name, ',' ORDER BY p.name) INTO txt FROM public.chat_mention_people(c_ev) p;
  IF txt IS DISTINCT FROM 'Bob,Bob Lee' THEN RAISE EXCEPTION 'FAIL 1b: %', txt; END IF;
  SELECT count(*) INTO n FROM public.chat_mention_people(dm); IF n <> 0 THEN RAISE EXCEPTION 'FAIL 1c: a dm offers people'; END IF;
  PERFORM pg_temp.as_user(z);
  SELECT count(*) INTO n FROM public.chat_mention_people(cir); IF n <> 0 THEN RAISE EXCEPTION 'FAIL 1d: an outsider sees members'; END IF;
  PERFORM pg_temp.as_user(b);
  SELECT count(*) INTO n FROM public.chat_mention_people(c_ev) p WHERE p.id = a; IF n <> 1 THEN RAISE EXCEPTION 'FAIL 1e: the host is missing'; END IF;

  -- 2. Sending through the RPC as a person: words, positions, rows
  PERFORM pg_temp.as_user(a);
  r := public.send_chat_message(p_conversation => cir, p_client_id => gen_random_uuid(), p_body =>
    '😀 hi ' || pg_temp.tok(b, 'Robert') || ', ' || pg_temp.tok(l, 'Bob Lee') || ' ' || pg_temp.tok(x, 'Xan') || ' '
    || pg_temp.tok(a, 'Anna A') || ' ' || pg_temp.tok(z, 'Zoe') || ' ' || pg_temp.tok(w, 'Wim') || ' <b>');
  RESET ROLE;
  m := r.id;
  IF r.body <> '😀 hi @Bob, @Bob Lee @Xan @Anna A @Zoe @Wim <b>' THEN RAISE EXCEPTION 'FAIL 2a: %', r.body; END IF;
  SELECT string_agg(substr(r.body, (q ->> 'at')::int + 1, char_length(q ->> 'name') + 1), '|') INTO txt FROM jsonb_array_elements(r.mentions) q;
  IF txt IS DISTINCT FROM '@Bob|@Bob Lee|@Xan|@Anna A' THEN RAISE EXCEPTION 'FAIL 2b: %', txt; END IF;
  IF NOT pg_temp.unseen(b, m) OR NOT pg_temp.unseen(l, m) THEN RAISE EXCEPTION 'FAIL 2c: no marker'; END IF;
  IF pg_temp.unseen(x, m) OR pg_temp.unseen(a, m) THEN RAISE EXCEPTION 'FAIL 2d: blocked pair or self marked'; END IF;
  IF EXISTS (SELECT 1 FROM public.chat_mentions WHERE message_id = m AND profile_id IN (z, w)) THEN RAISE EXCEPTION 'FAIL 2e: outsider recorded'; END IF;

  -- 3. Only your own rows, only to read
  PERFORM pg_temp.as_user(b); SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM public.chat_mentions; IF n <> 1 THEN RAISE EXCEPTION 'FAIL 3a: Bob sees % rows', n; END IF;
  -- P1809 (where it is applied): the same person on a guest's anonymous account reads none
  IF to_regprocedure('public._is_held_caller()') IS NOT NULL THEN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated', 'is_anonymous', true)::text, true);
    SELECT count(*) INTO n FROM public.chat_mentions; IF n <> 0 THEN RAISE EXCEPTION 'FAIL 3e: a guest sees % rows', n; END IF;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  END IF;
  BEGIN UPDATE public.chat_mentions SET seen_at = now(); RAISE EXCEPTION 'FAIL 3b: client write';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public._chat_takes_mentions(cir); RAISE EXCEPTION 'FAIL 3c: helper callable';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM pg_temp.as_user(x);
  SELECT count(*) INTO n FROM public.chat_mentions; IF n <> 0 THEN RAISE EXCEPTION 'FAIL 3d: the blocker can see the tag'; END IF;

  -- 4. Editing: keeps, moves, drops, never adds
  PERFORM pg_temp.as_user(a);
  r := public.edit_chat_message(m, 'well @Bob Lee and ' || pg_temp.tok(x, 'Xan') || ' and ' || pg_temp.tok(z, 'Zoe') || ' @Bobby');
  RESET ROLE;
  IF r.body <> 'well @Bob Lee and @Xan and @Zoe @Bobby' THEN RAISE EXCEPTION 'FAIL 4a: %', r.body; END IF;
  SELECT string_agg((q ->> 'name') || '@' || (q ->> 'at'), '|') INTO txt FROM jsonb_array_elements(r.mentions) q;
  IF txt IS DISTINCT FROM 'Bob Lee@5|Xan@18' THEN RAISE EXCEPTION 'FAIL 4b: %', txt; END IF;
  IF EXISTS (SELECT 1 FROM public.chat_mentions WHERE message_id = m AND profile_id = b) THEN RAISE EXCEPTION 'FAIL 4c: dropped tag stays'; END IF;
  SET LOCAL ROLE authenticated;
  r := public.edit_chat_message(m, 'now ' || pg_temp.tok(b, 'Bob') || ' and @Bob Lee');
  RESET ROLE;
  IF jsonb_array_length(r.mentions) <> 1 OR EXISTS (SELECT 1 FROM public.chat_mentions WHERE message_id = m AND profile_id = b) THEN
    RAISE EXCEPTION 'FAIL 4d: an edit tagged someone: %', r.mentions; END IF;
  -- "Bob" stays although "Bob Lee" starts the longer word after it
  SET LOCAL ROLE authenticated;
  r := public.send_chat_message(p_conversation => cir, p_client_id => gen_random_uuid(), p_body => pg_temp.tok(b, 'Bob') || ' ' || pg_temp.tok(l, 'Bob Lee'));
  r := public.edit_chat_message(r.id, '@Bob Leeway');
  RESET ROLE;
  IF r.mentions IS DISTINCT FROM jsonb_build_array(jsonb_build_object('id', b, 'name', 'Bob', 'at', 0)) THEN RAISE EXCEPTION 'FAIL 4f: %', r.mentions; END IF;
  DELETE FROM public.chat_messages WHERE id = r.id;
  SET LOCAL ROLE authenticated; PERFORM public.delete_chat_message(m); RESET ROLE;
  SELECT * INTO r FROM public.chat_messages WHERE id = m;
  IF r.mentions IS NOT NULL OR EXISTS (SELECT 1 FROM public.chat_mentions WHERE message_id = m) THEN RAISE EXCEPTION 'FAIL 4e: deleted message keeps tags'; END IF;

  -- 5. A dm records nobody; the cap is 20 people
  SET LOCAL ROLE authenticated;
  r := public.send_chat_message(p_conversation => dm, p_client_id => gen_random_uuid(), p_body => 'x ' || pg_temp.tok(b, 'Bob'));
  RESET ROLE;
  IF r.body <> 'x @Bob' OR r.mentions IS NOT NULL THEN RAISE EXCEPTION 'FAIL 5: dm % %', r.body, r.mentions; END IF;
  INSERT INTO public.chat_messages (conversation_id, author_id, body) VALUES (cir, a, '<@' || b || '|' || pg_temp.tok(l, 'Bob Lee') || '>') RETURNING * INTO r;
  IF r.body <> '@@Bob Lee' OR r.mentions IS NOT NULL THEN RAISE EXCEPTION 'FAIL 5b: nested token % %', r.body, r.mentions; END IF;

  -- 6. Seen: the chat for main messages, the thread for its own
  INSERT INTO public.chat_messages (conversation_id, author_id, body) VALUES (cir, a, 'root ' || pg_temp.tok(b, 'Bob')) RETURNING id INTO root;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, thread_root_id) VALUES (cir, a, 'in thread ' || pg_temp.tok(b, 'Bob'), root) RETURNING id INTO m2;
  PERFORM pg_temp.as_user(b); SET LOCAL ROLE authenticated; PERFORM public.mark_chat_read(cir); RESET ROLE;
  IF pg_temp.unseen(b, root) THEN RAISE EXCEPTION 'FAIL 6a: reading the chat left the main tag'; END IF;
  IF NOT pg_temp.unseen(b, m2) THEN RAISE EXCEPTION 'FAIL 6b: reading the chat cleared the thread tag'; END IF;
  SET LOCAL ROLE authenticated; PERFORM public.mark_thread_mentions_seen(cir, root, m2); RESET ROLE;
  IF pg_temp.unseen(b, m2) THEN RAISE EXCEPTION 'FAIL 6c: opening the thread left its tag'; END IF;
  PERFORM pg_temp.as_user(z); SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.mark_thread_mentions_seen(cir); RAISE EXCEPTION 'FAIL 6d: outsider marked';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE; PERFORM pg_temp.as_user(NULL);

  -- 7. Alerts, both channels, injected clock
  INSERT INTO auth.sessions (id, user_id, created_at, updated_at) VALUES (gen_random_uuid(), b, now(), now());
  INSERT INTO public.push_registrations (token, user_id, session_id, shell, kind, p256dh, auth_secret, platform)
  SELECT 'https://fcm.googleapis.com/fcm/send/p1521-' || b, b, s.id, 'browser', 'webpush',
         'B' || repeat('A', 86), repeat('A', 22), 'desktop' FROM auth.sessions s WHERE s.user_id = b;
  UPDATE public.message_alert_settings SET enabled = true, alerts_since = T - interval '1 day', push_since = T - interval '1 day', daily_ceiling = 1000;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES (cir, b, 'Bobs root', T - interval '25 minutes') RETURNING id INTO root;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES (cir, a, 'plain', T - interval '20 minutes');
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at, reply_to_id) VALUES (cir, a, 'quote reply', T - interval '20 minutes', root);
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at, thread_root_id) VALUES (cir, a, 'thread reply', T - interval '20 minutes', root);
  IF EXISTS (SELECT 1 FROM unnest(ARRAY['email', 'push']) ch, public._message_alert_candidates(ch, T, b) q WHERE q.conversation_id = cir) THEN
    RAISE EXCEPTION 'FAIL 7a: an ordinary message or reply alerts in a custom group'; END IF;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at, reply_to_id, thread_root_id)
    VALUES (cir, a, pg_temp.tok(b, 'Bob') || pg_temp.tok(x, 'Xan') || pg_temp.tok(a, 'Anna A') || ' come', T - interval '20 minutes', root, root) RETURNING id INTO m;
  SELECT count(*) INTO n FROM public._message_alert_candidates('email', T) q WHERE q.message_id = m;
  IF n <> 1 OR NOT EXISTS (SELECT 1 FROM public._message_alert_candidates('email', T, b) q WHERE q.message_id = m AND q.trigger = 'mention' AND q.personal) THEN
    RAISE EXCEPTION 'FAIL 7b: % email candidates', n; END IF;
  IF (SELECT count(*) FROM public._message_alert_candidates('push', T, b) q WHERE q.message_id = m AND q.trigger = 'mention') <> 1 THEN RAISE EXCEPTION 'FAIL 7c: push'; END IF;
  PERFORM public.message_push_set_enabled(true);
  UPDATE public.message_alert_settings SET push_since = T - interval '1 day';
  PERFORM public.message_push_claim(100, T);
  IF NOT EXISTS (SELECT 1 FROM public.message_push_items pi WHERE pi.message_id = m AND pi.profile_id = b) THEN RAISE EXCEPTION 'FAIL 7c2: the tag was not pushed'; END IF;
  -- reading the chat does not cancel a thread tag's alert; the email carries it; opening the thread cancels it
  INSERT INTO public.chat_member_state (conversation_id, profile_id, last_read_at) VALUES (cir, b, T)
    ON CONFLICT (conversation_id, profile_id) DO UPDATE SET last_read_at = EXCLUDED.last_read_at;
  IF NOT EXISTS (SELECT 1 FROM public._message_alert_candidates('email', T, b) q WHERE q.message_id = m) THEN RAISE EXCEPTION 'FAIL 7d: reading the chat cancelled a thread tag'; END IF;
  SELECT c.email_id INTO e1 FROM public.message_alert_claim(b, T + interval '15 minutes') c;
  IF (SELECT count(*) FROM public.message_alert_email_items_live(e1) i WHERE i.message_id = m AND i.trigger = 'mention') <> 1 THEN RAISE EXCEPTION 'FAIL 7e: the email is empty'; END IF;
  UPDATE public.chat_mentions SET seen_at = now() WHERE message_id = m AND profile_id = b;
  IF EXISTS (SELECT 1 FROM public.message_alert_email_items_live(e1)) THEN RAISE EXCEPTION 'FAIL 7f: emailed a seen tag'; END IF;
  IF EXISTS (SELECT 1 FROM public._message_alert_candidates('push', T, b) q WHERE q.message_id = m) THEN RAISE EXCEPTION 'FAIL 7g: pushed a seen tag'; END IF;
  -- in an event a reply that also tags is one candidate, and a mute stops it
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES (c_ev, b, 'r', T - interval '25 minutes') RETURNING id INTO root;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at, reply_to_id) VALUES (c_ev, a, pg_temp.tok(b, 'Bob'), T - interval '20 minutes', root) RETURNING id INTO m;
  SELECT string_agg(q.trigger, ',') INTO txt FROM public._message_alert_candidates('email', T, b) q WHERE q.message_id = m;
  IF txt IS DISTINCT FROM 'mention' THEN RAISE EXCEPTION 'FAIL 7h: %', txt; END IF;
  -- a tag seen in a thread of theirs does not come back as a reply
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at, thread_root_id) VALUES (c_ev, a, 'in thread ' || pg_temp.tok(b, 'Bob'), T - interval '19 minutes', root) RETURNING id INTO m2;
  UPDATE public.chat_mentions SET seen_at = now() WHERE message_id = m2 AND profile_id = b;
  IF EXISTS (SELECT 1 FROM unnest(ARRAY['email', 'push']) ch, public._message_alert_candidates(ch, T, b) q WHERE q.message_id = m2) THEN RAISE EXCEPTION 'FAIL 7h2: a seen tag alerts as a reply'; END IF;
  INSERT INTO public.chat_alert_mutes (profile_id, conversation_id) VALUES (b, c_ev);
  IF EXISTS (SELECT 1 FROM public._message_alert_candidates('email', T, b) q WHERE q.message_id = m) THEN RAISE EXCEPTION 'FAIL 7i: muted chat alerts'; END IF;

  -- an ordinary group: the tag alerts on both channels, a plain message does not
  INSERT INTO public.organization (name, slug, visibility, has_events) VALUES ('ZZP1521 group', 'zz-p1521-' || left(a::text, 8), 'public', false) RETURNING id INTO og;
  INSERT INTO public.membership (org_id, user_id, role, accepted_at) SELECT og, u, 'member', now() - interval '1 day' FROM unnest(ARRAY[a, b]) u
    ON CONFLICT DO NOTHING;
  SELECT id INTO c_gr FROM public.chat_conversations WHERE kind = 'group' AND org_id = og;
  IF c_gr IS NULL THEN INSERT INTO public.chat_conversations (kind, org_id) VALUES ('group', og) RETURNING id INTO c_gr; END IF;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES (c_gr, a, 'plain', T - interval '20 minutes');
  INSERT INTO public.chat_messages (conversation_id, author_id, body, created_at) VALUES (c_gr, a, pg_temp.tok(b, 'Bob'), T - interval '20 minutes') RETURNING id INTO m;
  SELECT string_agg(ch || ':' || q.trigger || ':' || (q.message_id = m), ',' ORDER BY ch) INTO txt
    FROM unnest(ARRAY['email', 'push']) ch, public._message_alert_candidates(ch, T, b) q WHERE q.conversation_id = c_gr;
  IF txt IS DISTINCT FROM 'email:mention:true,push:mention:true' THEN RAISE EXCEPTION 'FAIL 7j: %', txt; END IF;

  -- 8. An erased account leaves no id and no name behind; the other tag keeps its place
  INSERT INTO public.chat_messages (conversation_id, author_id, body) VALUES (cir, a, pg_temp.tok(x, 'Xan') || ' and ' || pg_temp.tok(b, 'Bob')) RETURNING id INTO m;
  INSERT INTO public.chat_messages (conversation_id, author_id, kind, forwarded_from_message_id, forward_snapshot)
  SELECT cir, a, 'forward', m, jsonb_build_object('body', q.body, 'author_name', 'Anna A') FROM public.chat_messages q WHERE q.id = m RETURNING id INTO root;
  INSERT INTO public.chat_messages (conversation_id, author_id, kind, forwarded_from_message_id, forward_snapshot)
  SELECT cir, b, 'forward', root, q.forward_snapshot FROM public.chat_messages q WHERE q.id = root RETURNING id INTO root;
  INSERT INTO public.chat_messages (conversation_id, author_id, body) VALUES (cir, a, pg_temp.tok(x, 'Xan') || ' ' || repeat('y', 3995)) RETURNING id INTO m2;
  DELETE FROM public.profiles WHERE id = x;
  SELECT forward_snapshot ->> 'body' INTO txt FROM public.chat_messages WHERE id = root;
  IF txt IS DISTINCT FROM '@Deleted user and @Bob' THEN RAISE EXCEPTION 'FAIL 8b: the forward of a forward: %', txt; END IF;
  SELECT body INTO txt FROM public.chat_messages WHERE id = m2;
  IF txt IS DISTINCT FROM '@… ' || repeat('y', 3995) THEN RAISE EXCEPTION 'FAIL 8c: a full message was cut to %', char_length(txt); END IF;
  SELECT * INTO r FROM public.chat_messages WHERE id = m;
  IF r.body <> '@Deleted user and @Bob' OR r.mentions <> jsonb_build_array(jsonb_build_object('id', b, 'name', 'Bob', 'at', 18)) THEN
    RAISE EXCEPTION 'FAIL 8: % %', r.body, r.mentions; END IF;
  -- two people with one name: erasing the first leaves the second tagged
  UPDATE public.profiles SET name = 'Bob' WHERE id = l;
  INSERT INTO public.chat_messages (conversation_id, author_id, body) VALUES (cir, a, pg_temp.tok(l, 'Bob') || ' ' || pg_temp.tok(b, 'Bob')) RETURNING id INTO m;
  DELETE FROM public.profiles WHERE id = l;
  SELECT * INTO r FROM public.chat_messages WHERE id = m;
  IF r.body <> '@Deleted user @Bob' OR r.mentions <> jsonb_build_array(jsonb_build_object('id', b, 'name', 'Bob', 'at', 14)) OR NOT EXISTS (SELECT 1 FROM public.chat_mentions WHERE message_id = m AND profile_id = b) THEN
    RAISE EXCEPTION 'FAIL 8d: % %', r.body, r.mentions; END IF;
END;
$t$;

SELECT 'P1521 ALL PASS' AS result;
ROLLBACK;
