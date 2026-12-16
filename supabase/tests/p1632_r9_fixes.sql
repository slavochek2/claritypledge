-- P1632 test: the review fixes of round 9, one block per item. Needs p1632_helpers.sql first. Same reporting as p1632_r1_fixes.sql.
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


-- 1: text with speaker turns of any shape is never one answer of the owner's
DO $t$
DECLARE v record; root uuid; r jsonb; d uuid;
BEGIN
  FOR v IN SELECT * FROM (VALUES
    ('numbers', E'1) Anna: I left\n2) Bob: I stayed', true), ('dashes', E'- anna: I left\n- bob: I stayed', true), ('times', E'[10:02] Anna - I left\n[10:03] anna: so\n10.04 | bob: yes', true),
    ('arrows', E'-> Anna: I left\n-> Bob: I stayed', true), ('emoji', E'🙂 anna: I left\n🙂 bob: stayed', true), ('full-width', E'1) 安娜：一\n2) 博：二', true), ('brackets', E'(a) the other one: I left\n(b) me: I stayed', true),
    ('CONTROL plain lines', E'I left in May.\nIt was hard.\n\nThen I came back.', false), ('CONTROL one colon', E'I left in May.\nThe reason: money.\nThen I came back.', false),
    ('CONTROL web and clock', E'See https://x.org now\nand http://y.org\nat 10:30 we met\nat 11:45 we left', false), ('CONTROL late colons', E'I left the company in May after a very long talk with my boss about this: money\nI came back in June after another very long talk with my boss about that: money', false),
    ('CONTROL list', E'- I left\n- I came back\n1) first\n2) second', false)) x(k, t, n) LOOP
    PERFORM pg_temp.idle();
    root := (pg_temp.rpc(pg_temp.u(), format('public.clarify_start_story(%L, %L)', 'for_point', pg_temp.point(pg_temp.u(), 'private', 'P1632 r9 partner ' || v.k))) ->> 'thread_root_id')::uuid;
    r := pg_temp.say(root, v.t); d := (r ->> 'draft_id')::uuid;
    PERFORM pg_temp.rec('1 ' || v.k, CASE WHEN v.n THEN r ->> 'state' = 'ticks' AND (pg_temp.d(d)).reply_text IS NULL ELSE r ->> 'state' = 'queued' AND (pg_temp.d(d)).reply_text = v.t END, r::text);
    IF NOT v.n THEN PERFORM pg_temp.rec('1 whole: ' || v.k, pg_temp.begin_run(d) ->> 'owner_instruction' = v.t); END IF;
  END LOOP;
  PERFORM pg_temp.idle();
END $t$;

-- 2: edited replies
DO $t$
DECLARE u uuid := pg_temp.u(); root uuid; a uuid; b uuid; m uuid; c uuid; k text; r jsonb; j jsonb; s uuid; def text;
  pst text := E'Anna: new one\nBob: new two\nAnna: new three\nBob: new four'; nam text := E'Testa Ownerman: new one\nBob: new two\nTesta Ownerman: new three\nBob: new four';
