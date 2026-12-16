-- P1632 test: the review fixes of round 10, one block per item. Needs p1632_helpers.sql first. Same reporting as p1632_r1_fixes.sql.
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

CREATE FUNCTION pg_temp.row_source(p_text text) RETURNS TABLE (root uuid, s uuid, ls uuid[]) LANGUAGE plpgsql AS $f$
BEGIN
  root := (public._clarify_new_root(pg_temp.u(), '{}')).id;
  s := public._clarify_source_make(pg_temp.u(), root, 'file', 'f', p_text, false, NULL);
  ls := ARRAY(SELECT l.id FROM public.clarify_source_lines l WHERE l.source_id = s ORDER BY l.n);
  RETURN NEXT;
END $f$;

CREATE FUNCTION pg_temp.st(p_root uuid, p_s uuid, p_lines uuid[], p_reason uuid[], p_prior uuid DEFAULT NULL) RETURNS uuid LANGUAGE sql AS $f$
  INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, state, story_text, owner_line_ids, source_file_id, reason_line_ids, prior_draft_id, created_at)
  VALUES (pg_temp.u(), pg_temp.conv(), p_root, pg_temp.conv(), p_root, 'story', 'done', 'written text', p_lines, p_s, p_reason, p_prior, clock_timestamp()) RETURNING id $f$;



-- 1: the owner always ticks
DO $t$
DECLARE u uuid := pg_temp.u(); f jsonb; root uuid; r jsonb; d uuid; k text; j jsonb; s uuid; p uuid; own uuid;
BEGIN
  PERFORM pg_temp.idle();
  f := pg_temp.file_refused(pg_temp.named()); s := (f ->> 'story')::uuid;
  PERFORM pg_temp.rec('1 a file that names the owner: a tick list', (pg_temp.d(s)).state = 'ticks' AND (pg_temp.d(s)).owner_line_ids = '{}', (pg_temp.d(s)).state);
  PERFORM pg_temp.rec('1 the label is kept', (SELECT q.owner_label IS NOT NULL AND q.mode = 'tick' FROM public.clarify_sources q WHERE q.id = (f ->> 'source')::uuid));
  SELECT l.id INTO own FROM public.clarify_source_lines l WHERE l.source_id = (f ->> 'source')::uuid AND l.n = 1;
  PERFORM pg_temp.rec('1 no line is the owner''s without a tick', public._clarify_line_text(own::text, u, pg_temp.d(s)) IS NULL);
  r := pg_temp.rpc(u, format('public.clarify_tick_lines(%L, ARRAY[%L]::uuid[])', s, own)); j := pg_temp.begin_run(s);
  PERFORM pg_temp.rec('1 CONTROL the ticked line is sent alone', j::text LIKE '%alpha%' AND j::text NOT LIKE '%gamma%', j::text);
  FOREACH k IN ARRAY ARRAY['story_new', 'ask', 'correction'] LOOP
    PERFORM pg_temp.idle();
    IF k = 'story_new' THEN root := (pg_temp.rpc(u, format('public.clarify_start_story(%L, %L)', 'for_point', pg_temp.point(u, 'private', 'P1632 r10 partner'))) ->> 'thread_root_id')::uuid;
    ELSE root := (public._clarify_new_root(u, '{}')).id; p := pg_temp.st(root, NULL, '{}', '{}');
      IF k = 'ask' THEN UPDATE public.clarify_drafts SET state = 'ask', story_text = NULL, offer_kind = 'reason' WHERE id = p; END IF; END IF;
    r := pg_temp.say(root, E'Testa Ownerman: p one\nBob: p two\nTesta Ownerman: p three\nBob: p four'); d := (r ->> 'draft_id')::uuid;
    PERFORM pg_temp.rec('1 a paste that names the owner: ' || k, r ->> 'state' = 'ticks' AND cardinality((pg_temp.d(d)).plan_lines) = 4 AND (pg_temp.d(d)).owner_line_ids = '{}', r::text);
  END LOOP;
  PERFORM pg_temp.idle();
  r := pg_temp.rpc(u, format('public.clarify_start_file(%L, %L)', 'f.txt', pg_temp.named())); PERFORM pg_temp.begin_run((r ->> 'draft_id')::uuid);
  PERFORM pg_temp.rec('1 the file answer says tick', r ->> 'mode' IS DISTINCT FROM 'owner_named', r::text);
  PERFORM pg_temp.idle();
  -- more than 8 lines
  root := (public._clarify_new_root(u, '{}')).id; PERFORM pg_temp.st(root, NULL, '{}', '{}');
  r := pg_temp.say(root, (SELECT string_agg(format(E'Testa Ownerman: mine %s\nPat Kim: his %s', g, g), E'\n') FROM generate_series(1, 10) g));
  PERFORM pg_temp.rec('1 CONTROL at most 8 lines', cardinality((pg_temp.d((r ->> 'draft_id')::uuid)).plan_lines) = 8);
  PERFORM pg_temp.rec('2 "Not you?" is gone', to_regprocedure('public.clarify_not_you(uuid)') IS NULL);
END $t$;

