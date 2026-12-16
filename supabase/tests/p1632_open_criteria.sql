-- P1632 test: the criteria that had no test of their own (coverage audit 2026-12-08). Needs p1632_helpers.sql first, in the same rolled-back transaction.
-- R   recording (in a DM and in the Mirror): a recording's lines never become the owner's reason; the Mirror asks for it (AC "Clarify on a recording").
-- O   closing the thread and coming back shows the same offer, once (AC "Closing the thread").
-- C   every story draft's shown source lines are the owner's (AC "Every story draft shows its source lines").
-- D   "+ Add a point" on a story that is in a doc opens today's form (status story_in_doc), with a control; a point added there is in the sent letter.
-- G   a private story on a group chat card: a member reads it, an outsider does not; the owner who left the chat is refused at Publish and the draft stays.
-- N   no stories row exists before Publish (AC "Before Publish ... the story is in nobody's feed or profile").
-- F   a file press with two topics shows the choices first and drafts only the one tapped (AC "A file with several topics").
-- V   an unverified account's story buttons make no draft and no thread.
-- X   forced failure on the three Publish paths the earlier test did not force: a private point with no card, the story message of a chat card, and a private story with no partner.
CREATE TEMP TABLE t_fail (name text, info text);
CREATE TEMP TABLE t_ok (name text);
CREATE FUNCTION pg_temp.rec(p_name text, p_ok boolean, p_info text DEFAULT '') RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  IF p_ok IS TRUE THEN INSERT INTO t_ok VALUES (p_name); ELSE INSERT INTO t_fail VALUES (p_name, left(COALESCE(p_info, ''), 240)); END IF;
END $f$;
CREATE FUNCTION pg_temp.idle() RETURNS void LANGUAGE sql AS $f$ UPDATE public.clarify_drafts SET state = 'failed' WHERE owner_id = pg_temp.u() AND state IN ('queued', 'running') $f$;
CREATE FUNCTION pg_temp.say(p_root uuid, p_text text) RETURNS jsonb LANGUAGE sql AS $f$ SELECT pg_temp.rpc(pg_temp.u(), format('public.clarify_message(%L, %L)', p_root, p_text)) $f$;
CREATE FUNCTION pg_temp.th(p_who uuid, p_root uuid) RETURNS jsonb LANGUAGE sql AS $f$ SELECT pg_temp.rpc(p_who, format('public.get_clarify_thread(%L)', p_root)) $f$;
CREATE FUNCTION pg_temp.el(p_root uuid, p_d uuid) RETURNS jsonb LANGUAGE sql AS $f$
  SELECT e FROM jsonb_array_elements(pg_temp.th(pg_temp.u(), p_root) -> 'drafts') e WHERE e ->> 'id' = p_d::text $f$;
CREATE FUNCTION pg_temp.card_of(p_point uuid) RETURNS uuid LANGUAGE sql AS $f$ SELECT s.message_id FROM public.point_chat_shares s WHERE s.point_id = p_point ORDER BY s.created_at DESC LIMIT 1 $f$;
CREATE FUNCTION pg_temp.finish(p_d uuid, p_text text) RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE b jsonb := pg_temp.begin_run(p_d);
BEGIN
  RETURN pg_temp.done_run(p_d, jsonb_build_object('decision', 'story', 'text', p_text, 'cited', jsonb_build_array(COALESCE(b -> 'owner_lines' -> 0 ->> 'id', 'instruction'))));
END $f$;
-- a press on the owner's message in any chat (pg_temp.press is the Mirror only); p_reasons names the message as the reason
CREATE FUNCTION pg_temp.press_in(p_conv uuid, p_body text, p_reasons boolean) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE m uuid; s jsonb; dr uuid; c jsonb;
BEGIN
  PERFORM pg_temp.idle();
  INSERT INTO public.chat_messages (conversation_id, author_id, body, kind, created_at) VALUES (p_conv, pg_temp.u(), p_body, 'message', clock_timestamp()) RETURNING id INTO m;
  s := pg_temp.rpc(pg_temp.u(), format('public.clarify_start(%L)', m));
  dr := (s ->> 'draft_id')::uuid;
  PERFORM pg_temp.chk('press_in starts', dr IS NOT NULL, s::text);
  PERFORM pg_temp.begin_run(dr);
  c := pg_temp.done_run(dr, jsonb_build_object('decision', 'draft', 'statement', 'P1632 oc claim ' || dr, 'cited', NULL),
    jsonb_build_array(jsonb_build_object('label', 'topic', 'row_ids', jsonb_build_array(m), 'drafted', true, 'reason_row_ids', CASE WHEN p_reasons THEN jsonb_build_array(m) ELSE '[]'::jsonb END)));
  PERFORM pg_temp.chk('press_in completes', c ->> 'status' = 'done', c::text);
  RETURN dr;
