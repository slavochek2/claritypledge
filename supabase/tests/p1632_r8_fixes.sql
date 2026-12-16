-- P1632 test: the review fixes of round 8, one block per item. Needs p1632_helpers.sql first. Same reporting as p1632_r1_fixes.sql.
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

CREATE FUNCTION pg_temp.st(p_root uuid, p_s uuid, p_lines uuid[], p_reason uuid[], p_prior uuid DEFAULT NULL) RETURNS uuid LANGUAGE sql AS $f$
  INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, state, story_text, owner_line_ids, ticked_line_ids, source_file_id, reason_line_ids, prior_draft_id, created_at)
  VALUES (pg_temp.u(), pg_temp.conv(), p_root, pg_temp.conv(), p_root, 'story', 'done', 'written text', p_lines, p_lines, p_s, p_reason, p_prior, clock_timestamp()) RETURNING id $f$;

-- 1: in an unclear text every line is a candidate
DO $t$
DECLARE v record; j jsonb; s uuid;
BEGIN
  FOR v IN SELECT * FROM (VALUES
    ('numbered', E'Anna: one\n1) Bob: two\nAnna: three\n2) Bob: four', 4), ('unlabelled', E'Anna: one\nand more\n\n  \nBob: two\r\nend', 4), ('plain file', E'one\ntwo\n\nthree', 3)) x(k, t, n) LOOP
    j := public._clarify_label_blocks(v.t);
    PERFORM pg_temp.rec('1 lines: ' || v.k, jsonb_array_length(j) = v.n, j::text);
    PERFORM pg_temp.rec('1 CONTROL no words lost: ' || v.k, regexp_replace((SELECT string_agg(e ->> 'text', '' ORDER BY o) FROM jsonb_array_elements(j) WITH ORDINALITY q(e, o)), '\s', '', 'g') = regexp_replace(v.t, '\s', '', 'g'), j::text);
  END LOOP;
  j := public._clarify_label_blocks(E'Anna: one\nand more\nBob: two\nend');
  PERFORM pg_temp.rec('1 CONTROL speakers and end', j -> 0 ->> 'speaker' = j -> 1 ->> 'speaker' AND j -> 2 ->> 'speaker' IS DISTINCT FROM j -> 1 ->> 'speaker' AND (j -> 3 ->> 'end')::int = 31, j::text);
  s := public._clarify_source_make(pg_temp.u(), (public._clarify_new_root(pg_temp.u(), '{}')).id, 'file', 'f', E'Anna: one\n' || repeat('A long sentence here. ', 200), false, NULL);
  PERFORM pg_temp.rec('1 CONTROL a long line is still cut', (SELECT count(*) > 3 AND max(char_length(text)) <= 1500 FROM public.clarify_source_lines WHERE source_id = s));
END $t$;

-- 4: the previous story, after a correction was deleted or edited. (9b, an answer edited into a paste, is r9 item 2)
DO $t$
DECLARE u uuid := pg_temp.u(); root uuid; a uuid; b uuid; m uuid; c uuid; k text; r jsonb; j jsonb;
BEGIN
  FOREACH k IN ARRAY ARRAY['kept', 'deleted', 'edited', 'edited before the run'] LOOP
    PERFORM pg_temp.idle();
    root := (public._clarify_new_root(u, '{}')).id; a := pg_temp.st(root, NULL, '{}', '{}');
    r := pg_temp.say(root, 'a detail'); b := (r ->> 'draft_id')::uuid; m := (r ->> 'message_id')::uuid;
    IF k = 'edited before the run' THEN UPDATE public.chat_messages SET edited_at = clock_timestamp(), body = 'another detail' WHERE id = m; END IF;
    PERFORM pg_temp.finish(b, 'story with a detail');
    UPDATE public.clarify_drafts SET started_at = clock_timestamp() WHERE id = b;
    IF k = 'deleted' THEN UPDATE public.chat_messages SET deleted_at = clock_timestamp(), body = NULL WHERE id = m;
    ELSIF k = 'edited' THEN UPDATE public.chat_messages SET edited_at = clock_timestamp(), body = 'another detail' WHERE id = m; END IF;
    c := (pg_temp.say(root, 'more') ->> 'draft_id')::uuid; j := pg_temp.begin_run(c);
    PERFORM pg_temp.rec('4 ' || k, (j ->> 'previous_story' IS NOT DISTINCT FROM 'story with a detail') = (k IN ('kept', 'edited before the run')) AND j ->> 'status' = 'run', j::text);
  END LOOP;
  PERFORM pg_temp.idle();
