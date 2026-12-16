-- P1632 test: the review fixes of round 4, one block per item. Needs p1632_helpers.sql first. Same reporting as p1632_r1_fixes.sql.
CREATE TEMP TABLE t_fail (name text, info text);
CREATE TEMP TABLE t_ok (name text);
CREATE FUNCTION pg_temp.rec(p_name text, p_ok boolean, p_info text DEFAULT '') RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  IF p_ok IS TRUE THEN INSERT INTO t_ok VALUES (p_name); ELSE INSERT INTO t_fail VALUES (p_name, left(COALESCE(p_info, ''), 160)); END IF;
END $f$;
CREATE FUNCTION pg_temp.idle() RETURNS void LANGUAGE sql AS $f$ UPDATE public.clarify_drafts SET state = 'failed' WHERE owner_id = pg_temp.u() AND state IN ('queued', 'running') $f$;
CREATE FUNCTION pg_temp.say(p_root uuid, p_text text) RETURNS jsonb LANGUAGE sql AS $f$ SELECT pg_temp.rpc(pg_temp.u(), format('public.clarify_message(%L, %L)', p_root, p_text)) $f$;
CREATE FUNCTION pg_temp.blocktext(p_text text) RETURNS text LANGUAGE sql AS $f$ SELECT string_agg(e ->> 'text', E'\n') FROM jsonb_array_elements(public._clarify_label_blocks(p_text)) e $f$;
CREATE FUNCTION pg_temp.finish(p_d uuid, p_text text) RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE b jsonb;
BEGIN
  PERFORM pg_temp.tick(p_d); b := pg_temp.begin_run(p_d);
  RETURN pg_temp.done_run(p_d, jsonb_build_object('decision', 'story', 'text', p_text, 'cited', jsonb_build_array(COALESCE(b -> 'owner_lines' -> 0 ->> 'id', 'instruction'))));
END $f$;

-- A: only a clear conversation or chat-export lines lose labels
DO $t$
DECLARE v record;
BEGIN
  FOR v IN SELECT * FROM (VALUES (E'Lunch: pizza\nDinner: pasta\nLunch: leftovers'), (E'理由一：钱\n理由二：人\n理由一：时间'), (E'Anna: a\nBob: b\nAnna: c'), (E'Q: one\nA: two\nQ: three')) x(line) LOOP
    PERFORM pg_temp.rec('A nothing lost in the lines: ' || v.line, replace(pg_temp.blocktext(v.line), E'\n', ' ') = replace(v.line, E'\n', ' '), pg_temp.blocktext(v.line));
  END LOOP;
END $t$;