BEGIN
  FOREACH k IN ARRAY ARRAY['paste', 'named', 'one label', 'numbered', 'plain', 'deleted', 'gone'] LOOP
    PERFORM pg_temp.idle();
    root := (public._clarify_new_root(u, '{}')).id; a := pg_temp.st(root, NULL, '{}', '{}');
    r := pg_temp.say(root, 'a detail'); b := (r ->> 'draft_id')::uuid; m := (r ->> 'message_id')::uuid;
    PERFORM pg_temp.finish(b, 'story with a detail');
    UPDATE public.clarify_drafts SET started_at = now() - interval '1 second' WHERE id = b;
    UPDATE public.chat_messages SET edited_at = CASE WHEN k <> 'deleted' THEN now() END, deleted_at = CASE WHEN k = 'deleted' THEN now() END,
      body = CASE k WHEN 'paste' THEN pst WHEN 'named' THEN nam WHEN 'one label' THEN E'new one\nQ: new two' WHEN 'numbered' THEN E'1) anna: new one\n2) bob: new two' WHEN 'plain' THEN 'new one' END WHERE id = m AND k <> 'gone';
    IF k = 'gone' THEN UPDATE public.clarify_drafts SET reply_message_id = gen_random_uuid() WHERE id = b; END IF;
    c := (pg_temp.say(root, 'a separate correction') ->> 'draft_id')::uuid; j := pg_temp.begin_run(c);
    PERFORM pg_temp.rec('2 earlier correction ' || k, j ->> 'status' = 'run' AND j ->> 'owner_instruction' = 'a separate correction' AND (j::text LIKE '%new one%') = (k = 'plain') AND j::text NOT LIKE '%a detail%' AND j -> 'previous_story' = 'null'::jsonb, j::text);
    -- an only answer
    PERFORM pg_temp.idle();
    root := (public._clarify_new_root(u, '{}')).id;
    INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, state, offer_kind) VALUES (u, pg_temp.conv(), root, pg_temp.conv(), root, 'story', 'ask', 'reason');
    r := pg_temp.say(root, 'a detail'); b := (r ->> 'draft_id')::uuid; m := (r ->> 'message_id')::uuid;
    UPDATE public.chat_messages SET edited_at = CASE WHEN k <> 'deleted' THEN now() END, deleted_at = CASE WHEN k = 'deleted' THEN now() END,
      body = CASE k WHEN 'paste' THEN pst WHEN 'named' THEN nam WHEN 'one label' THEN E'new one\nQ: new two' WHEN 'numbered' THEN E'1) anna: new one\n2) bob: new two' WHEN 'plain' THEN 'new one' END WHERE id = m AND k <> 'gone';
    IF k = 'gone' THEN UPDATE public.clarify_drafts SET reply_message_id = gen_random_uuid() WHERE id = b; END IF;
    j := pg_temp.begin_run(b);
    IF k = 'plain' THEN
      PERFORM pg_temp.rec('2 only answer plain', j ->> 'owner_instruction' = 'new one', j::text);
    ELSE
      PERFORM pg_temp.rec('2 only answer asks again: ' || k, (pg_temp.d(b)).state = 'ask' AND public._clarify_thread_mode(root, u) = 'ask_reason' AND j ->> 'status' = 'gone', j::text || (pg_temp.d(b)).state);
      j := pg_temp.begin_run((pg_temp.say(root, 'typed again') ->> 'draft_id')::uuid);
      PERFORM pg_temp.rec('2 and the next message answers: ' || k, j ->> 'owner_instruction' = 'typed again' AND j::text NOT LIKE '%new two%', j::text);
    END IF;
    PERFORM pg_temp.rec('2 no source was made: ' || k, NOT EXISTS (SELECT 1 FROM public.clarify_sources x WHERE x.message_id = m));
  END LOOP;
  -- an edited paste behind the previous story
  PERFORM pg_temp.idle();
  root := (public._clarify_new_root(u, '{}')).id;
  INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, state, offer_kind) VALUES (u, pg_temp.conv(), root, pg_temp.conv(), root, 'story', 'ask', 'reason');
  r := pg_temp.say(root, nam); b := (r ->> 'draft_id')::uuid; m := (r ->> 'message_id')::uuid; PERFORM pg_temp.finish(b, 'from the paste');
  c := (pg_temp.say(root, 'first more') ->> 'draft_id')::uuid; j := pg_temp.begin_run(c);
  PERFORM pg_temp.rec('2 CONTROL previous story of an unedited paste', j ->> 'previous_story' = 'from the paste', j::text);
  PERFORM pg_temp.idle();
  UPDATE public.chat_messages SET body = 'plain', edited_at = clock_timestamp() + interval '1 second' WHERE id = m;
  c := (pg_temp.say(root, 'more') ->> 'draft_id')::uuid; j := pg_temp.begin_run(c);
  PERFORM pg_temp.rec('2 previous story of an edited paste', j -> 'previous_story' = 'null'::jsonb AND j::text LIKE '%first more%', j::text);
  -- a story from a file's lines: the pasted message behind them was edited
  FOREACH k IN ARRAY ARRAY['CONTROL', 'edited'] LOOP
    PERFORM pg_temp.idle();
    root := (public._clarify_new_root(u, '{}')).id; m := pg_temp.msg(u, 'placeholder');
    s := public._clarify_source_make(u, root, 'paste', NULL, nam, false, NULL, m);
    a := pg_temp.st(root, s, ARRAY(SELECT l.id FROM public.clarify_source_lines l WHERE l.source_id = s AND n = 1), '{}');
    UPDATE public.clarify_drafts SET sent_ids = owner_line_ids, started_at = clock_timestamp() WHERE id = a;
    IF k = 'edited' THEN UPDATE public.chat_messages SET body = 'plain', edited_at = clock_timestamp() + interval '1 second' WHERE id = m; END IF;
    j := pg_temp.begin_run((pg_temp.say(root, 'typed') ->> 'draft_id')::uuid);
    PERFORM pg_temp.rec('2 the story of a pasted source: ' || k, (j ->> 'previous_story' IS NOT DISTINCT FROM 'written text') = (k = 'CONTROL') AND j ->> 'owner_instruction' = 'typed', j::text);
  END LOOP;
  -- held
  PERFORM pg_temp.idle();
  root := (public._clarify_new_root(u, '{}')).id; a := pg_temp.st(root, NULL, '{}', '{}');
  b := (pg_temp.say(root, 'a detail') ->> 'draft_id')::uuid;
  SELECT pg_get_functiondef('public._clarify_reply_held(public.clarify_drafts)'::regprocedure) INTO def;
  EXECUTE regexp_replace(def, 'AS \$function\$.*$', 'AS $function$ BEGIN RETURN true; END $function$');
  j := pg_temp.begin_run(b); EXECUTE def;
  PERFORM pg_temp.rec('2 a held reply is busy', j ->> 'status' = 'busy', j::text);
  PERFORM pg_temp.rec('2 CONTROL not held', pg_temp.begin_run(b) ->> 'status' IN ('run', 'busy'));
  PERFORM pg_temp.idle();
