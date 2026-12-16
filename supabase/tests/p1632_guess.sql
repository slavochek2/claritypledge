-- P1632 test: guesses instead of an open question (decision 26, round 15). Needs p1632_helpers.sql first.
CREATE TEMP TABLE t_fail (name text, info text);
CREATE TEMP TABLE t_ok (name text);
CREATE FUNCTION pg_temp.rec(p_name text, p_ok boolean, p_info text DEFAULT '') RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  IF p_ok IS TRUE THEN INSERT INTO t_ok VALUES (p_name); ELSE INSERT INTO t_fail VALUES (p_name, left(COALESCE(p_info, ''), 160)); END IF;
END $f$;
CREATE FUNCTION pg_temp.idle() RETURNS void LANGUAGE sql AS $f$ UPDATE public.clarify_drafts SET state = 'failed' WHERE owner_id = pg_temp.u() AND state IN ('queued', 'running') $f$;
CREATE FUNCTION pg_temp.say(p_root uuid, p_text text) RETURNS jsonb LANGUAGE sql AS $f$ SELECT pg_temp.rpc(pg_temp.u(), format('public.clarify_message(%L, %L)', p_root, p_text)) $f$;
CREATE FUNCTION pg_temp.th(p_root uuid) RETURNS jsonb LANGUAGE sql AS $f$ SELECT pg_temp.rpc(pg_temp.u(), format('public.get_clarify_thread(%L)', p_root)) $f$;
CREATE FUNCTION pg_temp.gdone(p_d uuid, p_res jsonb) RETURNS jsonb LANGUAGE sql AS $f$
  SELECT public._clarify_complete_run(p_d, p_res, 0.01, (SELECT spend_id FROM public.clarify_drafts WHERE id = p_d), NULL, NULL) $f$;