END $t$;

-- 5: a published point of a file. 6: "New point" offers its story
DO $t$
DECLARE u uuid := pg_temp.u(); f jsonb; b jsonb; r jsonb; e uuid; p uuid; k text;
BEGIN
  PERFORM pg_temp.idle();
  f := pg_temp.rpc(u, format('public.clarify_start_file(%L, %L)', 'f.txt', pg_temp.named())); e := (f ->> 'draft_id')::uuid;
  PERFORM pg_temp.begin_run(e); PERFORM pg_temp.done_run(e, '{"decision":"draft","statement":"P1632 r8 from the file","cited":null}');
  r := pg_temp.pub_point(e, 'private');
  PERFORM pg_temp.rec('5 CONTROL published', r ->> 'status' = 'published', r::text);
  p := pg_temp.press('P1632 r8 plain', false); r := pg_temp.pub_point(p, 'private');
  r := pg_temp.rpc(u, format('public.clarify_start(%L)', pg_temp.msg(u, 'P1632 r8 unrelated'))); b := pg_temp.begin_run((r ->> 'draft_id')::uuid);
  PERFORM pg_temp.rec('5 the file''s published point is not sent', b::text NOT LIKE '%r8 from the file%');
  PERFORM pg_temp.rec('5 CONTROL a plain published point is', b::text LIKE '%P1632 claim ' || p || '%', b ->> 'already_drafted');
  FOREACH k IN ARRAY ARRAY['verified', 'CONTROL unverified'] LOOP
    PERFORM pg_temp.idle();
    f := pg_temp.rpc(u, format('public.clarify_start_chat(%L, false)', pg_temp.conv()));
    UPDATE public.profiles SET is_verified = (k = 'verified') WHERE id = u;
    r := pg_temp.say((f ->> 'thread_root_id')::uuid, 'P1632 r8 a typed claim ' || k); e := (r ->> 'draft_id')::uuid;
    PERFORM pg_temp.begin_run(e); PERFORM pg_temp.done_run(e, '{"decision":"draft","statement":"P1632 r8 typed","cited":null}'::jsonb || jsonb_build_object('statement', 'P1632 r8 typed ' || k));
    PERFORM pg_temp.rec('6 plan: ' || k, (pg_temp.d(e)).story_plan = CASE k WHEN 'verified' THEN 'ask' ELSE 'none' END, f::text || r::text);
    UPDATE public.profiles SET is_verified = true WHERE id = u;
    IF k = 'verified' THEN
      r := pg_temp.pub_point(e, 'private');
      PERFORM pg_temp.rec('6 Publish asks for the story', r -> 'offer' ->> 'kind' = 'reason', r::text);
    END IF;
  END LOOP;
  PERFORM pg_temp.idle();
END $t$;

-- 7: topic reads and an edited paste
DO $t$
DECLARE u uuid := pg_temp.u(); m uuid; r jsonb; d uuid; l uuid; s uuid;
BEGIN
  PERFORM pg_temp.idle();
  m := pg_temp.msg(u, E'Anna: topicword\nBob: two\nAnna: three\nBob: four');
  d := (pg_temp.rpc(u, format('public.clarify_start(%L)', m)) ->> 'draft_id')::uuid; PERFORM pg_temp.begin_run(d);
  SELECT z.id INTO l FROM public.clarify_source_lines z JOIN public.clarify_sources q ON q.id = z.source_id WHERE q.message_id = m AND z.n = 1;
  PERFORM pg_temp.done_run(d, '{"decision":"refuse","suggestions":["x"]}', jsonb_build_array(jsonb_build_object('label', 'one', 'row_ids', jsonb_build_array(l), 'drafted', false, 'reason_row_ids', '[]'::jsonb)));
  SELECT id INTO s FROM public.clarify_topic_sets WHERE press_draft_id = d;
  PERFORM pg_temp.rec('7 CONTROL the lines are read', public._clarify_topic_rows(s)::text LIKE '%topicword%', public._clarify_topic_rows(s)::text);
  UPDATE public.chat_messages SET edited_at = clock_timestamp() + interval '1 second', body = 'plain now' WHERE id = m;
  PERFORM pg_temp.rec('7 an edited paste''s old lines are not', public._clarify_topic_rows(s)::text NOT LIKE '%topicword%');
  PERFORM pg_temp.idle();
