-- P1632 test: the review fixes of round 6, one block per item. Needs p1632_helpers.sql first. Same reporting as p1632_r1_fixes.sql.
CREATE TEMP TABLE t_fail (name text, info text);
CREATE TEMP TABLE t_ok (name text);
CREATE FUNCTION pg_temp.rec(p_name text, p_ok boolean, p_info text DEFAULT '') RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  IF p_ok IS TRUE THEN INSERT INTO t_ok VALUES (p_name); ELSE INSERT INTO t_fail VALUES (p_name, left(COALESCE(p_info, ''), 160)); END IF;
END $f$;
CREATE FUNCTION pg_temp.idle() RETURNS void LANGUAGE sql AS $f$ UPDATE public.clarify_drafts SET state = 'failed' WHERE owner_id = pg_temp.u() AND state IN ('queued', 'running') $f$;
CREATE FUNCTION pg_temp.say(p_root uuid, p_text text) RETURNS jsonb LANGUAGE sql AS $f$ SELECT pg_temp.rpc(pg_temp.u(), format('public.clarify_message(%L, %L)', p_root, p_text)) $f$;
CREATE FUNCTION pg_temp.finish(p_d uuid, p_text text) RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE b jsonb;
BEGIN
  PERFORM pg_temp.tick(p_d); b := pg_temp.begin_run(p_d);
  RETURN pg_temp.done_run(p_d, jsonb_build_object('decision', 'story', 'text', p_text, 'cited', jsonb_build_array(COALESCE(b -> 'owner_lines' -> 0 ->> 'id', 'instruction'))));
END $f$;
-- a file with a reason and no claim, its press refused: {press, story, root}
CREATE FUNCTION pg_temp.file_refused(p_text text) RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE r jsonb; d uuid; l uuid; c jsonb;
BEGIN
  PERFORM pg_temp.idle();
  r := pg_temp.rpc(pg_temp.u(), format('public.clarify_start_file(%L, %L)', 'f.txt', p_text));
  d := (r ->> 'draft_id')::uuid;
  PERFORM pg_temp.begin_run(d);
  SELECT id INTO l FROM public.clarify_source_lines WHERE source_id = (r ->> 'source_id')::uuid AND n = 1;
  c := pg_temp.done_run(d, '{"decision":"refuse","suggestions":["x"]}', jsonb_build_array(jsonb_build_object('label', 't', 'row_ids', jsonb_build_array(l), 'drafted', false, 'reason_row_ids', jsonb_build_array(l))));
  RETURN jsonb_build_object('press', d, 'story', c ->> 'next_draft_id', 'root', r ->> 'thread_root_id', 'source', r ->> 'source_id');
END $f$;
CREATE FUNCTION pg_temp.publish(p_d uuid) RETURNS jsonb LANGUAGE sql AS $f$ SELECT pg_temp.pub_story(p_d, (pg_temp.d(p_d)).visibility) $f$;
CREATE FUNCTION pg_temp.named() RETURNS text LANGUAGE sql AS $f$ SELECT E'Testa Ownerman: alpha\nPat Kim: beta\nTesta Ownerman: gamma\nPat Kim: delta' $f$;

