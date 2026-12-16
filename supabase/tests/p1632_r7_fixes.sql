-- P1632 test: the review fixes of round 7, one block per item. Needs p1632_helpers.sql first. Same reporting as p1632_r1_fixes.sql.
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

CREATE FUNCTION pg_temp.row_source(p_text text) RETURNS TABLE (root uuid, s uuid, ls uuid[]) LANGUAGE plpgsql AS $f$
BEGIN
  root := (public._clarify_new_root(pg_temp.u(), '{}')).id;
  s := public._clarify_source_make(pg_temp.u(), root, 'file', 'f', p_text, false, NULL);
  ls := ARRAY(SELECT l.id FROM public.clarify_source_lines l WHERE l.source_id = s ORDER BY l.n);
  RETURN NEXT;
END $f$;

-- 2: a file's statement does not tie an unrelated draft to the file
DO $t$
DECLARE u uuid := pg_temp.u(); f jsonb; b jsonb; r jsonb; d uuid; e uuid; m uuid; p uuid;
BEGIN
  PERFORM pg_temp.idle();
  f := pg_temp.rpc(u, format('public.clarify_start_file(%L, %L)', 'f.txt', pg_temp.named())); e := (f ->> 'draft_id')::uuid;
  PERFORM pg_temp.begin_run(e); PERFORM pg_temp.done_run(e, '{"decision":"draft","statement":"P1632 r7 from the file","cited":null}');
  d := pg_temp.press('P1632 r7 plain words', false);
  PERFORM pg_temp.rec('2 an unrelated draft is not tied', cardinality((pg_temp.d(d)).source_ids) = 0, (pg_temp.d(d)).source_ids::text);
  r := pg_temp.rpc(u, format('public.clarify_start(%L)', pg_temp.msg(u, 'P1632 r7 more plain words'))); b := pg_temp.begin_run((r ->> 'draft_id')::uuid);
  PERFORM pg_temp.rec('2 the file statement is not sent', b::text NOT LIKE '%r7 from the file%');
  PERFORM pg_temp.rec('2 CONTROL the plain statement is', b::text LIKE '%P1632 claim ' || d || '%');
  UPDATE public.clarify_drafts SET state = 'failed' WHERE id = (r ->> 'draft_id')::uuid;
  r := pg_temp.say((f ->> 'thread_root_id')::uuid, 'another one'); b := pg_temp.begin_run((r ->> 'draft_id')::uuid);
  PERFORM pg_temp.rec('2 CONTROL the file''s own thread sends it', b -> 'already_drafted' @> '["P1632 r7 from the file"]' AND (pg_temp.d((r ->> 'draft_id')::uuid)).source_ids @> ARRAY[(f ->> 'source_id')::uuid], b ->> 'already_drafted');
  PERFORM pg_temp.idle();
  -- the same pasted message pressed again: its statement is sent, and the draft is tied to both readings of the paste
  m := pg_temp.msg(u, E'Anna: one P1632 r7\nBob: two\nAnna: three\nBob: four');
  r := pg_temp.rpc(u, format('public.clarify_start(%L)', m)); d := (r ->> 'draft_id')::uuid; PERFORM pg_temp.begin_run(d);
  PERFORM pg_temp.done_run(d, '{"decision":"draft","statement":"P1632 r7 from the paste","cited":null}');
  INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id) VALUES (u, pg_temp.conv(), (public._clarify_new_root(u, '{}')).id, pg_temp.conv(), m) RETURNING id INTO p;
  b := pg_temp.begin_run(p);
  PERFORM pg_temp.rec('2 CONTROL the same paste again sends it', b -> 'already_drafted' @> '["P1632 r7 from the paste"]' AND (pg_temp.d(p)).source_ids @> (pg_temp.d(d)).source_ids, b ->> 'already_drafted');
  PERFORM pg_temp.idle();
END $t$;