END $t$;

-- 8: a short takeaway that another call holds. 9a: an answer whose paste expired. 9c: a short pasted takeaway
DO $t$
DECLARE u uuid := pg_temp.u(); f jsonb; b jsonb; d uuid; sp uuid; m uuid; w text; k text; def text;
BEGIN
  FOREACH w IN ARRAY ARRAY['file', 'press'] LOOP
    FOREACH k IN ARRAY ARRAY['held', 'paste', 'expired paste'] LOOP
      CONTINUE WHEN w = 'press' AND k = 'expired paste';
      PERFORM pg_temp.idle();
      IF w = 'file' THEN
        f := pg_temp.file_refused(pg_temp.named()); sp := (f ->> 'story')::uuid;
      ELSE
        d := pg_temp.press('P1632 r8 reason ' || k, true, 'refuse');
        SELECT x.id, jsonb_build_object('root', x.thread_root_id) INTO sp, f FROM public.clarify_drafts x WHERE x.basis_draft_id = d AND x.kind = 'story';
      END IF;
      PERFORM pg_temp.finish(sp, 'I was there.'); PERFORM pg_temp.publish(sp);
      b := pg_temp.say((f ->> 'root')::uuid, CASE WHEN k = 'held' THEN 'short one' ELSE E'Anna: short\nBob: two\nAnna: three\nBob: four' END); d := (b ->> 'draft_id')::uuid; m := (b ->> 'message_id')::uuid;
      IF k = 'held' THEN
        IF to_regprocedure('public._clarify_reply_held(public.clarify_drafts)') IS NOT NULL THEN
          SELECT pg_get_functiondef('public._clarify_reply_held(public.clarify_drafts)'::regprocedure) INTO def;
          EXECUTE regexp_replace(def, 'AS \$function\$.*$', 'AS $function$ BEGIN RETURN true; END $function$'); -- another call holds the row (simulated)
        END IF;
        b := pg_temp.begin_run(d);
        IF def IS NOT NULL THEN EXECUTE def; END IF;
        PERFORM pg_temp.rec('8 a held short answer is busy: ' || w, b ->> 'status' = 'busy', left(b::text, 100));
        UPDATE public.clarify_drafts SET state = 'queued', started_at = NULL WHERE id = d;
        PERFORM pg_temp.rec('8 CONTROL not held: ' || w, pg_temp.begin_run(d) ->> 'status' = 'run');
      ELSIF k = 'paste' THEN
        b := pg_temp.begin_run(d);
        PERFORM pg_temp.rec('9c the paste is a source of the draft: ' || w, EXISTS (SELECT 1 FROM public.clarify_sources s JOIN public.clarify_drafts x ON s.id = ANY (x.source_ids) WHERE x.id = d AND s.message_id = m) AND b::text NOT LIKE '%Anna:%', left(b::text, 100));
      ELSE
        PERFORM public._clarify_source_make(u, (f ->> 'root')::uuid, 'paste', NULL, E'Anna: short\nBob: two\nAnna: three\nBob: four', false, NULL, m);
        UPDATE public.clarify_sources SET expires_at = now() - interval '1 second' WHERE thread_root_id = (f ->> 'root')::uuid;
        b := pg_temp.begin_run(d);
        PERFORM pg_temp.rec('9a an expired paste is not sent again', b ->> 'status' = 'gone', left(b::text, 100));
      END IF;
    END LOOP;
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
