-- P1632 test: what a thread was started for, and a point that already has the owner's story. Needs p1632_helpers.sql first. Same reporting as p1632_r1_fixes.sql.
CREATE TEMP TABLE t_fail (name text, info text);
CREATE TEMP TABLE t_ok (name text);
CREATE FUNCTION pg_temp.rec(p_name text, p_ok boolean, p_info text DEFAULT '') RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  IF p_ok IS TRUE THEN INSERT INTO t_ok VALUES (p_name); ELSE INSERT INTO t_fail VALUES (p_name, left(COALESCE(p_info, ''), 160)); END IF;
END $f$;
CREATE FUNCTION pg_temp.idle() RETURNS void LANGUAGE sql AS $f$ UPDATE public.clarify_drafts SET state = 'failed' WHERE owner_id = pg_temp.u() AND state IN ('queued', 'running') $f$;
CREATE FUNCTION pg_temp.say(p_root uuid, p_text text) RETURNS jsonb LANGUAGE sql AS $f$ SELECT pg_temp.rpc(pg_temp.u(), format('public.clarify_message(%L, %L)', p_root, p_text)) $f$;
CREATE FUNCTION pg_temp.finish(p_d uuid, p_text text) RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE b jsonb := pg_temp.begin_run(p_d);
BEGIN
  RETURN pg_temp.done_run(p_d, jsonb_build_object('decision', 'story', 'text', p_text, 'cited', jsonb_build_array(COALESCE(b -> 'owner_lines' -> 0 ->> 'id', 'instruction'))));