DO $t$
DECLARE u uuid := pg_temp.u(); o uuid := pg_temp.o(); p uuid; d uuid; g uuid; r jsonb; b jsonb; c jsonb; root uuid; s uuid; other text; n integer; doc uuid;
BEGIN
  -- A: the story question after a point press with no reason
  PERFORM pg_temp.idle();
  other := 'the deadline moved twice because the vendor never answered our calls at all';
  d := pg_temp.press('STUB-TOPICS We should drop the vendor r15', false);
  -- another person's line the press read (as in a chat the owner pressed in)
  INSERT INTO public.chat_messages (conversation_id, author_id, body, kind, created_at) VALUES (pg_temp.conv(), o, other, 'message', clock_timestamp()) RETURNING id INTO p;
  UPDATE public.clarify_drafts SET sent_ids = sent_ids || p WHERE id = d;
  r := pg_temp.pub_point(d, 'private');
  g := (r -> 'offer' ->> 'draft_id')::uuid;
  PERFORM pg_temp.rec('A guess row queued', (pg_temp.d(g)).state = 'ask' AND (pg_temp.d(g)).guess_state = 'queued' AND (pg_temp.d(g)).run_kind = 'guess' AND (pg_temp.d(g)).guess_for = 'story' AND (pg_temp.d(g)).guess_place = 'A', r::text);
  root := (pg_temp.d(d)).thread_root_id;
  PERFORM pg_temp.rec('A mode stays ask_reason', pg_temp.th(root) ->> 'mode' = 'ask_reason', pg_temp.th(root) ->> 'mode');
  b := pg_temp.begin_run(g);
  PERFORM pg_temp.rec('A begin: guess with context', b ->> 'status' = 'run' AND b ->> 'kind' = 'guess' AND b ->> 'target' = 'story' AND b ->> 'place' = 'A'
                      AND b -> 'context' -> 'point' ->> 'text' LIKE 'P1632 claim%' AND b::text LIKE '%drop the vendor%', left(b::text, 300));
  c := pg_temp.gdone(g, jsonb_build_object('decision', 'guesses', 'guesses', jsonb_build_array('I lost patience after the second missed deadline', 'The deadline moved twice because the vendor never answered our calls', '', 'Fourth one')));
  PERFORM pg_temp.rec('A guesses kept, a quote dropped, at most 3', c ->> 'status' = 'guesses' AND jsonb_array_length((pg_temp.d(g)).guesses) = 2 AND (c ->> 'dropped')::int = 2 AND (pg_temp.d(g)).guesses::text NOT LIKE '%vendor never%'
                      AND (pg_temp.d(g)).state = 'guesses', c::text);
  PERFORM pg_temp.rec('A spend settled', EXISTS (SELECT 1 FROM public.mirror_ai_spend s WHERE s.id = (pg_temp.d(g)).spend_id AND s.state = 'settled'));
  r := pg_temp.th(root);
  PERFORM pg_temp.rec('A thread shows the guesses', EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'drafts') e WHERE e ->> 'id' = g::text AND e ->> 'state' = 'guesses' AND jsonb_array_length(e -> 'guesses') = 2 AND e ->> 'guess_place' = 'A'), r::text);
  PERFORM pg_temp.rec('A another person cannot pick', pg_temp.err(o, format('public.clarify_guess_pick(%L, 0)', g)) LIKE '42501%');
  PERFORM pg_temp.rec('A bad index refused', pg_temp.rpc(u, format('public.clarify_guess_pick(%L, 5)', g)) ->> 'code' = 'bad_index');
  r := pg_temp.rpc(u, format('public.clarify_guess_pick(%L, 0, %L)', g, 'I lost patience after the second missed deadline, and said so'));
  PERFORM pg_temp.rec('A pick starts the story from the edited guess', r ->> 'status' = 'started' AND r ->> 'kind' = 'story' AND (pg_temp.d((r ->> 'draft_id')::uuid)).guess_picked = 0
                      AND (pg_temp.d((r ->> 'draft_id')::uuid)).reply_text LIKE '%and said so' AND pg_temp.d(g) IS NULL, r::text);
  PERFORM pg_temp.rec('A the other person''s row is not the owner''s', NOT EXISTS (SELECT 1 FROM public.clarify_drafts x JOIN public.chat_messages m ON m.id = ANY (x.owner_line_ids) WHERE x.thread_root_id = root AND m.author_id = o));

  -- A, decision ask and decision draft
  PERFORM pg_temp.idle();
  d := pg_temp.press('STUB-TOPICS Offices are worth it r15b', false);
  g := (pg_temp.pub_point(d, 'private') -> 'offer' ->> 'draft_id')::uuid; PERFORM pg_temp.begin_run(g);
  c := pg_temp.gdone(g, '{"decision":"ask"}');
  PERFORM pg_temp.rec('A ask: today''s question', (pg_temp.d(g)).state = 'ask' AND pg_temp.th((pg_temp.d(g)).thread_root_id) ->> 'mode' = 'ask_reason', c::text);
  r := pg_temp.say((pg_temp.d(g)).thread_root_id, 'Because I focus better there');
  PERFORM pg_temp.rec('A ask: typing answers it', r ->> 'status' = 'started' AND r ->> 'kind' = 'story', r::text);
  PERFORM pg_temp.idle();
  d := pg_temp.press('STUB-TOPICS Meetings waste time r15c', false);
  g := (pg_temp.pub_point(d, 'private') -> 'offer' ->> 'draft_id')::uuid; PERFORM pg_temp.begin_run(g);
  c := pg_temp.gdone(g, '{"decision":"draft"}');
  PERFORM pg_temp.rec('A draft: a normal story run on the owner''s rows', c ->> 'status' = 'queued' AND (pg_temp.d(g)).state = 'queued' AND (pg_temp.d(g)).run_kind IS NULL AND cardinality((pg_temp.d(g)).owner_line_ids) >= 1, c::text);
  -- typing while the guess runs ends it
  PERFORM pg_temp.idle();
  d := pg_temp.press('STUB-TOPICS Remote is better r15d', false);
  g := (pg_temp.pub_point(d, 'private') -> 'offer' ->> 'draft_id')::uuid;
  b := pg_temp.begin_run(g);
  r := pg_temp.say((pg_temp.d(d)).thread_root_id, 'I just know it from my own team');
  PERFORM pg_temp.rec('answer during a running guess: it proceeds, the sent run is charged', r ->> 'status' = 'started' AND r ->> 'kind' = 'story'
                      AND EXISTS (SELECT 1 FROM public.mirror_ai_spend s WHERE s.id = (b ->> 'run_token')::uuid AND s.state = 'settled'), r::text);
  c := public._clarify_complete_run(g, '{"decision":"guesses","guesses":["Late guess"]}', 0.01, (b ->> 'run_token')::uuid, NULL, NULL);
  PERFORM pg_temp.rec('a late guess result is thrown away', c ->> 'status' = 'gone'
                      AND NOT EXISTS (SELECT 1 FROM public.clarify_drafts x WHERE x.owner_id = u AND x.guesses::text LIKE '%Late guess%'), c::text);
  -- answering while the guess run still waits (not sent yet: nothing reserved)
  PERFORM pg_temp.idle();
  d := pg_temp.press('STUB-TOPICS Desks are fine r15g', false);
  g := (pg_temp.pub_point(d, 'private') -> 'offer' ->> 'draft_id')::uuid;
  PERFORM pg_temp.rec('the question shows at once', (pg_temp.d(g)).state = 'ask' AND (pg_temp.d(g)).guess_state = 'queued');
  r := pg_temp.say((pg_temp.d(d)).thread_root_id, 'Because nobody complained');
  PERFORM pg_temp.rec('answer during a queued guess: it proceeds, the run is cancelled', r ->> 'status' = 'started' AND r ->> 'kind' = 'story'
                      AND (pg_temp.d(g)).guess_state IS NULL AND (pg_temp.d(g)).spend_id IS NULL, r::text);
  PERFORM pg_temp.rec('the cancelled run does not start', pg_temp.begin_run(g) ->> 'status' <> 'run');
  -- a press in ANOTHER thread leaves a waiting guess run alone (r17: only an action in its own thread ends it)
  PERFORM pg_temp.idle();
  d := pg_temp.press('STUB-TOPICS Lunch together r15h', false);
  g := (pg_temp.pub_point(d, 'private') -> 'offer' ->> 'draft_id')::uuid;
  PERFORM pg_temp.press('STUB-TOPICS Another press r15i', false);
  PERFORM pg_temp.rec('a press in another thread leaves a waiting guess run', (pg_temp.d(g)).guess_state = 'queued' AND (pg_temp.d(g)).run_kind = 'guess', to_jsonb(pg_temp.d(g))::text);
  PERFORM pg_temp.rec('that run still starts', pg_temp.begin_run(g) ->> 'status' = 'run');
  -- a draft queued in the SAME thread ends it
  PERFORM pg_temp.idle();
  d := pg_temp.press('STUB-TOPICS Lunch together r17a', false);
  g := (pg_temp.pub_point(d, 'private') -> 'offer' ->> 'draft_id')::uuid;
  UPDATE public.clarify_drafts SET state = 'queued' WHERE id = d;
  PERFORM pg_temp.rec('a draft queued in the same thread ends the waiting run', (pg_temp.d(g)).guess_state IS NULL AND (pg_temp.d(g)).state = 'ask', to_jsonb(pg_temp.d(g))::text);

  -- B: + Add a story on the owner's point made with Clarify: a guess row at the start
  PERFORM pg_temp.idle();
  d := pg_temp.press('STUB-TOPICS Four day weeks work r15e', false);
  PERFORM pg_temp.pub_point(d, 'public');
  UPDATE public.clarify_drafts SET state = 'failed' WHERE owner_id = u AND state IN ('queued', 'running');
  r := pg_temp.rpc(u, format('public.clarify_start_story(%L, %L)', 'for_point', (pg_temp.d(d)).point_id));
  PERFORM pg_temp.rec('B start makes a guess', r ->> 'status' = 'started' AND r ->> 'draft_id' IS NOT NULL AND (pg_temp.d((r ->> 'draft_id')::uuid)).guess_place = 'B' AND pg_temp.th((r ->> 'thread_root_id')::uuid) ->> 'mode' = 'story_new', r::text);
  b := pg_temp.begin_run((r ->> 'draft_id')::uuid);
  PERFORM pg_temp.rec('B context: the point and its rows', b -> 'context' -> 'point' ->> 'id' = (pg_temp.d(d)).point_id::text AND b::text LIKE '%Four day weeks%', left(b::text, 300));
  PERFORM pg_temp.gdone((r ->> 'draft_id')::uuid, '{"decision":"guesses","guesses":["My team did it for a year"]}');
  c := pg_temp.rpc(u, format('public.clarify_guess_pick(%L, 0)', r ->> 'draft_id'));
  PERFORM pg_temp.rec('B pick: a story linked to the point', c ->> 'kind' = 'story' AND (pg_temp.d((c ->> 'draft_id')::uuid)).link_point_id = (pg_temp.d(d)).point_id AND (pg_temp.d((c ->> 'draft_id')::uuid)).guess_picked = 0, c::text);
  -- B with no context: someone else's point with nothing behind it asks as before
  PERFORM pg_temp.idle();
  p := pg_temp.point(u, 'private', 'P1632 r15 bare');
  r := pg_temp.rpc(u, format('public.clarify_start_story(%L, %L)', 'for_point', p));
  PERFORM pg_temp.rec('B bare point still guesses (the point is context)', r ->> 'draft_id' IS NOT NULL, r::text);

  -- D: + Add a point on the owner's story
  PERFORM pg_temp.idle();
  INSERT INTO public.stories (author_id, content, tags, system_tags, visibility) VALUES (u, 'We moved to four days and nobody missed the Friday', '{}', '{}', 'private') RETURNING id INTO s;
  r := pg_temp.rpc(u, format('public.clarify_start_story(%L, NULL, %L)', 'for_story', s));
  g := (r ->> 'draft_id')::uuid;
  PERFORM pg_temp.rec('D start makes a point guess', (pg_temp.d(g)).guess_for = 'point' AND (pg_temp.d(g)).guess_place = 'D' AND (pg_temp.d(g)).is_press IS NOT TRUE AND pg_temp.th((r ->> 'thread_root_id')::uuid) ->> 'mode' = 'point_new', r::text);
  b := pg_temp.begin_run(g);
  PERFORM pg_temp.rec('D context: the story', b -> 'context' -> 'story' ->> 'text' LIKE 'We moved to four days%' AND b ->> 'target' = 'point', left(b::text, 300));
  c := pg_temp.gdone(g, '{"decision":"draft"}');
  PERFORM pg_temp.rec('D draft becomes ask (no point draft at once)', (pg_temp.d(g)).state = 'ask', c::text);
  r := pg_temp.say((r ->> 'thread_root_id')::uuid, 'Four day weeks lose nothing');
  PERFORM pg_temp.rec('D typing makes the linked point run', r ->> 'kind' = 'point' AND (pg_temp.d((r ->> 'draft_id')::uuid)).link_story_id = s, r::text);

  -- C: a doc with no stories and nothing else asks as before (no draft)
  PERFORM pg_temp.idle();
  SELECT id INTO doc FROM public.clarity_docs WHERE owner_id = u AND NOT EXISTS (SELECT 1 FROM public.doc_stories x WHERE x.doc_id = clarity_docs.id) LIMIT 1;
  IF doc IS NULL THEN INSERT INTO public.clarity_docs (owner_id, title) VALUES (u, 'r15 doc') RETURNING id INTO doc; END IF;
  r := pg_temp.rpc(u, format('public.clarify_start_story(%L, NULL, NULL, %L)', 'for_doc', doc));
  PERFORM pg_temp.rec('C no context: no guess', r ->> 'status' = 'started' AND r ->> 'draft_id' IS NULL AND pg_temp.th((r ->> 'thread_root_id')::uuid) -> 'drafts' = '[]'::jsonb, r::text);

  -- a pasted answer still gives a tick list
  PERFORM pg_temp.idle();
  d := pg_temp.press('STUB-TOPICS Paste test r15f', false);
  g := (pg_temp.pub_point(d, 'private') -> 'offer' ->> 'draft_id')::uuid; PERFORM pg_temp.begin_run(g);
  PERFORM pg_temp.gdone(g, '{"decision":"guesses","guesses":["One guess"]}');
  r := pg_temp.say((pg_temp.d(d)).thread_root_id, E'Ann: we cut it\nBob: we should not');
  PERFORM pg_temp.rec('a paste on guesses still ticks', r ->> 'state' = 'ticks', r::text);
END $t$;

DO $t$
BEGIN
  IF EXISTS (SELECT 1 FROM t_fail) THEN
    RAISE EXCEPTION 'FAILED % of %: %', (SELECT count(*) FROM t_fail), (SELECT count(*) FROM t_fail) + (SELECT count(*) FROM t_ok),
      substr((SELECT string_agg(name || CASE WHEN current_setting('p1632.info', true) = 'on' THEN ' {' || info || '}' ELSE '' END, ' | ') FROM t_fail), COALESCE(NULLIF(current_setting('p1632.off', true), '')::int, 1), 560);
  END IF;
END $t$;
