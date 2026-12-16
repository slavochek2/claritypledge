-- P1632 test: the review fixes of round 1, one block per item. Needs p1632_helpers.sql first. Every check is recorded and the last block raises with the full list of the ones that failed,
-- so one run before the fix shows every defect and one run after shows none.
CREATE TEMP TABLE t_fail (name text, info text);
CREATE TEMP TABLE t_ok (name text);
CREATE FUNCTION pg_temp.rec(p_name text, p_ok boolean, p_info text DEFAULT '') RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  IF p_ok IS TRUE THEN INSERT INTO t_ok VALUES (p_name); ELSE INSERT INTO t_fail VALUES (p_name, left(COALESCE(p_info, ''), 160)); END IF;
END $f$;
CREATE FUNCTION pg_temp.idle() RETURNS void LANGUAGE sql AS $f$ UPDATE public.clarify_drafts SET state = 'failed' WHERE owner_id = pg_temp.u() AND state IN ('queued', 'running') $f$;
CREATE FUNCTION pg_temp.say(p_root uuid, p_text text) RETURNS jsonb LANGUAGE sql AS $f$ SELECT pg_temp.rpc(pg_temp.u(), format('public.clarify_message(%L, %L)', p_root, p_text)) $f$;
CREATE FUNCTION pg_temp.tell(p_d uuid, p_text text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM pg_temp.tick(p_d);
  PERFORM pg_temp.begin_run(p_d);
  PERFORM pg_temp.chk('story completes', pg_temp.done_run(p_d, jsonb_build_object('decision', 'story', 'text', p_text, 'cited',
    CASE WHEN (pg_temp.d(p_d)).reply_text IS NOT NULL THEN '["instruction"]'::jsonb ELSE jsonb_build_array(((pg_temp.d(p_d)).sent_ids)[1]) END)) ->> 'status' = 'done', p_text);
END $f$;
-- a file's press with its topic, the reasons given by line number
CREATE FUNCTION pg_temp.file(p_text text, p_decision text, p_reasons int[]) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE r jsonb; dr uuid; ids uuid[]; rs uuid[];
BEGIN
  PERFORM pg_temp.idle();
  r := pg_temp.rpc(pg_temp.u(), format('public.clarify_start_file(%L, %L)', 't.txt', p_text));
  dr := (r ->> 'draft_id')::uuid;
  PERFORM pg_temp.begin_run(dr);
  ids := ARRAY(SELECT l.id FROM public.clarify_source_lines l WHERE l.source_id = (r ->> 'source_id')::uuid ORDER BY l.n);
  rs := ARRAY(SELECT ids[i] FROM unnest(p_reasons) i);
  PERFORM pg_temp.done_run(dr, CASE WHEN p_decision = 'draft' THEN jsonb_build_object('decision', 'draft', 'statement', 'P1632 r1 claim ' || dr, 'cited', NULL) ELSE '{"decision":"refuse","suggestions":["x"]}'::jsonb END,
    jsonb_build_array(jsonb_build_object('label', 't', 'row_ids', to_jsonb(ids[1:20]), 'drafted', p_decision = 'draft', 'reason_row_ids', to_jsonb(rs))));
  RETURN dr;
END $f$;
CREATE FUNCTION pg_temp.expire(p_src uuid) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  UPDATE public.clarify_sources SET expires_at = now() - interval '1 second' WHERE id = p_src;
  PERFORM public._clarify_source_expire();
END $f$;

-- item 1: labels
DO $t$
DECLARE v record; r jsonb; s uuid; n int;
BEGIN
  FOR v IN SELECT * FROM (VALUES
    ('Anna (host): I was fired'), ('[10:02] Anna: I was fired'), ('10:02 Anna: I was fired'), ('[03/12/2026, 10:02:11] Anna: I lost my job'), ('03/12/2026, 10:02 - Anna: I lost my job'),
    ('Anna Maria von der Leyen Smith: hi there'), ('Speaker 2: hello'), ('Bob:hi there'), ('**Anna:** hello'), ('**Anna**: hello'), ('> Anna: hello'), ('@anna: hello'), ('[Anna]: hello'), ('Anna (10:02): hi'),
    ('Smith, John: hello'), ('王芳：你好'), ('Анна (ведущая): привет'), ('### Anna: hello'), ('_Anna_: hello')
  ) x(line) LOOP
    PERFORM pg_temp.rec('1 label seen: ' || v.line, public._clarify_has_label('some words first' || E'\n' || v.line));
    r := public._clarify_parse_speakers(E'Testa Ownerman: hi\n' || v.line || E'\nBob: ok\nTesta Ownerman: yes\nBob: no', 'Testa Ownerman');
    PERFORM pg_temp.rec('1 not clear: ' || v.line, (r ->> 'clear')::boolean IS FALSE, r::text);
  END LOOP;
  -- round 2: one "Q:" line alone no longer makes a file unclear, so it stands twice here
  FOR v IN SELECT * FROM (VALUES (E'Q: were you fired? I was\nQ: and then?'), ('Anna Smith 10:02 AM'), ('Anna Smith 10:02: I was fired')) x(line) LOOP
    r := public._clarify_parse_speakers(E'Testa Ownerman: hi\n' || v.line || E'\nBob: ok\nTesta Ownerman: yes\nBob: no', 'Testa Ownerman');
    PERFORM pg_temp.rec('1 not clear: ' || v.line, (r ->> 'clear')::boolean IS FALSE, r::text);
    PERFORM pg_temp.rec('1 two of them are labels: ' || v.line, public._clarify_has_label(v.line || E'\nwords\n' || v.line));
  END LOOP;
  -- must not fire
  FOR v IN SELECT * FROM (VALUES
    ('https://example.com/a:b is where I read it'), ('see https://example.com'), ('www.example.com: nice'), ('mailto:anna@example.com'), ('We met at 10:30 and left'), ('At 10:30 we met'), ('10:30 is when I left'),
    ('the main reason that I left the job was this: money'), ('It was 3:2 in the end'), ('I like it :)'), ('so funny :D'), ('In 2019: nothing'), ('I said it, and he said: no, never!'),
    ('Lunch 12:30'), ('C:\temp\file'), ('* a bullet with no name'), ('D: oh no'), ('I was there. Then she asked me, quite loudly: why?'), ('10:30')
  ) x(line) LOOP
    PERFORM pg_temp.rec('1 must not fire: ' || v.line, NOT public._clarify_has_label(v.line));
  END LOOP;
  FOR v IN SELECT * FROM (VALUES ('https://example.com/a is where'), ('We met at 10:30 and left')) x(line) LOOP -- rounds 4 and 5: 'the main reason ... was this: money', 'a:b' and ':)' now make a text unclear
    r := public._clarify_parse_speakers(E'Testa Ownerman: hi\n' || v.line || E'\nBob: ok\nTesta Ownerman: yes\nBob: no', 'Testa Ownerman');
    PERFORM pg_temp.rec('1 still clear: ' || v.line, (r ->> 'clear')::boolean AND r ->> 'owner_label' = 'testa ownerman', r::text);
  END LOOP;
  -- a blank line inside a turn keeps the turn's speaker for the warning
  s := public._clarify_source_make(pg_temp.u(), (public._clarify_new_root(pg_temp.u(), '{}')).id, 'file', 'f', E'Alice: first\n\nsecond of alice\n\nBob: one\n\nsecond of bob\n\nAlice: end', false, NULL);
  SELECT count(DISTINCT l.speaker) INTO n FROM public.clarify_source_lines l WHERE l.source_id = s AND l.text IN ('Alice: first', 'second of bob') AND l.speaker IS NOT NULL;
  PERFORM pg_temp.rec('1 blank line keeps the two-speaker warning', n = 2, n::text);
  s := public._clarify_source_make(pg_temp.u(), (public._clarify_new_root(pg_temp.u(), '{}')).id, 'file', 'f', E'Testa Ownerman: hi\nAnna (host): I was fired\nBob: ok\nTesta Ownerman: yes\nBob: no', false, NULL);
  PERFORM pg_temp.rec('1 unclear file gets the tick list, each speaker a line', (SELECT mode FROM public.clarify_sources WHERE id = s) = 'tick' AND (SELECT count(*) FROM public.clarify_source_lines WHERE source_id = s) = 5
     AND EXISTS (SELECT 1 FROM public.clarify_source_lines WHERE source_id = s AND text = 'Anna (host): I was fired')); -- round 4: an unclear text keeps its labels
END $t$;

-- item 12: linear time
DO $t$
DECLARE t0 timestamptz := clock_timestamp(); ms numeric; r jsonb; big text; c int;
BEGIN
  FOR c IN 1..3 LOOP
    big := left(CASE c WHEN 1 THEN repeat(E'Ab: x\nCd: y\n', 8000) WHEN 2 THEN (SELECT string_agg('Z' || chr(97 + i % 26) || chr(97 + (i / 26) % 26) || chr(97 + (i / 676) % 26) || ': x', E'\n') FROM generate_series(1, 14000) i) ELSE repeat(E'a\n\n', 32000) END, 96000);
    t0 := clock_timestamp();
    BEGIN
      PERFORM set_config('statement_timeout', '20000', true);
      -- growth, not wall clock (TEST is shared): 4 times the text may take at most 9 times as long (square growth is 16)
      r := public._clarify_parse_speakers(left(big, 24000), 'Testa Ownerman');
      PERFORM public._clarify_source_make(pg_temp.u(), (public._clarify_new_root(pg_temp.u(), '{}')).id, 'file', 'f', left(big, 24000), false, NULL);
      ms := extract(epoch FROM clock_timestamp() - t0) * 1000;
      t0 := clock_timestamp();
      IF COALESCE(current_setting('p1632.small', true), '') <> 'on' THEN
        r := public._clarify_parse_speakers(big, 'Testa Ownerman');
        PERFORM public._clarify_source_make(pg_temp.u(), (public._clarify_new_root(pg_temp.u(), '{}')).id, 'file', 'f', big, false, NULL);
      END IF;
      PERFORM pg_temp.rec('12 size bound shape ' || c, ms < 3500 AND extract(epoch FROM clock_timestamp() - t0) * 1000 < 9 * ms, ms::int || ' ms, then ' || (extract(epoch FROM clock_timestamp() - t0) * 1000)::int);
    END;
  END LOOP;
END $t$;

-- item 2: a label after character 4,000
DO $t$
DECLARE u uuid := pg_temp.u(); r jsonb; d uuid; m uuid; big text := repeat('word ', 850) || E'\nAnna: I was fired by my boss';
BEGIN
  PERFORM pg_temp.idle();
  r := pg_temp.rpc(u, 'public.clarify_start_story(''story'')');
  r := pg_temp.say((r ->> 'thread_root_id')::uuid, big);
  m := (r ->> 'message_id')::uuid;
  PERFORM pg_temp.rec('2 late label: not one line of the owner', NOT (SELECT public._clarify_owner_line_ok(x, u) FROM public.chat_messages x WHERE x.id = m));
  PERFORM pg_temp.idle();
  -- the same text as an answer: kept as a pasted conversation, the posted 4,000 characters are not the owner's line either
  r := pg_temp.rpc(u, format('public.clarify_start_story(%L, %L)', 'for_point', pg_temp.point(u, 'private', 'P1632 r1 late')));
  r := pg_temp.say((r ->> 'thread_root_id')::uuid, big);
  PERFORM pg_temp.rec('2 late label answer: tick list', r ->> 'state' = 'ticks', r::text);
  PERFORM pg_temp.rec('2 late label answer: the posted part is not the owner''s line', NOT (SELECT public._clarify_owner_line_ok(x, u) FROM public.chat_messages x WHERE x.id = (r ->> 'message_id')::uuid));
  PERFORM pg_temp.rec('2 CONTROL a long plain message is the owner''s', (SELECT public._clarify_owner_line_ok(x, u) FROM public.chat_messages x WHERE x.id = pg_temp.msg(u, left(repeat('word ', 850), 4000))) IS DISTINCT FROM false);
END $t$;

-- item 3: a labelled paste as a correction
DO $t$
DECLARE u uuid := pg_temp.u(); r jsonb; b jsonb; d uuid; d1 uuid; root uuid; l uuid;
BEGIN
  PERFORM pg_temp.idle();
  d1 := pg_temp.story(); root := (pg_temp.d(d1)).thread_root_id;
  UPDATE public.clarify_drafts SET reply_text = 'my first words' WHERE id = d1;
  r := pg_temp.say(root, E'Anna: I was fired by my boss\nBob: me too\nAnna: oh no\nBob: yes'); -- round 4: labels are removed only from a clear conversation
  d := (r ->> 'draft_id')::uuid;
  PERFORM pg_temp.rec('3 unclear correction: tick list', r ->> 'state' = 'ticks', r::text);
  PERFORM pg_temp.rec('3 no reply kept raw', (pg_temp.d(d)).reply_text IS NULL);
  IF r ->> 'state' = 'ticks' THEN
    l := ((pg_temp.d(d)).plan_lines)[2];
    PERFORM pg_temp.rpc(u, format('public.clarify_tick_lines(%L, ARRAY[%L]::uuid[])', d, l));
    b := pg_temp.begin_run(d);
    PERFORM pg_temp.rec('3 only the ticked line, and the earlier words', b::text LIKE '%me too%' AND b::text NOT LIKE '%fired%' AND b::text LIKE '%my first words%' AND b::text NOT LIKE '%Bob%', b::text);
    PERFORM pg_temp.idle();
    -- none ticked, then own words: the earlier correction is still there
    DELETE FROM public.clarify_drafts WHERE id = d;
    r := pg_temp.say(root, E'Anna: I was fired by my boss\nBob: me too');
    PERFORM pg_temp.rpc(u, format('public.clarify_tick_lines(%L, ''{}'')', r ->> 'draft_id'));
    r := pg_temp.say(root, 'plain own words');
    b := pg_temp.begin_run((r ->> 'draft_id')::uuid);
    PERFORM pg_temp.rec('3 own words after no tick keep the chain', b ->> 'owner_instruction' = 'plain own words' AND b::text LIKE '%my first words%' AND b::text NOT LIKE '%fired%', b::text);
  END IF;
  PERFORM pg_temp.idle();
END $t$;

-- item 4: today's edge function sends no reasons
DO $t$
DECLARE u uuid := pg_temp.u(); r jsonb; d uuid; m uuid; root uuid; s uuid;
BEGIN
  PERFORM pg_temp.idle();
  m := pg_temp.msg(u, 'P1632 r1 old edge press');
  d := (pg_temp.rpc(u, format('public.clarify_start(%L)', m)) ->> 'draft_id')::uuid;
  PERFORM pg_temp.begin_run(d);
  PERFORM pg_temp.done_run(d, '{"decision":"draft","statement":"P1632 r1 old edge claim","cited":null}', jsonb_build_array(jsonb_build_object('label', 't', 'row_ids', jsonb_build_array(m), 'drafted', true),
     jsonb_build_object('label', 'other', 'row_ids', jsonb_build_array(m), 'quote', 'old edge', 'drafted', false)));
  PERFORM pg_temp.rec('4 no reasons sent: no plan', (pg_temp.d(d)).story_plan = 'none', (pg_temp.d(d)).story_plan);
  r := pg_temp.pub_point(d, 'private');
  PERFORM pg_temp.rec('4 Publish offers nothing', r ->> 'status' = 'published' AND r -> 'offer' = 'null'::jsonb, r::text);
  root := (pg_temp.d(d)).thread_root_id;
  PERFORM pg_temp.rec('4 no ask or ticks row', NOT EXISTS (SELECT 1 FROM public.clarify_drafts WHERE thread_root_id = root AND (kind = 'story' OR state IN ('ask', 'ticks'))));
  r := pg_temp.say(root, 'make it shorter');
  PERFORM pg_temp.rec('4 a typed message is a point', (pg_temp.d((r ->> 'draft_id')::uuid)).kind = 'point', r::text);
  PERFORM pg_temp.idle();
  -- a topic picked from that old list
  SELECT t.id INTO s FROM public.clarify_topics t JOIN public.clarify_topic_sets ts ON ts.id = t.set_id WHERE ts.press_draft_id = d AND t.draft_id IS NULL LIMIT 1;
  r := pg_temp.rpc(u, format('public.clarify_topic_pick(%L)', s));
  PERFORM pg_temp.begin_run((r ->> 'draft_id')::uuid);
  PERFORM pg_temp.done_run((r ->> 'draft_id')::uuid, '{"decision":"draft","statement":"P1632 r1 old edge pick","cited":null}');
  PERFORM pg_temp.rec('4 a pick from an old list: no plan', (pg_temp.d((r ->> 'draft_id')::uuid)).story_plan = 'none' AND (pg_temp.d((r ->> 'draft_id')::uuid)).state = 'done', (pg_temp.d((r ->> 'draft_id')::uuid)).story_plan);
  PERFORM pg_temp.rec('4 CONTROL reasons sent, empty: ask', (pg_temp.d(pg_temp.press('P1632 r1 new edge', false))).story_plan = 'ask');
END $t$;

-- item 5: the partner is gone
DO $t$
DECLARE u uuid := pg_temp.u(); r jsonb; d uuid; p uuid; s uuid; doc uuid; n int; n2 int; v text;
BEGIN
  PERFORM pg_temp.idle();
  FOREACH v IN ARRAY ARRAY['public', 'private'] LOOP
    p := pg_temp.point(u, v, 'P1632 r1 doomed ' || v);
    d := pg_temp.story(p, NULL, v, true);
    DELETE FROM public.points WHERE id = p;
    SELECT count(*) INTO n FROM public.stories;
    r := pg_temp.pub_story(d, v);
    SELECT count(*) INTO n2 FROM public.stories;
    PERFORM pg_temp.rec('5 story, gone ' || v || ' point: partner_gone, nothing inserted', r ->> 'status' = 'refused' AND r ->> 'code' = 'partner_gone' AND n = n2, r::text);
    PERFORM pg_temp.rec('5 story unlocked to private, ' || v, (pg_temp.d(d)).visibility = 'private' AND NOT (pg_temp.d(d)).visibility_locked);
    r := (SELECT e FROM jsonb_array_elements(pg_temp.rpc(u, format('public.get_clarify_thread(%L)', (pg_temp.d(d)).thread_root_id)) -> 'drafts') e WHERE e ->> 'id' = d::text);
    PERFORM pg_temp.rec('5 the card still says so, ' || v, (r ->> 'partner_gone')::boolean, r::text);
    r := pg_temp.pub_story(d, 'private');
    PERFORM pg_temp.rec('5 next story Publish works, ' || v, r ->> 'status' = 'published' AND NOT (r ->> 'linked')::boolean, r::text);
  END LOOP;
  INSERT INTO public.clarity_docs (owner_id, title, visibility) VALUES (u, 'P1632 r1 doc', 'private') RETURNING id INTO doc;
  d := pg_temp.story(NULL, doc, 'private', true);
  DELETE FROM public.clarity_docs WHERE id = doc;
  r := pg_temp.pub_story(d, 'private');
  PERFORM pg_temp.rec('5 doc gone', r ->> 'code' = 'partner_gone', r::text);
  PERFORM pg_temp.rec('5 then publishes', pg_temp.pub_story(d, 'private') ->> 'status' = 'published');
  FOREACH v IN ARRAY ARRAY['public', 'private'] LOOP
    INSERT INTO public.stories (author_id, content, tags, system_tags, visibility) VALUES (u, 'gone soon', '{}', '{}', v::public.content_visibility) RETURNING id INTO s;
    d := pg_temp.press('P1632 r1 point with a story ' || v, false);
    UPDATE public.clarify_drafts SET link_story_id = s, visibility = v, visibility_locked = true WHERE id = d;
    DELETE FROM public.stories WHERE id = s;
    INSERT INTO public.point_positions (point_id, user_id, "position") VALUES ((pg_temp.d(d)).point_id, u, 'agree');
    r := pg_temp.rpc(u, format('public.clarify_publish(%L, NULL, %L, true)', d, v));
    PERFORM pg_temp.rec('5 point, gone ' || v || ' story', r ->> 'status' = 'refused' AND r ->> 'code' = 'partner_gone' AND NOT EXISTS (SELECT 1 FROM public.point_chat_shares WHERE point_id = (pg_temp.d(d)).point_id) AND (pg_temp.d(d)).visibility = 'private', r::text);
    r := pg_temp.rpc(u, format('public.clarify_publish(%L, NULL, %L, true)', d, 'private'));
    PERFORM pg_temp.rec('5 next point Publish works, ' || v, r ->> 'status' = 'published' AND NOT (r ->> 'linked')::boolean, r::text);
  END LOOP;
END $t$;

-- item 6: which card gets a private story
DO $t$
DECLARE u uuid := pg_temp.u(); o uuid := pg_temp.o(); r jsonb; d uuid; d2 uuid; p uuid; s uuid; card uuid; c2 uuid;
BEGIN
  PERFORM pg_temp.idle();
  d := pg_temp.press('P1632 r1 card one, I lived it', true);
  r := pg_temp.pub_point(d, 'private');
  d2 := (r -> 'offer' ->> 'draft_id')::uuid; p := (pg_temp.d(d)).point_id;
  PERFORM pg_temp.tell(d2, 'card story');
  SELECT message_id INTO card FROM public.point_chat_shares WHERE draft_id = d;
  -- a second live card of the same point that is not the draft's own; then the draft's own card is deleted
  INSERT INTO public.chat_messages (conversation_id, author_id, kind, attachment_kind, attachment_id, created_at) VALUES (pg_temp.conv(), u, 'message', 'point', p, clock_timestamp()) RETURNING id INTO c2;
  INSERT INTO public.point_chat_shares (message_id, point_id, conversation_id, shared_by) VALUES (c2, p, pg_temp.conv(), u);
  UPDATE public.chat_messages SET deleted_at = now(), attachment_kind = NULL, attachment_id = NULL WHERE id = card;
  r := pg_temp.pub_story(d2, 'private'); s := (r ->> 'story_id')::uuid;
  PERFORM pg_temp.rec('6 own card deleted: private, linked, on no other card', r ->> 'status' = 'published' AND (r ->> 'linked')::boolean AND NOT EXISTS (SELECT 1 FROM public.point_chat_stories WHERE story_id = s)
     AND EXISTS (SELECT 1 FROM public.story_points WHERE story_id = s AND point_id = p), r::text);
  -- "+ Add a story" on a private point that has a live card
  d := pg_temp.press('P1632 r1 card two', false);
  PERFORM pg_temp.pub_point(d, 'private');
  p := (pg_temp.d(d)).point_id;
  DELETE FROM public.clarify_drafts WHERE thread_root_id = (pg_temp.d(d)).thread_root_id AND id <> d;
  r := pg_temp.pub_story(pg_temp.story(p, NULL, 'private', true), 'private'); s := (r ->> 'story_id')::uuid;
  PERFORM pg_temp.rec('6 + Add a story: no card', r ->> 'status' = 'published' AND (r ->> 'linked')::boolean AND NOT EXISTS (SELECT 1 FROM public.point_chat_stories WHERE story_id = s), r::text);
  -- another person's private point with a live card the owner can read
  p := pg_temp.point(o, 'private', 'P1632 r1 theirs');
  INSERT INTO public.chat_messages (conversation_id, author_id, kind, attachment_kind, attachment_id, created_at) VALUES (pg_temp.conv(), o, 'message', 'point', p, clock_timestamp()) RETURNING id INTO c2;
  INSERT INTO public.point_chat_shares (message_id, point_id, conversation_id, shared_by) VALUES (c2, p, pg_temp.conv(), o);
  r := pg_temp.pub_story(pg_temp.story(p, NULL, 'private', true), 'private'); s := (r ->> 'story_id')::uuid;
  PERFORM pg_temp.rec('6 + Add a story on their private point: private, linked, no card', r ->> 'status' = 'published' AND (r ->> 'linked')::boolean AND NOT EXISTS (SELECT 1 FROM public.point_chat_stories WHERE story_id = s), r::text);
  PERFORM pg_temp.rec('6 they cannot read it', s IS NOT NULL AND (pg_temp.rpc(o, format('(SELECT count(*) FROM public.stories WHERE id = %L)', s)))::text = '0');
END $t$;

-- item 7: the 30 days reach every draft
DO $t$
DECLARE u uuid := pg_temp.u(); r jsonb; d uuid; d2 uuid; d3 uuid; src uuid; paste uuid; root uuid; p uuid; m uuid; b jsonb;
BEGIN
  -- a file story, then a correction that adds a clear paste
  d := pg_temp.file(E'first plain\n\nsecond plain', 'refuse', ARRAY[1, 2]);
  root := (pg_temp.d(d)).thread_root_id; src := (pg_temp.d(d)).source_file_id;
  SELECT id INTO d2 FROM public.clarify_drafts WHERE basis_draft_id = d;
  PERFORM pg_temp.rpc(u, format('public.clarify_tick_lines(%L, ARRAY[%L]::uuid[])', d2, ((pg_temp.d(d2)).plan_lines)[1]));
  PERFORM pg_temp.tell(d2, 'first plain, told');
  r := pg_temp.say(root, E'Testa Ownerman: more of mine\nPat Kim: theirs\nTesta Ownerman: and mine\nPat Kim: more');
  d3 := (r ->> 'draft_id')::uuid;
  PERFORM pg_temp.tell(d3, 'first plain, and more');
  PERFORM pg_temp.rec('7 setup: the paste is a second source', (pg_temp.d(d3)).source_file_id = src); -- round 10: the file stays
  SELECT id INTO paste FROM public.clarify_sources WHERE thread_root_id = root AND kind = 'paste';
  PERFORM pg_temp.expire(src);
  PERFORM pg_temp.rec('7 a correction that added a paste goes with the file', NOT EXISTS (SELECT 1 FROM public.clarify_drafts WHERE id = d3) AND NOT EXISTS (SELECT 1 FROM public.clarify_drafts WHERE id = d2));
  PERFORM pg_temp.rec('7 CONTROL the paste has not expired', EXISTS (SELECT 1 FROM public.clarify_sources WHERE id = paste));
  -- a point from a pasted conversation, refined; the answer in its thread
  PERFORM pg_temp.idle();
  m := pg_temp.msg(u, E'Testa Ownerman: epsilon mine\n\nPat Kim: zeta theirs\n\nTesta Ownerman: eta mine\n\nPat Kim: theta theirs');
  d := (pg_temp.rpc(u, format('public.clarify_start(%L)', m)) ->> 'draft_id')::uuid;
  PERFORM pg_temp.begin_run(d);
  PERFORM pg_temp.done_run(d, '{"decision":"draft","statement":"P1632 r1 paste claim","cited":null}', '[]');
  r := pg_temp.say((pg_temp.d(d)).thread_root_id, 'shorter');
  d2 := (r ->> 'draft_id')::uuid;
  PERFORM pg_temp.begin_run(d2);
  PERFORM pg_temp.done_run(d2, '{"decision":"draft","statement":"P1632 r1 refined","cited":null}');
  p := (pg_temp.d(d2)).point_id;
  src := (SELECT s.id FROM public.clarify_sources s WHERE s.message_id = m AND s.thread_root_id = (pg_temp.d(d)).thread_root_id);
  PERFORM pg_temp.expire(src);
  PERFORM pg_temp.rec('7 a refined point goes with its private point', NOT EXISTS (SELECT 1 FROM public.clarify_drafts WHERE id IN (d, d2)) AND NOT EXISTS (SELECT 1 FROM public.points WHERE id = p));
  -- the surrounding chat held a paste
  PERFORM pg_temp.idle();
  d := (pg_temp.rpc(u, format('public.clarify_start(%L)', pg_temp.msg(u, 'P1632 r1 press near a paste'))) ->> 'draft_id')::uuid;
  UPDATE public.clarify_drafts SET created_at = clock_timestamp() WHERE id = d; -- one transaction: the default is its start, before the messages
  b := pg_temp.begin_run(d);
  PERFORM pg_temp.done_run(d, '{"decision":"draft","statement":"P1632 r1 near","cited":null}', '[]');
  src := (SELECT s.id FROM public.clarify_sources s WHERE s.message_id = m AND s.thread_root_id = (pg_temp.d(d)).thread_root_id);
  PERFORM pg_temp.rec('7 setup: the paste was split for that press', src IS NOT NULL);
  PERFORM pg_temp.expire(src);
  PERFORM pg_temp.rec('7 a draft that read a paste from the surrounding chat goes', NOT EXISTS (SELECT 1 FROM public.clarify_drafts WHERE id = d));
  -- an answer to "what did you take from it" after a story from a file
  d := pg_temp.file(E'third plain\n\nfourth plain', 'refuse', ARRAY[1, 2]);
  src := (pg_temp.d(d)).source_file_id; root := (pg_temp.d(d)).thread_root_id;
  SELECT id INTO d2 FROM public.clarify_drafts WHERE basis_draft_id = d;
  PERFORM pg_temp.rpc(u, format('public.clarify_tick_lines(%L, ARRAY[%L]::uuid[])', d2, ((pg_temp.d(d2)).plan_lines)[1]));
  PERFORM pg_temp.tell(d2, 'third plain, told');
  r := pg_temp.pub_story(d2, 'private');
  r := pg_temp.say(root, 'it taught me that order matters');
  d3 := (r ->> 'draft_id')::uuid;
  PERFORM pg_temp.begin_run(d3);
  PERFORM pg_temp.done_run(d3, '{"decision":"draft","statement":"P1632 r1 takeaway","cited":null}');
  p := (pg_temp.d(d3)).point_id;
  PERFORM pg_temp.expire(src);
  PERFORM pg_temp.rec('7 an answer''s point goes, the published story stays', NOT EXISTS (SELECT 1 FROM public.clarify_drafts WHERE id = d3) AND NOT EXISTS (SELECT 1 FROM public.points WHERE id = p)
     AND (pg_temp.d(d2)).published_story_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.stories WHERE id = (pg_temp.d(d2)).published_story_id));
  -- control: an unrelated draft stays
  d := pg_temp.press('P1632 r1 unrelated', false);
  PERFORM public._clarify_source_expire();
  PERFORM pg_temp.rec('7 CONTROL a draft with no expired source stays', EXISTS (SELECT 1 FROM public.clarify_drafts WHERE id = d));