-- 4: in an unclear text every labelled line starts a tick candidate
DO $t$
DECLARE v record; j jsonb;
BEGIN
  FOR v IN SELECT * FROM (VALUES
    ('weak', E'Anna: one\nBob: two\nAnna: three\nBob: four\nQ: five', 5),
    ('lower', E'Anna: one\nBob: two\nAnna: three\nBob: four\nzed: five\nand more', 6),
    ('CONTROL plain line', E'Anna: one\nand more\nBob: two\nhttps://x.org', 4)) x(k, t, n) LOOP
    j := public._clarify_label_blocks(v.t);
    PERFORM pg_temp.rec('4 blocks: ' || v.k, jsonb_array_length(j) = v.n, j::text);
    PERFORM pg_temp.rec('4 CONTROL no words lost: ' || v.k, regexp_replace((SELECT string_agg(e ->> 'text', '' ORDER BY o) FROM jsonb_array_elements(j) WITH ORDINALITY q(e, o)), '\s', '', 'g') = regexp_replace(v.t, '\s', '', 'g'), j::text);
  END LOOP;
  j := public._clarify_label_blocks(E'Anna: one\nBob: two\nAnna: three\nBob: four\nQ: five');
  PERFORM pg_temp.rec('4 its own speaker', j -> 4 ->> 'speaker' IS DISTINCT FROM j -> 3 ->> 'speaker', j::text);
END $t$;