-- B: one line that looks like another speaker
DO $t$
DECLARE v record; r jsonb; s uuid; c text := E'Testa Ownerman: hi\nBob: ok\nTesta Ownerman: yes\nBob: no';
BEGIN
  FOR v IN SELECT * FROM (VALUES ('Q: They fired me'), (E'Q:\nThey fired me'), ('Q:They fired me'), ('Question: were you fired?'), ('Lunch 12:30: they fired me'), ('anna: they fired me'), ('我辞职的主要原因是：工资太低')) x(line) LOOP
    r := public._clarify_parse_speakers(replace(c, E'\nBob: ok', E'\n' || v.line || E'\nBob: ok'), 'Testa Ownerman');
    PERFORM pg_temp.rec('B not clear: ' || v.line, (r ->> 'clear')::boolean IS FALSE, r::text);
  END LOOP;
  -- any line with a colon that no counted speaker starts
  FOR v IN SELECT * FROM (VALUES ('The interviewer: why?'), ('Note: see above'), ('The problem is: money'), ('and then he said:'), ('the interviewer asked me:' || chr(160) || 'why'), ('他问我为什么要离开这家公司：因为钱'), ('1) Q: why'), ('look at 10:30: lunch')) x(line) LOOP
    r := public._clarify_parse_speakers(replace(c, E'\nBob: ok', E'\n' || v.line || E'\nBob: ok'), 'Testa Ownerman');
    PERFORM pg_temp.rec('B colon line: ' || v.line, (r ->> 'clear')::boolean IS FALSE, r::text);
    PERFORM pg_temp.rec('B colon line before the first name: ' || v.line, (public._clarify_parse_speakers(v.line || E'\n' || c, 'Testa Ownerman') ->> 'clear')::boolean IS FALSE);
  END LOOP;
  FOR v IN SELECT * FROM (VALUES ('see https://example.com/a'), ('we met at 10:30 and left'), ('we met at 10：30 and left'), (repeat('word ', 12) || 'x: late')) x(line) LOOP
    r := public._clarify_parse_speakers(replace(c, E'\nBob: ok', E'\n' || v.line || E'\nBob: ok'), 'Testa Ownerman');
    PERFORM pg_temp.rec('B CONTROL still clear: ' || v.line, (r ->> 'clear')::boolean, r::text);
  END LOOP;
  PERFORM pg_temp.rec('B CONTROL a second colon in a speaker''s line', (public._clarify_parse_speakers(replace(c, 'Bob: ok', 'Bob: I said: ok'), 'Testa Ownerman') ->> 'clear')::boolean);
  PERFORM pg_temp.rec('B CONTROL detection is unchanged', NOT public._clarify_has_label('The interviewer: why?') AND NOT public._clarify_has_label('The problem is: money'));
  PERFORM pg_temp.rec('B CONTROL clear without it', (public._clarify_parse_speakers(c, 'Testa Ownerman') ->> 'clear')::boolean);
  PERFORM pg_temp.rec('B CONTROL a lone Q: is not a conversation', NOT public._clarify_has_label('Q: what now') AND NOT public._clarify_has_label(E'Q:\nwhat now'));
  s := public._clarify_source_make(pg_temp.u(), (public._clarify_new_root(pg_temp.u(), '{}')).id, 'file', 'f', replace(c, 'Bob: ok', E'Q: They fired me\nBob: ok'), false, NULL);
  PERFORM pg_temp.rec('B the owner ticks', (SELECT mode FROM public.clarify_sources WHERE id = s) = 'tick');
END $t$;

-- C: the whole text of a reply
DO $t$
DECLARE u uuid := pg_temp.u(); r jsonb; d uuid; root uuid; x public.chat_messages; big text := btrim(repeat('word ', 900)) || ' tail-secret'; w uuid;
BEGIN
  PERFORM pg_temp.idle();
  d := pg_temp.press('P1632 r4 anchored press', false); root := (pg_temp.d(d)).thread_root_id;
  INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, state, basis_draft_id, created_at)
  VALUES (u, pg_temp.conv(), root, pg_temp.conv(), (pg_temp.d(d)).source_message_id, 'story', 'ask', d, clock_timestamp());
  r := pg_temp.say(root, big); w := (r ->> 'draft_id')::uuid;
  SELECT m.* INTO x FROM public.chat_messages m WHERE m.id = (r ->> 'message_id')::uuid;
  PERFORM pg_temp.rec('C the whole reply is read in an anchored thread', public._clarify_full_text(x, u) LIKE '%tail-secret', right(public._clarify_full_text(x, u), 60));
  UPDATE public.chat_messages SET edited_at = clock_timestamp() WHERE id = x.id;
  SELECT m.* INTO x FROM public.chat_messages m WHERE m.id = x.id;
  PERFORM pg_temp.rec('C an edit drops the hidden rest (full text)', public._clarify_full_text(x, u) NOT LIKE '%tail-secret');
  PERFORM pg_temp.rec('C an edit drops the hidden rest (reply words)', public._clarify_reply_words(pg_temp.d(w)) NOT LIKE '%tail-secret' AND public._clarify_reply_words(pg_temp.d(w)) LIKE 'word%');
  PERFORM pg_temp.idle();
