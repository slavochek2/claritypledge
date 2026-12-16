-- P1632 test helpers. Run before the other p1632 tests, in the same rolled-back transaction. Nothing here outlives the transaction.
CREATE TEMP TABLE t_who (k text PRIMARY KEY, id uuid, conv uuid);
INSERT INTO t_who SELECT 'u', c.owner_id, c.id FROM public.chat_conversations c JOIN public.profiles p ON p.id = c.owner_id WHERE c.kind = 'mirror' AND p.is_verified ORDER BY c.created_at DESC LIMIT 1;
INSERT INTO t_who SELECT 'o', c.owner_id, c.id FROM public.chat_conversations c JOIN public.profiles p ON p.id = c.owner_id WHERE c.kind = 'mirror' AND c.owner_id <> (SELECT id FROM t_who WHERE k = 'u') ORDER BY c.created_at DESC LIMIT 1;
UPDATE public.clarify_drafts SET state = 'failed' WHERE state IN ('queued', 'running') AND owner_id IN (SELECT id FROM t_who);
UPDATE public.profiles SET name = 'Testa Ownerman' WHERE id = (SELECT id FROM t_who WHERE k = 'u');

CREATE FUNCTION pg_temp.u() RETURNS uuid LANGUAGE sql AS $f$ SELECT id FROM t_who WHERE k = 'u' $f$;
CREATE FUNCTION pg_temp.o() RETURNS uuid LANGUAGE sql AS $f$ SELECT id FROM t_who WHERE k = 'o' $f$;
CREATE FUNCTION pg_temp.conv() RETURNS uuid LANGUAGE sql AS $f$ SELECT conv FROM t_who WHERE k = 'u' $f$;

CREATE FUNCTION pg_temp.chk(p_name text, p_ok boolean, p_info text DEFAULT '') RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %: %', p_name, left(COALESCE(p_info, ''), 500); END IF;
END $f$;

-- one statement as a signed-in person (role authenticated, their claims), as the app makes it
CREATE FUNCTION pg_temp.rpc(p_who uuid, p_sql text) RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE r jsonb;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_who, 'role', 'authenticated')::text, true);
  PERFORM set_config('role', 'authenticated', true);
  EXECUTE 'SELECT to_jsonb(' || p_sql || ')' INTO r;
  PERFORM set_config('role', 'none', true);
  RETURN r;
END $f$;
-- the error text of a statement that must fail ('' when it did not)
CREATE FUNCTION pg_temp.err(p_who uuid, p_sql text) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM pg_temp.rpc(p_who, p_sql);
  RETURN '';
EXCEPTION WHEN OTHERS THEN
  RETURN SQLSTATE || ' ' || SQLERRM;
END $f$;

CREATE FUNCTION pg_temp.msg(p_author uuid, p_body text) RETURNS uuid LANGUAGE sql AS $f$
  INSERT INTO public.chat_messages (conversation_id, author_id, body, kind, created_at) VALUES (pg_temp.conv(), p_author, p_body, 'message', clock_timestamp()) RETURNING id $f$;
CREATE FUNCTION pg_temp.point(p_owner uuid, p_vis text, p_st text) RETURNS uuid LANGUAGE sql AS $f$
  INSERT INTO public.points (statement, first_validator_id, visibility, tags, system_tags) VALUES (p_st, p_owner, p_vis::public.content_visibility, '{}', '{}') RETURNING id $f$;
CREATE FUNCTION pg_temp.begin_run(p_d uuid) RETURNS jsonb LANGUAGE plpgsql AS $f$
BEGIN
  DELETE FROM public.mirror_ai_spend WHERE owner_id = pg_temp.u() AND bucket = 'canvas';
  RETURN public._clarify_begin_run(p_d);