-- 6: the instruction follows the posted answer. 7e: no source row is left when the spending cap is reached. 5: a held answer
DO $t$
DECLARE u uuid := pg_temp.u(); f jsonb; b jsonb; d uuid; m uuid; k text; w text; s0 bigint; sp uuid; def text; def2 text; t0 text; big text := 'head-claim ' || btrim(repeat('start ', 300)) || ' tail-claim'; pst text := E'Anna: one start\nBob: two\nAnna: three\nBob: ' || btrim(repeat('four ', 200));
BEGIN
  FOREACH w IN ARRAY ARRAY['file', 'press'] LOOP
    FOREACH k IN ARRAY ARRAY['kept', 'deleted', 'edited', 'edited to a paste', 'capped'] LOOP
      PERFORM pg_temp.idle();
      IF w = 'file' THEN
        f := pg_temp.file_refused(pg_temp.named()); sp := (f ->> 'story')::uuid;
      ELSE
        d := pg_temp.press('P1632 r7 reason ' || k, true, 'refuse');
        SELECT x.id, jsonb_build_object('root', x.thread_root_id) INTO sp, f FROM public.clarify_drafts x WHERE x.basis_draft_id = d AND x.kind = 'story';
      END IF;
      PERFORM pg_temp.finish(sp, 'I was there.'); PERFORM pg_temp.publish(sp);
      b := pg_temp.say((f ->> 'root')::uuid, CASE k WHEN 'capped' THEN pst ELSE big END); d := (b ->> 'draft_id')::uuid; m := (b ->> 'message_id')::uuid;
      IF k = 'deleted' THEN UPDATE public.chat_messages SET deleted_at = now(), body = NULL WHERE id = m;
      ELSIF k = 'edited' THEN UPDATE public.chat_messages SET edited_at = now(), body = 'the new wording' WHERE id = m;
      ELSIF k = 'edited to a paste' THEN UPDATE public.chat_messages SET edited_at = now(), body = E'Anna: new one\nBob: new two\nAnna: new three\nBob: new four' WHERE id = m; END IF;
      IF k = 'capped' THEN
        SELECT count(*) INTO s0 FROM public.clarify_sources WHERE owner_id = u;
        SELECT pg_get_functiondef(p.oid), pg_get_function_arguments(p.oid) INTO def, t0 FROM pg_proc p WHERE p.proname = '_mirror_reserve' AND p.pronamespace = 'public'::regnamespace;
        EXECUTE regexp_replace(def, 'AS \$function\$.*$', 'AS $function$ BEGIN RETURN NULL; END $function$');
        b := pg_temp.begin_run(d);
        PERFORM pg_temp.rec('7e no source row when capped: ' || w, b ->> 'status' = 'capped' AND (SELECT count(*) FROM public.clarify_sources WHERE owner_id = u) = s0, b::text);
        EXECUTE def;
        UPDATE public.clarify_drafts SET state = 'queued', error_code = NULL WHERE id = d;
        b := pg_temp.begin_run(d);
        PERFORM pg_temp.rec('7e CONTROL run when not capped: ' || w, b ->> 'status' = 'run' AND b::text LIKE '%four%' AND b::text NOT LIKE '%Anna:%' AND EXISTS (SELECT 1 FROM public.clarify_sources s JOIN public.clarify_drafts x ON s.id = ANY (x.source_ids) WHERE x.id = d AND s.message_id = m)
          AND EXISTS (SELECT 1 FROM public.clarify_source_lines l JOIN public.clarify_sources s ON s.id = l.source_id WHERE s.message_id = m AND l.id = ANY ((pg_temp.d(d)).sent_ids)), left(b::text, 150));
      ELSE
        IF k = 'kept' THEN -- another call holds the answer's row (simulated: the lock pass of this run does not see it)
          SELECT pg_get_functiondef('public._clarify_reply_held(public.clarify_drafts)'::regprocedure) INTO def; -- round 8: the check is one function
          def2 := regexp_replace(def, 'AS \$function\$.*$', 'AS $function$ BEGIN RETURN true; END $function$');
          EXECUTE def2; b := pg_temp.begin_run(d); EXECUTE def;
          IF w = 'press' THEN PERFORM pg_temp.rec('5 a held answer is busy', def2 <> def AND b ->> 'status' = 'busy', left(b::text, 150)); END IF;
          UPDATE public.clarify_drafts SET state = 'queued', started_at = NULL WHERE id = d;
        END IF;
        b := pg_temp.begin_run(d);
        PERFORM pg_temp.rec('6 ' || w || ' ' || k, CASE WHEN k IN ('deleted', 'edited to a paste') THEN (pg_temp.d(d)).state = 'ask' /* round 9 */ ELSE b ->> 'status' = 'run' END AND CASE k WHEN 'kept' THEN b ->> 'owner_instruction' = big /* round 22: the whole answer, once more as its message, and its first 500 among the owner's messages */ AND length(b::text) - length(replace(b::text, 'tail-claim', '')) = 2 * length('tail-claim') AND length(b::text) - length(replace(b::text, 'head-claim', '')) = 3 * length('head-claim') /* the third head: its first 500 among the owner's own messages (each keeps 500); a fourth copy, whole or cut, fails */
          WHEN 'deleted' THEN b ->> 'owner_instruction' IS NULL AND b::text NOT LIKE '%start start%' WHEN 'edited' THEN b ->> 'owner_instruction' = 'the new wording' AND b::text NOT LIKE '%start start%'
          ELSE b::text NOT LIKE '%new one%' END, format('%s characters, state %s: %s', char_length(b ->> 'owner_instruction'), (pg_temp.d(d)).state, left(b::text, 120)));
      END IF;
    END LOOP;
  END LOOP;
  -- an ordinary instruction
  PERFORM pg_temp.idle();
  d := pg_temp.press('P1632 r7 instr', false);
  b := pg_temp.begin_run((pg_temp.say((pg_temp.d(d)).thread_root_id, 'make it shorter') ->> 'draft_id')::uuid);
  PERFORM pg_temp.rec('6 CONTROL an ordinary instruction', b ->> 'owner_instruction' = 'make it shorter', left(b::text, 100));
  PERFORM pg_temp.idle();
END $t$;