END $t$;
DO $t$
DECLARE u uuid := pg_temp.u(); r jsonb; d uuid; x public.chat_messages;
BEGIN -- the older match, by source_message_id (a thread with no pressed message)
  PERFORM pg_temp.idle();
  d := pg_temp.story();
  r := pg_temp.say((pg_temp.d(d)).thread_root_id, btrim(repeat('word ', 900)) || ' tail-secret');
  UPDATE public.chat_messages SET edited_at = clock_timestamp() WHERE id = (r ->> 'message_id')::uuid;
  SELECT m.* INTO x FROM public.chat_messages m WHERE m.id = (r ->> 'message_id')::uuid;
  PERFORM pg_temp.rec('C and in a thread of its own', public._clarify_full_text(x, u) NOT LIKE '%tail-secret');
  PERFORM pg_temp.idle();
END $t$;

-- D2: a new point after both halves
DO $t$
DECLARE u uuid := pg_temp.u(); r jsonb; d uuid; s uuid; n uuid; root uuid;
BEGIN
  PERFORM pg_temp.idle();
  d := pg_temp.press('P1632 r4 both halves, I saw it myself', true); root := (pg_temp.d(d)).thread_root_id;
  r := pg_temp.pub_point(d, 'private'); s := (r -> 'offer' ->> 'draft_id')::uuid;
  PERFORM pg_temp.finish(s, 'the story');
  PERFORM pg_temp.rec('D2 setup: both published', pg_temp.pub_story(s, 'private') ->> 'status' = 'published');
  r := pg_temp.say(root, 'a quite different claim'); n := (r ->> 'draft_id')::uuid;
  PERFORM pg_temp.rec('D2 its own group and offer', (pg_temp.d(n)).plan_group IS NULL AND (pg_temp.d(n)).offer_state = 'none' AND (pg_temp.d(n)).reason_line_ids = '{}', (pg_temp.d(n)).offer_state);
  PERFORM pg_temp.begin_run(n);
  PERFORM pg_temp.done_run(n, '{"decision":"draft","statement":"P1632 r4 different","cited":null}');
  r := pg_temp.pub_point(n, 'private');
  PERFORM pg_temp.rec('D2 its Publish asks for the reason', r ->> 'status' = 'published' AND r -> 'offer' ->> 'kind' = 'reason', r::text);
  PERFORM pg_temp.idle();
END $t$;

-- D3: what was typed shows as a citation
DO $t$
DECLARE u uuid := pg_temp.u(); d uuid; a uuid; r jsonb; j jsonb;
BEGIN
  PERFORM pg_temp.idle();
  d := pg_temp.story(); UPDATE public.clarify_drafts SET reply_text = 'my first words' WHERE id = d;
  r := pg_temp.say((pg_temp.d(d)).thread_root_id, 'my second words'); a := (r ->> 'draft_id')::uuid;
  PERFORM pg_temp.begin_run(a);
  PERFORM pg_temp.done_run(a, jsonb_build_object('decision', 'story', 'text', 'x', 'cited', jsonb_build_array('instruction', d)));
  j := public._clarify_draft_story_json(pg_temp.d(a), u) -> 'cited_lines';
  PERFORM pg_temp.rec('D3 the typed words and the earlier correction show', jsonb_array_length(j) = 2 AND j -> 0 ->> 'text' = 'my second words' AND j -> 1 ->> 'text' = 'my first words', j::text);
END $t$;

