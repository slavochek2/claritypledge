-- P1632 test: the review fixes of round 2, one block per item. Needs p1632_helpers.sql first. Same reporting as p1632_r1_fixes.sql.
-- Not covered here: a busy owner being skipped by the expiry, and the order of its locks. Both need a second connection with committed rows.
CREATE TEMP TABLE t_fail (name text, info text);
CREATE TEMP TABLE t_ok (name text);
CREATE FUNCTION pg_temp.rec(p_name text, p_ok boolean, p_info text DEFAULT '') RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  IF p_ok IS TRUE THEN INSERT INTO t_ok VALUES (p_name); ELSE INSERT INTO t_fail VALUES (p_name, left(COALESCE(p_info, ''), 160)); END IF;
END $f$;
CREATE FUNCTION pg_temp.idle() RETURNS void LANGUAGE sql AS $f$ UPDATE public.clarify_drafts SET state = 'failed' WHERE owner_id = pg_temp.u() AND state IN ('queued', 'running') $f$;
CREATE FUNCTION pg_temp.say(p_root uuid, p_text text) RETURNS jsonb LANGUAGE sql AS $f$ SELECT pg_temp.rpc(pg_temp.u(), format('public.clarify_message(%L, %L)', p_root, p_text)) $f$;

-- item 1 and 3: labels
DO $t$
DECLARE v record; r jsonb; u uuid := pg_temp.u(); b jsonb; d uuid; c text := E'Testa Ownerman: hi\nBob: ok\nTesta Ownerman: yes\nBob: no';
BEGIN
  FOR v IN SELECT * FROM (VALUES ('I thought: make it shorter'), ('The problem is: money'), ('My reason is: I saw it fail'), ('For context: I worked there'), ('Look at this: nothing works'),
      ('note: I left early'), ('Note: I left early'), ('Update: it got worse'), ('Reason: it cost too much'), ('Here is why: money'), ('my view: it is wrong'), ('Für mich: nein'), ('D: oh no'),
      (E'I thought: a\nI said: b'), (E'Note: a\nUpdate: b')) x(line) LOOP
    PERFORM pg_temp.rec('1 prose: ' || v.line, public._clarify_has_label(v.line) = (v.line LIKE E'%\n%')); -- round 9: two lines with a colon are ticked
  END LOOP;
  -- words are never lost, also where the line may be a label
  FOR v IN SELECT * FROM (VALUES ('Grund: ich war dort'), ('Anna: I was fired'), ('New York: I moved there'), ('**Idea**: try again')) x(line) LOOP
    PERFORM pg_temp.rec('1 alone, kept whole: ' || v.line, (public._clarify_label_blocks(v.line))::text LIKE '%' || split_part(btrim(v.line, '*'), ':', 1) || '%', public._clarify_label_blocks(v.line)::text);
  END LOOP;
  FOR v IN SELECT * FROM (VALUES ('The problem is: money'), ('Note: see above'), ('I thought: fine')) x(line) LOOP
    r := public._clarify_parse_speakers(replace(c, 'Bob: ok', v.line || E'\nBob: ok'), 'Testa Ownerman');
    PERFORM pg_temp.rec('1/3 not clear (round 4: any line with a colon): ' || v.line, (r ->> 'clear')::boolean IS FALSE, r::text);
  END LOOP;
  -- lower-case names count when there are two of them, and one beside a name makes a file unclear
  PERFORM pg_temp.rec('1 two lower-case names', public._clarify_has_label(E'anna: I was fired\nbob: me too'));
  PERFORM pg_temp.rec('1 one lower-case name alone does not count', NOT public._clarify_has_label(E'anna: I was fired\nand so on'));
  r := public._clarify_parse_speakers(E'sam: a\npat: b\nsam: c\npat: d', 'Sam Lee');
  PERFORM pg_temp.rec('1 lower-case names that repeat are still clear', (r ->> 'clear')::boolean AND r ->> 'owner_label' = 'sam', r::text);
  r := public._clarify_parse_speakers(replace(c, 'Bob: ok', E'anna: I was fired\nBob: ok'), 'Testa Ownerman');
  PERFORM pg_temp.rec('1 a lower-case name in a file makes it unclear', (r ->> 'clear')::boolean IS FALSE, r::text);
  PERFORM pg_temp.rec('3 two weak lines make it unclear', (public._clarify_parse_speakers(replace(c, 'Bob: ok', E'Q: one\nA: two\nBob: ok'), 'Testa Ownerman') ->> 'clear')::boolean IS FALSE);
  PERFORM pg_temp.rec('3 one rule: any_label is has_label', (public._clarify_parse_speakers('D: oh no', 'x') ->> 'any_label')::boolean = public._clarify_has_label('D: oh no'));
  -- an owner's prose reaches the run whole
  PERFORM pg_temp.idle();
  d := (pg_temp.rpc(u, format('public.clarify_start(%L)', pg_temp.msg(u, 'My reason is: I saw it fail'))) ->> 'draft_id')::uuid;
  b := pg_temp.begin_run(d);
  PERFORM pg_temp.rec('1 an owner message is sent whole', b -> 'source_message' ->> 'text' = 'My reason is: I saw it fail', b::text);
  PERFORM pg_temp.idle();
