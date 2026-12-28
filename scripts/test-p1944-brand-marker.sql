-- P1944: the notice that replaces removed content is now "Removed by ClarityPledge". Content removed under the old spelling
-- must still come back on Undo. Runs in ONE transaction and ROLLS BACK. TEST DB only.
--   scripts/test-p1944-brand-marker.sh [--with-migration [file]]

BEGIN;

DO $t$
DECLARE
  was constant text := 'Removed by Clarity Pledge';
  gone constant text := 'Removed by ClarityPledge';
  a uuid := gen_random_uuid();  -- Ana wrote everything
  b uuid := gen_random_uuid();  -- Ben reads, forwards and reports
  m uuid := gen_random_uuid();  -- the admin
  u uuid; conv uuid; msg uuid; early uuid; late uuid; late2 uuid; clar uuid; msg_b uuid; s uuid; v uuid; p uuid; d uuid; l uuid[]; i int; r uuid; x jsonb; t text;
  reps uuid[] := '{}'; k text; it uuid; q text;
  cfg jsonb;
BEGIN
  INSERT INTO auth.users (id, instance_id, aud, role, email, email_confirmed_at, created_at, updated_at)
  SELECT z, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p1944t-' || left(z::text, 8) || '@example.invalid', now(), now(), now() FROM unnest(ARRAY[a, b, m]) z;
  INSERT INTO public.profiles (id, name, email, slug)
  SELECT z, CASE z WHEN a THEN 'P1944 Ana' WHEN b THEN 'P1944 Ben' ELSE 'P1944 Zoe Admin' END, 'p1944t-' || left(z::text, 8) || '@example.invalid', 'p1944t-' || left(z::text, 8) FROM unnest(ARRAY[a, b, m]) z;
  UPDATE public.profiles SET is_admin = false WHERE is_admin;
  UPDATE public.profiles SET is_admin = true WHERE id = m;

  INSERT INTO public.chat_conversations (kind, dm_user_a, dm_user_b) VALUES ('dm', LEAST(a, b), GREATEST(a, b)) RETURNING id INTO conv;
  INSERT INTO public.chat_messages (conversation_id, author_id, body) VALUES (conv, a, 'P1944 words') RETURNING id INTO msg;
  INSERT INTO public.chat_messages (conversation_id, author_id, body) VALUES (conv, b, 'P1944 Ben words') RETURNING id INTO msg_b;
  INSERT INTO public.stories (author_id, content, visibility) VALUES (a, 'P1944 story', 'public') RETURNING id INTO s;
  SELECT y.id INTO v FROM public.story_versions y WHERE y.story_id = s ORDER BY y.version_number LIMIT 1;
  INSERT INTO public.points (statement, first_validator_id) VALUES ('P1944 point', a) RETURNING id INTO p;
  INSERT INTO public.clarity_docs (title, owner_id) VALUES ('P1944 letter', a) RETURNING id INTO d;
  FOR i IN 1..5 LOOP
    INSERT INTO public.clarity_letters (source_doc_id, sender_id, mode, status) VALUES (d, a, 'one-to-many', 'draft') RETURNING id INTO r;
    l := l || r;
  END LOOP;

  -- ── 1. The admin's label in chat search ────────────────────────────────────────────────────
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', b, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT to_jsonb(z) INTO x FROM public.search_chat_people('P1944 Zoe') z;
  RESET ROLE;
  IF x ->> 'shared' IS DISTINCT FROM 'ClarityPledge' THEN RAISE EXCEPTION 'FAIL 1: label %', x; END IF;

  -- ── 2. Ben forwards, reports; the admin removes: every reader sees the new notice ──────────
  SET LOCAL ROLE authenticated;
  SELECT f.id INTO early FROM public.forward_chat_message(msg, conv) f;
  RESET ROLE;
  FOREACH k IN ARRAY ARRAY['chat_message', 'story', 'point', 'profile'] LOOP
    it := CASE k WHEN 'chat_message' THEN msg WHEN 'story' THEN s WHEN 'point' THEN p ELSE a END;
    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', b, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    x := public.submit_report(k, it, 'spam');
    RESET ROLE;
    IF x ->> 'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'FAIL 2: report %: %', k, x; END IF;
    SELECT z.id INTO r FROM public.reports z WHERE z.reference = x ->> 'reference';
    reps := reps || r;
    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', m, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.admin_decide_report(r, 'removed');
    RESET ROLE;
  END LOOP;
  PERFORM public.admin_remove_item('letter', l[1]);
  IF (SELECT body FROM public.chat_messages WHERE id = msg) IS DISTINCT FROM gone
     OR (SELECT forward_snapshot ->> 'body' FROM public.chat_messages WHERE id = early) IS DISTINCT FROM gone
     OR (SELECT forward_snapshot ->> 'author_name' FROM public.chat_messages WHERE id = early) IS DISTINCT FROM gone
     OR (SELECT content FROM public.stories WHERE id = s) IS DISTINCT FROM gone
     OR (SELECT content FROM public.story_versions WHERE id = v) IS DISTINCT FROM gone
     OR (SELECT statement FROM public.points WHERE id = p) IS DISTINCT FROM gone
     OR (SELECT name FROM public.profiles WHERE id = a) IS DISTINCT FROM gone
     OR (SELECT title FROM public.clarity_docs WHERE id = d) IS DISTINCT FROM gone THEN RAISE EXCEPTION 'FAIL 2: a place without the new notice'; END IF;

  -- ── 3. Nobody edits removed content, and the refusal names the product ─────────────────────
  FOREACH q IN ARRAY ARRAY[
    format('UPDATE public.stories SET content = ''x'' WHERE id = %L', s), format('UPDATE public.points SET statement = ''x'' WHERE id = %L', p),
    format('UPDATE public.story_versions SET content = ''x'' WHERE id = %L', v), format('UPDATE public.clarity_docs SET title = ''x'' WHERE id = %L', d),
    format('UPDATE public.profiles SET name = ''x'' WHERE id = %L', a), format('UPDATE public.chat_messages SET body = ''x'' WHERE id = %L', msg)] LOOP
    t := NULL;
    BEGIN EXECUTE q; EXCEPTION WHEN insufficient_privilege THEN t := SQLERRM; END;
    IF t IS DISTINCT FROM 'removed by ClarityPledge' THEN RAISE EXCEPTION 'FAIL 3: % gave %', q, t; END IF;
  END LOOP;
  -- a background job (nobody signed in) that rewrites removed words writes the notice, and Undo gets its words
  PERFORM set_config('request.jwt.claims', '', true);
  UPDATE public.chat_messages SET body = 'P1944 words, finished' WHERE id = msg;
  IF (SELECT body FROM public.chat_messages WHERE id = msg) IS DISTINCT FROM gone THEN RAISE EXCEPTION 'FAIL 3b: the job showed removed words'; END IF;

  -- ── 4. Now as if all of that was removed BEFORE the migration: the old notice everywhere ───
  PERFORM set_config('p1763.removing', 'on', true);
  UPDATE public.chat_messages SET body = was WHERE id = msg;
  UPDATE public.chat_messages SET forward_snapshot = forward_snapshot || jsonb_build_object('body', was, 'author_name', was) WHERE id = early;
  UPDATE public.stories SET content = was WHERE id = s;
  UPDATE public.story_versions SET content = was WHERE id = v;
  UPDATE public.points SET statement = was WHERE id = p;
  UPDATE public.profiles SET name = was WHERE id = a;
  UPDATE public.clarity_docs SET title = was WHERE id = d;
  PERFORM set_config('p1763.removing', 'off', true);
  -- copies made while it is removed read the old notice: a forward, a Clarify copy (title and thread), a sealed letter
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', b, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT f.id INTO late FROM public.forward_chat_message(msg, conv) f;
  SELECT f.id INTO late2 FROM public.forward_chat_message(late, conv) f;
  SELECT f.id INTO clar FROM public.clarify_chat_message(msg_b) f;
  RESET ROLE;
  cfg := jsonb_build_object('storyText', was, 'storyAuthorId', a, 'storyAuthorName', was, 'points', jsonb_build_array(jsonb_build_object('id', p, 'text', was)));
  INSERT INTO public.letter_story_snapshots (letter_id, story_id, version_id, position, visibility, point_config) VALUES (l[2], s, v, 0, 'public', cfg);
  -- Each copy shows the notice, and the original kept beside it holds the real words: the old notice was recognised.
  IF (SELECT forward_snapshot ->> 'body' FROM public.chat_messages WHERE id = late) IS DISTINCT FROM gone
     OR (SELECT point_config ->> 'storyText' FROM public.letter_story_snapshots WHERE letter_id = l[2]) IS DISTINCT FROM gone THEN RAISE EXCEPTION 'FAIL 4a: a copy shows removed words'; END IF;
  SELECT base INTO x FROM public.report_removed_forwards WHERE message_id = late;
  IF x ->> 'body' IS DISTINCT FROM 'P1944 words, finished' OR x ->> 'author_name' IS DISTINCT FROM 'P1944 Ana' THEN RAISE EXCEPTION 'FAIL 4b: forward: %', x; END IF;
  SELECT base INTO x FROM public.report_removed_forwards WHERE message_id = clar;
  IF x ->> 'conversation_title' IS DISTINCT FROM 'P1944 Ana' THEN RAISE EXCEPTION 'FAIL 4c: Clarify copy: %', x; END IF;
  SELECT base INTO x FROM public.report_removed_letter_copies WHERE letter_id = l[2];
  IF x ->> 'storyText' IS DISTINCT FROM 'P1944 story' OR x ->> 'storyAuthorName' IS DISTINCT FROM 'P1944 Ana' OR x -> 'points' -> 0 ->> 'text' IS DISTINCT FROM 'P1944 point' THEN RAISE EXCEPTION 'FAIL 4d: letter: %', x; END IF;
  -- A forward that has the old notice and no kept original yet (it raced the removal) is repaired by the Undo itself.
  PERFORM set_config('p1763.removing', 'on', true);
  DELETE FROM public.report_removed_forwards WHERE message_id = late;
  UPDATE public.chat_messages SET forward_snapshot = forward_snapshot || jsonb_build_object('body', was, 'author_name', was) WHERE id = late;
  PERFORM set_config('p1763.removing', 'off', true);

  -- ── 5. Undo: every original word is back, in the items and in every copy ───────────────────
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', m, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  FOREACH r IN ARRAY reps LOOP PERFORM public.admin_decide_report(r, 'open'); END LOOP;
  RESET ROLE;
  PERFORM public.admin_restore_item('letter', l[1]);
  IF (SELECT body FROM public.chat_messages WHERE id = msg) IS DISTINCT FROM 'P1944 words, finished' THEN RAISE EXCEPTION 'FAIL 5a: message %', (SELECT body FROM public.chat_messages WHERE id = msg); END IF;
  IF (SELECT forward_snapshot ->> 'body' FROM public.chat_messages WHERE id = late) IS DISTINCT FROM 'P1944 words, finished' THEN RAISE EXCEPTION 'FAIL 5b: forward made while removed: %', (SELECT forward_snapshot FROM public.chat_messages WHERE id = late); END IF;
  IF (SELECT forward_snapshot ->> 'body' FROM public.chat_messages WHERE id = late2) IS DISTINCT FROM 'P1944 words, finished' THEN RAISE EXCEPTION 'FAIL 5b2: forward of a forward: %', (SELECT forward_snapshot FROM public.chat_messages WHERE id = late2); END IF;
  IF (SELECT forward_snapshot ->> 'author_name' FROM public.chat_messages WHERE id = late) IS DISTINCT FROM 'P1944 Ana' THEN RAISE EXCEPTION 'FAIL 5c: forward author name'; END IF;
  IF (SELECT forward_snapshot ->> 'conversation_title' FROM public.chat_messages WHERE id = clar) IS DISTINCT FROM 'P1944 Ana' THEN RAISE EXCEPTION 'FAIL 5d: Clarify title'; END IF;
  SELECT point_config INTO x FROM public.letter_story_snapshots WHERE letter_id = l[2];
  IF x ->> 'storyText' IS DISTINCT FROM 'P1944 story' OR x ->> 'storyAuthorName' IS DISTINCT FROM 'P1944 Ana' OR x -> 'points' -> 0 ->> 'text' IS DISTINCT FROM 'P1944 point' THEN RAISE EXCEPTION 'FAIL 5e: letter %', x; END IF;
  IF (SELECT content FROM public.stories WHERE id = s) IS DISTINCT FROM 'P1944 story' OR (SELECT statement FROM public.points WHERE id = p) IS DISTINCT FROM 'P1944 point'
     OR (SELECT name FROM public.profiles WHERE id = a) IS DISTINCT FROM 'P1944 Ana' OR (SELECT title FROM public.clarity_docs WHERE id = d) IS DISTINCT FROM 'P1944 letter' THEN RAISE EXCEPTION 'FAIL 5f: an item is not restored'; END IF;
  IF EXISTS (SELECT 1 FROM public.chat_messages z WHERE z.conversation_id = conv AND (z.body IN (was, gone) OR z.forward_snapshot::text LIKE '%Removed by Clarity%')) THEN
    RAISE EXCEPTION 'FAIL 5g: a notice is left: %', (SELECT jsonb_agg(z.forward_snapshot) FROM public.chat_messages z WHERE z.conversation_id = conv); END IF;

  -- ── 6. A letter that read the notice while an Undo was running, in either spelling ─────────
  FOR i IN 3..4 LOOP
    t := CASE i WHEN 3 THEN was ELSE gone END;
    INSERT INTO public.letter_story_snapshots (letter_id, story_id, version_id, position, visibility, point_config)
    VALUES (l[i], s, v, 0, 'public', jsonb_build_object('storyText', t, 'points', jsonb_build_array(jsonb_build_object('id', p, 'text', t))));
    SELECT point_config INTO x FROM public.letter_story_snapshots WHERE letter_id = l[i];
    IF x ->> 'storyText' IS DISTINCT FROM 'P1944 story' OR x -> 'points' -> 0 ->> 'text' IS DISTINCT FROM 'P1944 point' THEN RAISE EXCEPTION 'FAIL 6 (%): %', t, x; END IF;
  END LOOP;
  -- only a point still shows the old notice, the story does not
  INSERT INTO public.letter_story_snapshots (letter_id, story_id, version_id, position, visibility, point_config)
  VALUES (l[5], s, v, 0, 'public', jsonb_build_object('storyText', 'P1944 story', 'points', jsonb_build_array(jsonb_build_object('id', p, 'text', was))));
  IF (SELECT point_config -> 'points' -> 0 ->> 'text' FROM public.letter_story_snapshots WHERE letter_id = l[5]) IS DISTINCT FROM 'P1944 point' THEN RAISE EXCEPTION 'FAIL 6b: old notice left in a point'; END IF;

  -- ── 7. Removed for good (the kept original is deleted): the copies keep the new notice ─────
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', m, 'role', 'authenticated')::text, true);
  PERFORM public.admin_remove_item('chat_message', msg);
  PERFORM public.admin_remove_item('story', s);
  DELETE FROM public.report_removals WHERE item_id IN (msg, s);
  IF (SELECT forward_snapshot ->> 'body' FROM public.chat_messages WHERE id = early) IS DISTINCT FROM gone
     OR (SELECT point_config ->> 'storyText' FROM public.letter_story_snapshots WHERE letter_id = l[2]) IS DISTINCT FROM gone THEN RAISE EXCEPTION 'FAIL 7: a copy brought removed words back'; END IF;
END $t$;

SELECT 'P1944 ALL PASS' AS result;
ROLLBACK;