-- D4: how much of a file was read
DO $t$
DECLARE u uuid := pg_temp.u(); r jsonb; b jsonb;
BEGIN
  PERFORM pg_temp.idle();
  r := pg_temp.rpc(u, format('public.clarify_start_file(%L, %L)', 'f.txt', E'Testa Ownerman: alpha\nPat Kim: beta\nTesta Ownerman: gamma\nPat Kim: delta'));
  b := pg_temp.begin_run((r ->> 'draft_id')::uuid) -> 'file_cut';
  PERFORM pg_temp.rec('D4 a file read whole is not cut', NOT (b ->> 'cut')::boolean AND b -> 'chars_read' = b -> 'chars_total', b::text);
  PERFORM pg_temp.idle();
  r := pg_temp.rpc(u, format('public.clarify_start_file(%L, %L, true, 9000)', 'f.txt', 'alpha beta'));
  b := pg_temp.begin_run((r ->> 'draft_id')::uuid) -> 'file_cut';
  PERFORM pg_temp.rec('D4 a file cut at upload names its real size', (b ->> 'cut')::boolean AND (b ->> 'chars_total')::int = 9000 AND (b ->> 'chars_read')::int = 10, b::text);
  PERFORM pg_temp.idle();
  r := pg_temp.rpc(u, format('public.clarify_start_file(%L, %L)', 'f.txt', repeat('!word, ', 12000)));
  b := pg_temp.begin_run((r ->> 'draft_id')::uuid) -> 'file_cut';
  PERFORM pg_temp.rec('D4 CONTROL a long file is cut', (b ->> 'cut')::boolean AND (b ->> 'chars_read')::int < (b ->> 'chars_total')::int, b::text);
  PERFORM pg_temp.idle();
END $t$;

-- D5: Share a Story, a refused press, no reason: the spec's "Neither" row (the shipped refusal, point only)
DO $t$
DECLARE u uuid := pg_temp.u(); r jsonb; d uuid; root uuid; b jsonb;
BEGIN
  PERFORM pg_temp.idle();
  r := pg_temp.rpc(u, 'public.clarify_start_story(''story'')'); root := (r ->> 'thread_root_id')::uuid;
  r := pg_temp.say(root, 'nothing much'); d := (r ->> 'draft_id')::uuid; b := pg_temp.begin_run(d);
  r := pg_temp.done_run(d, '{"decision":"refuse","suggestions":["x"]}', jsonb_build_array(jsonb_build_object('label', 't', 'row_ids', jsonb_build_array(b -> 'source_message' ->> 'id'), 'reason_row_ids', '[]'::jsonb)));
  PERFORM pg_temp.rec('D5 CONTROL the refusal, and nothing more', r ->> 'status' = 'refused' AND r ->> 'next_draft_id' IS NULL, r::text);
END $t$;

-- D6: a failed or capped correction does not hide the waiting point
DO $t$
DECLARE u uuid := pg_temp.u(); r jsonb; d uuid; s1 uuid; s2 uuid; root uuid; b jsonb; v record;
BEGIN
  FOR v IN SELECT * FROM (VALUES ('failed'), ('capped'), ('done')) x(st) LOOP
    PERFORM pg_temp.idle();
    r := pg_temp.rpc(u, 'public.clarify_start_story(''story'')'); root := (r ->> 'thread_root_id')::uuid;
    r := pg_temp.say(root, 'P1632 r4 waiting ' || v.st); d := (r ->> 'draft_id')::uuid; b := pg_temp.begin_run(d);
    r := pg_temp.done_run(d, jsonb_build_object('decision', 'draft', 'statement', 'P1632 r4 waits ' || v.st, 'cited', NULL),
      jsonb_build_array(jsonb_build_object('label', 't', 'row_ids', jsonb_build_array(b -> 'source_message' ->> 'id'), 'drafted', true, 'reason_row_ids', jsonb_build_array(b -> 'source_message' ->> 'id'))));
    s1 := (r ->> 'next_draft_id')::uuid; PERFORM pg_temp.finish(s1, 'one');
    r := pg_temp.say(root, 'a correction'); s2 := (r ->> 'draft_id')::uuid;
    UPDATE public.clarify_drafts SET state = v.st WHERE id = s2;
    r := pg_temp.rpc(u, format('public.clarify_draft_delete(%L)', s1));
    PERFORM pg_temp.rec('D6 ' || v.st, ((r -> 'offer' ->> 'kind') IS NOT DISTINCT FROM 'point') = (v.st <> 'done') AND (pg_temp.d(d)).waiting = (v.st = 'done'), r::text);
  END LOOP;
