-- P1632 decisions 34 and 35 (founder, 2026-12-07). Needs p1632_helpers.sql first, in the same rolled-back transaction.
-- A a message press whose answer has two topics citing the pressed message hides its own draft; B picking that draft's topic shows it (no new draft);
-- C picking another topic leaves it hidden; C3/F2 (d34 r2) picking the press topic is remembered after it shows; F3 (d34 r3) a picked draft says so in the drafts read; C2 (review r1, Opus #1) once that other point's card is done, picking the press topic drafts it afresh rather than
-- showing an earlier version; D one topic hides nothing; F (Opus #2) get_clarify_thread says which drafts wait; E Publish to chat of a story
-- also posts the story as its own message in the card's chat, in one transaction (a failing post publishes nothing); E2 (Opus #5) where the owner may no
-- longer post (insufficient_privilege), the story is still published under its card, with no message of its own.
-- Not covered here: a message press whose second topic cites only the chat around the message (the harness's press reads the pressed message alone, so such a
-- topic is dropped before it is stored); that rule is the one `v_d.source_message_id = ANY (t.row_ids)` test in the migration.
CREATE TEMP TABLE t_fail (name text, info text);
CREATE TEMP TABLE t_ok (name text);
CREATE FUNCTION pg_temp.rec(p_name text, p_ok boolean, p_info text DEFAULT '') RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  IF p_ok IS TRUE THEN INSERT INTO t_ok VALUES (p_name); ELSE INSERT INTO t_fail VALUES (p_name, left(COALESCE(p_info, ''), 200)); END IF;
END $f$;
CREATE FUNCTION pg_temp.idle() RETURNS void LANGUAGE sql AS $f$ UPDATE public.clarify_drafts SET state = 'failed' WHERE owner_id = pg_temp.u() AND state IN ('queued', 'running') $f$;
-- a press on the owner's message whose answer lists p_topics: each element is the row ids of one topic ('M' stands for the pressed message); the first is the drafted one.
-- Each topic quotes a different word of the message, since two topics with the same rows and quote are one topic.
CREATE FUNCTION pg_temp.press_topics(p_body text, p_topics text[][]) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE m uuid; o uuid; s jsonb; dr uuid; tp jsonb := '[]'::jsonb; i int;
BEGIN
  PERFORM pg_temp.idle();
  o := pg_temp.msg(pg_temp.o(), 'Another person in the chat r34 ' || p_body);
  m := pg_temp.msg(pg_temp.u(), p_body);
  s := pg_temp.rpc(pg_temp.u(), format('public.clarify_start(%L)', m));
  dr := (s ->> 'draft_id')::uuid;
  PERFORM pg_temp.begin_run(dr);
  FOR i IN 1 .. array_length(p_topics, 1) LOOP
    tp := tp || jsonb_build_array(jsonb_build_object('label', 'topic ' || i, 'drafted', i = 1, 'reason_row_ids', '[]'::jsonb, 'quote', split_part(p_body, ' ', i),
            'row_ids', (SELECT jsonb_agg(CASE x WHEN 'M' THEN m ELSE o END) FROM unnest(p_topics[i:i]) x)));
  END LOOP;
  PERFORM pg_temp.done_run(dr, jsonb_build_object('decision', 'draft', 'statement', 'P1632 r34 claim ' || dr, 'cited', NULL), tp);
  RETURN dr;
END $f$;
CREATE FUNCTION pg_temp.set_of(p_press uuid) RETURNS public.clarify_topic_sets LANGUAGE sql AS $f$ SELECT s FROM public.clarify_topic_sets s WHERE s.press_draft_id = p_press $f$;
CREATE FUNCTION pg_temp.topic_of(p_press uuid, p_pos int) RETURNS uuid LANGUAGE sql AS $f$
  SELECT t.id FROM public.clarify_topics t JOIN public.clarify_topic_sets s ON s.id = t.set_id WHERE s.press_draft_id = p_press AND t.position = p_pos $f$;

DO $t$
DECLARE u uuid := pg_temp.u(); d uuid; r jsonb; g jsonb; n int;
BEGIN
  -- A
  d := pg_temp.press_topics('Two points in one message r34', ARRAY[['M', 'M'], ['M', 'M']]);
  PERFORM pg_temp.rec('A: setup, the press is done with two topics', (pg_temp.d(d)).state = 'done' AND (SELECT count(*) FROM public.clarify_topics t WHERE t.set_id = (pg_temp.set_of(d)).id) = 2, (pg_temp.d(d)).state);
  PERFORM pg_temp.rec('A: two topics citing the pressed message hide the press draft', (pg_temp.set_of(d)).press_hidden IS TRUE);
  g := pg_temp.rpc(u, format('public.get_clarify_topics(%L)', (pg_temp.d(d)).thread_root_id));
  PERFORM pg_temp.rec('A: get_clarify_topics says so', (g -> -1 ->> 'press_hidden')::boolean IS TRUE, left(g::text, 200));
  -- B
  PERFORM pg_temp.rec('B: setup, the press draft is the latest (the control of C2)', public._clarify_is_latest(pg_temp.d(d)));
  n := (SELECT count(*) FROM public.clarify_drafts WHERE owner_id = u);
  r := pg_temp.rpc(u, format('public.clarify_topic_pick(%L)', pg_temp.topic_of(d, 1)));
  PERFORM pg_temp.rec('B: picking the press topic answers open with the press draft', r ->> 'status' = 'open' AND r ->> 'draft_id' = d::text, r::text);
  PERFORM pg_temp.rec('B: and shows it', (pg_temp.set_of(d)).press_hidden IS FALSE);
  PERFORM pg_temp.rec('B: no new draft (no model call)', (SELECT count(*) FROM public.clarify_drafts WHERE owner_id = u) = n);
  -- C3 (d34 r2): the choice is remembered once the draft shows, so the client does not say "I found 1 point"
  PERFORM pg_temp.rec('C3: the set remembers the owner chose', (pg_temp.set_of(d)).press_chosen IS TRUE);
  g := pg_temp.rpc(u, format('public.get_clarify_thread(%L)', (pg_temp.d(d)).thread_root_id));
  PERFORM pg_temp.rec('F2: the drafts read says the shown draft was chosen', (SELECT (x ->> 'press_chosen')::boolean FROM jsonb_array_elements(g -> 'drafts') x WHERE x ->> 'id' = d::text) IS TRUE, left(g::text, 200));
  -- C
  d := pg_temp.press_topics('Two points again r34', ARRAY[['M', 'M'], ['M', 'M']]);
  r := pg_temp.rpc(u, format('public.clarify_topic_pick(%L)', pg_temp.topic_of(d, 2)));
  PERFORM pg_temp.rec('C: picking another topic starts its draft', r ->> 'status' = 'started', r::text);
  PERFORM pg_temp.rec('C: the press draft stays hidden', (pg_temp.set_of(d)).press_hidden IS TRUE);
  PERFORM pg_temp.rec('C3 CONTROL: picking another topic records no choice of the press''s point', (pg_temp.set_of(d)).press_chosen IS FALSE);
  -- F
  g := pg_temp.rpc(u, format('public.get_clarify_thread(%L)', (pg_temp.d(d)).thread_root_id));
  PERFORM pg_temp.rec('F: the drafts read says the press draft waits', (SELECT (x ->> 'press_hidden')::boolean FROM jsonb_array_elements(g -> 'drafts') x WHERE x ->> 'id' = d::text) IS TRUE, left(g::text, 200));
  PERFORM pg_temp.rec('F CONTROL: and not the picked one', (SELECT (x ->> 'press_hidden')::boolean FROM jsonb_array_elements(g -> 'drafts') x WHERE x ->> 'id' = r ->> 'draft_id') IS FALSE, left(g::text, 200));
  -- F3 (d34 r3): a draft from a tapped topic says so in the drafts read; the press's own draft does not
  PERFORM pg_temp.rec('F3: the picked draft carries topic_pick', (SELECT (x ->> 'topic_pick')::boolean FROM jsonb_array_elements(g -> 'drafts') x WHERE x ->> 'id' = r ->> 'draft_id') IS TRUE, left(g::text, 200));
  PERFORM pg_temp.rec('F3 CONTROL: the press draft does not', (SELECT (x ->> 'topic_pick')::boolean FROM jsonb_array_elements(g -> 'drafts') x WHERE x ->> 'id' = d::text) IS FALSE, left(g::text, 200));
  -- C2
  PERFORM pg_temp.begin_run((r ->> 'draft_id')::uuid);
  PERFORM pg_temp.done_run((r ->> 'draft_id')::uuid, jsonb_build_object('decision', 'draft', 'statement', 'P1632 r34 picked claim ' || d, 'cited', NULL));
  -- in one transaction now() is constant, so the pick would tie with the press on created_at and "newer" would fall to uuid order (d34 r2: flaky);
  -- a real pick comes later than its press
  UPDATE public.clarify_drafts SET created_at = created_at + interval '1 second' WHERE id = (r ->> 'draft_id')::uuid;
  PERFORM pg_temp.rec('C2: setup, the other point''s card is done and newer', (pg_temp.d((r ->> 'draft_id')::uuid)).state = 'done' AND NOT public._clarify_is_latest(pg_temp.d(d)), (pg_temp.d((r ->> 'draft_id')::uuid)).state);
  r := pg_temp.rpc(u, format('public.clarify_topic_pick(%L)', pg_temp.topic_of(d, 1)));
  PERFORM pg_temp.rec('C2: picking the press topic now starts a fresh draft, not the earlier press draft', r ->> 'status' = 'started' AND r ->> 'draft_id' <> d::text, r::text);
  PERFORM pg_temp.rec('C2: the topic points at it', (SELECT t.draft_id FROM public.clarify_topics t WHERE t.id = pg_temp.topic_of(d, 1)) = (r ->> 'draft_id')::uuid);
  PERFORM pg_temp.rec('C2: and the earlier press draft stays out of sight', (pg_temp.set_of(d)).press_hidden IS TRUE);
  PERFORM pg_temp.rec('C2 CONTROL: the fresh draft is a pick, so no press choice is recorded', (pg_temp.set_of(d)).press_chosen IS FALSE AND (pg_temp.d((r ->> 'draft_id')::uuid)).topic_pick);
  -- D
  d := pg_temp.press_topics('One point r34', ARRAY[['M', 'M']]);
  PERFORM pg_temp.rec('D CONTROL: one topic hides nothing', (pg_temp.set_of(d)).press_hidden IS FALSE);
  PERFORM pg_temp.rec('C3 CONTROL: and no choice is recorded for it', (pg_temp.set_of(d)).press_chosen IS FALSE);
  g := pg_temp.rpc(u, format('public.get_clarify_thread(%L)', (pg_temp.d(d)).thread_root_id));
  PERFORM pg_temp.rec('F2 CONTROL: nor in the drafts read', (SELECT (x ->> 'press_chosen')::boolean FROM jsonb_array_elements(g -> 'drafts') x WHERE x ->> 'id' = d::text) IS FALSE, left(g::text, 200));
END $t$;

-- E
CREATE FUNCTION pg_temp.boom() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RAISE EXCEPTION 'BOOM %', TG_TABLE_NAME; END $f$;
DO $t$
DECLARE u uuid := pg_temp.u(); sd uuid; d uuid; card uuid; pub jsonb; m public.chat_messages; before int;
BEGIN
  PERFORM pg_temp.idle();
  sd := pg_temp.press('P1632 r35 card story', false);
  PERFORM pg_temp.pub_point(sd, 'private');
  SELECT s.message_id INTO card FROM public.point_chat_shares s WHERE s.point_id = (pg_temp.d(sd)).point_id ORDER BY s.created_at DESC LIMIT 1;
  d := pg_temp.story((pg_temp.d(sd)).point_id, NULL, 'private', true);
  UPDATE public.clarify_drafts SET basis_draft_id = sd WHERE id = d;
  -- a failing post publishes nothing
  before := (SELECT count(*) FROM public.stories WHERE author_id = u);
  CREATE TRIGGER p1632_r35_boom BEFORE INSERT ON public.chat_messages FOR EACH ROW EXECUTE FUNCTION pg_temp.boom();
  BEGIN
    pub := pg_temp.pub_story(d, 'private');
    PERFORM pg_temp.rec('E: a failing post fails the Publish', false, pub::text);
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_temp.rec('E: a failing post fails the Publish', SQLERRM LIKE 'BOOM%', SQLERRM);
  END;
  DROP TRIGGER p1632_r35_boom ON public.chat_messages;
  PERFORM pg_temp.rec('E: and leaves no story', (SELECT count(*) FROM public.stories WHERE author_id = u) = before AND (pg_temp.d(d)).story_published_at IS NULL);
  pub := pg_temp.pub_story(d, 'private');
  PERFORM pg_temp.rec('E: Publish to chat publishes the story bound to the card', pub ->> 'status' = 'published' AND EXISTS (SELECT 1 FROM public.point_chat_stories WHERE story_id = (pub ->> 'story_id')::uuid), pub::text);
  SELECT * INTO m FROM public.chat_messages WHERE id = (pub ->> 'message_id')::uuid;
  PERFORM pg_temp.rec('E: and posts it as its own story message in the card''s chat and thread, by its author',
    m.attachment_kind = 'story' AND m.attachment_id = (pub ->> 'story_id')::uuid AND m.author_id = u
    AND m.conversation_id = (SELECT c.conversation_id FROM public.chat_messages c WHERE c.id = card)
    AND m.thread_root_id IS NOT DISTINCT FROM (SELECT c.thread_root_id FROM public.chat_messages c WHERE c.id = card), row_to_json(m)::text);
END $t$;

-- E2
CREATE FUNCTION pg_temp.no_post() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RAISE EXCEPTION 'chat: cannot message this person' USING ERRCODE = '42501'; END $f$;
DO $t$
DECLARE u uuid := pg_temp.u(); sd uuid; d uuid; pub jsonb;
BEGIN
  PERFORM pg_temp.idle();
  sd := pg_temp.press('P1632 r35 card story, no post', false);
  PERFORM pg_temp.pub_point(sd, 'private');
  d := pg_temp.story((pg_temp.d(sd)).point_id, NULL, 'private', true);
  UPDATE public.clarify_drafts SET basis_draft_id = sd WHERE id = d;
  -- the owner may no longer post there (in a DM, _chat_assert_can_post raises this for a block or a departed partner)
  CREATE TRIGGER p1632_r35_no_post BEFORE INSERT ON public.chat_messages FOR EACH ROW EXECUTE FUNCTION pg_temp.no_post();
  pub := pg_temp.pub_story(d, 'private');
  DROP TRIGGER p1632_r35_no_post ON public.chat_messages;
  PERFORM pg_temp.rec('E2: Publish still publishes the story bound to its card', pub ->> 'status' = 'published' AND EXISTS (SELECT 1 FROM public.point_chat_stories WHERE story_id = (pub ->> 'story_id')::uuid), pub::text);
  PERFORM pg_temp.rec('E2: with no message of its own', pub ->> 'message_id' IS NULL AND NOT EXISTS (SELECT 1 FROM public.chat_messages m WHERE m.attachment_kind = 'story' AND m.attachment_id = (pub ->> 'story_id')::uuid), pub::text);
END $t$;

DO $t$
BEGIN
  IF EXISTS (SELECT 1 FROM t_fail) THEN
    RAISE EXCEPTION 'FAILED % of %: %', (SELECT count(*) FROM t_fail), (SELECT count(*) FROM t_fail) + (SELECT count(*) FROM t_ok), (SELECT string_agg(name || ' {' || info || '}', ' | ') FROM t_fail);
  END IF;
  RAISE NOTICE 'PASSED % checks', (SELECT count(*) FROM t_ok);
END $t$;