END $t$;

-- item 6: invisible characters become spaces
DO $t$
BEGIN
  PERFORM pg_temp.rec('6 a mark between words is a space', (public._clarify_label_core('Anna' || chr(8206) || 'Smith: hi'))[1] = 'Anna Smith', (public._clarify_label_core('Anna' || chr(8206) || 'Smith: hi'))::text);
  PERFORM pg_temp.rec('6 a mark in front still shows the name', public._clarify_has_label(chr(8206) || 'Anna: hi'));
END $t$;

-- item 2: an edited long message
DO $t$
DECLARE u uuid := pg_temp.u(); r jsonb; m uuid; big text := repeat('word ', 850) || E'\nAnna: I was fired by my boss';
BEGIN
  PERFORM pg_temp.idle();
  r := pg_temp.rpc(u, format('public.clarify_start_story(%L, %L)', 'for_point', pg_temp.point(u, 'private', 'P1632 r2 late')));
  r := pg_temp.say((r ->> 'thread_root_id')::uuid, big); m := (r ->> 'message_id')::uuid;
  PERFORM pg_temp.rec('2 CONTROL the posted start of a longer paste', NOT (SELECT public._clarify_owner_line_ok(x, u) FROM public.chat_messages x WHERE x.id = m));
  UPDATE public.chat_messages SET body = btrim(left(repeat('mine ', 800), 3950)), edited_at = clock_timestamp() + interval '1 second' WHERE id = m;
  PERFORM pg_temp.rec('2 edited to plain words: the owner''s line again', (SELECT public._clarify_owner_line_ok(x, u) FROM public.chat_messages x WHERE x.id = m));
  PERFORM pg_temp.idle();
END $t$;

