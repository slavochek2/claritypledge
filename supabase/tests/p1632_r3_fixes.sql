-- P1632 test: the review fixes of round 3, one block per item. Needs p1632_helpers.sql first. Same reporting as p1632_r1_fixes.sql.
CREATE TEMP TABLE t_fail (name text, info text);
CREATE TEMP TABLE t_ok (name text);
CREATE FUNCTION pg_temp.rec(p_name text, p_ok boolean, p_info text DEFAULT '') RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  IF p_ok IS TRUE THEN INSERT INTO t_ok VALUES (p_name); ELSE INSERT INTO t_fail VALUES (p_name, left(COALESCE(p_info, ''), 160)); END IF;
END $f$;
CREATE FUNCTION pg_temp.idle() RETURNS void LANGUAGE sql AS $f$ UPDATE public.clarify_drafts SET state = 'failed' WHERE owner_id = pg_temp.u() AND state IN ('queued', 'running') $f$;
CREATE FUNCTION pg_temp.say(p_root uuid, p_text text) RETURNS jsonb LANGUAGE sql AS $f$ SELECT pg_temp.rpc(pg_temp.u(), format('public.clarify_message(%L, %L)', p_root, p_text)) $f$;
CREATE FUNCTION pg_temp.blocktext(p_text text) RETURNS text LANGUAGE sql AS $f$ SELECT string_agg(e ->> 'text', E'\n') FROM jsonb_array_elements(public._clarify_label_blocks(p_text)) e $f$;

-- A: a label is removed only from a text that is clearly a conversation
DO $t$
DECLARE v record;
BEGIN
  FOR v IN SELECT * FROM (VALUES (E'Grund: ich war dort\nProblem: kein Geld'), (E'我辞职的原因是：工资太低\n我现在的想法是：继续找'), (E'Reason: a\nReason: b'), (E'Note: a\nUpdate: b'), (E'anna: a\nbob: b'),
      (E'Lunch 12:30: pizza\nDinner 19:00: pasta'), (E'10:30 Lunch: pizza\n11:30 Walk: far'), ('[10:02] Anna: a'), (E'[1] Grund: a\n[2] Problem: b'), ('**Idea**: try again')) x(line) LOOP
    PERFORM pg_temp.rec('A nothing lost in the lines: ' || v.line, replace(pg_temp.blocktext(v.line), E'\n', ' ') = replace(v.line, E'\n', ' '), pg_temp.blocktext(v.line));
  END LOOP;
END $t$;

-- B: prose in scripts without capitals
DO $t$
DECLARE v record;
BEGIN
  FOR v IN SELECT * FROM (VALUES ('我辞职的主要原因是：工资太低'), (E'我辞职的主要原因是：工资太低\n我现在的真实想法是：继续找'), ('السبب الذي جعلني أترك: المال'), ('הסיבה שעזבתי: כסף'), ('เหตุผลที่ฉันลาออกคือ: เงิน'), ('理由は次のとおりです：お金')) x(line) LOOP
    PERFORM pg_temp.rec('B prose: ' || v.line, public._clarify_has_label(v.line) = (v.line LIKE E'%\n%')); -- round 9: two lines with a colon are ticked
  END LOOP;
  FOR v IN SELECT * FROM (VALUES ('王芳：你好'), ('محمد: مرحبا'), (E'محمد علي حسن: مرحبا\nمحمد علي حسن: نعم')) x(line) LOOP
    PERFORM pg_temp.rec('B label: ' || v.line, public._clarify_has_label(v.line));
  END LOOP;
  PERFORM pg_temp.rec('B the unused function is gone', to_regprocedure('public._clarify_line_label(text)') IS NULL);
END $t$;

