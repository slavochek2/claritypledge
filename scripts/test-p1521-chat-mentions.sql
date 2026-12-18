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
  mq uuid;                     -- P1521 8t: a message whose tag is edited out
  l uuid := gen_random_uuid(); -- "Bob Lee": overlaps Bob's name
  x uuid := gen_random_uuid(); -- blocks Anna
  z uuid := gen_random_uuid(); -- in no chat
  w uuid := gen_random_uuid(); -- left the custom group
  cir uuid; dm uuid; ev uuid := gen_random_uuid(); c_ev uuid; og uuid; c_gr uuid;
  m uuid; m2 uuid; root uuid; me uuid; fe uuid; tr uuid; tc uuid; mr uuid; rp uuid; f2 uuid; f3 uuid; m3 uuid; mu uuid; ml uuid; tc2 uuid; mh uuid; fh uuid; fw uuid; rh uuid; m4 uuid; tch uuid; fc uuid; msw uuid; rk uuid; rt uuid; tcb uuid; r public.chat_messages; n integer; txt text; e1 uuid;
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
  -- the edit box marks every tag it keeps (an edit with marks keeps only those)
  r := public.edit_chat_message(m, 'well ' || pg_temp.tok(l, 'Bob Lee') || ' and ' || pg_temp.tok(x, 'Xan') || ' and ' || pg_temp.tok(z, 'Zoe') || ' @Bobby');
  RESET ROLE;
  IF r.body <> 'well @Bob Lee and @Xan and @Zoe @Bobby' THEN RAISE EXCEPTION 'FAIL 4a: %', r.body; END IF;
  SELECT string_agg((q ->> 'name') || '@' || (q ->> 'at'), '|') INTO txt FROM jsonb_array_elements(r.mentions) q;
  IF txt IS DISTINCT FROM 'Bob Lee@5|Xan@18' THEN RAISE EXCEPTION 'FAIL 4b: %', txt; END IF;
  IF EXISTS (SELECT 1 FROM public.chat_mentions WHERE message_id = m AND profile_id = b) THEN RAISE EXCEPTION 'FAIL 4c: dropped tag stays'; END IF;
  SET LOCAL ROLE authenticated;
  r := public.edit_chat_message(m, 'now ' || pg_temp.tok(b, 'Bob') || ' and ' || pg_temp.tok(l, 'Bob Lee'));   -- keeps Bob Lee, tries to add Bob
  RESET ROLE;
  IF r.mentions IS DISTINCT FROM jsonb_build_array(jsonb_build_object('id', l, 'name', 'Bob Lee', 'at', 13)) OR EXISTS (SELECT 1 FROM public.chat_mentions WHERE message_id = m AND profile_id = b) THEN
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
  -- copies the person must leave too: a forward whose source was edited (tag kept or taken out), one whose middle copy is
  -- gone, a sibling reply carried by a clarified thread, a message an administrator removed (and one removed and restored)
  INSERT INTO public.chat_messages (conversation_id, author_id, body) VALUES (cir, a, 'Ask ' || pg_temp.tok(x, 'Xan')) RETURNING id INTO me;
  INSERT INTO public.chat_messages (conversation_id, author_id, kind, forwarded_from_message_id, forward_snapshot)
  SELECT cir, b, 'forward', me, jsonb_build_object('body', q.body, 'author_name', 'Anna A') FROM public.chat_messages q WHERE q.id = me RETURNING id INTO fe;
  UPDATE public.chat_messages SET body = 'Ask @Xan' WHERE id = fe;                    -- a note that reads like the quote, untagged
  INSERT INTO public.chat_messages (conversation_id, author_id, kind, forwarded_from_message_id, forward_snapshot)
  SELECT cir, a, 'forward', fe, q.forward_snapshot FROM public.chat_messages q WHERE q.id = fe RETURNING id INTO f2;
  INSERT INTO public.chat_messages (conversation_id, author_id, kind, forwarded_from_message_id, forward_snapshot)
  SELECT cir, b, 'forward', f2, q.forward_snapshot FROM public.chat_messages q WHERE q.id = f2 RETURNING id INTO f3;
  IF (SELECT forward_snapshot ? 'mentions' FROM public.chat_messages WHERE id = fe) THEN RAISE EXCEPTION 'FAIL 8k: a copy shows its tags to readers'; END IF;
  IF has_table_privilege('authenticated', 'public.chat_copy_tags', 'SELECT') OR has_table_privilege('anon', 'public.chat_copy_tags', 'SELECT') THEN
    RAISE EXCEPTION 'FAIL 8k: readers can see copy tags'; END IF;
  DELETE FROM public.chat_messages WHERE id = f2;                                    -- the middle copy goes for good
  UPDATE public.chat_messages SET body = 'Please ask nobody' WHERE id = me;           -- and the source no longer tags anyone
  IF EXISTS (SELECT 1 FROM public.chat_mentions WHERE message_id = me) THEN RAISE EXCEPTION 'FAIL 8e0: the edit kept the tag'; END IF;
  INSERT INTO public.chat_messages (conversation_id, author_id, body) VALUES (cir, b, 'Route') RETURNING id INTO tr;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, thread_root_id) VALUES (cir, a, 'with ' || pg_temp.tok(x, 'Xan'), tr) RETURNING id INTO rp;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, thread_root_id) VALUES (cir, b, 'sure', tr) RETURNING id INTO m3;
  INSERT INTO public.chat_messages (conversation_id, author_id, kind, forwarded_from_message_id, forward_snapshot)
  SELECT cir, b, 'clarify', m3, jsonb_build_object('body', 'sure', 'thread', jsonb_build_array(
           jsonb_build_object('body', q.body, 'created_at', q.created_at, 'author_name', 'Anna A')))
    FROM public.chat_messages q WHERE q.id = rp RETURNING id INTO tc;
  INSERT INTO public.chat_messages (conversation_id, author_id, kind, forwarded_from_message_id, forward_snapshot)  -- a copy of the clarified copy
  SELECT cir, a, 'clarify', tc, q.forward_snapshot FROM public.chat_messages q WHERE q.id = tc RETURNING id INTO tc2;
  UPDATE public.chat_messages SET body = 'with nobody' WHERE id = rp;                    -- the copied reply is edited since
  INSERT INTO public.chat_messages (conversation_id, author_id, body) VALUES (cir, a, 'Bad words to ' || pg_temp.tok(x, 'Xan')) RETURNING id INTO mr;
  INSERT INTO public.chat_messages (conversation_id, author_id, body) VALUES (cir, a, 'Hidden, ' || pg_temp.tok(x, 'Xan')) RETURNING id INTO mh;
  INSERT INTO public.chat_messages (conversation_id, author_id, kind, forwarded_from_message_id, forward_snapshot)  -- a copy that gets hidden
  SELECT cir, b, 'forward', mh, jsonb_build_object('body', q.body, 'author_name', 'Anna A') FROM public.chat_messages q WHERE q.id = mh RETURNING id INTO fh;
  INSERT INTO public.chat_messages (conversation_id, author_id, body) VALUES (cir, a, 'Undone, ' || pg_temp.tok(x, 'Xan')) RETURNING id INTO mu;
  INSERT INTO public.chat_messages (conversation_id, author_id, body) VALUES (cir, a, 'Only ' || pg_temp.tok(x, 'Xan')) RETURNING id INTO ml;
  PERFORM pg_temp.as_user((SELECT p.id FROM public.profiles p WHERE p.is_admin LIMIT 1)); -- the one administrator, in this rolled-back run
  PERFORM public.admin_remove_item('chat_message', mr);
  PERFORM public.admin_remove_item('chat_message', mu);
  PERFORM public.admin_remove_item('chat_message', mh);
  INSERT INTO public.chat_messages (conversation_id, author_id, kind, forwarded_from_message_id, forward_snapshot)  -- the copy itself gets hidden
  SELECT cir, b, 'forward', fe, q.forward_snapshot FROM public.chat_messages q WHERE q.id = fe RETURNING id INTO fc;
  PERFORM public.admin_remove_item('chat_message', fc);
  INSERT INTO public.chat_messages (conversation_id, author_id, body, thread_root_id) VALUES (cir, a, 'also ' || pg_temp.tok(x, 'Xan'), tr) RETURNING id INTO rh;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, thread_root_id) VALUES (cir, b, 'ok', tr) RETURNING id INTO m4;
  PERFORM public.admin_remove_item('chat_message', rh);                                -- a tagged reply hidden, then its thread clarified
  INSERT INTO public.chat_messages (conversation_id, author_id, kind, forwarded_from_message_id, forward_snapshot)
  SELECT cir, b, 'clarify', m4, jsonb_build_object('body', 'ok', 'thread', jsonb_build_array(jsonb_build_object(
           'body', q.body, 'created_at', q.created_at, 'author_ref', public._chat_author_ref(q.author_id), 'author_name', 'Anna A')))
    FROM public.chat_messages q WHERE q.id = rh RETURNING id INTO tch;
  -- a clarified thread: one reply tags Xan, another is hidden later; restoring that one must not bring Xan back
  INSERT INTO public.chat_messages (conversation_id, author_id, body, thread_root_id, created_at) VALUES (cir, b, 'later hidden', tr, now() - interval '2 seconds') RETURNING id INTO rk;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, thread_root_id, created_at) VALUES (cir, a, 'hi ' || pg_temp.tok(x, 'Xan'), tr, now() - interval '1 second') RETURNING id INTO rt;
  INSERT INTO public.chat_messages (conversation_id, author_id, kind, forwarded_from_message_id, forward_snapshot)
  SELECT cir, b, 'clarify', m4, jsonb_build_object('body', 'ok', 'thread', jsonb_agg(jsonb_build_object(
           'body', q.body, 'created_at', q.created_at, 'author_ref', public._chat_author_ref(q.author_id), 'author_name', 'P') ORDER BY q.created_at))
    FROM public.chat_messages q WHERE q.id IN (rk, rt) RETURNING id INTO tcb;
  PERFORM public.admin_remove_item('chat_message', rk);
  IF NOT EXISTS (SELECT 1 FROM public.chat_copy_tags WHERE message_id = tch AND entry = 0) THEN
    RAISE EXCEPTION 'FAIL 8p: a clarified thread with a hidden tagged reply kept no tags'; END IF;
  INSERT INTO public.chat_messages (conversation_id, author_id, kind, forwarded_from_message_id, forward_snapshot)  -- forwarded while hidden
  SELECT cir, b, 'forward', mu, jsonb_build_object('body', q.body, 'author_name', 'Anna A') FROM public.chat_messages q WHERE q.id = mu RETURNING id INTO fw;
  PERFORM public.admin_restore_item('chat_message', mu);
  SELECT * INTO r FROM public.chat_messages WHERE id = mu;
  IF r.mentions IS NULL OR pg_temp.unseen(x, mu) OR NOT EXISTS (SELECT 1 FROM public.chat_mentions WHERE message_id = mu AND profile_id = x) THEN
    RAISE EXCEPTION 'FAIL 8i0: undo lost the tag or alerts again: %', r.mentions; END IF;
  -- P1632 Clarify text split from a message that tags Xan, and a control split from one that does not
  INSERT INTO public.clarify_sources (owner_id, thread_root_id, kind, chars_total, chars_kept, mode, message_id, text_hash)
  VALUES (a, tr, 'paste', 10, 10, 'none', rt, 'p1521-tagged'), (b, tr, 'paste', 2, 2, 'none', m4, 'p1521-plain'),
         (a, tr, 'paste', 9, 9, 'none', rh, 'p1521-hidden');                       -- the tagged reply an administrator removed
  INSERT INTO public.clarify_source_lines (source_id, owner_id, n, text)
  SELECT id, a, 1, 'hi @Xan' FROM public.clarify_sources WHERE text_hash = 'p1521-tagged';
  -- a message whose tag of Xan is edited out before the erasure: its Clarify text from the older words ends at the edit
  INSERT INTO public.chat_messages (conversation_id, author_id, body, thread_root_id) VALUES (cir, a, 'ask ' || pg_temp.tok(x, 'Xan'), tr) RETURNING id INTO mq;
  INSERT INTO public.clarify_sources (owner_id, thread_root_id, kind, chars_total, chars_kept, mode, message_id, text_hash)
  VALUES (a, tr, 'paste', 8, 8, 'none', mq, 'p1521-edited');
  PERFORM pg_temp.as_user(a); SET LOCAL ROLE authenticated;
  PERFORM public.edit_chat_message(mq, 'ask nobody');
  RESET ROLE;
  IF EXISTS (SELECT 1 FROM public.clarify_sources WHERE text_hash = 'p1521-edited' AND expires_at > now()) THEN
    RAISE EXCEPTION 'FAIL 8t: an edit that dropped the tag left the older Clarify text live'; END IF;
  PERFORM pg_temp.as_user(x);
  PERFORM public.erase_my_account();                                                -- the real erasure, as the person
  PERFORM pg_temp.as_user((SELECT p.id FROM public.profiles p WHERE p.is_admin LIMIT 1));
  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = x) THEN RAISE EXCEPTION 'FAIL 8l: erase_my_account kept the profile'; END IF;
  IF EXISTS (SELECT 1 FROM public.clarify_sources WHERE text_hash IN ('p1521-tagged', 'p1521-hidden') AND expires_at > now())
     OR NOT EXISTS (SELECT 1 FROM public.clarify_sources WHERE text_hash = 'p1521-plain' AND expires_at > now()) THEN
    RAISE EXCEPTION 'FAIL 8s: Clarify text of a tagging message did not end, or an untagged one ended'; END IF;
  IF (public._clarify_draft_story_json(jsonb_populate_record(NULL::public.clarify_drafts, jsonb_build_object(
        'id', gen_random_uuid(), 'owner_id', a, 'thread_root_id', tr, 'kind', 'story', 'state', 'ticks',
        'plan_lines', (SELECT jsonb_agg(l.id) FROM public.clarify_source_lines l JOIN public.clarify_sources c ON c.id = l.source_id WHERE c.text_hash = 'p1521-tagged'))), a)
      -> 'tick_lines')::text LIKE '%Xan%' THEN
    RAISE EXCEPTION 'FAIL 8s2: the owner''s tick list still shows the erased name'; END IF;
  PERFORM pg_temp.as_user(a); SET LOCAL ROLE authenticated;                          -- the owner reading the table directly
  IF EXISTS (SELECT 1 FROM public.clarify_source_lines WHERE text = 'hi @Xan') THEN
    RESET ROLE; RAISE EXCEPTION 'FAIL 8s3: the owner can still read the expired line'; END IF;
  RESET ROLE;
  PERFORM pg_temp.as_user((SELECT p.id FROM public.profiles p WHERE p.is_admin LIMIT 1));
  SELECT forward_snapshot ->> 'body' INTO txt FROM public.chat_messages WHERE id = fe;
  IF txt IS DISTINCT FROM 'Ask @Deleted user' THEN RAISE EXCEPTION 'FAIL 8e: forward of a source edited since: %', txt; END IF;
  SELECT forward_snapshot ->> 'body' INTO txt FROM public.chat_messages WHERE id = f3;
  IF txt IS DISTINCT FROM 'Ask @Deleted user' THEN RAISE EXCEPTION 'FAIL 8g: copy whose middle copy is gone: %', txt; END IF;
  SELECT forward_snapshot -> 'thread' -> 0 ->> 'body' INTO txt FROM public.chat_messages WHERE id = tc;
  IF txt IS DISTINCT FROM 'with @Deleted user' THEN RAISE EXCEPTION 'FAIL 8f: a sibling reply in a clarified thread: %', txt; END IF;
  SELECT body INTO txt FROM public.chat_messages WHERE id = mu;
  IF txt IS DISTINCT FROM 'Undone, @Deleted user' THEN RAISE EXCEPTION 'FAIL 8i: removed and restored before the erasure: %', txt; END IF;
  PERFORM public.admin_restore_item('chat_message', mr);
  PERFORM public.admin_restore_item('chat_message', mh);
  PERFORM public.admin_restore_item('chat_message', fc);
  SELECT forward_snapshot ->> 'body' INTO txt FROM public.chat_messages WHERE id = fc;
  IF txt IS DISTINCT FROM 'Ask @Deleted user' THEN RAISE EXCEPTION 'FAIL 8q: a hidden copy itself, restored after the erasure: %', txt; END IF;
  SELECT forward_snapshot ->> 'body' INTO txt FROM public.chat_messages WHERE id = fw;
  IF txt IS DISTINCT FROM 'Undone, @Deleted user' THEN RAISE EXCEPTION 'FAIL 8m: forwarded while hidden, then restored: %', txt; END IF;
  SELECT forward_snapshot ->> 'body' INTO txt FROM public.chat_messages WHERE id = fh;
  IF txt IS DISTINCT FROM 'Hidden, @Deleted user' THEN RAISE EXCEPTION 'FAIL 8n: a hidden copy, restored after the erasure: %', txt; END IF;
  PERFORM public.admin_restore_item('chat_message', rk);
  SELECT forward_snapshot::text INTO txt FROM public.chat_messages WHERE id = tcb;
  IF txt LIKE '%@Xan%' OR txt NOT LIKE '%later hidden%' THEN RAISE EXCEPTION 'FAIL 8r: restoring a sibling reply brought the name back: %', txt; END IF;
  SELECT forward_snapshot -> 'thread' -> 0 ->> 'body' INTO txt FROM public.chat_messages WHERE id = tc2;
  IF txt IS DISTINCT FROM 'with @Deleted user' THEN RAISE EXCEPTION 'FAIL 8o: a copy of a clarified copy: %', txt; END IF;
  SELECT body INTO txt FROM public.chat_messages WHERE id = mr;
  IF txt IS DISTINCT FROM 'Bad words to @Deleted user' THEN RAISE EXCEPTION 'FAIL 8h: restored after the erasure: %', txt; END IF;
  PERFORM pg_temp.as_user(NULL);
  -- an edit that swaps two tags keeps both
  INSERT INTO public.chat_messages (conversation_id, author_id, body) VALUES (cir, a, pg_temp.tok(b, 'Bob') || ' and ' || pg_temp.tok(a, 'Anna A')) RETURNING id INTO msw;
  UPDATE public.chat_messages SET body = '@Anna A and @Bob' WHERE id = msw;
  SELECT * INTO r FROM public.chat_messages WHERE id = msw;
  IF COALESCE(jsonb_array_length(r.mentions), 0) <> 2 OR r.mentions -> 0 ->> 'name' IS DISTINCT FROM 'Anna A' OR (r.mentions -> 1 ->> 'at')::int IS DISTINCT FROM 12 THEN
    RAISE EXCEPTION 'FAIL 4g: a swap lost a tag: %', r.mentions; END IF;
  -- an edit keeps a tag on the tag, not on the same letters inside an address
  INSERT INTO public.chat_messages (conversation_id, author_id, body) VALUES (cir, a, 'Mail u@Bob.example.com or ask ' || pg_temp.tok(b, 'Bob')) RETURNING id INTO msw;
  UPDATE public.chat_messages SET body = 'Mail u@Bob.example.com or ask @Bob today' WHERE id = msw;
  SELECT * INTO r FROM public.chat_messages WHERE id = msw;
  IF (r.mentions -> 0 ->> 'at')::int IS DISTINCT FROM 30 THEN RAISE EXCEPTION 'FAIL 4h: the tag moved into an address: %', r.mentions; END IF;
  -- the tag stays on the tagged occurrence when an edit adds words before it, and after a hyphen
  INSERT INTO public.chat_messages (conversation_id, author_id, body) VALUES (cir, a, 'Plain @Bob, then tagged ' || pg_temp.tok(b, 'Bob')) RETURNING id INTO msw;
  UPDATE public.chat_messages SET body = 'Updated: Plain @Bob, then tagged @Bob' WHERE id = msw;
  SELECT * INTO r FROM public.chat_messages WHERE id = msw;
  IF (r.mentions -> 0 ->> 'at')::int IS DISTINCT FROM 33 THEN RAISE EXCEPTION 'FAIL 4j: the tag moved to the plain name: %', r.mentions; END IF;
  INSERT INTO public.chat_messages (conversation_id, author_id, body) VALUES (cir, a, 'Ask ' || pg_temp.tok(b, 'Bob') || ' today') RETURNING id INTO msw;
  UPDATE public.chat_messages SET body = 'Ask-@Bob today' WHERE id = msw;
  IF (SELECT mentions FROM public.chat_messages WHERE id = msw) IS NULL THEN RAISE EXCEPTION 'FAIL 4k: a hyphen dropped the tag'; END IF;
  -- two tags of one person: the one in the untouched end keeps its place, the edited one is found again
  INSERT INTO public.chat_messages (conversation_id, author_id, body) VALUES (cir, a, pg_temp.tok(b, 'Bob') || ' x ' || pg_temp.tok(b, 'Bob')) RETURNING id INTO msw;
  UPDATE public.chat_messages SET body = 'hey @Bob y @Bob' WHERE id = msw;
  SELECT * INTO r FROM public.chat_messages WHERE id = msw;
  IF r.mentions IS DISTINCT FROM jsonb_build_array(jsonb_build_object('id', b, 'name', 'Bob', 'at', 4), jsonb_build_object('id', b, 'name', 'Bob', 'at', 11)) THEN
    RAISE EXCEPTION 'FAIL 4l: %', r.mentions; END IF;
  -- the kept-place rule still checks the word: a tag that became "@Bobby", or the start of "@Bob Lee", is gone
  INSERT INTO public.chat_messages (conversation_id, author_id, body) VALUES (cir, a, 'Ask ' || pg_temp.tok(b, 'Bob')) RETURNING id INTO msw;
  UPDATE public.chat_messages SET body = 'Ask @Bobby' WHERE id = msw;
  IF (SELECT mentions FROM public.chat_messages WHERE id = msw) IS NOT NULL THEN RAISE EXCEPTION 'FAIL 4m: @Bobby kept the tag'; END IF;
  INSERT INTO public.chat_messages (conversation_id, author_id, body) VALUES (cir, a, pg_temp.tok(b, 'Bob') || ' then ' || pg_temp.tok(l, 'Bob Lee')) RETURNING id INTO msw;
  UPDATE public.chat_messages SET body = '@Bob Lee then @Bob' WHERE id = msw;
  SELECT * INTO r FROM public.chat_messages WHERE id = msw;
  IF r.mentions IS DISTINCT FROM jsonb_build_array(jsonb_build_object('id', l, 'name', 'Bob Lee', 'at', 0), jsonb_build_object('id', b, 'name', 'Bob', 'at', 14)) THEN
    RAISE EXCEPTION 'FAIL 4n: a swap with a longer name: %', r.mentions; END IF;
  -- an edit that removes the only tag does not move it onto a plain name left untouched
  INSERT INTO public.chat_messages (conversation_id, author_id, body) VALUES (cir, a, 'Ask ' || pg_temp.tok(b, 'Bob') || '. Literal @Bob.') RETURNING id INTO msw;
  UPDATE public.chat_messages SET body = 'Ask nobody. Literal @Bob.' WHERE id = msw;
  IF (SELECT mentions FROM public.chat_messages WHERE id = msw) IS NOT NULL THEN RAISE EXCEPTION 'FAIL 4o: the tag moved onto plain text'; END IF;
  -- an untouched tag stays even when a longer tagged name follows it as plain words; "..." before a tag keeps it;
  -- a hyphenated address does not take one
  INSERT INTO public.chat_messages (conversation_id, author_id, body)
  VALUES (cir, a, 'Ask ' || pg_temp.tok(b, 'Bob') || ' Lee called, then ask ' || pg_temp.tok(l, 'Bob Lee') || '.') RETURNING id INTO msw;
  UPDATE public.chat_messages SET body = 'Tell @Bob Lee called, then ask @Bob Lee.' WHERE id = msw;
  IF COALESCE(jsonb_array_length((SELECT mentions FROM public.chat_messages WHERE id = msw)), 0) <> 2 THEN RAISE EXCEPTION 'FAIL 4p: untouched tag dropped'; END IF;
  INSERT INTO public.chat_messages (conversation_id, author_id, body) VALUES (cir, a, 'Ask: ' || pg_temp.tok(b, 'Bob')) RETURNING id INTO msw;
  UPDATE public.chat_messages SET body = 'Ask...@Bob' WHERE id = msw;
  IF (SELECT mentions FROM public.chat_messages WHERE id = msw) IS NULL THEN RAISE EXCEPTION 'FAIL 4q: "..." dropped the tag'; END IF;
  INSERT INTO public.chat_messages (conversation_id, author_id, body) VALUES (cir, a, 'Ask ' || pg_temp.tok(b, 'Bob')) RETURNING id INTO msw;
  UPDATE public.chat_messages SET body = 'Mail team-@Bob.example.com' WHERE id = msw;
  IF (SELECT mentions FROM public.chat_messages WHERE id = msw) IS NOT NULL THEN RAISE EXCEPTION 'FAIL 4r: an address took the tag'; END IF;
  -- an edit from the edit box marks its kept tags: no guessing, and a mark cannot add anyone
  INSERT INTO public.chat_messages (conversation_id, author_id, body) VALUES (cir, a, 'Ask ' || pg_temp.tok(b, 'Bob') || '. Literal @Bob.') RETURNING id INTO msw;
  UPDATE public.chat_messages SET body = 'Mail u@Bob.example.com, Literal @Bob, ask ' || pg_temp.tok(b, 'Bob') || ' and ' || pg_temp.tok(l, 'Bob Lee') WHERE id = msw;
  SELECT * INTO r FROM public.chat_messages WHERE id = msw;
  IF r.body <> 'Mail u@Bob.example.com, Literal @Bob, ask @Bob and @Bob Lee'
     OR r.mentions IS DISTINCT FROM jsonb_build_array(jsonb_build_object('id', b, 'name', 'Bob', 'at', 42)) THEN
    RAISE EXCEPTION 'FAIL 4s: % %', r.body, r.mentions; END IF;
  -- an edit that keeps no tags says so, and is not guessed; a stale draft's token for an erased account writes no name
  UPDATE public.chat_messages SET body = '<@00000000-0000-0000-0000-000000000000|->Mail u@Bob.example.com, Literal @Bob, ask @Bob' WHERE id = msw;
  SELECT * INTO r FROM public.chat_messages WHERE id = msw;
  IF r.mentions IS NOT NULL OR r.body <> 'Mail u@Bob.example.com, Literal @Bob, ask @Bob' THEN RAISE EXCEPTION 'FAIL 4t: % %', r.body, r.mentions; END IF;
  UPDATE public.chat_messages SET body = 'hi ' || pg_temp.tok(gen_random_uuid(), 'Gone Person') WHERE id = msw;
  IF (SELECT body FROM public.chat_messages WHERE id = msw) <> 'hi @Deleted user' THEN RAISE EXCEPTION 'FAIL 4u: a stale token wrote a name'; END IF;
  INSERT INTO public.chat_messages (conversation_id, author_id, body) VALUES (cir, a, 'new <@00000000-0000-0000-0000-000000000000|x>') RETURNING id INTO msw;
  IF (SELECT body FROM public.chat_messages WHERE id = msw) <> 'new @x' THEN RAISE EXCEPTION 'FAIL 4v: the no-tags mark ate words in a new message'; END IF;
  BEGIN                                                                                  -- the no-tags mark alone is still an empty edit
    PERFORM pg_temp.as_user(a); SET LOCAL ROLE authenticated;
    PERFORM public.edit_chat_message(msw, '<@00000000-0000-0000-0000-000000000000|->');
    RAISE EXCEPTION 'FAIL 4w: a mark alone saved a blank message';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  RESET ROLE;
  -- a tag whose name holds another tagged name survives a swap
  UPDATE public.profiles SET name = 'Team @Bob' WHERE id = l;
  INSERT INTO public.chat_messages (conversation_id, author_id, body) VALUES (cir, a, pg_temp.tok(b, 'Bob') || ' and ' || pg_temp.tok(l, 'Team @Bob')) RETURNING id INTO msw;
  UPDATE public.chat_messages SET body = '@Team @Bob and @Bob' WHERE id = msw;
  SELECT * INTO r FROM public.chat_messages WHERE id = msw;
  IF COALESCE(jsonb_array_length(r.mentions), 0) <> 2 THEN RAISE EXCEPTION 'FAIL 4i: a longer name lost to a shorter one: %', r.mentions; END IF;
  UPDATE public.profiles SET name = 'Bob Lee' WHERE id = l;
  -- the last tag gone, the message is still an ordinary one to edit
  UPDATE public.chat_messages SET body = 'Only @Deleted user, edited' WHERE id = ml;
  SELECT * INTO r FROM public.chat_messages WHERE id = ml;
  IF r.mentions IS NOT NULL OR r.body <> 'Only @Deleted user, edited' THEN RAISE EXCEPTION 'FAIL 8j: % %', r.body, r.mentions; END IF;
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
