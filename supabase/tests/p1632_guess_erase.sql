-- P1632 test: a guess run takes the same erase guard as a draft run, and a deleted point, story or doc ends it (round 16). Needs p1632_helpers.sql first.
CREATE TEMP TABLE t_fail (name text, info text);
CREATE TEMP TABLE t_ok (name text);
CREATE FUNCTION pg_temp.rec(p_name text, p_ok boolean, p_info text DEFAULT '') RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  IF p_ok IS TRUE THEN INSERT INTO t_ok VALUES (p_name); ELSE INSERT INTO t_fail VALUES (p_name, left(COALESCE(p_info, ''), 160)); END IF;
END $f$;
CREATE FUNCTION pg_temp.idle() RETURNS void LANGUAGE sql AS $f$ UPDATE public.clarify_drafts SET state = 'failed' WHERE owner_id = pg_temp.u() AND state IN ('queued', 'running') $f$;
CREATE FUNCTION pg_temp.say(p_root uuid, p_text text) RETURNS jsonb LANGUAGE sql AS $f$ SELECT pg_temp.rpc(pg_temp.u(), format('public.clarify_message(%L, %L)', p_root, p_text)) $f$;
CREATE FUNCTION pg_temp.th(p_root uuid) RETURNS jsonb LANGUAGE sql AS $f$ SELECT pg_temp.rpc(pg_temp.u(), format('public.get_clarify_thread(%L)', p_root)) $f$;
CREATE FUNCTION pg_temp.gdone(p_d uuid, p_res jsonb) RETURNS jsonb LANGUAGE sql AS $f$
  SELECT public._clarify_complete_run(p_d, p_res, 0.01, (SELECT spend_id FROM public.clarify_drafts WHERE id = p_d), NULL, NULL) $f$;

DO $t$
DECLARE u uuid := pg_temp.u(); o uuid := pg_temp.o(); p uuid; d uuid; g uuid; r jsonb; b jsonb; c jsonb; s uuid; m uuid;
BEGIN
  -- a guess run that read another person's line carries both people's refs, so erasing either reaches it
  PERFORM pg_temp.idle();
  d := pg_temp.press('STUB-TOPICS We should drop the vendor r16', false);
  INSERT INTO public.chat_messages (conversation_id, author_id, body, kind, created_at)
  VALUES (pg_temp.conv(), o, 'the vendor kept missing every single deadline we gave them', 'message', clock_timestamp()) RETURNING id INTO m;
  UPDATE public.clarify_drafts SET sent_ids = sent_ids || m WHERE id = d;
  g := (pg_temp.pub_point(d, 'private') -> 'offer' ->> 'draft_id')::uuid;
  b := pg_temp.begin_run(g);
  PERFORM pg_temp.rec('begin runs', b ->> 'status' = 'run', b::text);
  PERFORM pg_temp.rec('refs: the other person', public._chat_author_ref(o) = ANY ((pg_temp.d(g)).derived_refs), (pg_temp.d(g)).derived_refs::text);
  PERFORM pg_temp.rec('refs: the owner', public._chat_author_ref(u) = ANY ((pg_temp.d(g)).derived_refs), (pg_temp.d(g)).derived_refs::text);
  -- erasing the other person while the run is out: the run ends, it is charged, a late result is thrown away
  PERFORM public._clarify_erase_person(o);
  PERFORM pg_temp.rec('erase ends a running guess', (pg_temp.d(g)).guess_state IS NULL AND (pg_temp.d(g)).state = 'ask', to_jsonb(pg_temp.d(g))::text);
  PERFORM pg_temp.rec('erase charges the sent run', EXISTS (SELECT 1 FROM public.mirror_ai_spend x WHERE x.id = (b ->> 'run_token')::uuid AND x.state = 'settled'));
  c := public._clarify_complete_run(g, '{"decision":"guesses","guesses":["After erase"]}', 0.01, (b ->> 'run_token')::uuid, NULL, NULL);
  PERFORM pg_temp.rec('late result after erase thrown away', c ->> 'status' = 'gone' AND (pg_temp.d(g)).guesses IS NULL, c::text);

  -- erasing the other person after the guesses are stored: the guesses go, the question stays
  PERFORM pg_temp.idle();
  d := pg_temp.press('STUB-TOPICS Offices matter r16b', false);
  INSERT INTO public.chat_messages (conversation_id, author_id, body, kind, created_at)
  VALUES (pg_temp.conv(), o, 'people talk more when they sit near each other', 'message', clock_timestamp()) RETURNING id INTO m;
  UPDATE public.clarify_drafts SET sent_ids = sent_ids || m WHERE id = d;
  g := (pg_temp.pub_point(d, 'private') -> 'offer' ->> 'draft_id')::uuid;
  b := pg_temp.begin_run(g);
  PERFORM pg_temp.gdone(g, '{"decision":"guesses","guesses":["I get more done at a desk"]}');
  PERFORM pg_temp.rec('guesses stored', (pg_temp.d(g)).state = 'guesses');
  PERFORM public._clarify_erase_person(o);
  PERFORM pg_temp.rec('erase clears stored guesses', (pg_temp.d(g)).guesses IS NULL AND (pg_temp.d(g)).state = 'ask', to_jsonb(pg_temp.d(g))::text);

  -- B: the point is deleted before the run starts: no run
  PERFORM pg_temp.idle();
  p := pg_temp.point(u, 'private', 'P1632 r16 point to delete');
  r := pg_temp.rpc(u, format('public.clarify_start_story(%L, %L)', 'for_point', p));
  g := (r ->> 'draft_id')::uuid;
  PERFORM pg_temp.rec('B guess made', g IS NOT NULL, r::text);
  DELETE FROM public.points WHERE id = p;
  b := pg_temp.begin_run(g);
  PERFORM pg_temp.rec('B deleted point: no run', COALESCE(b ->> 'status', '') <> 'run', b::text);

  -- D: the story is deleted before the run starts: no run
  PERFORM pg_temp.idle();
  INSERT INTO public.stories (author_id, content, tags, system_tags, visibility) VALUES (u, 'A story about four day weeks r16', '{}', '{}', 'private') RETURNING id INTO s;
  r := pg_temp.rpc(u, format('public.clarify_start_story(%L, NULL, %L)', 'for_story', s));
  g := (r ->> 'draft_id')::uuid;
  PERFORM pg_temp.rec('D guess made', g IS NOT NULL, r::text);
  DELETE FROM public.stories WHERE id = s;
  b := pg_temp.begin_run(g);
  PERFORM pg_temp.rec('D deleted story: no run', COALESCE(b ->> 'status', '') <> 'run', b::text);
END $t$;

DO $t$
BEGIN
  IF EXISTS (SELECT 1 FROM t_fail) THEN
    RAISE EXCEPTION 'FAILED % of %: %', (SELECT count(*) FROM t_fail), (SELECT count(*) FROM t_fail) + (SELECT count(*) FROM t_ok),
      substr((SELECT string_agg(name || CASE WHEN current_setting('p1632.info', true) = 'on' THEN ' {' || info || '}' ELSE '' END, ' | ') FROM t_fail), COALESCE(NULLIF(current_setting('p1632.off', true), '')::int, 1), 560);
  END IF;
END $t$;