-- 7b: two labels, over all ticks of one source. 7d: an answer to a plain question keeps the file
DO $t$
DECLARE u uuid := pg_temp.u(); f record; g record; d uuid; r jsonb; n uuid;
BEGIN
  PERFORM pg_temp.idle();
  SELECT * INTO f FROM pg_temp.row_source(E'Anna: one\nBob: two\nAnna: three\nBob: four');
  g := f;
  SELECT NULL::uuid AS root, public._clarify_source_make(u, f.root, 'paste', NULL, E'Cara: one\nDan: two\nCara: three\nDan: four', false, NULL) AS s, NULL::uuid[] AS ls INTO g;
  g.ls := ARRAY(SELECT l.id FROM public.clarify_source_lines l WHERE l.source_id = g.s ORDER BY l.n);
  INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, state, plan_lines, ticked_line_ids, owner_line_ids, source_file_id)
  VALUES (u, pg_temp.conv(), f.root, pg_temp.conv(), f.root, 'story', 'ticks', f.ls, f.ls[1:1], f.ls[1:1], f.s) RETURNING id INTO d;
  r := pg_temp.rpc(u, format('public.clarify_tick_lines(%L, ARRAY[%L]::uuid[])', d, f.ls[2]));
  PERFORM pg_temp.rec('7b earlier ticks of the source count', (r ->> 'two_labels')::boolean, r::text);
  UPDATE public.clarify_drafts SET state = 'ticks', plan_lines = g.ls, ticked_line_ids = f.ls[1:1] WHERE id = d;
  r := pg_temp.rpc(u, format('public.clarify_tick_lines(%L, ARRAY[%L]::uuid[])', d, g.ls[1]));
  PERFORM pg_temp.rec('7b CONTROL one name in each source, answer', NOT (r ->> 'two_labels')::boolean, r::text);
  r := pg_temp.rpc(u, format('public.get_clarify_thread(%L)', f.root));
  PERFORM pg_temp.rec('7b one name in each source, card', r -> 'drafts' -> 0 ->> 'two_labels' = 'false', left(r::text, 150));
  UPDATE public.clarify_drafts SET ticked_line_ids = f.ls[1:2] WHERE id = d;
  r := pg_temp.rpc(u, format('public.get_clarify_thread(%L)', f.root));
  PERFORM pg_temp.rec('7b CONTROL two names in one source, card', r -> 'drafts' -> 0 ->> 'two_labels' = 'true', left(r::text, 150));
  PERFORM pg_temp.idle();
  SELECT * INTO f FROM pg_temp.row_source(E'plain one\n\nplain two');
  INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, state, source_file_id, offer_kind)
  VALUES (u, pg_temp.conv(), f.root, pg_temp.conv(), f.root, 'story', 'ask', f.s, 'reason');
  n := (pg_temp.say(f.root, 'my own words') ->> 'draft_id')::uuid;
  PERFORM pg_temp.rec('7d the file is kept', (pg_temp.d(n)).source_file_id = f.s);
  PERFORM pg_temp.finish(n, 'text');
  PERFORM pg_temp.idle();
END $t$;

-- 8: an answer sent while the file was live
DO $t$
DECLARE u uuid := pg_temp.u(); f jsonb; b jsonb; d uuid; k text; big text := btrim(repeat('word ', 1200)) || ' tail-claim';
BEGIN
  FOREACH k IN ARRAY ARRAY['worker first', 'cleanup first', 'CONTROL not a takeaway'] LOOP
    PERFORM pg_temp.idle();
    f := pg_temp.file_refused(pg_temp.named());
    IF k NOT LIKE 'CONTROL%' THEN
      PERFORM pg_temp.finish((f ->> 'story')::uuid, 'I was there.'); PERFORM pg_temp.publish((f ->> 'story')::uuid);
      d := (pg_temp.say((f ->> 'root')::uuid, big) ->> 'draft_id')::uuid;
    ELSE
      PERFORM pg_temp.idle(); d := (f ->> 'press')::uuid; UPDATE public.clarify_drafts SET state = 'queued' WHERE id = d;
    END IF;
    UPDATE public.clarify_sources SET expires_at = now() - interval '1 second' WHERE id = (f ->> 'source')::uuid;
    IF k = 'cleanup first' THEN PERFORM public._clarify_source_expire(); END IF;
    b := pg_temp.begin_run(d);
    IF k LIKE 'CONTROL%' THEN
      PERFORM pg_temp.rec('8 ' || k, b ->> 'status' = 'gone', left(b::text, 150));
    ELSE
      PERFORM pg_temp.rec('8 it runs on the whole answer: ' || k, b ->> 'status' = 'run' AND b::text LIKE '%tail-claim%' AND b::text NOT LIKE '%gamma%', left(b::text, 150));
      PERFORM pg_temp.done_run(d, jsonb_build_object('decision', 'draft', 'statement', 'P1632 r7 after expiry ' || k, 'cited', NULL));
      PERFORM public._clarify_source_expire();
      PERFORM pg_temp.rec('8 its point stays: ' || k, (pg_temp.d(d)).point_id IS NOT NULL);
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
