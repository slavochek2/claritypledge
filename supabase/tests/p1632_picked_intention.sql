-- P1632 test (decision 30): tapping a guess (an intention) drafts the story from the intention PLUS the context: the owner's own lines and their vote on the point.
-- The intention reaches the story run as the owner's topic, not as a correction. Needs p1632_helpers.sql first.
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
DECLARE u uuid := pg_temp.u(); o uuid := pg_temp.o(); d uuid; g uuid; b jsonb; r jsonb; s uuid; sb jsonb; root uuid;
BEGIN
  d := pg_temp.press('STUB-TOPICS She came at seven not five r19', false);
  g := (pg_temp.pub_point(d, 'private') -> 'offer' ->> 'draft_id')::uuid;
  UPDATE public.point_positions SET "position" = 'somewhat_disagree' WHERE point_id = (pg_temp.d(d)).point_id AND user_id = u;
  root := (pg_temp.d(d)).thread_root_id;
  b := pg_temp.begin_run(g);
  PERFORM pg_temp.gdone(g, jsonb_build_object('decision', 'guesses', 'guesses', jsonb_build_array('Why I need her to confirm the pickup time', 'What I am afraid of when plans move')));
  r := pg_temp.rpc(u, format('public.clarify_guess_pick(%L, 0)', g));
  s := (r ->> 'draft_id')::uuid;
  PERFORM pg_temp.rec('the pick starts a story', r ->> 'status' = 'started' AND r ->> 'kind' = 'story', r::text);
  PERFORM pg_temp.rec('the story draft holds the owner''s lines from the guess context', cardinality((pg_temp.d(s)).owner_line_ids) >= 1
    AND EXISTS (SELECT 1 FROM public.chat_messages m WHERE m.id = ANY ((pg_temp.d(s)).owner_line_ids) AND m.body LIKE '%came at seven%'), (pg_temp.d(s)).owner_line_ids::text);
  PERFORM pg_temp.rec('the intention itself is not one of the lines', NOT ((pg_temp.d(s)).reply_message_id = ANY ((pg_temp.d(s)).owner_line_ids)));
  sb := pg_temp.begin_run(s);
  PERFORM pg_temp.rec('the story run begins', sb ->> 'status' = 'run' AND sb ->> 'kind' = 'story', sb::text);
  PERFORM pg_temp.rec('the intention is the topic, not the correction', sb ->> 'owner_topic' = 'Why I need her to confirm the pickup time' AND sb -> 'owner_instruction' = 'null'::jsonb, sb::text);
  PERFORM pg_temp.rec('the owner''s vote and the point travel with it', sb -> 'point' ->> 'owner_position' = 'disagree', (sb -> 'point')::text);
  PERFORM pg_temp.rec('the owner''s own line is a source line of the run', sb::text LIKE '%came at seven%', left(sb::text, 300));
  PERFORM pg_temp.rec('the intention is not also sent as an owner line', (SELECT count(*) FROM jsonb_array_elements(sb -> 'owner_lines') e WHERE e ->> 'text' = 'Why I need her to confirm the pickup time') = 0, (sb -> 'owner_lines')::text);
  PERFORM pg_temp.rec('another person''s line is not a source line', NOT EXISTS (SELECT 1 FROM jsonb_array_elements(sb -> 'owner_lines') e JOIN public.chat_messages m ON m.id::text = e ->> 'id' WHERE m.author_id = o));
END $t$;

DO $t$
DECLARE u uuid := pg_temp.u(); d uuid; g uuid; b jsonb; r jsonb; s uuid; sb jsonb;
BEGIN
  PERFORM pg_temp.idle();
  -- CONTROL: the owner types the answer instead of tapping: no topic, no point, as before
  d := pg_temp.press('STUB-TOPICS He promised a refund r19', false);
  g := (pg_temp.pub_point(d, 'private') -> 'offer' ->> 'draft_id')::uuid;
  b := pg_temp.begin_run(g);
  PERFORM pg_temp.gdone(g, jsonb_build_object('decision', 'guesses', 'guesses', jsonb_build_array('Why the refund matters to me')));
  r := pg_temp.rpc(u, format('public.clarify_guess_pick(%L, 0, %L)', g, 'I needed the money for rent'));
  s := (r ->> 'draft_id')::uuid;
  sb := pg_temp.begin_run(s);
  PERFORM pg_temp.rec('an edited pick is still a pick: the edited words are the topic', sb ->> 'owner_topic' = 'I needed the money for rent', sb::text);
END $t$;