END $f$;
-- a DM between the owner and the other test person (the one already there, or a new one)
CREATE FUNCTION pg_temp.dm() RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE c uuid; lo uuid := LEAST(pg_temp.u(), pg_temp.o()); hi uuid := GREATEST(pg_temp.u(), pg_temp.o());
BEGIN
  SELECT id INTO c FROM public.chat_conversations WHERE kind = 'dm' AND dm_user_a = lo AND dm_user_b = hi;
  IF c IS NULL THEN
    INSERT INTO public.chat_conversations (kind, dm_user_a, dm_user_b, created_by) VALUES ('dm', lo, hi, pg_temp.u()) RETURNING id INTO c;
  END IF;
  RETURN c;
END $f$;
-- a recording room in a chat, with the owner seated and one line the owner spoke (ended, so no open-room rule applies; Clarify reads it either way)
CREATE FUNCTION pg_temp.room(p_conv uuid, p_line text) RETURNS uuid[] LANGUAGE plpgsql AS $f$
DECLARE r uuid; mem uuid; x uuid;
BEGIN
  INSERT INTO public.transcribe_rooms (code, conversation_id, ended_at) VALUES ('p1632oc' || substr(md5(random()::text), 1, 10), p_conv, now()) RETURNING id INTO r;
  INSERT INTO public.transcribe_room_members (room_id, profile_id, display_name, session_id)
  VALUES (r, pg_temp.u(), 'Testa', (SELECT id FROM public.clarity_sessions LIMIT 1)) RETURNING id INTO mem;
  INSERT INTO public.transcribe_messages (room_id, member_id, text, spoken_at) VALUES (r, mem, p_line, clock_timestamp() - interval '1 minute') RETURNING id INTO x;
  RETURN ARRAY[r, x];
END $f$;