END $t$;

-- 2: a takeaway edited into a conversation
DO $t$
DECLARE u uuid := pg_temp.u(); f jsonb; b jsonb; d uuid; sp uuid; m uuid; w text;
BEGIN
  FOREACH w IN ARRAY ARRAY['file', 'press', 'own thread'] LOOP
    PERFORM pg_temp.idle();
    IF w = 'file' THEN f := pg_temp.file_refused(pg_temp.named()); sp := (f ->> 'story')::uuid;
    ELSIF w = 'press' THEN
      d := pg_temp.press('P1632 r9 reason', true, 'refuse');
      SELECT x.id, jsonb_build_object('root', x.thread_root_id) INTO sp, f FROM public.clarify_drafts x WHERE x.basis_draft_id = d AND x.kind = 'story';
    ELSE
      f := pg_temp.rpc(u, 'public.clarify_start_story(''story'')'); b := pg_temp.say((f ->> 'thread_root_id')::uuid, 'P1632 r9 my reason');
      PERFORM pg_temp.begin_run((b ->> 'draft_id')::uuid);
      b := pg_temp.done_run((b ->> 'draft_id')::uuid, '{"decision":"refuse","suggestions":["x"]}', jsonb_build_array(jsonb_build_object('label', 't', 'row_ids', jsonb_build_array(b ->> 'message_id'), 'drafted', false, 'reason_row_ids', jsonb_build_array(b ->> 'message_id'))));
      sp := (b ->> 'next_draft_id')::uuid; f := jsonb_build_object('root', f ->> 'thread_root_id');
    END IF;
    PERFORM pg_temp.finish(sp, 'I was there.'); PERFORM pg_temp.publish(sp);
    b := pg_temp.say((f ->> 'root')::uuid, 'short one'); d := (b ->> 'draft_id')::uuid; m := (b ->> 'message_id')::uuid;
    UPDATE public.chat_messages SET edited_at = now(), body = E'Anna: new one\nBob: new two\nAnna: new three\nBob: new four' WHERE id = m;
    b := pg_temp.begin_run(d);
    PERFORM pg_temp.rec('2 takeaway: ' || w, (pg_temp.d(d)).state = 'ask' AND public._clarify_thread_mode((f ->> 'root')::uuid, u) = 'ask_takeaway'
      AND NOT EXISTS (SELECT 1 FROM public.clarify_sources s WHERE s.message_id = m), left(b::text, 150));
  END LOOP;
  PERFORM pg_temp.idle();
END $t$;

-- 3: one definition of the latest version
DO $t$
DECLARE u uuid := pg_temp.u(); root uuid; a uuid; b uuid; k text; r jsonb; want boolean;
BEGIN
  FOREACH k IN ARRAY ARRAY['ticks', 'ask', 'queued', 'done', 'failed', 'capped', 'other'] LOOP
    PERFORM pg_temp.idle();
    root := (public._clarify_new_root(u, '{}')).id; a := pg_temp.st(root, NULL, '{}', '{}');
    b := pg_temp.st(root, NULL, '{}', '{}', CASE WHEN k <> 'other' THEN a END);
    UPDATE public.clarify_drafts SET state = CASE k WHEN 'other' THEN 'ticks' ELSE k END, story_text = CASE WHEN k = 'done' THEN 'x' END WHERE id = b;
    want := k IN ('failed', 'capped');
    r := pg_temp.rpc(u, format('public.get_clarify_thread(%L)', root));
    PERFORM pg_temp.rec('3 thread read: ' || k, (SELECT (e ->> 'is_latest_story')::boolean FROM jsonb_array_elements(r -> 'drafts') e WHERE e ->> 'id' = a::text) = want);
    PERFORM pg_temp.rec('3 Edit: ' || k, (pg_temp.rpc(u, format('public.clarify_story_edit(%L, ''new'')', a)) ->> 'status' = 'ok') = want);
    PERFORM pg_temp.rec('3 Publish: ' || k, (pg_temp.publish(a) ->> 'status' = 'published') = want);
  END LOOP;
  PERFORM pg_temp.idle();
END $t$;