END $f$;
CREATE FUNCTION pg_temp.done_run(p_d uuid, p_result jsonb, p_topics jsonb DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $f$
  SELECT public._clarify_complete_run(p_d, p_result, 0.01, (SELECT spend_id FROM public.clarify_drafts WHERE id = p_d), p_topics, NULL) $f$;
CREATE FUNCTION pg_temp.d(p_id uuid) RETURNS public.clarify_drafts LANGUAGE sql AS $f$ SELECT d FROM public.clarify_drafts d WHERE d.id = p_id $f$;
-- the owner ticks the lines under their own name on a tick list, or with none the first line
CREATE FUNCTION pg_temp.tick(p_d uuid) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE x public.clarify_drafts := pg_temp.d(p_d); ls uuid[];
BEGIN
  IF x.state IS DISTINCT FROM 'ticks' THEN RETURN; END IF;
  ls := ARRAY(SELECT l.id FROM public.clarify_source_lines l JOIN public.clarify_sources q ON q.id = l.source_id WHERE l.id = ANY (x.plan_lines) AND l.speaker = q.owner_label ORDER BY l.n);
  PERFORM pg_temp.rpc(pg_temp.u(), format('public.clarify_tick_lines(%L, %L::uuid[])', p_d, CASE WHEN cardinality(ls) > 0 THEN ls ELSE x.plan_lines[1:1] END));
END $f$;
-- a finished story draft in its own thread
CREATE FUNCTION pg_temp.story(p_point uuid DEFAULT NULL, p_doc uuid DEFAULT NULL, p_vis text DEFAULT 'private', p_locked boolean DEFAULT false, p_text text DEFAULT 'My story text.') RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE r public.chat_messages; i uuid;
BEGIN
  r := public._clarify_new_root(pg_temp.u(), '{}');
  INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, state, story_text, link_point_id, doc_id, visibility, visibility_locked)
  VALUES (pg_temp.u(), pg_temp.conv(), r.id, pg_temp.conv(), r.id, 'story', 'done', p_text, p_point, p_doc, p_vis, p_locked) RETURNING id INTO i;
  RETURN i;
END $f$;
CREATE FUNCTION pg_temp.pub_story(p_d uuid, p_vis text, p_ack boolean DEFAULT true) RETURNS jsonb LANGUAGE sql AS $f$
  SELECT pg_temp.rpc(pg_temp.u(), format('public.clarify_story_publish(%L, gen_random_uuid(), %L, %L)', p_d, p_vis, p_ack)) $f$;
-- a press on the owner's message, completed as a drafted point; p_reasons true names the message as the reason
CREATE FUNCTION pg_temp.press(p_body text, p_reasons boolean, p_decision text DEFAULT 'draft') RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE m uuid; s jsonb; dr uuid; b jsonb; c jsonb;
BEGIN
  m := pg_temp.msg(pg_temp.u(), p_body);
  s := pg_temp.rpc(pg_temp.u(), format('public.clarify_start(%L)', m));
  dr := (s ->> 'draft_id')::uuid;
  b := pg_temp.begin_run(dr);
  PERFORM pg_temp.chk('press begins', b ->> 'status' = 'run' AND (b ->> 'want_reasons')::boolean, b::text);
  c := pg_temp.done_run(dr,
    CASE WHEN p_decision = 'draft' THEN jsonb_build_object('decision', 'draft', 'statement', 'P1632 claim ' || dr, 'cited', NULL) ELSE '{"decision":"refuse","suggestions":["x"]}'::jsonb END,
    jsonb_build_array(jsonb_build_object('label', 'topic', 'row_ids', jsonb_build_array(m), 'drafted', p_decision = 'draft', 'reason_row_ids', CASE WHEN p_reasons THEN jsonb_build_array(m) ELSE '[]'::jsonb END)));
  PERFORM pg_temp.chk('press completes', c ->> 'status' = CASE WHEN p_decision = 'draft' THEN 'done' ELSE 'refused' END AND NOT c ? 'plan_error' AND NOT c ? 'topics_error', c::text);
  RETURN dr;
END $f$;
CREATE FUNCTION pg_temp.pub_point(p_d uuid, p_vis text) RETURNS jsonb LANGUAGE plpgsql AS $f$
BEGIN
  INSERT INTO public.point_positions (point_id, user_id, "position") SELECT (pg_temp.d(p_d)).point_id, pg_temp.u(), 'agree' ON CONFLICT DO NOTHING;
  IF (pg_temp.d(p_d)).visibility <> p_vis THEN PERFORM pg_temp.rpc(pg_temp.u(), format('public.clarify_set_visibility(%L, %L)', p_d, p_vis)); END IF;
  RETURN pg_temp.rpc(pg_temp.u(), format('public.clarify_publish(%L, gen_random_uuid(), %L, true)', p_d, p_vis));
END $f$;