-- item 4: what a published draft keeps at the expiry
DO $t$
DECLARE u uuid := pg_temp.u(); root uuid := (public._clarify_new_root(pg_temp.u(), '{}')).id; s1 uuid; s2 uuid; l1 uuid; l2 uuid; m uuid; d uuid; d2 uuid; st uuid; x public.clarify_drafts;
BEGIN
  s1 := public._clarify_source_make(u, root, 'file', 'one', 'line of one', false, NULL);
  s2 := public._clarify_source_make(u, root, 'paste', NULL, 'line of two', false, NULL);
  SELECT id INTO l1 FROM public.clarify_source_lines WHERE source_id = s1; SELECT id INTO l2 FROM public.clarify_source_lines WHERE source_id = s2;
  m := pg_temp.msg(u, 'my own correction');
  INSERT INTO public.stories (author_id, content, tags, system_tags, visibility) VALUES (u, 'kept', '{}', '{}', 'private') RETURNING id INTO st;
  INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, state, story_text, owner_line_ids, ticked_line_ids, cited_line_ids, sent_ids,
                                     reply_text, reply_message_id, story_published_at, published_story_id, source_file_id)
  VALUES (u, pg_temp.conv(), root, pg_temp.conv(), root, 'story', 'done', 'kept', ARRAY[l1, l2], ARRAY[l1, l2], ARRAY[l1::text, l2::text, 'instruction'], ARRAY[l1, l2], 'my own correction', m, now(), st, s1) RETURNING id INTO d;
  -- one whose typed words ARE the expired paste
  INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, state, story_text, reply_text, reply_message_id, story_published_at, published_story_id, source_file_id)
  VALUES (u, pg_temp.conv(), root, pg_temp.conv(), root, 'story', 'done', 'kept', 'pasted words', m, now(), st, s1) RETURNING id INTO d2;
  UPDATE public.clarify_sources SET expires_at = now() - interval '1 second' WHERE id = s1;
  PERFORM public._clarify_source_expire();
  x := pg_temp.d(d);
  PERFORM pg_temp.rec('4 live citations stay', x.cited_line_ids = ARRAY[l2::text, 'instruction'], x.cited_line_ids::text);
  PERFORM pg_temp.rec('4 live lines stay', x.owner_line_ids = ARRAY[l2] AND x.ticked_line_ids = ARRAY[l2] AND x.sent_ids = ARRAY[l2], x.owner_line_ids::text);
  PERFORM pg_temp.rec('4 the owner''s typed words stay', x.reply_text = 'my own correction', x.reply_text);
  PERFORM pg_temp.rec('4 the expired source is gone from it', x.source_ids = ARRAY[s2] AND x.source_file_id IS NULL AND NOT EXISTS (SELECT 1 FROM public.clarify_sources WHERE id = s1), x.source_ids::text);
  UPDATE public.clarify_sources SET expires_at = now() - interval '1 second', message_id = m WHERE id = s2;
  UPDATE public.clarify_drafts SET source_file_id = s2 WHERE id = d2;
  PERFORM public._clarify_source_expire();
  PERFORM pg_temp.rec('4 words that are the expired paste go', (pg_temp.d(d2)).reply_text IS NULL AND (pg_temp.d(d2)).id IS NOT NULL);
END $t$;

-- item 6: 'instruction' is a source only when it was sent
DO $t$
DECLARE u uuid := pg_temp.u(); r jsonb; d uuid; m uuid; root uuid; b jsonb;
BEGIN
  PERFORM pg_temp.idle();
  root := (pg_temp.d(pg_temp.story())).thread_root_id;
  UPDATE public.clarify_drafts SET reply_text = 'the first words' WHERE thread_root_id = root;
  r := pg_temp.say(root, 'deleted words'); d := (r ->> 'draft_id')::uuid; m := (r ->> 'message_id')::uuid;
  UPDATE public.chat_messages SET deleted_at = now(), body = NULL WHERE id = m;
  b := pg_temp.begin_run(d);
  PERFORM pg_temp.rec('6 setup: the run started without it', b ->> 'status' = 'run' AND b ->> 'owner_instruction' IS NULL, b::text);
  r := pg_temp.done_run(d, '{"decision":"story","text":"x","cited":["instruction"]}');
  PERFORM pg_temp.rec('6 instruction cannot be cited when it was not sent', r ->> 'status' = 'failed', r::text);
  PERFORM pg_temp.idle();
  root := (pg_temp.d(pg_temp.story())).thread_root_id;
  r := pg_temp.say(root, 'live words'); d := (r ->> 'draft_id')::uuid;
  PERFORM pg_temp.begin_run(d);
  PERFORM pg_temp.rec('6 CONTROL it can when it was', pg_temp.done_run(d, '{"decision":"story","text":"x","cited":["instruction"]}') ->> 'status' = 'done');
END $t$;

DO $t$
BEGIN
  IF EXISTS (SELECT 1 FROM t_fail) THEN
    RAISE EXCEPTION 'FAILED % of %: %', (SELECT count(*) FROM t_fail), (SELECT count(*) FROM t_fail) + (SELECT count(*) FROM t_ok),
      substr((SELECT string_agg(name || CASE WHEN current_setting('p1632.info', true) = 'on' THEN ' {' || info || '}' ELSE '' END, ' | ') FROM t_fail), COALESCE(NULLIF(current_setting('p1632.off', true), '')::int, 1), 560);
  END IF;
END $t$;