-- 4: the topic list's quote
DO $t$
DECLARE u uuid := pg_temp.u(); m uuid; d uuid; l uuid; s uuid; k text; r jsonb;
BEGIN
  FOREACH k IN ARRAY ARRAY['edited', 'deleted'] LOOP
    PERFORM pg_temp.idle();
    m := pg_temp.msg(u, E'Anna: topicword r9\nBob: two\nAnna: three\nBob: four');
    d := (pg_temp.rpc(u, format('public.clarify_start(%L)', m)) ->> 'draft_id')::uuid; PERFORM pg_temp.begin_run(d);
    SELECT z.id INTO l FROM public.clarify_source_lines z JOIN public.clarify_sources q ON q.id = z.source_id WHERE q.message_id = m AND z.n = 1;
    PERFORM pg_temp.done_run(d, '{"decision":"refuse","suggestions":["x"]}', jsonb_build_array(jsonb_build_object('label', 'one', 'row_ids', jsonb_build_array(l), 'drafted', false, 'reason_row_ids', '[]'::jsonb)));
    UPDATE public.clarify_topics t SET quote = 'topicword' FROM public.clarify_topic_sets ts WHERE ts.id = t.set_id AND ts.press_draft_id = d;
    r := pg_temp.rpc(u, format('public.get_clarify_topics(%L)', (pg_temp.d(d)).thread_root_id));
    PERFORM pg_temp.rec('4 CONTROL the quote is shown: ' || k, r::text LIKE '%topicword%', r::text);
    UPDATE public.chat_messages SET edited_at = CASE WHEN k = 'edited' THEN clock_timestamp() + interval '1 second' END, deleted_at = CASE WHEN k = 'deleted' THEN now() END, body = CASE WHEN k = 'edited' THEN 'plain now' END WHERE id = m;
    r := pg_temp.rpc(u, format('public.get_clarify_topics(%L)', (pg_temp.d(d)).thread_root_id));
    PERFORM pg_temp.rec('4 not after it was ' || k, r::text NOT LIKE '%topicword%', r::text);
  END LOOP;
  PERFORM pg_temp.idle();
END $t$;

-- 5: the writer refuses
DO $t$
DECLARE u uuid := pg_temp.u(); root uuid; s uuid; ls uuid[]; d uuid; c uuid; r jsonb; j jsonb; k text;
BEGIN
  FOREACH k IN ARRAY ARRAY['typed', 'ticked', 'correction'] LOOP
    PERFORM pg_temp.idle();
    root := (public._clarify_new_root(u, '{}')).id;
    s := public._clarify_source_make(u, root, 'file', 'f', E'plain one\nplain two', false, NULL); ls := ARRAY(SELECT l.id FROM public.clarify_source_lines l WHERE l.source_id = s ORDER BY l.n);
    IF k = 'correction' THEN
      PERFORM pg_temp.st(root, NULL, '{}', '{}');
      d := (pg_temp.say(root, 'typed words') ->> 'draft_id')::uuid;
    ELSE
      INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, state, offer_kind, plan_lines, source_file_id)
      VALUES (u, pg_temp.conv(), root, pg_temp.conv(), root, 'story', CASE k WHEN 'typed' THEN 'ask' ELSE 'ticks' END, 'reason', CASE k WHEN 'typed' THEN '{}'::uuid[] ELSE ls END, s) RETURNING id INTO d;
      IF k = 'typed' THEN d := (pg_temp.say(root, 'typed words') ->> 'draft_id')::uuid; ELSE PERFORM pg_temp.rpc(u, format('public.clarify_tick_lines(%L, ARRAY[%L]::uuid[])', d, ls[1])); END IF;
    END IF;
    PERFORM pg_temp.begin_run(d);
    r := pg_temp.done_run(d, '{"decision":"ask"}');
    PERFORM pg_temp.rec('5 CONTROL the answer to the handler: ' || k, r ->> 'status' = 'refused' AND (r ->> 'ask')::boolean, r::text);
    r := pg_temp.rpc(u, format('public.get_clarify_thread(%L)', root));
    PERFORM pg_temp.rec('5 the question is open: ' || k, r ->> 'mode' = 'ask_reason' AND (pg_temp.d(d)).state = 'ask', r ->> 'mode');
    c := (pg_temp.say(root, 'the answer') ->> 'draft_id')::uuid; j := pg_temp.begin_run(c);
    PERFORM pg_temp.rec('5 the next message is its answer, no word is lost: ' || k, j ->> 'owner_instruction' = 'the answer' AND j::text LIKE CASE k WHEN 'ticked' THEN '%plain one%' ELSE '%typed words%' END, j::text);
    r := pg_temp.rpc(u, format('public.get_clarify_thread(%L)', root));
    PERFORM pg_temp.rec('5 the question is gone: ' || k, NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'drafts') e WHERE e ->> 'state' = 'ask'));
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