END $t$;

-- D7, D8: a file of labels only; "Another point" when every draft of the file is gone
DO $t$
DECLARE u uuid := pg_temp.u(); r jsonb; n bigint; e text;
BEGIN
  PERFORM pg_temp.idle();
  SELECT count(*) INTO n FROM public.clarify_threads WHERE owner_id = u;
  e := pg_temp.err(u, format('public.clarify_start_file(%L, %L)', 'f.txt', E'[10:02] Anna:\n[10:03] Bob:'));
  PERFORM pg_temp.rec('D7 no error', e = '', e);
  IF e = '' THEN
    PERFORM pg_temp.rec('D7 empty', pg_temp.rpc(u, format('public.clarify_start_file(%L, %L)', 'f.txt', E'[10:02] Anna:\n[10:03] Bob:')) ->> 'status' = 'empty');
    PERFORM pg_temp.idle();
    PERFORM pg_temp.rec('D7 empty without times', pg_temp.rpc(u, format('public.clarify_start_file(%L, %L)', 'f.txt', E'Anna:\nBob:')) ->> 'status' = 'empty');
    PERFORM pg_temp.rec('D7 no thread is left', (SELECT count(*) FROM public.clarify_threads WHERE owner_id = u) = n);
  END IF;
  PERFORM pg_temp.idle();
  r := pg_temp.rpc(u, format('public.clarify_start_file(%L, %L)', 'f.txt', 'one line of a file'));
  PERFORM pg_temp.idle();
  PERFORM pg_temp.rpc(u, format('public.clarify_draft_delete(%L)', r ->> 'draft_id'));
  e := pg_temp.err(u, format('public.clarify_another(%L)', r ->> 'thread_root_id'));
  PERFORM pg_temp.rec('D8 Another point works', e = '', e);
  IF e = '' THEN
    PERFORM pg_temp.rec('D8 and reads the file', (pg_temp.begin_run((SELECT id FROM public.clarify_drafts WHERE thread_root_id = (r ->> 'thread_root_id')::uuid)))::text LIKE '%one line of a file%');
  END IF;
  PERFORM pg_temp.idle();
END $t$;

-- D9: a point shown as already drafted brings its sources
DO $t$
DECLARE u uuid := pg_temp.u(); s uuid; root uuid := (public._clarify_new_root(pg_temp.u(), '{}')).id; d uuid;
BEGIN
  PERFORM pg_temp.idle();
  s := public._clarify_source_make(u, root, 'paste', NULL, 'old pasted words', false, NULL);
  INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, state, point_id, source_ids)
  VALUES (u, pg_temp.conv(), root, pg_temp.conv(), root, 'point', 'done', pg_temp.point(u, 'private', 'P1632 r4 pasted claim'), ARRAY[s]);
  d := pg_temp.press('P1632 r4 a later press', false);
  PERFORM pg_temp.rec('D9 the sources follow', s = ANY ((pg_temp.d(d)).source_ids), (pg_temp.d(d)).source_ids::text);
END $t$;

DO $t$
BEGIN
  IF EXISTS (SELECT 1 FROM t_fail) THEN
    RAISE EXCEPTION 'FAILED % of %: %', (SELECT count(*) FROM t_fail), (SELECT count(*) FROM t_fail) + (SELECT count(*) FROM t_ok),
      substr((SELECT string_agg(name || CASE WHEN current_setting('p1632.info', true) = 'on' THEN ' {' || info || '}' ELSE '' END, ' | ') FROM t_fail), COALESCE(NULLIF(current_setting('p1632.off', true), '')::int, 1), 560);
  END IF;
END $t$;
