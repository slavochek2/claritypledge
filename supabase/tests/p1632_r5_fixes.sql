-- P1632 test: the review fixes of round 5, one block per item. Needs p1632_helpers.sql first. Same reporting as p1632_r1_fixes.sql.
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
-- the card as the app reads it
CREATE FUNCTION pg_temp.card(p_d uuid) RETURNS jsonb LANGUAGE sql AS $f$
  SELECT e FROM jsonb_array_elements(pg_temp.rpc(pg_temp.u(), format('public.get_clarify_thread(%L)', (pg_temp.d(p_d)).thread_root_id)) -> 'drafts') e WHERE (e ->> 'id')::uuid = p_d $f$;

-- 1: any colon in the first 60 characters of a line no counted speaker starts
DO $t$
DECLARE v record; r jsonb; c text := E'Testa Ownerman: hi\nBob: ok\nTesta Ownerman: yes\nBob: no';
BEGIN
  FOR v IN SELECT * FROM (VALUES ('The interviewer:They fired me'), ('他问：为什么'), ('I like it :)'), ('see https://example.com/a:b'), ('the year 2019:nothing'), ('room x:30 was free'), ('the interviewer：3 times')) x(line) LOOP
    r := public._clarify_parse_speakers(replace(c, E'\nBob: ok', E'\n' || v.line || E'\nBob: ok'), 'Testa Ownerman');
    PERFORM pg_temp.rec('1 not clear: ' || v.line, (r ->> 'clear')::boolean IS FALSE, r::text);
  END LOOP;
  FOR v IN SELECT * FROM (VALUES ('see https://example.com/a now'), ('we met at 10:30 and left'), ('we met at 10：30 and left'), ('it was 3:2'), ('it was 3：2'), (repeat('word ', 12) || 'x:late')) x(line) LOOP
    r := public._clarify_parse_speakers(replace(c, E'\nBob: ok', E'\n' || v.line || E'\nBob: ok'), 'Testa Ownerman');
    PERFORM pg_temp.rec('1 CONTROL still clear: ' || v.line, (r ->> 'clear')::boolean, r::text);
  END LOOP;
  PERFORM pg_temp.rec('1 CONTROL a glued colon in a speaker''s own line', (public._clarify_parse_speakers(replace(c, 'Bob: ok', 'Bob: I said:ok'), 'Testa Ownerman') ->> 'clear')::boolean);
END $t$;