DO $t$
DECLARE u uuid := pg_temp.u(); d uuid; g uuid; b jsonb; r jsonb; s uuid; sb jsonb; root uuid;
BEGIN
  PERFORM pg_temp.idle();
  d := pg_temp.press('STUB-TOPICS She cancelled again r19b', false);
  g := (pg_temp.pub_point(d, 'private') -> 'offer' ->> 'draft_id')::uuid;
  root := (pg_temp.d(d)).thread_root_id;
  b := pg_temp.begin_run(g);
  PERFORM pg_temp.gdone(g, '{"decision":"ask"}');
  r := pg_temp.say(root, 'Because I stopped trusting her plans');
  s := (r ->> 'draft_id')::uuid;
  sb := pg_temp.begin_run(s);
  PERFORM pg_temp.rec('a typed answer sends no topic and no point', sb -> 'owner_topic' = 'null'::jsonb AND sb -> 'point' = 'null'::jsonb AND sb ->> 'owner_instruction' IS NOT NULL, sb::text);
END $t$;

DO $t$
DECLARE u uuid := pg_temp.u(); d uuid; g uuid; r jsonb; s uuid; sb jsonb; c jsonb; l uuid;
BEGIN
  PERFORM pg_temp.idle();
  d := pg_temp.press('STUB-TOPICS She forgot the keys r19c', false);
  g := (pg_temp.pub_point(d, 'private') -> 'offer' ->> 'draft_id')::uuid;
  PERFORM pg_temp.begin_run(g);
  PERFORM pg_temp.gdone(g, jsonb_build_object('decision', 'guesses', 'guesses', jsonb_build_array('Why I carry spare keys')));
  s := (pg_temp.rpc(u, format('public.clarify_guess_pick(%L, 0)', g)) ->> 'draft_id')::uuid;
  sb := pg_temp.begin_run(s);
  l := (sb -> 'owner_lines' -> 0 ->> 'id')::uuid;
  c := pg_temp.done_run(s, jsonb_build_object('decision', 'story', 'text', 'She forgot the keys.', 'cited', jsonb_build_array(l)));
  PERFORM pg_temp.rec('a story from a picked intention citing an owner line is stored', c ->> 'status' = 'done' AND (pg_temp.d(s)).state = 'done', c::text);
END $t$;

DO $t$
DECLARE u uuid := pg_temp.u(); d uuid; g uuid; r jsonb; s uuid; sb jsonb; c jsonb; root uuid;
BEGIN
  -- round 11 (spec decision 30): a picked story that cannot rest on an owner line ends as the typed question, never as guesses again
  PERFORM pg_temp.idle();
  d := pg_temp.press('STUB-TOPICS Ask after pick r22', false);
  g := (pg_temp.pub_point(d, 'private') -> 'offer' ->> 'draft_id')::uuid;
  root := (pg_temp.d(d)).thread_root_id;
  PERFORM pg_temp.begin_run(g);
  PERFORM pg_temp.gdone(g, jsonb_build_object('decision', 'guesses', 'guesses', jsonb_build_array('Why the time matters to me')));
  s := (pg_temp.rpc(u, format('public.clarify_guess_pick(%L, 0)', g)) ->> 'draft_id')::uuid;
  sb := pg_temp.begin_run(s);
  c := pg_temp.done_run(s, '{"decision":"ask"}');
  PERFORM pg_temp.rec('the picked draft ended as an ask', (pg_temp.d(s)).state = 'ask', c::text);
  PERFORM pg_temp.rec('and is not turned into guesses again', (pg_temp.d(s)).run_kind IS NULL AND (pg_temp.d(s)).guess_state IS NULL AND (pg_temp.d(s)).guess_place IS NULL, (pg_temp.d(s)).run_kind || '/' || COALESCE((pg_temp.d(s)).guess_state, 'null'));
  PERFORM pg_temp.rec('the thread asks the typed question', pg_temp.rpc(u, format('public.get_clarify_thread(%L)', root)) ->> 'mode' = 'ask_reason', pg_temp.rpc(u, format('public.get_clarify_thread(%L)', root)) ->> 'mode');

  -- CONTROL: a plain asking story row (not a pick) still turns into guesses
  PERFORM pg_temp.idle();
  d := pg_temp.press('STUB-TOPICS Plain ask r22', false);
  g := (pg_temp.pub_point(d, 'private') -> 'offer' ->> 'draft_id')::uuid;
  PERFORM pg_temp.rec('CONTROL: an unpicked question row is a guess row', (pg_temp.d(g)).run_kind = 'guess' AND (pg_temp.d(g)).guess_state = 'queued', (pg_temp.d(g)).run_kind);
END $t$;

DO $t$
BEGIN
  IF EXISTS (SELECT 1 FROM t_fail) THEN
    RAISE EXCEPTION 'FAILED % of %: %', (SELECT count(*) FROM t_fail), (SELECT count(*) FROM t_fail) + (SELECT count(*) FROM t_ok), (SELECT string_agg(name || ' {' || info || '}', ' | ') FROM t_fail);
  END IF;
END $t$;