END $t$;

-- item 9: a paste in the surrounding chat, with an empty thread
DO $t$
DECLARE u uuid := pg_temp.u(); b jsonb; d uuid;
BEGIN
  PERFORM pg_temp.idle();
  PERFORM pg_temp.msg(u, E'Anna: kappa was said\nBob: lambda was said\nAnna: yes it was\nBob: no');
  d := (pg_temp.rpc(u, format('public.clarify_start(%L)', pg_temp.msg(u, 'P1632 r1 a plain message'))) ->> 'draft_id')::uuid;
  UPDATE public.clarify_drafts SET created_at = clock_timestamp() WHERE id = d; -- as above
  b := pg_temp.begin_run(d);
  PERFORM pg_temp.rec('9 the chat is split', b ->> 'status' = 'run' AND b::text LIKE '%kappa%' AND b::text NOT LIKE '%Anna:%', left(b::text, 300));
  PERFORM pg_temp.rec('9 and warns', (pg_temp.d(d)).public_warning_needed);
  PERFORM pg_temp.idle();
END $t$;

-- item 10: Share a Story, the topic list stays; item 11: a new point after both halves
DO $t$
DECLARE u uuid := pg_temp.u(); r jsonb; b jsonb; d uuid; d2 uuid; m uuid; root uuid; n int; n2 int;
BEGIN
  r := pg_temp.rpc(u, 'public.clarify_start_story(''story'')'); root := (r ->> 'thread_root_id')::uuid;
  r := pg_temp.say(root, 'P1632 r1 I moved to a small town and it calmed me'); d := (r ->> 'draft_id')::uuid;
  b := pg_temp.begin_run(d); m := (b -> 'source_message' ->> 'id')::uuid;
  r := pg_temp.done_run(d, '{"decision":"draft","statement":"P1632 r1 small towns calm","cited":null}', jsonb_build_array(jsonb_build_object('label', 't', 'row_ids', jsonb_build_array(m), 'drafted', true, 'reason_row_ids', jsonb_build_array(m))));
  d2 := (r ->> 'next_draft_id')::uuid;
  PERFORM pg_temp.tell(d2, 'I moved.');
  n := jsonb_array_length(pg_temp.rpc(u, format('public.get_clarify_topics(%L)', root)));
  PERFORM pg_temp.pub_story(d2, 'public');
  n2 := jsonb_array_length(pg_temp.rpc(u, format('public.get_clarify_topics(%L)', root)));
  PERFORM pg_temp.rec('10 the topic list stays', n = 1 AND n2 = 1, n || '/' || n2);
  PERFORM pg_temp.rec('10 Show 5 more still answers', public._clarify_more_begin((SELECT id FROM public.clarify_topic_sets WHERE press_id = d), u) ->> 'status' <> 'gone');
  r := pg_temp.pub_point(d, 'public');
  PERFORM pg_temp.rec('11 setup: both published and linked', r ->> 'status' = 'published' AND (r ->> 'linked')::boolean, r::text);
  r := pg_temp.say(root, 'a quite different claim');
  d2 := (r ->> 'draft_id')::uuid;
  PERFORM pg_temp.rec('11 a new point is private and unlinked', (pg_temp.d(d2)).visibility = 'private' AND NOT (pg_temp.d(d2)).visibility_locked AND (pg_temp.d(d2)).link_story_id IS NULL, (pg_temp.d(d2))::text);
  PERFORM pg_temp.idle();