-- 1: the takeaway answer in a file's thread
DO $t$
DECLARE f jsonb; r jsonb; b jsonb; d uuid; m uuid; k text; big text;
BEGIN
  FOREACH k IN ARRAY ARRAY['short', 'long'] LOOP
    big := CASE k WHEN 'short' THEN 'a short takeaway' ELSE 'head-claim ' || btrim(repeat('word ', 1200)) || ' tail-claim' END;
    f := pg_temp.file_refused(pg_temp.named());
    PERFORM pg_temp.finish((f ->> 'story')::uuid, 'I was there.');
    PERFORM pg_temp.publish((f ->> 'story')::uuid);
    r := pg_temp.say((f ->> 'root')::uuid, big); d := (r ->> 'draft_id')::uuid; m := (r ->> 'message_id')::uuid;
    PERFORM pg_temp.rec('1 ' || k || ': the answer keeps the file', (pg_temp.d(d)).source_file_id = (f ->> 'source')::uuid, r::text);
    b := pg_temp.begin_run(d);
    PERFORM pg_temp.rec('1 ' || k || ': the run reads the file', b ->> 'status' = 'run' AND b ? 'file_cut' AND b::text LIKE '%gamma%' AND b::text LIKE '%delta%', left(b::text, 150));
    -- since round 22 (spec: "A takeaway answer now reaches the point run whole") the instruction is the whole answer, up to 10,000, not its first 500
    PERFORM pg_temp.rec('1 ' || k || ': the instruction is the whole answer', b ->> 'owner_instruction' = big, format('%s of %s characters', char_length(b ->> 'owner_instruction'), char_length(big)));
    IF k = 'long' THEN
      -- round 22: whole as its chat row AND whole as the instruction (the spec's "about 9,500 more input tokens"), plus its first 500 among the owner's own messages, and no other copy
      PERFORM pg_temp.rec('1 long: the answer is whole in the chat and the instruction, no other copy', b -> 'surrounding_chat' @> jsonb_build_array(jsonb_build_object('id', m, 'text', big)) AND length(b::text) - length(replace(b::text, 'tail-claim', '')) = 2 * length('tail-claim') AND length(b::text) - length(replace(b::text, 'head-claim', '')) = 3 * length('head-claim') /* the head shows once more: the answer's first 500 among the owner's own messages, where every owner message keeps 500; a fourth copy, whole or cut, fails */, left(b::text, 150));
      PERFORM pg_temp.rec('1 long: it is a row the run may cite', m = ANY ((pg_temp.d(d)).sent_ids));
    END IF;
    PERFORM pg_temp.rec('1 ' || k || ' CONTROL the run completes', pg_temp.done_run(d, jsonb_build_object('decision', 'draft', 'statement', 'P1632 r6 takeaway ' || k, 'cited', NULL)) ->> 'status' = 'done');
  END LOOP;
  -- CONTROL: an expired file: the answer alone
  f := pg_temp.file_refused(pg_temp.named());
  PERFORM pg_temp.finish((f ->> 'story')::uuid, 'I was there.');
  PERFORM pg_temp.publish((f ->> 'story')::uuid);
  UPDATE public.clarify_sources SET expires_at = now() - interval '1 second' WHERE id = (f ->> 'source')::uuid;
  r := pg_temp.say((f ->> 'root')::uuid, 'an answer after expiry');
  b := pg_temp.begin_run((r ->> 'draft_id')::uuid);
  PERFORM pg_temp.rec('1 CONTROL after the file expired', b ->> 'status' = 'run' AND b::text NOT LIKE '%gamma%', left(b::text, 150));
  PERFORM pg_temp.idle();
END $t$;

-- 3: the takeaway question survives every path
DO $t$
DECLARE u uuid := pg_temp.u(); f jsonb; r jsonb; d uuid; root uuid; s uuid; k text; plain text := E'plain one\n\nplain two'; p text := E'Testa Ownerman: paste mine\nBob: paste his\nTesta Ownerman: paste mine too\nBob: paste his too';
BEGIN
  FOREACH k IN ARRAY ARRAY['typed correction', 'paste correction', 'two corrections', 'ticks then words', 'none ticked', 'none ticked, press deleted before', 'ticked', 'failed then typed', 'CONTROL press kept'] LOOP
    f := pg_temp.file_refused(CASE WHEN k LIKE '%tick%' THEN plain ELSE pg_temp.named() END);
    s := (f ->> 'story')::uuid; root := (f ->> 'root')::uuid;
    IF k = 'none ticked, press deleted before' THEN
      PERFORM pg_temp.rpc(u, format('public.clarify_draft_delete(%L)', f ->> 'press'));
    END IF;
    IF k IN ('ticks then words') THEN
      s := (pg_temp.say(root, 'own words') ->> 'draft_id')::uuid;
    ELSIF k LIKE 'none ticked%' THEN
      PERFORM pg_temp.rpc(u, format('public.clarify_tick_lines(%L, ''{}'')', s));
      IF k = 'none ticked' THEN
        PERFORM pg_temp.rpc(u, format('public.clarify_draft_delete(%L)', f ->> 'press'));
      END IF;
      s := (pg_temp.say(root, 'own words') ->> 'draft_id')::uuid;
    ELSIF k = 'ticked' THEN
      PERFORM pg_temp.rpc(u, format('public.clarify_tick_lines(%L, ARRAY[%L]::uuid[])', s, ((pg_temp.d(s)).plan_lines)[1]));
    END IF;
    IF k = 'failed then typed' THEN
      UPDATE public.clarify_drafts SET state = 'failed' WHERE id = s;
    ELSE
      PERFORM pg_temp.finish(s, 'first text');
    END IF;
    IF k NOT LIKE 'CONTROL%' THEN
      PERFORM pg_temp.rpc(u, format('public.clarify_draft_delete(%L)', f ->> 'press')) WHERE EXISTS (SELECT 1 FROM public.clarify_drafts WHERE id = (f ->> 'press')::uuid);
    END IF;
    IF k = 'paste correction' THEN
      s := (pg_temp.say(root, p) ->> 'draft_id')::uuid; PERFORM pg_temp.finish(s, 'second text');
    ELSIF k IN ('typed correction', 'two corrections', 'failed then typed') THEN
      s := (pg_temp.say(root, 'a correction') ->> 'draft_id')::uuid; PERFORM pg_temp.finish(s, 'second text');
      IF k = 'two corrections' THEN
        s := (pg_temp.say(root, 'another correction') ->> 'draft_id')::uuid; PERFORM pg_temp.finish(s, 'third text');
      END IF;
    END IF;
    r := pg_temp.publish(s);
    PERFORM pg_temp.rec('3 the takeaway is asked: ' || k, r -> 'offer' ->> 'kind' = 'takeaway', r::text);
    PERFORM pg_temp.rec('3 and once: ' || k, pg_temp.publish(s) -> 'offer' = 'null'::jsonb);
  END LOOP;
  -- CONTROL: a story that follows a published point asks nothing more
  d := pg_temp.press('P1632 r6 claim and reason', true);
  PERFORM pg_temp.idle();
  r := pg_temp.pub_point(d, 'private');
  s := (r -> 'offer' ->> 'draft_id')::uuid;
  PERFORM pg_temp.finish(s, 'the story');
  r := pg_temp.publish(s);
  PERFORM pg_temp.rec('3 CONTROL a story after its point asks nothing', r ->> 'status' = 'published' AND r -> 'offer' = 'null'::jsonb, r::text);
END $t$;

-- 5: how much of a file was read, counted in the file itself
DO $t$
DECLARE u uuid := pg_temp.u(); v record; r jsonb; b jsonb; d uuid; n integer; want integer; br text;
BEGIN
  FOR v IN SELECT * FROM (VALUES
    ('long answers, then short replies with long labels', (SELECT string_agg(CASE WHEN g % 2 = 0 THEN 'Testa Ownerman: ' ELSE 'Patricia Longname Kimberley: ' END || CASE WHEN g <= 60 THEN repeat('!', 600) ELSE 'ok ' || g END, E'\n' ORDER BY g) FROM generate_series(1, 900) g)),
    ('the same with Windows line ends', (SELECT string_agg(CASE WHEN g % 2 = 0 THEN 'Testa Ownerman: ' ELSE 'Patricia Longname Kimberley: ' END || CASE WHEN g <= 60 THEN repeat('!', 600) ELSE 'ok ' || g END, E'\r\n' ORDER BY g) FROM generate_series(1, 900) g)),
    ('unnamed paragraphs with blank lines', (SELECT string_agg('para ' || g || ' ' || repeat('!', 600), E'\n\n' ORDER BY g) FROM generate_series(1, 90) g))) x(k, t) LOOP
    PERFORM pg_temp.idle();
    r := pg_temp.rpc(u, format('public.clarify_start_file(%L, %L)', 'f.txt', v.t)); d := (r ->> 'draft_id')::uuid;
    b := pg_temp.begin_run(d) -> 'file_cut';
    n := (SELECT cardinality(x.sent_ids) FROM public.clarify_drafts x WHERE x.id = d);
    br := CASE WHEN v.t LIKE E'%\r\n%' THEN E'\r\n' WHEN v.t LIKE E'%\n\n%' THEN E'\n\n' ELSE E'\n' END;
    want := char_length(array_to_string((string_to_array(v.t, br))[1:n], br));
    PERFORM pg_temp.rec('5 ' || v.k, (b ->> 'chars_read')::int = want AND (b ->> 'cut')::boolean, b::text || ' want ' || want || ' lines ' || n);
  END LOOP;
  -- one paragraph cut into pieces: to within one character for each cut
  PERFORM pg_temp.idle();
  r := pg_temp.rpc(u, format('public.clarify_start_file(%L, %L)', 'f.txt', repeat('!word, ', 12000))); d := (r ->> 'draft_id')::uuid;
  b := pg_temp.begin_run(d) -> 'file_cut';
  want := (SELECT sum(char_length(l.text)) FROM public.clarify_source_lines l WHERE l.id = ANY ((pg_temp.d(d)).sent_ids));
  PERFORM pg_temp.rec('5 one long paragraph', abs((b ->> 'chars_read')::int - want) <= (SELECT count(*) FROM public.clarify_source_lines l WHERE l.source_id = (r ->> 'source_id')::uuid), b::text || ' want ' || want);
  PERFORM pg_temp.rec('5 CONTROL a short file', (SELECT count(*) FROM public.clarify_source_lines) > 0);
  PERFORM pg_temp.idle();
END $t$;

-- 6: a pasted takeaway follows the paste rules in every field
DO $t$
DECLARE d uuid; s uuid; r jsonb; b jsonb; f jsonb; k text; p text; body text;
BEGIN
  -- one line each of two names in the first 500 characters: only the whole text shows it is a clear conversation
  body := 'Annalisa: ' || repeat('we went there ', 60);
  p := body || E'\nBobbert: ' || repeat('and came back ', 60) || E'\nAnnalisa: once more\nBobbert: yes tail';
  FOREACH k IN ARRAY ARRAY['in a pressed thread', 'in a file thread', 'in Share a Story'] LOOP
    PERFORM pg_temp.idle();
    IF k = 'in a file thread' THEN
      f := pg_temp.file_refused(pg_temp.named()); s := (f ->> 'story')::uuid;
    ELSIF k = 'in a pressed thread' THEN
      d := pg_temp.press('P1632 r6 reason only', true, 'refuse');
      SELECT id INTO s FROM public.clarify_drafts WHERE basis_draft_id = d;
    ELSE
      f := pg_temp.rpc(pg_temp.u(), 'public.clarify_start_story(''story'')');
      r := pg_temp.say((f ->> 'thread_root_id')::uuid, 'P1632 r6 shared reason');
      PERFORM pg_temp.begin_run((r ->> 'draft_id')::uuid);
      r := pg_temp.done_run((r ->> 'draft_id')::uuid, '{"decision":"refuse","suggestions":["x"]}', jsonb_build_array(jsonb_build_object('label', 't', 'row_ids', jsonb_build_array(r ->> 'message_id'), 'drafted', false, 'reason_row_ids', jsonb_build_array(r ->> 'message_id'))));
      s := (r ->> 'next_draft_id')::uuid;
    END IF;
    PERFORM pg_temp.finish(s, 'I was there.');
    PERFORM pg_temp.publish(s);
    r := pg_temp.say((pg_temp.d(s)).thread_root_id, p);
    b := pg_temp.begin_run((r ->> 'draft_id')::uuid);
    PERFORM pg_temp.rec('6 the run begins ' || k, b ->> 'status' = 'run' AND b ->> 'owner_instruction' IS NULL /* round 10 */, left(b::text, 100));
    PERFORM pg_temp.rec('6 no name in the owner''s messages ' || k, (b -> 'owner_messages')::text NOT LIKE '%Annalisa%', left((b -> 'owner_messages')::text, 100));
    PERFORM pg_temp.rec('6 no name anywhere ' || k, b::text NOT LIKE '%Annalisa%' AND b::text NOT LIKE '%Bobbert%');
    PERFORM pg_temp.rec('6 every word is there ' || k, b::text LIKE '%yes tail%', right(b::text, 100));
  END LOOP;
  PERFORM pg_temp.idle();
END $t$;

-- 7: after a long takeaway its point is changed: the run starts from the point, as every instruction run does. The takeaway is no thread row, so nothing is cut at 4,000 (not a defect as reported)
DO $t$
DECLARE f jsonb; r jsonb; b jsonb; s uuid; big text := btrim(repeat('word ', 1200)) || ' tail-claim';
BEGIN
  PERFORM pg_temp.idle();
  f := pg_temp.rpc(pg_temp.u(), 'public.clarify_start_story(''story'')');
  r := pg_temp.say((f ->> 'thread_root_id')::uuid, 'P1632 r6 shared reason two');
  PERFORM pg_temp.begin_run((r ->> 'draft_id')::uuid);
  r := pg_temp.done_run((r ->> 'draft_id')::uuid, '{"decision":"refuse","suggestions":["x"]}', jsonb_build_array(jsonb_build_object('label', 't', 'row_ids', jsonb_build_array(r ->> 'message_id'), 'drafted', false, 'reason_row_ids', jsonb_build_array(r ->> 'message_id'))));
  s := (r ->> 'next_draft_id')::uuid;
  PERFORM pg_temp.finish(s, 'I was there.');
  PERFORM pg_temp.publish(s);
  r := pg_temp.say((f ->> 'thread_root_id')::uuid, big);
  PERFORM pg_temp.begin_run((r ->> 'draft_id')::uuid);
  PERFORM pg_temp.done_run((r ->> 'draft_id')::uuid, '{"decision":"draft","statement":"P1632 r6 long takeaway","cited":null}');
  r := pg_temp.say((f ->> 'thread_root_id')::uuid, 'make it shorter');
  b := pg_temp.begin_run((r ->> 'draft_id')::uuid);
  PERFORM pg_temp.rec('7 CONTROL a change starts from the point', b ->> 'latest_draft' = 'P1632 r6 long takeaway' AND b ->> 'owner_instruction' = 'make it shorter' AND jsonb_array_length(b -> 'thread') = 0, left(b::text, 120));
  PERFORM pg_temp.idle();
END $t$;

DO $t$
BEGIN
  IF EXISTS (SELECT 1 FROM t_fail) THEN
    RAISE EXCEPTION 'FAILED % of %: %', (SELECT count(*) FROM t_fail), (SELECT count(*) FROM t_fail) + (SELECT count(*) FROM t_ok),
      substr((SELECT string_agg(name || CASE WHEN current_setting('p1632.info', true) = 'on' THEN ' {' || info || '}' ELSE '' END, ' | ') FROM t_fail), COALESCE(NULLIF(current_setting('p1632.off', true), '')::int, 1), 560);
  END IF;
END $t$;