-- R: a recording press, in a DM and in the Mirror
DO $t$
DECLARE u uuid := pg_temp.u(); conv uuid; rx uuid[]; r jsonb; dr uuid; b jsonb; c jsonb; pub jsonb; ans jsonb; sd uuid; where_ text; line text;
BEGIN
  FOREACH where_ IN ARRAY ARRAY['dm', 'mirror'] LOOP
    PERFORM pg_temp.idle();
    conv := CASE where_ WHEN 'dm' THEN pg_temp.dm() ELSE pg_temp.conv() END;
    line := 'Recorded line ' || where_ || ': remote work is better because my commute took two hours';
    rx := pg_temp.room(conv, line);
    r := pg_temp.rpc(u, format('public.clarify_start_recording(%L)', rx[1]));
    PERFORM pg_temp.rec('R ' || where_ || ': the recording press starts', r ->> 'status' = 'started', r::text);
    dr := (r ->> 'draft_id')::uuid;
    b := pg_temp.begin_run(dr);
    PERFORM pg_temp.rec('R ' || where_ || ': the run reads the recording (control)', b ->> 'status' = 'run' AND strpos(b::text, 'commute took two hours') > 0, left(b::text, 240));
    -- even when the model names the recorded line as the reason, it is not the owner's
    c := pg_temp.done_run(dr, jsonb_build_object('decision', 'draft', 'statement', 'P1632 oc recording claim ' || dr, 'cited', NULL),
      jsonb_build_array(jsonb_build_object('label', 'rec', 'row_ids', jsonb_build_array(rx[2]), 'drafted', true, 'reason_row_ids', jsonb_build_array(rx[2]))));
    PERFORM pg_temp.rec('R ' || where_ || ': the press completes', c ->> 'status' = 'done', c::text);
    PERFORM pg_temp.rec('R ' || where_ || ': no recorded line is kept as a reason', cardinality(COALESCE((pg_temp.d(dr)).reason_line_ids, '{}')) = 0 AND (pg_temp.d(dr)).story_plan IS DISTINCT FROM 'ready',
                        (pg_temp.d(dr)).story_plan || ' ' || COALESCE((pg_temp.d(dr)).reason_line_ids::text, ''));
    pub := pg_temp.pub_point(dr, 'private');
    PERFORM pg_temp.rec('R ' || where_ || ': the point publishes', pub ->> 'status' = 'published', pub::text);
    PERFORM pg_temp.rec('R ' || where_ || ': the Mirror asks for the reason, it drafts no story', pub -> 'offer' ->> 'kind' = 'reason', pub::text);
    -- the owner's typed answer is the story's only line
    ans := pg_temp.say((pg_temp.d(dr)).thread_root_id, 'Typed answer ' || where_ || ': I lost two hours a day on the train');
    sd := (ans ->> 'draft_id')::uuid;
    PERFORM pg_temp.rec('R ' || where_ || ': the answer starts a story', ans ->> 'status' = 'started' AND ans ->> 'kind' = 'story', ans::text);
    b := pg_temp.begin_run(sd);
    PERFORM pg_temp.rec('R ' || where_ || ': the story run has the typed answer and no recorded line',
                        strpos(b::text, 'lost two hours a day') > 0 AND strpos(b::text, 'commute took two hours') = 0, left(b::text, 240));
    PERFORM pg_temp.idle();
  END LOOP;
  -- CONTROL: the same press on a typed message that holds the reason drafts the story (so the recording's "ask" is the recording rule, not the harness)
  dr := pg_temp.press_in(pg_temp.dm(), 'Remote work is better, typed in the chat, because my commute took two hours', true);
  pub := pg_temp.pub_point(dr, 'private');
  PERFORM pg_temp.rec('R CONTROL: a typed reason drafts the story', pub -> 'offer' ->> 'kind' = 'story', pub::text);
  PERFORM pg_temp.idle();
END $t$;

-- O: the same offer, once, after the thread is closed and opened again
DO $t$
DECLARE u uuid := pg_temp.u(); d uuid; r jsonb; r2 jsonb; od uuid; e1 jsonb; e2 jsonb; n1 int; n2 int; root uuid; k text;
BEGIN
  FOREACH k IN ARRAY ARRAY['story', 'reason'] LOOP
    PERFORM pg_temp.idle();
    d := pg_temp.press('P1632 oc offer ' || k, k = 'story');
    root := (pg_temp.d(d)).thread_root_id;
    r := pg_temp.pub_point(d, 'private');
    od := (r -> 'offer' ->> 'draft_id')::uuid;
    PERFORM pg_temp.rec('O ' || k || ': the offer', r -> 'offer' ->> 'kind' = k AND od IS NOT NULL, r::text);
    n1 := (SELECT count(*) FROM public.clarify_drafts WHERE thread_root_id = root);
    e1 := pg_temp.el(root, od);
    e2 := pg_temp.el(root, od); -- the thread opened again (a reload, a second device)
    n2 := (SELECT count(*) FROM public.clarify_drafts WHERE thread_root_id = root);
    PERFORM pg_temp.rec('O ' || k || ': opened again, the same offer', e1 IS NOT NULL AND e1 = e2, left(e1::text, 120) || ' / ' || left(e2::text, 120));
    PERFORM pg_temp.rec('O ' || k || ': reading made no new draft', n1 = n2, n1 || ' / ' || n2);
    PERFORM pg_temp.rec('O ' || k || ': one offer for the point', (SELECT count(*) FROM public.clarify_drafts WHERE basis_draft_id = d) = 1);
    r2 := pg_temp.pub_point(d, 'private');
    PERFORM pg_temp.rec('O ' || k || ': Publish again offers nothing more', r2 ->> 'status' = 'already' AND r2 -> 'offer' = 'null'::jsonb, r2::text);
  END LOOP;
  PERFORM pg_temp.idle();
END $t$;

-- C: a story's shown source lines are the owner's only (a file with two named speakers, the owner's lines ticked)
CREATE FUNCTION pg_temp.ticked_story(p_tag text) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE r jsonb; d uuid; d2 uuid; src uuid; ids uuid[];
BEGIN
  PERFORM pg_temp.idle();
  r := pg_temp.rpc(pg_temp.u(), format('public.clarify_start_file(%L, %L)', 'oc-' || p_tag || '.txt',
         E'Testa Ownerman: alpha mine oc\n\nPat Kim: beta theirs oc\n\nTesta Ownerman: gamma mine oc\n\nPat Kim: delta theirs oc ' || p_tag));
  d := (r ->> 'draft_id')::uuid; src := (r ->> 'source_id')::uuid;
  PERFORM pg_temp.begin_run(d);
  ids := ARRAY(SELECT l.id FROM public.clarify_source_lines l WHERE l.source_id = src ORDER BY l.n);
  PERFORM pg_temp.done_run(d, jsonb_build_object('decision', 'draft', 'statement', 'P1632 oc file claim ' || p_tag, 'cited', NULL),
    jsonb_build_array(jsonb_build_object('label', 't', 'row_ids', to_jsonb(ids), 'quote', 'beta theirs oc', 'drafted', true, 'reason_row_ids', to_jsonb(ids))));
  r := pg_temp.pub_point(d, 'private');
  d2 := (r -> 'offer' ->> 'draft_id')::uuid;
  PERFORM pg_temp.tick(d2);
  RETURN d2;
END $f$;
DO $t$
DECLARE d2 uuid; b jsonb; r jsonb; e jsonb; cited jsonb; own uuid[]; theirs uuid[]; src uuid;
BEGIN
  -- the model cites a line of the other speaker: the draft is thrown away
  d2 := pg_temp.ticked_story('bad');
  b := pg_temp.begin_run(d2);
  src := (SELECT l.source_id FROM public.clarify_source_lines l WHERE l.id = ((b -> 'owner_lines' -> 0 ->> 'id'))::uuid);
  theirs := ARRAY(SELECT l.id FROM public.clarify_source_lines l JOIN public.clarify_sources q ON q.id = l.source_id WHERE l.source_id = src AND l.speaker <> q.owner_label);
  PERFORM pg_temp.rec('C setup: the story run has only the owner''s lines', jsonb_array_length(b -> 'owner_lines') = 2 AND strpos(b::text, 'theirs') = 0, left(b::text, 240));
  r := pg_temp.done_run(d2, jsonb_build_object('decision', 'story', 'text', 'Alpha and beta.', 'cited', to_jsonb(theirs[1:1])));
  PERFORM pg_temp.rec('C: a story citing the other speaker''s line is thrown away', r ->> 'status' = 'failed' AND r ->> 'code' = 'bad_output' AND (pg_temp.d(d2)).story_text IS NULL, r::text);
  -- the model cites the lines it was given: the draft shows them, and every one is the owner's
  d2 := pg_temp.ticked_story('good');
  b := pg_temp.begin_run(d2);
  src := (SELECT l.source_id FROM public.clarify_source_lines l WHERE l.id = ((b -> 'owner_lines' -> 0 ->> 'id'))::uuid);
  own := ARRAY(SELECT l.id FROM public.clarify_source_lines l JOIN public.clarify_sources q ON q.id = l.source_id WHERE l.source_id = src AND l.speaker = q.owner_label);
  r := pg_temp.done_run(d2, jsonb_build_object('decision', 'story', 'text', 'Alpha and gamma.', 'cited', (SELECT jsonb_agg(x -> 'id') FROM jsonb_array_elements(b -> 'owner_lines') x)));
  PERFORM pg_temp.rec('C: the story citing the lines it was given completes', r ->> 'status' = 'done', r::text);
  e := pg_temp.el((pg_temp.d(d2)).thread_root_id, d2);
  cited := CASE WHEN jsonb_typeof(e -> 'cited_lines') = 'array' THEN e -> 'cited_lines' ELSE '[]'::jsonb END;
  PERFORM pg_temp.rec('C: the draft shows its source lines', jsonb_array_length(cited) = 2, left(e::text, 400));
  PERFORM pg_temp.rec('C: every shown line is the owner''s', NOT EXISTS (SELECT 1 FROM jsonb_array_elements(cited) x WHERE (x ->> 'id')::uuid <> ALL (own)) AND strpos(cited::text, 'theirs') = 0, cited::text);
  PERFORM pg_temp.idle();
END $t$;

-- D: "+ Add a point" on a story that is in a doc opens today's form
DO $t$
DECLARE u uuid := pg_temp.u(); doc uuid; s uuid; s2 uuid; r jsonb; p uuid; p_other uuid; letter uuid; pts jsonb;
BEGIN
  PERFORM pg_temp.idle();
  INSERT INTO public.clarity_docs (owner_id, title, visibility) VALUES (u, 'P1632 oc doc', 'public') RETURNING id INTO doc;
  INSERT INTO public.stories (author_id, content, tags, system_tags, visibility) VALUES (u, 'P1632 oc doc story', '{}', '{}', 'public') RETURNING id INTO s;
  INSERT INTO public.doc_stories (doc_id, story_id, position) VALUES (doc, s, 0);
  r := pg_temp.rpc(u, format('public.clarify_start_story(%L, NULL, %L)', 'for_story', s));
  PERFORM pg_temp.rec('D: a story in a doc answers story_in_doc', r ->> 'status' = 'story_in_doc', r::text);
  -- today's form then adds the point as the author (storiesService.linkPointToStory: a story_points row under the author's own rights), and the sent letter carries it
  p := pg_temp.point(u, 'public', 'P1632 oc a point added by today''s form');
  p_other := pg_temp.point(u, 'public', 'P1632 oc a point never linked');
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  PERFORM set_config('role', 'authenticated', true);
  INSERT INTO public.story_points (story_id, point_id, author_id) VALUES (s, p, u);
  PERFORM set_config('role', 'none', true);
  INSERT INTO public.clarity_letters (source_doc_id, sender_id, mode) VALUES (doc, u, 'one-to-many') RETURNING id INTO letter;
  PERFORM pg_temp.rpc(u, format('public.seal_and_send_letter(%L)', letter));
  SELECT point_config -> 'points' INTO pts FROM public.letter_story_snapshots WHERE letter_id = letter AND story_id = s;
  PERFORM pg_temp.rec('D: the point added by today''s form is in the sent letter', EXISTS (SELECT 1 FROM jsonb_array_elements(pts) x WHERE x ->> 'id' = p::text), coalesce(pts::text, 'no snapshot'));
  PERFORM pg_temp.rec('D CONTROL: a point never linked is not in it', NOT EXISTS (SELECT 1 FROM jsonb_array_elements(pts) x WHERE x ->> 'id' = p_other::text), coalesce(pts::text, 'no snapshot'));
  INSERT INTO public.stories (author_id, content, tags, system_tags, visibility) VALUES (u, 'P1632 oc plain story', '{}', '{}', 'public') RETURNING id INTO s2;
  r := pg_temp.rpc(u, format('public.clarify_start_story(%L, NULL, %L)', 'for_story', s2));
  PERFORM pg_temp.rec('D CONTROL: a story in no doc opens the Mirror', r ->> 'status' = 'started', r::text);
  PERFORM pg_temp.idle();
END $t$;

-- G: a private story on a group chat card, read by the card's readers only; the owner who left is refused
DO $t$
DECLARE u uuid := pg_temp.u(); o uuid := pg_temp.o(); z uuid; g uuid; org uuid; d uuid; p uuid; card uuid; r jsonb; root uuid; s uuid; pub jsonb; sid uuid; pubstory uuid; n int;
BEGIN
  PERFORM pg_temp.idle();
  SELECT c.id, c.org_id INTO g, org FROM public.chat_conversations c WHERE c.kind = 'group' ORDER BY c.created_at LIMIT 1;
  PERFORM pg_temp.rec('G setup: a group chat exists on TEST', g IS NOT NULL);
  INSERT INTO public.membership (org_id, user_id) VALUES (org, u), (org, o) ON CONFLICT (org_id, user_id) DO UPDATE SET accepted_at = LEAST(public.membership.accepted_at, now());
  SELECT pr.id INTO z FROM public.profiles pr WHERE pr.id NOT IN (u, o) AND NOT EXISTS (SELECT 1 FROM public.membership m WHERE m.org_id = org AND m.user_id = pr.id) LIMIT 1;
  PERFORM pg_temp.rec('G setup: an outsider exists', z IS NOT NULL);
  d := pg_temp.press_in(g, 'P1632 oc group claim, no reason', false);
  PERFORM pg_temp.pub_point(d, 'private');
  p := (pg_temp.d(d)).point_id;
  card := pg_temp.card_of(p);
  PERFORM pg_temp.rec('G setup: the card is in the group', (SELECT conversation_id FROM public.chat_messages WHERE id = card) = g);
  PERFORM pg_temp.idle();
  r := pg_temp.rpc(u, format('public.clarify_start_story(%L, %L, NULL, NULL, %L)', 'for_point', p, card));
  root := (r ->> 'thread_root_id')::uuid;
  s := (pg_temp.say(root, 'Because the group agreed and then nobody did it') ->> 'draft_id')::uuid;
  PERFORM pg_temp.finish(s, 'The group agreed and then nobody did it.');
  PERFORM pg_temp.rec('G: the draft says it publishes to chat', (pg_temp.el(root, s)) ->> 'to_chat' = 'true');
  -- before Publish nobody but the owner reads anything
  PERFORM pg_temp.rec('G: before Publish the member reads no draft', jsonb_array_length(COALESCE(pg_temp.th(o, root) -> 'drafts', '[]'::jsonb)) = 0);
  pub := pg_temp.pub_story(s, 'private');
  sid := (pub ->> 'story_id')::uuid;
  PERFORM pg_temp.rec('G: published to the card', pub ->> 'status' = 'published' AND EXISTS (SELECT 1 FROM public.point_chat_stories b WHERE b.story_id = sid AND b.message_id = card), pub::text);
  PERFORM pg_temp.rec('G: and posted as its own message in the group', EXISTS (SELECT 1 FROM public.chat_messages m WHERE m.conversation_id = g AND m.attachment_kind = 'story' AND m.attachment_id = sid));
  PERFORM pg_temp.rec('G: the owner reads it', (pg_temp.rpc(u, format('(SELECT count(*) FROM public.stories WHERE id = %L)', sid)))::int = 1);
  PERFORM pg_temp.rec('G: a member of the chat reads it', (pg_temp.rpc(o, format('(SELECT count(*) FROM public.stories WHERE id = %L)', sid)))::int = 1);
  PERFORM pg_temp.rec('G: an outsider does not', (pg_temp.rpc(z, format('(SELECT count(*) FROM public.stories WHERE id = %L)', sid)))::int = 0);
  SELECT id INTO pubstory FROM public.stories WHERE visibility = 'public' LIMIT 1;
  PERFORM pg_temp.rec('G CONTROL: the outsider''s read works (a public story)', (pg_temp.rpc(z, format('(SELECT count(*) FROM public.stories WHERE id = %L)', pubstory)))::int = 1);
  -- the owner left the chat before Publish: refused, the draft stays
  d := pg_temp.press_in(g, 'P1632 oc group second claim', false);
  PERFORM pg_temp.pub_point(d, 'private');
  p := (pg_temp.d(d)).point_id;
  card := pg_temp.card_of(p);
  PERFORM pg_temp.idle();
  r := pg_temp.rpc(u, format('public.clarify_start_story(%L, %L, NULL, NULL, %L)', 'for_point', p, card));
  root := (r ->> 'thread_root_id')::uuid;
  s := (pg_temp.say(root, 'Because I asked twice') ->> 'draft_id')::uuid;
  PERFORM pg_temp.finish(s, 'I asked twice.');
  n := (SELECT count(*) FROM public.stories WHERE author_id = u);
  DELETE FROM public.membership WHERE org_id = org AND user_id = u;
  pub := pg_temp.pub_story(s, 'private');
  PERFORM pg_temp.rec('G: the owner left: Publish to chat is refused', pub ->> 'status' = 'refused', pub::text);
  PERFORM pg_temp.rec('G: nothing was created', (SELECT count(*) FROM public.stories WHERE author_id = u) = n);
  PERFORM pg_temp.rec('G: the draft stays', (pg_temp.d(s)).state = 'done' AND (pg_temp.d(s)).published_story_id IS NULL AND (pg_temp.d(s)).story_text = 'I asked twice.');
  INSERT INTO public.membership (org_id, user_id) VALUES (org, u);
  pub := pg_temp.pub_story(s, 'private');
  PERFORM pg_temp.rec('G CONTROL: back in the chat, the same Publish works', pub ->> 'status' = 'published', pub::text);
  PERFORM pg_temp.idle();
END $t$;

-- N: no row in stories before Publish
DO $t$
DECLARE u uuid := pg_temp.u(); d uuid; r jsonb; od uuid; n0 int; pub jsonb;
BEGIN
  PERFORM pg_temp.idle();
  d := pg_temp.press('P1632 oc no row before publish', true);
  r := pg_temp.pub_point(d, 'private');
  od := (r -> 'offer' ->> 'draft_id')::uuid;
  n0 := (SELECT count(*) FROM public.stories WHERE author_id = u);
  PERFORM pg_temp.finish(od, 'A finished draft that nobody may see yet.');
  PERFORM pg_temp.rec('N: a finished story draft', (pg_temp.d(od)).state = 'done' AND (pg_temp.d(od)).story_text IS NOT NULL);
  PERFORM pg_temp.rec('N: no stories row exists for it', (SELECT count(*) FROM public.stories WHERE author_id = u) = n0 AND NOT EXISTS (SELECT 1 FROM public.stories WHERE content LIKE 'A finished draft that nobody%'));
  pub := pg_temp.pub_story(od, 'private');
  PERFORM pg_temp.rec('N CONTROL: Publish makes the row', pub ->> 'status' = 'published' AND (SELECT count(*) FROM public.stories WHERE author_id = u) = n0 + 1, pub::text);
  PERFORM pg_temp.idle();
END $t$;

-- F: a file press that finds two points shows the choices first and drafts only the one tapped
DO $t$
DECLARE u uuid := pg_temp.u(); r jsonb; d uuid; src uuid; ids uuid[]; st public.clarify_topic_sets; t2 uuid; n int; g jsonb;
BEGIN
  PERFORM pg_temp.idle();
  r := pg_temp.rpc(u, $q$public.clarify_start_file('two.txt', E'Remote work helps focus.\n\nWeekly one-on-ones waste time.\n\nI saw both at my last job.')$q$);
  d := (r ->> 'draft_id')::uuid; src := (r ->> 'source_id')::uuid;
  PERFORM pg_temp.begin_run(d);
  ids := ARRAY(SELECT l.id FROM public.clarify_source_lines l WHERE l.source_id = src ORDER BY l.n);
  PERFORM pg_temp.done_run(d, '{"decision":"draft","statement":"P1632 oc remote focus","cited":null}', jsonb_build_array(
    jsonb_build_object('label', 'remote focus', 'row_ids', jsonb_build_array(ids[1]), 'quote', 'Remote work helps focus.', 'drafted', true, 'reason_row_ids', '[]'::jsonb),
    jsonb_build_object('label', 'one-on-ones', 'row_ids', jsonb_build_array(ids[2]), 'quote', 'Weekly one-on-ones waste time.', 'drafted', false, 'reason_row_ids', '[]'::jsonb)));
  st := (SELECT s FROM public.clarify_topic_sets s WHERE s.press_draft_id = d);
  PERFORM pg_temp.rec('F: the file set has two topics', (SELECT count(*) FROM public.clarify_topics t WHERE t.set_id = st.id) = 2);
  PERFORM pg_temp.rec('F: the file press waits (choices first)', st.press_hidden IS TRUE, row_to_json(st)::text);
  g := pg_temp.rpc(u, format('public.get_clarify_topics(%L)', (pg_temp.d(d)).thread_root_id));
  PERFORM pg_temp.rec('F: the topics read says so', (g -> -1 ->> 'press_hidden')::boolean IS TRUE, left(g::text, 200));
  t2 := (SELECT t.id FROM public.clarify_topics t WHERE t.set_id = st.id AND t.position = 2);
  n := (SELECT count(*) FROM public.clarify_drafts WHERE owner_id = u);
  r := pg_temp.rpc(u, format('public.clarify_topic_pick(%L)', t2));
  PERFORM pg_temp.rec('F: tapping the second topic drafts it', r ->> 'status' = 'started' AND (SELECT count(*) FROM public.clarify_drafts WHERE owner_id = u) = n + 1, r::text);
  PERFORM pg_temp.rec('F: the first stays a choice (still hidden)', (SELECT s.press_hidden FROM public.clarify_topic_sets s WHERE s.id = st.id) IS TRUE);
  PERFORM pg_temp.idle();
END $t$;

-- V: an unverified account's story buttons make no draft and no thread (the verify prompt comes before any draft)
DO $t$
DECLARE u uuid := pg_temp.u(); p uuid; n0 int; m0 int; k text; r jsonb;
BEGIN
  PERFORM pg_temp.idle();
  p := pg_temp.point(u, 'private', 'P1632 oc unverified point');
  UPDATE public.profiles SET is_verified = false WHERE id = u;
  FOREACH k IN ARRAY ARRAY['story', 'for_point'] LOOP
    n0 := (SELECT count(*) FROM public.clarify_drafts WHERE owner_id = u);
    m0 := (SELECT count(*) FROM public.chat_messages WHERE conversation_id = pg_temp.conv());
    r := pg_temp.rpc(u, CASE k WHEN 'story' THEN 'public.clarify_start_story(''story'')' ELSE format('public.clarify_start_story(%L, %L)', k, p) END);
    PERFORM pg_temp.rec('V ' || k || ': unverified', r ->> 'status' = 'unverified', r::text);
    PERFORM pg_temp.rec('V ' || k || ': no draft made', (SELECT count(*) FROM public.clarify_drafts WHERE owner_id = u) = n0);
    PERFORM pg_temp.rec('V ' || k || ': no thread message posted', (SELECT count(*) FROM public.chat_messages WHERE conversation_id = pg_temp.conv()) = m0);
  END LOOP;
  UPDATE public.profiles SET is_verified = true WHERE id = u;
  r := pg_temp.rpc(u, format('public.clarify_start_story(%L, %L)', 'for_point', p));
  PERFORM pg_temp.rec('V CONTROL: verified, the same start opens a thread', r ->> 'status' = 'started' AND (SELECT count(*) FROM public.chat_messages WHERE conversation_id = pg_temp.conv()) > m0, r::text);
  PERFORM pg_temp.idle();
END $t$;

-- X: forced failure on a private point with no card, on the story message of a chat card, and on a private story with no partner
CREATE FUNCTION pg_temp.boom() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RAISE EXCEPTION 'BOOM %', TG_TABLE_NAME; END $f$;
DO $t$
DECLARE
  u uuid := pg_temp.u(); tb text; d uuid; sd uuid; e text; before text; after text; kind text;
  snap constant text := $q$ SELECT concat_ws(',', (SELECT count(*) FROM public.stories), (SELECT count(*) FROM public.story_points), (SELECT count(*) FROM public.point_chat_stories),
      (SELECT count(*) FROM public.chat_messages), (SELECT count(*) FROM public.clarify_drafts WHERE story_published_at IS NOT NULL)) $q$;
BEGIN
  FOREACH kind IN ARRAY ARRAY['no_card', 'card_message', 'nothing_private'] LOOP
    FOREACH tb IN ARRAY CASE kind WHEN 'no_card' THEN ARRAY['stories', 'story_points', 'clarify_drafts'] WHEN 'nothing_private' THEN ARRAY['stories', 'clarify_drafts'] ELSE ARRAY['chat_messages', 'point_chat_stories'] END LOOP
      PERFORM pg_temp.idle();
      IF kind = 'no_card' THEN
        d := pg_temp.story(pg_temp.point(u, 'private', 'P1632 oc no card ' || tb), NULL, 'private', true);
      ELSIF kind = 'nothing_private' THEN
        d := pg_temp.story(NULL, NULL, 'private');
      ELSE
        sd := pg_temp.press('P1632 oc card message ' || tb, false);
        PERFORM pg_temp.pub_point(sd, 'private');
        d := pg_temp.story((pg_temp.d(sd)).point_id, NULL, 'private', true);
        UPDATE public.clarify_drafts SET basis_draft_id = sd WHERE id = d;
      END IF;
      EXECUTE snap INTO before;
      EXECUTE format('CREATE TRIGGER zz_boom BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION pg_temp.boom()', tb);
      e := pg_temp.err(u, format('public.clarify_story_publish(%L, gen_random_uuid(), %L, true)', d, 'private'));
      EXECUTE format('DROP TRIGGER zz_boom ON public.%I', tb);
      PERFORM pg_temp.rec('X the step really failed ' || kind || ' ' || tb, e LIKE '%BOOM ' || tb || '%', e);
      EXECUTE snap INTO after;
      PERFORM pg_temp.rec('X nothing left ' || kind || ' ' || tb, before = after, before || ' / ' || after);
      e := pg_temp.rpc(u, format('public.clarify_story_publish(%L, gen_random_uuid(), %L, true)', d, 'private'))::text;
      PERFORM pg_temp.rec('X then publishes ' || kind || ' ' || tb, e::jsonb ->> 'status' = 'published', e);
      IF kind = 'no_card' THEN
        PERFORM pg_temp.rec('X no card: a private story, linked, readable by its owner only', (SELECT visibility::text FROM public.stories WHERE id = (e::jsonb ->> 'story_id')::uuid) = 'private'
                            AND EXISTS (SELECT 1 FROM public.story_points sp WHERE sp.story_id = (e::jsonb ->> 'story_id')::uuid)
                            AND NOT EXISTS (SELECT 1 FROM public.point_chat_stories b WHERE b.story_id = (e::jsonb ->> 'story_id')::uuid), e);
      END IF;
      IF kind = 'nothing_private' THEN
        PERFORM pg_temp.rec('X nothing private: a private story, no link, no chat card', (SELECT visibility::text FROM public.stories WHERE id = (e::jsonb ->> 'story_id')::uuid) = 'private'
                            AND NOT EXISTS (SELECT 1 FROM public.story_points sp WHERE sp.story_id = (e::jsonb ->> 'story_id')::uuid)
                            AND NOT EXISTS (SELECT 1 FROM public.point_chat_stories b WHERE b.story_id = (e::jsonb ->> 'story_id')::uuid), e);
      END IF;
    END LOOP;
  END LOOP;
  PERFORM pg_temp.idle();
END $t$;

DO $t$
BEGIN
  IF EXISTS (SELECT 1 FROM t_fail) THEN
    RAISE EXCEPTION 'FAILED % of %: %', (SELECT count(*) FROM t_fail), (SELECT count(*) FROM t_fail) + (SELECT count(*) FROM t_ok), (SELECT string_agg(name, ' | ') FROM t_fail) || ' ##INFO## ' || (SELECT string_agg(name || ' {' || left(info, 160) || '}', ' | ') FROM t_fail);
  END IF;
END $t$;