END $t$;

-- investigate: deleting one of three versions
DO $t$
DECLARE u uuid := pg_temp.u(); r jsonb; d uuid; s1 uuid; s2 uuid; s3 uuid; root uuid; b jsonb;
BEGIN
  r := pg_temp.rpc(u, 'public.clarify_start_story(''story'')'); root := (r ->> 'thread_root_id')::uuid;
  r := pg_temp.say(root, 'P1632 r1 I kept a diary and it helped'); d := (r ->> 'draft_id')::uuid;
  b := pg_temp.begin_run(d);
  r := pg_temp.done_run(d, '{"decision":"draft","statement":"P1632 r1 diaries help","cited":null}', jsonb_build_array(jsonb_build_object('label', 't', 'row_ids', jsonb_build_array(b -> 'source_message' ->> 'id'), 'drafted', true, 'reason_row_ids', jsonb_build_array(b -> 'source_message' ->> 'id'))));
  s1 := (r ->> 'next_draft_id')::uuid; PERFORM pg_temp.tell(s1, 'one');
  s2 := (pg_temp.say(root, 'correction a') ->> 'draft_id')::uuid; PERFORM pg_temp.tell(s2, 'two');
  s3 := (pg_temp.say(root, 'correction b') ->> 'draft_id')::uuid; PERFORM pg_temp.tell(s3, 'three');
  PERFORM pg_temp.rpc(u, format('public.clarify_draft_delete(%L)', s2));
  r := pg_temp.rpc(u, format('public.clarify_draft_delete(%L)', s3));
  PERFORM pg_temp.rec('V two of three versions deleted: the first still stands, nothing offered', r -> 'offer' = 'null'::jsonb AND (pg_temp.d(d)).waiting, r::text);
  r := pg_temp.rpc(u, format('public.clarify_draft_delete(%L)', s1));
  PERFORM pg_temp.rec('V the last version deleted: the point is offered', r -> 'offer' ->> 'kind' = 'point', r::text);