-- 3: a text that looks like a conversation never directs the model
DO $t$
DECLARE u uuid := pg_temp.u(); d uuid; b jsonb; v record; w text; root uuid; f jsonb; r jsonb; c uuid;
BEGIN
  FOR v IN SELECT * FROM (VALUES ('two labels', E'Anna: pastedword one\nBob: pastedword two', true), ('clear', E'Anna: pastedword a\nBob: b\nAnna: c\nBob: d', true), ('numbered', E'1) anna: pastedword a\n2) bob: b', true), ('one colon line', 'Shorter: drop this pastedword', false), ('one colon line of several', E'Keep the first half pastedword\nShorter: drop this\nand no names', false), ('a name and a colon', 'Anna: pastedword', false), ('CONTROL plain', E'pastedword make it\nshorter', false)) x(k, t, n) LOOP
    FOREACH w IN ARRAY ARRAY['thread', 'file', 'new point'] LOOP
      PERFORM pg_temp.idle();
      IF w = 'thread' THEN d := pg_temp.press('P1632 r10 ' || v.k, false); root := (pg_temp.d(d)).thread_root_id;
      ELSIF w = 'file' THEN f := pg_temp.rpc(u, format('public.clarify_start_file(%L, %L)', 'f.txt', pg_temp.named())); d := (f ->> 'draft_id')::uuid; root := (f ->> 'thread_root_id')::uuid;
        PERFORM pg_temp.begin_run(d); PERFORM pg_temp.done_run(d, '{"decision":"draft","statement":"P1632 r10 f","cited":null}');
      ELSE root := (pg_temp.rpc(u, format('public.clarify_start_chat(%L, false)', pg_temp.conv())) ->> 'thread_root_id')::uuid; CONTINUE WHEN root IS NULL; END IF;
      r := pg_temp.say(root, v.t); c := (r ->> 'draft_id')::uuid; b := pg_temp.begin_run(c);
      PERFORM pg_temp.rec('3 instruction: ' || w || ' ' || v.k, b ->> 'status' = 'run' AND b ->> 'owner_instruction' IS NOT DISTINCT FROM CASE WHEN NOT v.n THEN v.t END, left(b::text, 100) || COALESCE(b ->> 'owner_instruction', 'none'));
      PERFORM pg_temp.rec('3 owner_messages: ' || w || ' ' || v.k, ((b ->> 'owner_messages') LIKE '%pastedword%') <> v.n AND (b -> 'owner_messages' @> jsonb_build_array(v.t)) <> v.n, b ->> 'owner_messages');
    END LOOP;
  END LOOP;
  -- an ordinary answer edited into one
  PERFORM pg_temp.idle();
END $t$;

-- 4: a pasted reply edited to plain words
DO $t$
DECLARE u uuid := pg_temp.u(); root uuid; r jsonb; d uuid; m uuid; j jsonb; k text; n uuid;
  pst text := E'Anna: p one\nBob: p two\nAnna: p three\nBob: p four';
BEGIN
  FOREACH k IN ARRAY ARRAY['plain, then ticked', 'plain, then a correction', 'plain, then answered', 'CONTROL still a paste', 'CONTROL deleted'] LOOP
    PERFORM pg_temp.idle();
    root := (public._clarify_new_root(u, '{}')).id; PERFORM pg_temp.st(root, NULL, '{}', '{}');
    r := pg_temp.say(root, pst); d := (r ->> 'draft_id')::uuid; m := (r ->> 'message_id')::uuid;
    IF k LIKE '%correction' THEN PERFORM pg_temp.rpc(u, format('public.clarify_tick_lines(%L, ARRAY[%L]::uuid[])', d, ((pg_temp.d(d)).plan_lines)[1])); PERFORM pg_temp.begin_run(d);
      PERFORM pg_temp.done_run(d, jsonb_build_object('decision', 'story', 'text', 'old story', 'cited', jsonb_build_array(((pg_temp.d(d)).sent_ids)[1]))); END IF;
    UPDATE public.chat_messages SET edited_at = CASE WHEN k NOT LIKE '%deleted' THEN clock_timestamp() + interval '1 second' END, deleted_at = CASE WHEN k LIKE '%deleted' THEN clock_timestamp() + interval '1 second' END,
      body = CASE WHEN k LIKE 'plain%' THEN 'my new words' WHEN k LIKE '%paste' THEN E'Cara: z one\nDan: z two' END WHERE id = m;
    IF k LIKE '%correction' OR k LIKE '%answered' THEN
      IF k LIKE '%answered' THEN PERFORM pg_temp.rpc(u, format('public.clarify_tick_lines(%L, ''{}'')', d)); END IF;
      d := (pg_temp.say(root, 'typed after') ->> 'draft_id')::uuid;
    ELSE PERFORM pg_temp.rpc(u, format('public.clarify_tick_lines(%L, ARRAY[%L]::uuid[])', d, ((pg_temp.d(d)).plan_lines)[1])); END IF;
    j := pg_temp.begin_run(d);
    IF k LIKE 'plain%' THEN
      PERFORM pg_temp.rec('4 the new words are sent: ' || k, j ->> 'status' = 'run' AND j::text LIKE '%my new words%' AND j::text NOT LIKE '%p one%' AND j -> 'previous_story' IS NOT DISTINCT FROM CASE WHEN k LIKE '%correction' THEN 'null'::jsonb ELSE j -> 'previous_story' END AND (k LIKE '%ticked' OR j ->> 'owner_instruction' = 'typed after'), j::text);
    ELSE
      PERFORM pg_temp.rec('4 ' || k, j::text NOT LIKE '%p one%' AND j::text NOT LIKE '%z one%' AND (pg_temp.d(d)).state = 'ask', j::text || (pg_temp.d(d)).state);
    END IF;
  END LOOP;
  PERFORM pg_temp.idle();
END $t$;


DO $t$
BEGIN
  IF EXISTS (SELECT 1 FROM t_fail) THEN
    RAISE EXCEPTION 'FAILED % of %: %', (SELECT count(*) FROM t_fail), (SELECT count(*) FROM t_fail) + (SELECT count(*) FROM t_ok),
      substr((SELECT string_agg(name || CASE WHEN current_setting('p1632.info', true) = 'on' THEN ' {' || info || '}' ELSE '' END, ' | ') FROM t_fail), COALESCE(NULLIF(current_setting('p1632.off', true), '')::int, 1), 560);
  END IF;
END $t$;