-- 2: a long takeaway reaches the model whole
DO $t$
DECLARE d uuid; d2 uuid; r jsonb; b jsonb; m uuid; big text := 'head-claim ' || btrim(repeat('word ', 1200)) || ' tail-claim';
BEGIN
  PERFORM pg_temp.idle();
  d := pg_temp.press('P1632 r5 a reason and no claim', true, 'refuse');
  SELECT id INTO d2 FROM public.clarify_drafts WHERE basis_draft_id = d;
  PERFORM pg_temp.finish(d2, 'I was there.');
  PERFORM pg_temp.pub_story(d2, 'private');
  r := pg_temp.say((pg_temp.d(d2)).thread_root_id, big); d := (r ->> 'draft_id')::uuid; m := (r ->> 'message_id')::uuid;
  b := pg_temp.begin_run(d);
  -- round 22 (spec: "A takeaway answer now reaches the point run whole"): whole as its message AND as the instruction, plus its first 500 among the owner's own messages, and no other copy
  PERFORM pg_temp.rec('2 the takeaway is whole as a message and as the instruction, no other copy', b -> 'thread' @> jsonb_build_array(jsonb_build_object('id', m, 'text', big)) AND length(b::text) - length(replace(b::text, 'tail-claim', '')) = 2 * length('tail-claim') AND length(b::text) - length(replace(b::text, 'head-claim', '')) = 3 * length('head-claim') /* the head shows once more: the answer's first 500 among the owner's own messages, where every owner message keeps 500; a fourth copy, whole or cut, fails */, left(b::text, 160));
  PERFORM pg_temp.rec('2 it is a row the run may cite', m = ANY ((pg_temp.d(d)).sent_ids));
  -- (the 10,000 limit itself is the input's: p1632_takeaway_limit "10001 is refused")
  PERFORM pg_temp.rec('2 CONTROL the instruction is the whole answer; each of the owner''s messages keeps 500', b ->> 'owner_instruction' = big AND (SELECT max(char_length(e #>> '{}')) FROM jsonb_array_elements(b -> 'owner_messages') e) <= 500,
    format('instruction %s, longest owner message %s', char_length(b ->> 'owner_instruction'), (SELECT max(char_length(e #>> '{}')) FROM jsonb_array_elements(b -> 'owner_messages') e)));
  r := pg_temp.done_run(d, jsonb_build_object('decision', 'draft', 'statement', 'P1632 r5 takeaway', 'cited', NULL));
  PERFORM pg_temp.rec('2 CONTROL the run completes', r ->> 'status' = 'done', r::text);
  PERFORM pg_temp.rec('2 CONTROL a message to a point keeps its 500 limit', pg_temp.err(pg_temp.u(), format('public.clarify_message(%L, %L)', (pg_temp.d(d)).thread_root_id, repeat('x', 501))) LIKE '22023%');
END $t$;
DO $t$
DECLARE d uuid; d2 uuid; r jsonb; b jsonb; m uuid;
BEGIN -- a short one goes as before; a deleted long one does not go at all
  PERFORM pg_temp.idle();
  d := pg_temp.press('P1632 r5 a second reason', true, 'refuse');
  SELECT id INTO d2 FROM public.clarify_drafts WHERE basis_draft_id = d;
  PERFORM pg_temp.finish(d2, 'I was there.');
  PERFORM pg_temp.pub_story(d2, 'private');
  r := pg_temp.say((pg_temp.d(d2)).thread_root_id, 'a short takeaway');
  b := pg_temp.begin_run((r ->> 'draft_id')::uuid);
  PERFORM pg_temp.rec('2 CONTROL a short takeaway is the instruction only', b ->> 'owner_instruction' = 'a short takeaway' AND (b -> 'thread')::text NOT LIKE '%a short takeaway%', b::text);
  PERFORM pg_temp.idle();
  d := pg_temp.press('P1632 r5 a third reason', true, 'refuse');
  SELECT id INTO d2 FROM public.clarify_drafts WHERE basis_draft_id = d;
  PERFORM pg_temp.finish(d2, 'I was there.');
  PERFORM pg_temp.pub_story(d2, 'private');
  r := pg_temp.say((pg_temp.d(d2)).thread_root_id, btrim(repeat('word ', 300)) || ' gone-tail'); m := (r ->> 'message_id')::uuid;
  UPDATE public.chat_messages SET deleted_at = now(), body = NULL WHERE id = m;
  b := pg_temp.begin_run((r ->> 'draft_id')::uuid);
  PERFORM pg_temp.rec('2 CONTROL a deleted one is not sent', b::text NOT LIKE '%gone-tail%', left(b::text, 160));
  PERFORM pg_temp.idle();
END $t$;

CREATE FUNCTION pg_temp.flip(p_s uuid) RETURNS text LANGUAGE plpgsql SECURITY DEFINER AS $f$ BEGIN UPDATE public.stories SET visibility = 'public' WHERE id = p_s; RETURN 'changed'; END $f$;
-- 3: the card shows the visibility Publish requires
DO $t$
DECLARE u uuid := pg_temp.u(); doc uuid; d uuid; p uuid; s uuid; r jsonb; v text;
BEGIN
  PERFORM pg_temp.idle();
  INSERT INTO public.clarity_docs (owner_id, title, visibility) VALUES (u, 'P1632 r5 doc', 'public') RETURNING id INTO doc;
  d := pg_temp.story(NULL, doc, 'public', true);
  UPDATE public.clarity_docs SET visibility = 'private' WHERE id = doc;
  PERFORM pg_temp.rec('3 CONTROL the old choice is refused', pg_temp.pub_story(d, 'public') ->> 'code' = 'visibility_changed');
  v := pg_temp.card(d) ->> 'visibility';
  PERFORM pg_temp.rec('3 doc: the card reads the doc''s visibility', v = 'private', v);
  r := pg_temp.pub_story(d, v);
  PERFORM pg_temp.rec('3 doc: the retry works', r ->> 'status' = 'published' AND (r ->> 'doc_added')::boolean, r::text);
  -- a story on a point, locked or not
  p := pg_temp.point(u, 'public', 'P1632 r5 partner');
  d := pg_temp.story(p, NULL, 'private', true);
  v := pg_temp.card(d) ->> 'visibility';
  PERFORM pg_temp.rec('3 point partner', v = 'public', v);
  r := pg_temp.pub_story(d, v);
  PERFORM pg_temp.rec('3 point partner: Publish works', r ->> 'status' = 'published', r::text);
  p := pg_temp.point(u, 'public', 'P1632 r5 partner 2');
  d := pg_temp.story(p, NULL, 'private', false);
  v := pg_temp.card(d) ->> 'visibility';
  PERFORM pg_temp.rec('3 point partner, not locked', v = 'public' AND pg_temp.pub_story(d, v) ->> 'status' = 'published', v);
  -- a point on a story whose visibility changed
  INSERT INTO public.stories (author_id, content, tags, system_tags, visibility) VALUES (u, 'P1632 r5 story', '{}', '{}', 'private') RETURNING id INTO s;
  d := pg_temp.press('P1632 r5 the claim', false);
  UPDATE public.clarify_drafts SET link_story_id = s, visibility_locked = true, visibility = 'private' WHERE id = d;
  INSERT INTO public.point_positions (point_id, user_id, "position") VALUES ((pg_temp.d(d)).point_id, u, 'agree') ON CONFLICT DO NOTHING;
  -- a story's visibility cannot change once it is made (a trigger refuses it), so a point's partner never drifts: the card and Publish agree
  PERFORM pg_temp.rec('3 CONTROL a story never changes its visibility', pg_temp.err(u, format('(SELECT pg_temp.flip(%L))', s)) LIKE '%cannot be changed%');
  v := pg_temp.card(d) ->> 'visibility';
  r := pg_temp.rpc(u, format('public.clarify_publish(%L, gen_random_uuid(), %L, true)', d, v));
  PERFORM pg_temp.rec('3 CONTROL story partner: published as the card reads, linked', r ->> 'status' = 'published' AND (r ->> 'linked')::boolean, r::text);
  -- CONTROL: no partner, the owner's own choice
  d := pg_temp.story(NULL, NULL, 'public', false);
  PERFORM pg_temp.rec('3 CONTROL no partner', pg_temp.card(d) ->> 'visibility' = 'public');
END $t$;

-- 4: the pressed message never reads as a later reply
DO $t$
DECLARE u uuid := pg_temp.u(); root uuid := (public._clarify_new_root(pg_temp.u(), '{}')).id; a public.chat_messages; m uuid; m2 uuid; t text := btrim(repeat('word ', 800));
BEGIN
  PERFORM pg_temp.idle();
  INSERT INTO public.chat_messages (conversation_id, author_id, body, kind, thread_root_id, created_at) VALUES (pg_temp.conv(), u, left(t, 4000), 'message', root, clock_timestamp()) RETURNING id INTO m;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, kind, thread_root_id, created_at) VALUES (pg_temp.conv(), u, left(t, 4000), 'message', root, clock_timestamp()) RETURNING id INTO m2;
  INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, state, reply_text, reply_message_id)
  VALUES (u, pg_temp.conv(), root, pg_temp.conv(), m, 'story', 'done', left(t, 4000) || ' later-secret', m2);
  SELECT x.* INTO a FROM public.chat_messages x WHERE x.id = m;
  PERFORM pg_temp.rec('4 the pressed message keeps its own words', public._clarify_full_text(a, u) NOT LIKE '%later-secret%', right(public._clarify_full_text(a, u), 40));
  SELECT x.* INTO a FROM public.chat_messages x WHERE x.id = m2;
  PERFORM pg_temp.rec('4 CONTROL the reply is whole', public._clarify_full_text(a, u) LIKE '%later-secret', right(public._clarify_full_text(a, u), 40));
  UPDATE public.clarify_drafts SET reply_message_id = NULL WHERE source_message_id = m AND owner_id = u;
  SELECT x.* INTO a FROM public.chat_messages x WHERE x.id = m;
  PERFORM pg_temp.rec('4 CONTROL a row without reply_message_id still matches', public._clarify_full_text(a, u) LIKE '%later-secret');
END $t$;

-- 5: a topic pick brings the sources behind already_drafted
DO $t$
DECLARE u uuid := pg_temp.u(); s uuid; root uuid := (public._clarify_new_root(pg_temp.u(), '{}')).id; m uuid; r jsonb; dr uuid; t uuid; b jsonb;
BEGIN
  PERFORM pg_temp.idle();
  s := public._clarify_source_make(u, root, 'paste', NULL, 'old pasted words', false, NULL);
  INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, state, point_id, source_ids)
  VALUES (u, pg_temp.conv(), root, pg_temp.conv(), root, 'point', 'done', pg_temp.point(u, 'private', 'P1632 r5 pasted claim'), ARRAY[s]);
  m := pg_temp.msg(u, 'P1632 r5 two topics');
  dr := (pg_temp.rpc(u, format('public.clarify_start(%L)', m)) ->> 'draft_id')::uuid;
  PERFORM pg_temp.begin_run(dr);
  PERFORM pg_temp.done_run(dr, '{"decision":"refuse","suggestions":["x"]}', jsonb_build_array(
    jsonb_build_object('label', 'one', 'row_ids', jsonb_build_array(m), 'drafted', false, 'reason_row_ids', '[]'::jsonb), jsonb_build_object('label', 'two', 'row_ids', jsonb_build_array(m), 'drafted', false, 'reason_row_ids', '[]'::jsonb)));
  SELECT tt.id INTO t FROM public.clarify_topics tt JOIN public.clarify_topic_sets ts ON ts.id = tt.set_id WHERE ts.press_draft_id = dr AND tt.draft_id IS NULL LIMIT 1;
  PERFORM pg_temp.idle();
  r := pg_temp.rpc(u, format('public.clarify_topic_pick(%L)', t)); dr := (r ->> 'draft_id')::uuid;
  b := pg_temp.begin_run(dr);
  PERFORM pg_temp.rec('5 CONTROL it is a topic run that shows the claim', b ->> 'scope' = 'topic' AND (b -> 'already_drafted')::text LIKE '%r5 pasted claim%', COALESCE(b::text, r::text));
  PERFORM pg_temp.rec('5 the sources follow', s = ANY ((pg_temp.d(dr)).source_ids), (pg_temp.d(dr)).source_ids::text);
  PERFORM pg_temp.idle();
END $t$;

-- 6a: a paste in a correction
DO $t$
DECLARE u uuid := pg_temp.u(); root uuid; s uuid; l1 uuid; l2 uuid; a uuid; b uuid; r jsonb; k text; pn uuid;
BEGIN
  FOREACH k IN ARRAY ARRAY['ticked', 'named'] LOOP
    PERFORM pg_temp.idle();
    root := (public._clarify_new_root(u, '{}')).id;
    s := public._clarify_source_make(u, root, 'file', 'f', E'Testa Ownerman: alpha\nPat Kim: beta\nTesta Ownerman: gamma\nPat Kim: delta', false, NULL);
    SELECT id INTO l1 FROM public.clarify_source_lines WHERE source_id = s AND n = 1; SELECT id INTO l2 FROM public.clarify_source_lines WHERE source_id = s AND n = 2;
    INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, state, story_text, owner_line_ids, source_file_id, reason_line_ids)
    VALUES (u, pg_temp.conv(), root, pg_temp.conv(), root, 'story', 'done', 'first', ARRAY[l1], s, ARRAY[l1, l2]) RETURNING id INTO a;
    r := pg_temp.say(root, CASE k WHEN 'ticked' THEN E'Anna: paste one\nBob: paste two\nAnna: paste three\nBob: paste four' ELSE E'Testa Ownerman: paste mine\nBob: paste his\nTesta Ownerman: paste mine too\nBob: paste his too' END);
    b := (r ->> 'draft_id')::uuid;
    PERFORM pg_temp.rec('6a ' || k || ': the source stays the original', (pg_temp.d(b)).source_file_id = s, (pg_temp.d(b)).source_file_id::text);
    SELECT id INTO pn FROM public.clarify_sources WHERE thread_root_id = root AND kind = 'paste';
    PERFORM pg_temp.rec('6a ' || k || ': both sources expire it', (pg_temp.d(b)).source_ids @> ARRAY[s, pn], (pg_temp.d(b)).source_ids::text);
    IF k = 'ticked' THEN
      PERFORM pg_temp.rpc(u, format('public.clarify_tick_lines(%L, ARRAY[%L]::uuid[])', b, ((pg_temp.d(b)).plan_lines)[1]));
    END IF;
    PERFORM pg_temp.finish(b, 'second');
  END LOOP;
  PERFORM pg_temp.idle();
END $t$;

-- 6b: none of these: only the newly typed words
DO $t$
DECLARE u uuid := pg_temp.u(); root uuid; s uuid; l uuid; a uuid; b jsonb; r jsonb; k text; pass integer;
BEGIN
  -- a first story's tick list that also carries the owner's typed reason; then a correction's tick list over an earlier story's lines
  FOREACH k IN ARRAY ARRAY['first', 'correction'] LOOP
    FOR pass IN 1..2 LOOP
      PERFORM pg_temp.idle();
      root := (public._clarify_new_root(u, '{}')).id;
      s := public._clarify_source_make(u, root, 'file', 'f', E'Testa Ownerman: alpha old\nPat Kim: beta old\nTesta Ownerman: gamma\nPat Kim: delta', false, NULL);
      SELECT id INTO l FROM public.clarify_source_lines WHERE source_id = s AND n = 1;
      IF k = 'first' THEN
        INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, state, owner_line_ids, plan_lines, source_file_id, reason_line_ids, offer_kind)
        VALUES (u, pg_temp.conv(), root, pg_temp.conv(), root, 'story', 'ticks', ARRAY[l], ARRAY(SELECT id FROM public.clarify_source_lines WHERE source_id = s AND n > 1), s, ARRAY[l], 'ticks') RETURNING id INTO a;
      ELSE
        INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, state, story_text, owner_line_ids, source_file_id, reason_line_ids)
        VALUES (u, pg_temp.conv(), root, pg_temp.conv(), root, 'story', 'done', 'first', ARRAY[l], s, ARRAY[l]);
        r := pg_temp.say(root, E'Anna: paste one\nBob: paste two\nAnna: paste three\nBob: paste four'); a := (r ->> 'draft_id')::uuid;
      END IF;
      IF pass = 2 THEN -- typed after ticking none, instead of on the list itself
        PERFORM pg_temp.rpc(u, format('public.clarify_tick_lines(%L, ''{}'')', a));
      END IF;
      r := pg_temp.say(root, 'only my new words');
      b := pg_temp.begin_run((r ->> 'draft_id')::uuid);
      PERFORM pg_temp.rec('6b ' || k || ' ' || pass || ': no old line', b ->> 'owner_instruction' = 'only my new words' AND jsonb_array_length(b -> 'owner_lines') = 0, b::text);
    END LOOP;
  END LOOP;
  -- CONTROL: an answer to a question that had no list keeps the owner's other lines
  PERFORM pg_temp.idle();
  root := (public._clarify_new_root(u, '{}')).id;
  l := pg_temp.msg(u, 'a line of mine from the chat');
  INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, state, owner_line_ids, offer_kind)
  VALUES (u, pg_temp.conv(), root, pg_temp.conv(), root, 'story', 'ask', ARRAY[l], 'reason');
  r := pg_temp.say(root, 'my answer');
  b := pg_temp.begin_run((r ->> 'draft_id')::uuid);
  PERFORM pg_temp.rec('6b CONTROL an answer keeps the owner''s other lines', b::text LIKE '%a line of mine from the chat%', b::text);
  PERFORM pg_temp.idle();
END $t$;

-- 6c: Share a Story: whatever becomes of the story, deleting it offers the waiting point
DO $t$
DECLARE u uuid := pg_temp.u(); root uuid; d uuid; s1 uuid; s2 uuid; m uuid; r jsonb; k text;
BEGIN
  FOREACH k IN ARRAY ARRAY['done', 'refused', 'failed', 'ask', 'ticks', 's1 failed, s2 done', 's1 done, s2 failed', 's1 failed deleted while s2 asks, s2 fails'] LOOP
    PERFORM pg_temp.idle();
    root := (pg_temp.rpc(u, 'public.clarify_start_story(''story'')') ->> 'thread_root_id')::uuid;
    r := pg_temp.say(root, 'P1632 r5 shared ' || k); d := (r ->> 'draft_id')::uuid; m := (r ->> 'message_id')::uuid;
    PERFORM pg_temp.begin_run(d);
    r := pg_temp.done_run(d, jsonb_build_object('decision', 'draft', 'statement', 'P1632 r5 waiting ' || k, 'cited', NULL), jsonb_build_array(jsonb_build_object('label', 't', 'row_ids', jsonb_build_array(m), 'drafted', true, 'reason_row_ids', jsonb_build_array(m))));
    s1 := (r ->> 'next_draft_id')::uuid;
    IF k LIKE 's1%' THEN
      UPDATE public.clarify_drafts SET state = CASE WHEN k LIKE 's1 done%' THEN 'done' ELSE 'failed' END, story_text = CASE WHEN k LIKE 's1 done%' THEN 'x' END WHERE id = s1;
      s2 := (pg_temp.say(root, 'a correction') ->> 'draft_id')::uuid;
      UPDATE public.clarify_drafts SET state = CASE WHEN k LIKE '%s2 done' THEN 'done' WHEN k LIKE '%asks%' THEN 'ask' ELSE 'failed' END, story_text = CASE WHEN k LIKE '%s2 done' THEN 'x' END WHERE id = s2;
      PERFORM pg_temp.rpc(u, format('public.clarify_draft_delete(%L)', s1));
      IF k LIKE '%asks%' THEN
        UPDATE public.clarify_drafts SET state = 'failed' WHERE id = s2;
      END IF;
      PERFORM pg_temp.rpc(u, format('public.clarify_draft_delete(%L)', s2));
    ELSE
      UPDATE public.clarify_drafts SET state = k, story_text = CASE WHEN k = 'done' THEN 'x' END WHERE id = s1;
      PERFORM pg_temp.rpc(u, format('public.clarify_draft_delete(%L)', s1));
    END IF;
    PERFORM pg_temp.rec('6c the point is offered: ' || k, NOT (pg_temp.d(d)).waiting, to_jsonb(pg_temp.d(d)) ->> 'waiting');
  END LOOP;
  -- the refused press is deleted before its story is published: the takeaway question still comes
  PERFORM pg_temp.idle();
  root := (pg_temp.rpc(u, 'public.clarify_start_story(''story'')') ->> 'thread_root_id')::uuid;
  r := pg_temp.say(root, 'P1632 r5 no claim'); d := (r ->> 'draft_id')::uuid; m := (r ->> 'message_id')::uuid;
  PERFORM pg_temp.begin_run(d);
  r := pg_temp.done_run(d, '{"decision":"refuse","suggestions":["x"]}', jsonb_build_array(jsonb_build_object('label', 't', 'row_ids', jsonb_build_array(m), 'drafted', false, 'reason_row_ids', jsonb_build_array(m))));
  s1 := (r ->> 'next_draft_id')::uuid;
  PERFORM pg_temp.finish(s1, 'I was there.');
  PERFORM pg_temp.rpc(u, format('public.clarify_draft_delete(%L)', d));
  r := pg_temp.pub_story(s1, pg_temp.card(s1) ->> 'visibility');
  PERFORM pg_temp.rec('6c refused press deleted first: the takeaway is asked', r -> 'offer' ->> 'kind' = 'takeaway', r::text);
END $t$;

-- 6d: typing in a button thread whose drafts are all gone
DO $t$
DECLARE u uuid := pg_temp.u(); root uuid; p uuid; s uuid; doc uuid; r jsonb; k text; e text; i integer;
BEGIN
  p := pg_temp.point(u, 'public', 'P1632 r5 button point');
  INSERT INTO public.stories (author_id, content, tags, system_tags, visibility) VALUES (u, 'r5 button story', '{}', '{}', 'private') RETURNING id INTO s;
  INSERT INTO public.clarity_docs (owner_id, title, visibility) VALUES (u, 'P1632 r5 doc 2', 'public') RETURNING id INTO doc;
  FOREACH k IN ARRAY ARRAY['story', 'for_point', 'for_story', 'for_doc', 'file', 'file expired'] LOOP
    PERFORM pg_temp.idle();
    r := CASE k WHEN 'story' THEN pg_temp.rpc(u, 'public.clarify_start_story(''story'')') WHEN 'for_point' THEN pg_temp.rpc(u, format('public.clarify_start_story(%L, %L)', k, p))
                WHEN 'for_story' THEN pg_temp.rpc(u, format('public.clarify_start_story(%L, NULL, %L)', k, s)) WHEN 'for_doc' THEN pg_temp.rpc(u, format('public.clarify_start_story(%L, NULL, NULL, %L)', k, doc))
                ELSE pg_temp.rpc(u, format('public.clarify_start_file(%L, %L)', 'f.txt', 'alpha beta')) END;
    root := (r ->> 'thread_root_id')::uuid;
    FOR i IN 1..2 LOOP
      PERFORM pg_temp.idle();
      IF i = 1 AND k NOT LIKE 'file%' THEN
        PERFORM pg_temp.say(root, 'first words');
        PERFORM pg_temp.idle();
      END IF;
      IF i = 2 THEN
        FOR r IN SELECT to_jsonb(d.id) FROM public.clarify_drafts d WHERE d.thread_root_id = root LOOP
          PERFORM pg_temp.rpc(u, format('public.clarify_draft_delete(%L)', r #>> '{}'));
        END LOOP;
        IF k = 'file expired' THEN
          UPDATE public.clarify_sources SET expires_at = now() - interval '1 second' WHERE thread_root_id = root;
        END IF;
        e := pg_temp.err(u, format('public.clarify_message(%L, %L)', root, 'words after'));
        PERFORM pg_temp.rec('6d emptied thread accepts a message: ' || k, e = '' AND EXISTS (SELECT 1 FROM public.clarify_drafts WHERE thread_root_id = root AND state = 'queued'), e);
        PERFORM pg_temp.rec('6d and its run begins: ' || k, pg_temp.begin_run((SELECT id FROM public.clarify_drafts WHERE thread_root_id = root AND state = 'queued' LIMIT 1)) ->> 'status' = 'run');
      END IF;
    END LOOP;
  END LOOP;
  PERFORM pg_temp.idle();
END $t$;

-- 6e: the same hashtag limit in edit and publish
DO $t$
DECLARE u uuid := pg_temp.u(); d uuid; t text := (SELECT string_agg('#tag' || g, ' ') FROM generate_series(1, 21) g); n bigint; e text; r jsonb;
BEGIN
  d := pg_temp.story(NULL, NULL, 'private', false, 'Text. ' || t);
  n := (SELECT count(*) FROM public.stories);
  e := pg_temp.err(u, format('public.clarify_story_edit(%L, %L)', d, t));
  PERFORM pg_temp.rec('6e CONTROL edit refuses 21', e LIKE '22023%', e);
  e := pg_temp.err(u, format('public.clarify_story_publish(%L, gen_random_uuid(), %L, true)', d, 'private'));
  PERFORM pg_temp.rec('6e publish refuses 21', e LIKE '22023%' AND (SELECT count(*) FROM public.stories) = n, e);
  UPDATE public.clarify_drafts SET story_text = replace(story_text, ' #tag21', '') WHERE id = d;
  r := pg_temp.pub_story(d, 'private');
  PERFORM pg_temp.rec('6e CONTROL 20 are published', r ->> 'status' = 'published', r::text);
END $t$;

-- 7: how much of a labelled file was read, in the file's own characters
DO $t$
DECLARE u uuid := pg_temp.u(); r jsonb; b jsonb; f text; share numeric; d uuid;
BEGIN
  PERFORM pg_temp.idle();
  -- every line is mostly label, so the stored words are much shorter than the file
  f := (SELECT string_agg(CASE WHEN g % 2 = 0 THEN 'Testa Ownerman: ' ELSE 'Patricia Longname Kimberley: ' END || '!!!!!!!!!!', E'\n' ORDER BY g) FROM generate_series(1, 1200) g);
  r := pg_temp.rpc(u, format('public.clarify_start_file(%L, %L)', 'f.txt', f)); d := (r ->> 'draft_id')::uuid;
  b := pg_temp.begin_run(d) -> 'file_cut';
  share := (SELECT cardinality(x.sent_ids)::numeric FROM public.clarify_drafts x WHERE x.id = d) / 1200;
  PERFORM pg_temp.rec('7 CONTROL only a part is read', share > 0.1 AND share < 0.9 AND (b ->> 'cut')::boolean, share::text);
  PERFORM pg_temp.rec('7 the read share is the share of the file', abs((b ->> 'chars_read')::numeric / (b ->> 'chars_total')::numeric - share) < 0.01, share::text || b::text);
  PERFORM pg_temp.idle();
END $t$;

DO $t$
BEGIN
  IF EXISTS (SELECT 1 FROM t_fail) THEN
    RAISE EXCEPTION 'FAILED % of %: %', (SELECT count(*) FROM t_fail), (SELECT count(*) FROM t_fail) + (SELECT count(*) FROM t_ok),
      substr((SELECT string_agg(name || CASE WHEN current_setting('p1632.info', true) = 'on' THEN ' {' || info || '}' ELSE '' END, ' | ') FROM t_fail), COALESCE(NULLIF(current_setting('p1632.off', true), '')::int, 1), 560);
  END IF;
END $t$;