END $t$;

-- investigate: LIMIT 8 before the speaker filter
DO $t$
DECLARE d uuid; txt text := (SELECT string_agg('Pat Kim: theirs ' || i, E'\n') FROM generate_series(1, 9) i) || E'\nTesta Ownerman: mine one\nTesta Ownerman: mine two';
BEGIN
  d := pg_temp.file(txt, 'draft', ARRAY[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  PERFORM pg_temp.rec('L the owner''s reason after eight others is found', (pg_temp.d(d)).story_plan = 'tick' AND (SELECT count(*) FROM public.clarify_source_lines l WHERE l.id = ANY ((pg_temp.d(d)).plan_lines) AND l.text LIKE 'mine%') = 2, -- round 10: on the tick list
    (pg_temp.d(d)).story_plan);
  PERFORM pg_temp.rec('L at most eight are kept', cardinality((pg_temp.d(d)).reason_line_ids) = 8);
END $t$;

-- investigate: 'already' with no story
DO $t$
DECLARE u uuid := pg_temp.u(); r jsonb; d uuid;
BEGIN
  PERFORM pg_temp.idle();
  d := pg_temp.story();
  r := pg_temp.pub_story(d, 'private');
  DELETE FROM public.stories WHERE id = (r ->> 'story_id')::uuid;
  r := pg_temp.pub_story(d, 'private');
  PERFORM pg_temp.rec('A a deleted story is not answered as already', NOT (r ->> 'status' = 'already' AND r ->> 'story_id' IS NULL) AND r ->> 'status' = 'refused', r::text);
  r := pg_temp.rpc(u, format('public.clarify_draft_delete(%L)', d));
  PERFORM pg_temp.rec('A and its draft can be deleted', r ->> 'status' = 'ok', r::text);
END $t$;

-- investigate: deleted or edited reply words
DO $t$
DECLARE u uuid := pg_temp.u(); r jsonb; b jsonb; d uuid; d1 uuid; root uuid; m uuid;
BEGIN
  PERFORM pg_temp.idle();
  d1 := pg_temp.story(); root := (pg_temp.d(d1)).thread_root_id;
  r := pg_temp.say(root, 'secret correction'); m := (r ->> 'message_id')::uuid;
  PERFORM pg_temp.tell((r ->> 'draft_id')::uuid, 'with it');
  r := pg_temp.say(root, 'another correction'); d := (r ->> 'draft_id')::uuid;
  UPDATE public.chat_messages SET deleted_at = now(), body = NULL WHERE id = m;
  b := pg_temp.begin_run(d);
  PERFORM pg_temp.rec('R a deleted reply is not sent', b ->> 'status' = 'run' AND b::text NOT LIKE '%secret correction%', b::text);
  PERFORM pg_temp.idle();
  d1 := pg_temp.story(); root := (pg_temp.d(d1)).thread_root_id;
  r := pg_temp.say(root, 'old wording'); m := (r ->> 'message_id')::uuid;
  UPDATE public.chat_messages SET body = 'new wording', edited_at = now() WHERE id = m;
  b := pg_temp.begin_run((r ->> 'draft_id')::uuid);
  PERFORM pg_temp.rec('R an edited reply is sent as edited', b ->> 'owner_instruction' = 'new wording', b::text);
  PERFORM pg_temp.idle();
  -- an edited paste: its old lines are not used
  r := pg_temp.rpc(u, format('public.clarify_start_story(%L, %L)', 'for_point', pg_temp.point(u, 'private', 'P1632 r1 paste edit')));
  r := pg_temp.say((r ->> 'thread_root_id')::uuid, E'Testa Ownerman: old mine\nPat Kim: x\nTesta Ownerman: old two\nPat Kim: y');
  UPDATE public.chat_messages SET body = 'nothing here', edited_at = clock_timestamp() + interval '1 second' WHERE id = (r ->> 'message_id')::uuid;
  b := pg_temp.begin_run((r ->> 'draft_id')::uuid);
  PERFORM pg_temp.rec('R an edited paste: its old lines are not sent', b::text NOT LIKE '%old mine%', b::text);
  PERFORM pg_temp.idle();
END $t$;

DO $t$
BEGIN
  IF EXISTS (SELECT 1 FROM t_fail) THEN
    -- the runner shows about 600 characters: set p1632.off to read further into the list
    RAISE EXCEPTION 'FAILED % of %: %', (SELECT count(*) FROM t_fail), (SELECT count(*) FROM t_fail) + (SELECT count(*) FROM t_ok),
      substr((SELECT string_agg(name || CASE WHEN current_setting('p1632.info', true) = 'on' THEN ' {' || info || '}' ELSE '' END, ' | ') FROM t_fail), COALESCE(NULLIF(current_setting('p1632.off', true), '')::int, 1), 560);
  END IF;
END $t$;