-- C: the parser reads what the label rule read
DO $t$
DECLARE r jsonb;
BEGIN
  r := public._clarify_parse_speakers(E'李明：你好\n王芳：你好\n李明：再见\n王芳：好', '李明');
  PERFORM pg_temp.rec('C full-width colons are clear and find the owner', (r ->> 'clear')::boolean AND r ->> 'owner_label' = '李明' AND r -> 'blocks' -> 0 ->> 'text' = '你好', r::text);
  r := public._clarify_parse_speakers(E'李明：10:30 见\n王芳：你好\n李明：再见\n王芳：好', '李明');
  PERFORM pg_temp.rec('C a clock time after a full-width colon', (r ->> 'clear')::boolean AND r -> 'blocks' -> 0 ->> 'text' = '10:30 见', r::text);
  r := public._clarify_parse_speakers(chr(8206) || E'Anna Lee: a\n' || chr(65279) || E'Bob: b\n' || chr(8206) || E'Anna Lee: c\n' || E'Bob: d', 'Anna Lee');
  PERFORM pg_temp.rec('C invisible marks are clear and find the owner', (r ->> 'clear')::boolean AND r ->> 'owner_label' = 'anna lee' AND r -> 'blocks' -> 0 ->> 'text' = 'a', r::text);
  PERFORM pg_temp.rec('C CONTROL a quoted name is still unclear', (public._clarify_parse_speakers(E'Anna: a\nBob: b\nAnna: c\n> Bob: d', 'Anna') ->> 'clear')::boolean IS FALSE);
END $t$;

-- E: another person's rows are never touched by an owner's expiry
DO $t$
DECLARE u uuid := pg_temp.u(); o uuid := pg_temp.o(); root uuid := (public._clarify_new_root(pg_temp.u(), '{}')).id; s uuid; d uuid;
BEGIN
  s := public._clarify_source_make(u, root, 'file', 'f', 'one line', false, NULL);
  INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, state, source_ids)
  VALUES (o, pg_temp.conv(), root, pg_temp.conv(), root, 'point', 'failed', ARRAY[s]) RETURNING id INTO d;
  UPDATE public.clarify_sources SET expires_at = now() - interval '1 second' WHERE id = s;
  PERFORM public._clarify_source_expire();
  PERFORM pg_temp.rec('E another owner''s draft stays', EXISTS (SELECT 1 FROM public.clarify_drafts WHERE id = d));
  PERFORM pg_temp.rec('E CONTROL the source went', NOT EXISTS (SELECT 1 FROM public.clarify_sources WHERE id = s));
END $t$;

-- F: labels and nothing else
DO $t$
DECLARE u uuid := pg_temp.u(); r jsonb; b jsonb; d uuid; v record; root uuid;
BEGIN
  FOR v IN SELECT * FROM (VALUES (E'Anna:\nBob:'), (E'[10:02] Anna:\n[10:03] Bob:'), ('Anna:')) x(line) LOOP
    PERFORM pg_temp.rec('F not a pasted conversation: ' || v.line, NOT public._clarify_has_label(v.line));
    PERFORM pg_temp.idle();
    r := pg_temp.rpc(u, format('public.clarify_start_story(%L, %L)', 'for_point', pg_temp.point(u, 'private', 'P1632 r3 ' || md5(v.line))));
    r := pg_temp.say((r ->> 'thread_root_id')::uuid, v.line); d := (r ->> 'draft_id')::uuid;
    b := pg_temp.begin_run(d);
    PERFORM pg_temp.rec('F the run starts with the raw text: ' || v.line, b ->> 'status' = 'run' AND b ->> 'owner_instruction' = v.line, b::text || (pg_temp.d(d)).error_code);
  END LOOP;
  PERFORM pg_temp.idle();
  PERFORM pg_temp.rec('F CONTROL one word makes it a conversation', public._clarify_has_label(E'Anna:\nBob: hi'));
END $t$;

DO $t$
BEGIN
  IF EXISTS (SELECT 1 FROM t_fail) THEN
    RAISE EXCEPTION 'FAILED % of %: %', (SELECT count(*) FROM t_fail), (SELECT count(*) FROM t_fail) + (SELECT count(*) FROM t_ok),
      substr((SELECT string_agg(name || CASE WHEN current_setting('p1632.info', true) = 'on' THEN ' {' || info || '}' ELSE '' END, ' | ') FROM t_fail), COALESCE(NULLIF(current_setting('p1632.off', true), '')::int, 1), 560);
  END IF;
END $t$;