END $f$;
CREATE FUNCTION pg_temp.publish(p_d uuid) RETURNS jsonb LANGUAGE sql AS $f$ SELECT pg_temp.pub_story(p_d, (pg_temp.d(p_d)).visibility) $f$;
CREATE FUNCTION pg_temp.go(p_kind text, p_point uuid DEFAULT NULL, p_story uuid DEFAULT NULL, p_doc uuid DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $f$
  SELECT pg_temp.rpc(pg_temp.u(), format('public.clarify_start_story(%L, %L, %L, %L)', p_kind, p_point, p_story, p_doc)) $f$;
CREATE FUNCTION pg_temp.th(p_who uuid, p_root jsonb) RETURNS jsonb LANGUAGE sql AS $f$ SELECT pg_temp.rpc(p_who, format('public.get_clarify_thread(%L)', p_root #>> '{}')) $f$;
CREATE FUNCTION pg_temp.mystory(p_point uuid, p_vis text DEFAULT 'public') RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE s uuid;
BEGIN
  INSERT INTO public.stories (author_id, content, tags, system_tags, visibility) VALUES (pg_temp.u(), 'existing', '{}', '{}', p_vis::public.content_visibility) RETURNING id INTO s;
  INSERT INTO public.story_points (story_id, point_id, author_id) VALUES (s, p_point, pg_temp.u());
  RETURN s;
END $f$;

DO $t$
DECLARE u uuid := pg_temp.u(); o uuid := pg_temp.o(); p uuid; p2 uuid; s uuid; s2 uuid; r jsonb; r2 jsonb; t jsonb; d uuid; n1 bigint; n2 bigint; doc uuid; before integer;
BEGIN
  -- 1: start
  p := pg_temp.point(u, 'public', 'P1632 ts one');
  r := pg_temp.go('for_point', p); t := pg_temp.th(u, r -> 'thread_root_id') -> 'start';
  PERFORM pg_temp.rec('1 for_point', t ->> 'kind' = 'for_point' AND (t ->> 'point_id')::uuid = p AND t ->> 'story_id' IS NULL AND t ->> 'doc_id' IS NULL AND t ? 'existing_story_id' AND t ->> 'existing_story_id' IS NULL, t::text);
  PERFORM pg_temp.rec('1 CONTROL mode of a normal start', pg_temp.th(u, r -> 'thread_root_id') ->> 'mode' = 'story_new');
  PERFORM pg_temp.rec('1 another person gets null', jsonb_typeof(pg_temp.th(o, r -> 'thread_root_id') -> 'start') = 'null', pg_temp.th(o, r -> 'thread_root_id')::text);
  r := pg_temp.go('story'); t := pg_temp.th(u, r -> 'thread_root_id') -> 'start';
  PERFORM pg_temp.rec('1 story', t ->> 'kind' = 'story' AND t ->> 'point_id' IS NULL, t::text);
  INSERT INTO public.stories (author_id, content, tags, system_tags, visibility) VALUES (u, 'x', '{}', '{}', 'public') RETURNING id INTO s;
  r := pg_temp.go('for_story', NULL, s); t := pg_temp.th(u, r -> 'thread_root_id') -> 'start';
  PERFORM pg_temp.rec('1 for_story', t ->> 'kind' = 'for_story' AND (t ->> 'story_id')::uuid = s, t::text);
  SELECT id INTO doc FROM public.clarity_docs WHERE owner_id = u LIMIT 1;
  IF doc IS NULL THEN SELECT id INTO doc FROM public.clarity_docs LIMIT 1; UPDATE public.clarity_docs SET owner_id = u WHERE id = doc; END IF;
  r := pg_temp.go('for_doc', NULL, NULL, doc); t := pg_temp.th(u, r -> 'thread_root_id') -> 'start';
  PERFORM pg_temp.rec('1 for_doc', t ->> 'kind' = 'for_doc' AND (t ->> 'doc_id')::uuid = doc, t::text);
  t := pg_temp.th(u, to_jsonb((public._clarify_new_root(u, '{}')).id));
  PERFORM pg_temp.rec('1 no start', jsonb_typeof(t -> 'start') = 'null', t::text);

  -- 2: existing story
  p := pg_temp.point(u, 'public', 'P1632 ts two'); s := pg_temp.mystory(p);
  SELECT count(*) INTO n1 FROM public.clarify_drafts WHERE owner_id = u;
  r := pg_temp.go('for_point', p);
  PERFORM pg_temp.rec('2 answer', r ->> 'status' = 'existing_story' AND (r ->> 'story_id')::uuid = s AND r ->> 'thread_root_id' IS NOT NULL AND (r ->> 'mirror_conversation_id')::uuid = pg_temp.conv(), r::text);
  t := pg_temp.th(u, r -> 'thread_root_id');
  PERFORM pg_temp.rec('2 thread', (t -> 'start' ->> 'existing_story_id')::uuid = s AND t ->> 'mode' = 'existing_story' AND t -> 'drafts' = '[]'::jsonb, t::text);
  PERFORM pg_temp.rec('2 another person', jsonb_typeof(pg_temp.th(o, r -> 'thread_root_id') -> 'start') = 'null');
  r2 := pg_temp.go('for_point', p);
  PERFORM pg_temp.rec('2 reused', r2 = r AND r ->> 'thread_root_id' IS NOT NULL, r2::text);
  SELECT count(*) INTO n2 FROM public.clarify_drafts WHERE owner_id = u;
  PERFORM pg_temp.rec('2 no draft', n1 = n2);
  -- typed
  SELECT count(*) INTO n1 FROM public.chat_messages WHERE conversation_id = pg_temp.conv();
  IF r ->> 'thread_root_id' IS NOT NULL THEN r2 := pg_temp.say((r ->> 'thread_root_id')::uuid, 'another story'); END IF;
  SELECT count(*) INTO n2 FROM public.chat_messages WHERE conversation_id = pg_temp.conv();
  PERFORM pg_temp.rec('2 typed is refused', r2 ->> 'status' = 'refused' AND r2 ->> 'code' = 'existing_story' AND (r2 ->> 'story_id')::uuid = s AND n1 = n2 AND NOT EXISTS (SELECT 1 FROM public.clarify_drafts WHERE thread_root_id = (r ->> 'thread_root_id')::uuid), r2::text);
  -- an unverified owner and a running draft still get the story shown
  UPDATE public.profiles SET is_verified = false WHERE id = u;
  r2 := pg_temp.go('for_point', p);
  UPDATE public.profiles SET is_verified = true WHERE id = u;
  PERFORM pg_temp.rec('2 unverified still shown', r2 ->> 'status' = 'existing_story' AND r2 ->> 'thread_root_id' IS NOT NULL, r2::text);
  -- a thread whose root was deleted is not reused
  UPDATE public.chat_messages SET deleted_at = now(), body = NULL, forward_snapshot = NULL WHERE id = (r ->> 'thread_root_id')::uuid;
  r2 := pg_temp.go('for_point', p);
  PERFORM pg_temp.rec('2 deleted thread is replaced', r2 ->> 'status' = 'existing_story' AND r2 ->> 'thread_root_id' IS NOT NULL AND r2 ->> 'thread_root_id' IS DISTINCT FROM r ->> 'thread_root_id', r2::text);
  -- another person's story on the point is not mine
  p2 := pg_temp.point(u, 'public', 'P1632 ts theirs');
  INSERT INTO public.stories (author_id, content, tags, system_tags, visibility) VALUES (o, 'x', '{}', '{}', 'public') RETURNING id INTO s2;
  INSERT INTO public.story_points (story_id, point_id, author_id) VALUES (s2, p2, o);
  r := pg_temp.go('for_point', p2);
  PERFORM pg_temp.rec('2 CONTROL their story', r ->> 'status' = 'started', r::text);
  -- story deleted: a press starts normally and typing makes a story
  DELETE FROM public.stories WHERE id = s;
  r := pg_temp.go('for_point', p);
  -- round 23 ("a repeated press reopens the thread instead of starting another"): the empty thread of this point is reopened, and it now starts a story (below)
  PERFORM pg_temp.rec('2 deleted story starts, in the same empty thread', r ->> 'status' = 'started' AND (r ->> 'reopened')::boolean AND r ->> 'thread_root_id' = r2 ->> 'thread_root_id', r::text);
  t := pg_temp.th(u, r -> 'thread_root_id');
  PERFORM pg_temp.rec('2 deleted story thread', t ->> 'mode' = 'story_new' AND t -> 'start' ? 'existing_story_id' AND t -> 'start' ->> 'existing_story_id' IS NULL, t::text);
  r2 := pg_temp.say((r ->> 'thread_root_id')::uuid, 'a new one');
  PERFORM pg_temp.rec('2 deleted story typed', r2 ->> 'status' = 'started' AND r2 ->> 'kind' = 'story', r2::text);
  -- a running draft elsewhere does not hide an existing story
  p2 := pg_temp.point(u, 'public', 'P1632 ts busy'); s2 := pg_temp.mystory(p2);
  r2 := pg_temp.go('for_point', p2);
  PERFORM pg_temp.rec('2 busy still shown', r2 ->> 'status' = 'existing_story' AND r2 ->> 'thread_root_id' IS NOT NULL, r2::text);
  -- a thread that has a draft is not reused for the existing story
  PERFORM pg_temp.idle();
  r2 := pg_temp.say((r ->> 'thread_root_id')::uuid, 'again'); 
  d := (r2 ->> 'draft_id')::uuid; PERFORM pg_temp.finish(d, 'Made here.');
  s := pg_temp.mystory(p);

  -- 3: Publish
  r2 := pg_temp.publish(d);
  PERFORM pg_temp.rec('3 refusal names the story', r2 ->> 'status' = 'refused' AND r2 ->> 'code' = 'existing_story' AND (r2 ->> 'story_id')::uuid = s, r2::text);
  t := pg_temp.th(u, r -> 'thread_root_id');
  PERFORM pg_temp.rec('3 the thread names it, the draft stays', (t -> 'start' ->> 'existing_story_id')::uuid = s AND t ->> 'mode' = 'story' AND (pg_temp.d(d)).story_text = 'Made here.', t ->> 'mode');
  r2 := pg_temp.go('for_point', p);
  PERFORM pg_temp.rec('3 a thread with drafts is not reused', r2 ->> 'status' = 'existing_story' AND r2 ->> 'thread_root_id' IS NOT NULL AND r2 ->> 'thread_root_id' <> r ->> 'thread_root_id', r2::text);
  DELETE FROM public.stories WHERE id = s;
  r2 := pg_temp.publish(d); t := pg_temp.th(u, r -> 'thread_root_id');
  PERFORM pg_temp.rec('3 published here is not an existing story', r2 ->> 'status' = 'published' AND t -> 'start' ? 'kind' AND t -> 'start' ->> 'existing_story_id' IS NULL, r2::text || (t -> 'start')::text);
END $t$;

DO $t$
BEGIN
  IF EXISTS (SELECT 1 FROM t_fail) THEN
    RAISE EXCEPTION 'FAILED % of %: %', (SELECT count(*) FROM t_fail), (SELECT count(*) FROM t_fail) + (SELECT count(*) FROM t_ok),
      substr((SELECT string_agg(name || CASE WHEN current_setting('p1632.info', true) = 'on' THEN ' {' || info || '}' ELSE '' END, ' | ') FROM t_fail), COALESCE(NULLIF(current_setting('p1632.off', true), '')::int, 1), 560);
  END IF;
END $t$;
