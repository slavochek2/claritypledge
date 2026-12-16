-- P1632 test: limits, files, pasted conversations, ticks, "Not you?", the offer, corrections, expiry, erase. Needs p1632_helpers.sql first.
DO $t$
DECLARE
  u uuid := pg_temp.u(); o uuid := pg_temp.o(); r jsonb; r2 jsonb; b jsonb; d uuid; d2 uuid; d3 uuid; root uuid; src uuid; ids uuid[]; l uuid; p uuid; s uuid; m uuid; big text := repeat('word ', 1900) || 'endmark'; cnt int; doc uuid; x text;
BEGIN
  -- limits: a point thread takes 500, an answer or a story correction 10,000
  d := pg_temp.press('P1632 limit claim', false);
  root := (pg_temp.d(d)).thread_root_id;
  PERFORM pg_temp.chk('501 on a point', pg_temp.err(u, format('public.clarify_message(%L, %L)', root, repeat('a', 501))) LIKE '22023%');
  r := pg_temp.rpc(u, format('public.clarify_message(%L, %L)', root, repeat('a', 500)));
  PERFORM pg_temp.chk('500 on a point', r ->> 'status' = 'started', r::text);
  PERFORM pg_temp.chk('second card keeps the plan', (pg_temp.d((r ->> 'draft_id')::uuid)).plan_group = d AND (pg_temp.d((r ->> 'draft_id')::uuid)).story_plan = 'ask');
  UPDATE public.clarify_drafts SET state = 'failed' WHERE id = (r ->> 'draft_id')::uuid;
  r := pg_temp.pub_point(d, 'private');
  PERFORM pg_temp.chk('no reason: the question', r -> 'offer' ->> 'kind' = 'reason', r::text);
  d2 := (r -> 'offer' ->> 'draft_id')::uuid;
  PERFORM pg_temp.chk('10,001 on an answer', pg_temp.err(u, format('public.clarify_message(%L, %L)', root, repeat('a', 10001))) LIKE '22023%');
  r := pg_temp.rpc(u, format('public.clarify_message(%L, %L)', root, big));
  PERFORM pg_temp.chk('a long answer', r ->> 'status' = 'started' AND char_length(big) > 4000, r::text);
  d2 := (r ->> 'draft_id')::uuid;
  PERFORM pg_temp.chk('posted message is cut at 4,000, the draft keeps all', (SELECT char_length(body) <= 4000 FROM public.chat_messages WHERE id = (r ->> 'message_id')::uuid) AND (pg_temp.d(d2)).reply_text = big);
  b := pg_temp.begin_run(d2);
  PERFORM pg_temp.chk('the run reads all of it', b ->> 'owner_instruction' = big AND b ->> 'kind' = 'story', left(b::text, 300));
  PERFORM pg_temp.chk('citing a line the run never had fails', pg_temp.done_run(d2, jsonb_build_object('decision', 'story', 'text', 'x', 'cited', jsonb_build_array(gen_random_uuid()))) ->> 'code' = 'bad_output');
  PERFORM pg_temp.rpc(u, format('public.clarify_retry(%L)', d2));
  PERFORM pg_temp.begin_run(d2);
  r := pg_temp.done_run(d2, '{"decision":"story","text":"Version one.","cited":["instruction"]}');
  PERFORM pg_temp.chk('story from the answer', r ->> 'status' = 'done', r::text);
  -- corrections: oldest first, earlier ones keep their own ids, the old card is an earlier version
  r := pg_temp.rpc(u, format('public.clarify_message(%L, %L)', root, 'correction two'));
  d3 := (r ->> 'draft_id')::uuid;
  b := pg_temp.begin_run(d3);
  PERFORM pg_temp.chk('correction run', b ->> 'previous_story' = 'Version one.' AND b ->> 'owner_instruction' = 'correction two' AND b -> 'owner_lines' -> -1 ->> 'id' = d2::text, left(b::text, 400));
  PERFORM pg_temp.done_run(d3, '{"decision":"story","text":"Version two.","cited":["instruction"]}');
  r := pg_temp.rpc(u, format('public.clarify_message(%L, %L)', root, 'correction three'));
  b := pg_temp.begin_run((r ->> 'draft_id')::uuid);
  PERFORM pg_temp.chk('corrections oldest first', (SELECT array_agg(e ->> 'id' ORDER BY z.ord) FROM jsonb_array_elements(b -> 'owner_lines') WITH ORDINALITY z(e, ord)) = ARRAY[d2::text, d3::text], left(b::text, 300));
  PERFORM pg_temp.done_run((r ->> 'draft_id')::uuid, '{"decision":"story","text":"Version three.","cited":["instruction"]}');
  PERFORM pg_temp.chk('earlier version refuses', pg_temp.pub_story(d3, 'private') ->> 'code' = 'earlier_version');
  PERFORM pg_temp.chk('newest publishes', pg_temp.pub_story((r ->> 'draft_id')::uuid, 'private') ->> 'status' = 'published');
  PERFORM pg_temp.chk('after both halves: a point again', public._clarify_message_limit(root, u) = 500);
  PERFORM pg_temp.chk('published story cannot be deleted', pg_temp.rpc(u, format('public.clarify_draft_delete(%L)', (r ->> 'draft_id'))) ->> 'code' = 'published');

  -- second half offered once: delete offers it, and only when the material held it
  d := pg_temp.press('P1632 delete me, I saw it myself', true);
  r := pg_temp.rpc(u, format('public.clarify_draft_delete(%L)', d));
  PERFORM pg_temp.chk('delete offers the story', r -> 'offer' ->> 'kind' = 'story' AND (pg_temp.d((r -> 'offer' ->> 'draft_id')::uuid)).link_point_id IS NULL AND NOT (pg_temp.d((r -> 'offer' ->> 'draft_id')::uuid)).visibility_locked, r::text);
  UPDATE public.clarify_drafts SET state = 'failed' WHERE id = (r -> 'offer' ->> 'draft_id')::uuid;
  d := pg_temp.press('P1632 delete me, no reason', false);
  PERFORM pg_temp.chk('no reason: delete offers nothing', pg_temp.rpc(u, format('public.clarify_draft_delete(%L)', d)) -> 'offer' = 'null'::jsonb);
  -- a busy owner: Publish still works, the story waits behind Retry
  d := pg_temp.press('P1632 busy, I lived it', true);
  r2 := pg_temp.rpc(u, format('public.clarify_start(%L)', pg_temp.msg(u, 'P1632 unrelated run')));
  r := pg_temp.pub_point(d, 'private');
  PERFORM pg_temp.chk('publish while another run is on', r ->> 'status' = 'published' AND r -> 'offer' ->> 'state' = 'failed', r::text);
  UPDATE public.clarify_drafts SET state = 'failed' WHERE id = (r2 ->> 'draft_id')::uuid;
  PERFORM pg_temp.chk('then Retry starts it', pg_temp.rpc(u, format('public.clarify_retry(%L)', r -> 'offer' ->> 'draft_id')) ->> 'status' = 'started');
  UPDATE public.clarify_drafts SET state = 'failed' WHERE owner_id = u AND state = 'queued';

  -- Share a Story: story first, the point waits unseen, then is offered linked and locked
  r := pg_temp.rpc(u, 'public.clarify_start_story(''story'')');
  root := (r ->> 'thread_root_id')::uuid;
  PERFORM pg_temp.chk('10,000 on Share a Story', public._clarify_message_limit(root, u) = 10000);
  r := pg_temp.rpc(u, format('public.clarify_message(%L, %L)', root, big));
  d := (r ->> 'draft_id')::uuid;
  b := pg_temp.begin_run(d);
  PERFORM pg_temp.chk('the press reads all of the answer', b -> 'source_message' ->> 'text' LIKE '%endmark' AND (b ->> 'want_topics')::boolean AND (b ->> 'want_reasons')::boolean, left(b::text, 300));
  m := (b -> 'source_message' ->> 'id')::uuid;
  r := pg_temp.done_run(d, '{"decision":"draft","statement":"P1632 waiting claim","cited":null}', jsonb_build_array(jsonb_build_object('label', 't', 'row_ids', jsonb_build_array(m), 'drafted', true, 'reason_row_ids', jsonb_build_array(m))));
  PERFORM pg_temp.chk('story comes first', r ->> 'next_state' = 'queued' AND (r ->> 'found_point')::boolean AND (r ->> 'found_story')::boolean AND (pg_temp.d(d)).waiting, r::text);
  d2 := (r ->> 'next_draft_id')::uuid;
  b := pg_temp.begin_run(d2);
  PERFORM pg_temp.chk('the story run gets the whole answer', b -> 'owner_lines' -> 0 ->> 'text' LIKE '%endmark', left(b::text, 200));
  PERFORM pg_temp.done_run(d2, jsonb_build_object('decision', 'story', 'text', 'Public tale.', 'cited', jsonb_build_array(m)));
  PERFORM pg_temp.chk('waiting point hidden', jsonb_array_length(pg_temp.rpc(u, format('public.get_clarify_thread(%L)', root)) -> 'drafts') = 1);
  PERFORM pg_temp.chk('waiting point cannot publish', pg_temp.rpc(u, format('public.clarify_publish(%L, NULL, %L)', d, 'private')) ->> 'code' = 'no_point');
  r := pg_temp.pub_story(d2, 'public');
  PERFORM pg_temp.chk('then the point, linked and locked', r -> 'offer' ->> 'kind' = 'point' AND (r -> 'offer' ->> 'draft_id')::uuid = d AND (pg_temp.d(d)).visibility = 'public' AND (pg_temp.d(d)).visibility_locked, r::text);
  -- correcting that point keeps the link
  r2 := pg_temp.rpc(u, format('public.clarify_message(%L, %L)', root, 'say it shorter'));
  d3 := (r2 ->> 'draft_id')::uuid;
  PERFORM pg_temp.begin_run(d3);
  PERFORM pg_temp.done_run(d3, '{"decision":"draft","statement":"P1632 shorter claim","cited":null}');
  r := pg_temp.pub_point(d3, 'public');
  PERFORM pg_temp.chk('a corrected point is linked', r ->> 'status' = 'published' AND (r ->> 'linked')::boolean AND r -> 'offer' = 'null'::jsonb, r::text);

  -- buttons: a fixed partner
  p := pg_temp.point(u, 'public', 'P1632 button point');
  r := pg_temp.rpc(u, format('public.clarify_start_story(%L, %L)', 'for_point', p));
  r2 := pg_temp.rpc(u, format('public.clarify_message(%L, %L)', r ->> 'thread_root_id', big));
  PERFORM pg_temp.chk('for_point', (pg_temp.d((r2 ->> 'draft_id')::uuid)).link_point_id = p AND (pg_temp.d((r2 ->> 'draft_id')::uuid)).visibility = 'public' AND (pg_temp.d((r2 ->> 'draft_id')::uuid)).visibility_locked AND NOT (pg_temp.d((r2 ->> 'draft_id')::uuid)).is_press);
  UPDATE public.clarify_drafts SET state = 'failed' WHERE owner_id = u AND state = 'queued';
  INSERT INTO public.stories (author_id, content, tags, system_tags, visibility) VALUES (u, 'button story', '{}', '{}', 'private') RETURNING id INTO s;
  r := pg_temp.rpc(u, format('public.clarify_start_story(%L, NULL, %L)', 'for_story', s));
  r2 := pg_temp.rpc(u, format('public.clarify_message(%L, %L)', r ->> 'thread_root_id', big));
  PERFORM pg_temp.chk('for_story', r2 ->> 'kind' = 'point' AND (pg_temp.d((r2 ->> 'draft_id')::uuid)).link_story_id = s AND (pg_temp.d((r2 ->> 'draft_id')::uuid)).visibility_locked, r2::text);
  b := pg_temp.begin_run((r2 ->> 'draft_id')::uuid);
  PERFORM pg_temp.chk('for_story run reads all', b -> 'source_message' ->> 'text' LIKE '%endmark', left(b::text, 200));
  UPDATE public.clarify_drafts SET state = 'failed' WHERE owner_id = u AND state = 'running';
  INSERT INTO public.clarity_docs (owner_id, title, visibility) VALUES (u, 'P1632 doc 3', 'public') RETURNING id INTO doc;
  r := pg_temp.rpc(u, format('public.clarify_start_story(%L, NULL, NULL, %L)', 'for_doc', doc));
  r2 := pg_temp.rpc(u, format('public.clarify_message(%L, %L)', r ->> 'thread_root_id', 'my doc words'));
  PERFORM pg_temp.chk('for_doc', (pg_temp.d((r2 ->> 'draft_id')::uuid)).doc_id = doc AND (pg_temp.d((r2 ->> 'draft_id')::uuid)).visibility = 'public');
  UPDATE public.clarify_drafts SET state = 'failed' WHERE owner_id = u AND state = 'queued';

  -- a file that names the owner: the tick list all the same; nobody else's line; none ticked asks
  r := pg_temp.rpc(u, $q$public.clarify_start_file('talk.txt', E'Testa Ownerman: alpha mine\n\nPat Kim: beta theirs\n\nTesta Ownerman: gamma mine\n\nPat Kim: delta theirs')$q$);
  PERFORM pg_temp.chk('a name picks nothing', r ->> 'mode' = 'tick', r::text);
  d := (r ->> 'draft_id')::uuid; src := (r ->> 'source_id')::uuid;
  b := pg_temp.begin_run(d);
  PERFORM pg_temp.chk('file rows without labels', b ->> 'status' = 'run' AND b::text LIKE '%beta theirs%' AND b::text NOT ILIKE '%Pat Kim%' AND b::text NOT ILIKE '%Ownerman%' AND (b ->> 'want_reasons')::boolean, b::text);
  ids := ARRAY(SELECT csl.id FROM public.clarify_source_lines csl WHERE csl.source_id = src ORDER BY csl.n);
  r := pg_temp.done_run(d, '{"decision":"draft","statement":"P1632 file claim","cited":null}', jsonb_build_array(jsonb_build_object('label', 't', 'row_ids', to_jsonb(ids), 'quote', 'beta theirs', 'drafted', true, 'reason_row_ids', to_jsonb(ids))));
  PERFORM pg_temp.chk('file completes', r ->> 'status' = 'done' AND NOT r ? 'topics_error' AND NOT r ? 'plan_error', r::text);
  PERFORM pg_temp.chk('file topics', (SELECT scope = 'file' AND source_id = src FROM public.clarify_topic_sets WHERE press_draft_id = d)
     AND pg_temp.rpc(u, format('public.get_clarify_topics(%L)', (pg_temp.d(d)).thread_root_id)) -> 0 -> 'topics' -> 0 ->> 'quote' = 'beta theirs');
  r := pg_temp.pub_point(d, 'private');
  d2 := (r -> 'offer' ->> 'draft_id')::uuid;
  PERFORM pg_temp.chk('a tick list', r -> 'offer' ->> 'state' = 'ticks', r::text);
  PERFORM pg_temp.chk('the list is shown', jsonb_array_length((SELECT e -> 'tick_lines' FROM jsonb_array_elements(pg_temp.rpc(u, format('public.get_clarify_thread(%L)', (pg_temp.d(d)).thread_root_id)) -> 'drafts') e WHERE e ->> 'id' = d2::text)) = 4);
  PERFORM pg_temp.chk('a line off the list', pg_temp.rpc(u, format('public.clarify_tick_lines(%L, ARRAY[%L]::uuid[])', d2, gen_random_uuid())) ->> 'code' = 'bad_lines');
  r := pg_temp.rpc(u, format('public.clarify_tick_lines(%L, ARRAY[%L, %L]::uuid[])', d2, ids[2], ids[3]));
  PERFORM pg_temp.chk('two labels are named', r ->> 'status' = 'started' AND (r ->> 'two_labels')::boolean, r::text);
  b := pg_temp.begin_run(d2);
  PERFORM pg_temp.chk('only the ticked lines', jsonb_array_length(b -> 'owner_lines') = 2 AND b::text NOT LIKE '%alpha mine%', b::text);
  PERFORM pg_temp.done_run(d2, jsonb_build_object('decision', 'story', 'text', 'ticked.', 'cited', jsonb_build_array(ids[2])));

  -- expiry: unpublished drafts and their private points go, and every copy of the file's words; the published point stays
  p := (pg_temp.d(d)).point_id;
  r := pg_temp.rpc(u, format('public.clarify_another(%L)', (pg_temp.d(d)).thread_root_id));
  d3 := (r ->> 'draft_id')::uuid;
  PERFORM pg_temp.chk('another reads the same file', (pg_temp.begin_run(d3))::text LIKE '%delta theirs%');
  PERFORM pg_temp.done_run(d3, '{"decision":"draft","statement":"P1632 unpublished file claim","cited":null}');
  s := (pg_temp.d(d3)).point_id;
  UPDATE public.clarify_sources SET expires_at = now() + interval '1 hour' WHERE id = src;
  PERFORM public._canvas_draft_material_expire();
  PERFORM pg_temp.chk('CONTROL: not expired, nothing goes', EXISTS (SELECT 1 FROM public.clarify_sources WHERE id = src) AND EXISTS (SELECT 1 FROM public.points WHERE id = s));
  UPDATE public.clarify_sources SET expires_at = now() - interval '1 second' WHERE id = src;
  PERFORM public._canvas_draft_material_expire();
  PERFORM pg_temp.chk('source, lines and topics gone', NOT EXISTS (SELECT 1 FROM public.clarify_sources WHERE id = src) AND NOT EXISTS (SELECT 1 FROM public.clarify_source_lines WHERE id = ANY (ids)) AND NOT EXISTS (SELECT 1 FROM public.clarify_topic_sets WHERE source_id = src OR press_draft_id = d));
  PERFORM pg_temp.chk('unpublished point and story gone', NOT EXISTS (SELECT 1 FROM public.points WHERE id = s) AND NOT EXISTS (SELECT 1 FROM public.clarify_drafts WHERE id IN (d2, d3)));
  PERFORM pg_temp.chk('published point stays, without file words', EXISTS (SELECT 1 FROM public.points WHERE id = p) AND (pg_temp.d(d)).cited IS NULL AND cardinality((pg_temp.d(d)).reason_line_ids) = 0);
  PERFORM pg_temp.chk('file name gone', NOT (SELECT forward_snapshot ? 'file_name' FROM public.chat_messages WHERE id = (pg_temp.d(d)).thread_root_id));

  -- a file without names: ticks; none ticked asks for the owner's words
  r := pg_temp.rpc(u, $q$public.clarify_start_file('plain.txt', E'first plain\n\nsecond plain')$q$);
  d := (r ->> 'draft_id')::uuid; src := (r ->> 'source_id')::uuid;
  PERFORM pg_temp.begin_run(d);
  ids := ARRAY(SELECT csl.id FROM public.clarify_source_lines csl WHERE csl.source_id = src ORDER BY csl.n);
  r := pg_temp.done_run(d, '{"decision":"refuse","suggestions":["x"]}', jsonb_build_array(jsonb_build_object('label', 't', 'row_ids', to_jsonb(ids), 'reason_row_ids', to_jsonb(ids))));
  PERFORM pg_temp.chk('no names: tick list', r ->> 'next_state' = 'ticks', r::text);
  d2 := (r ->> 'next_draft_id')::uuid;
  PERFORM pg_temp.chk('none ticked: the question', pg_temp.rpc(u, format('public.clarify_tick_lines(%L, ''{}'')', d2)) ->> 'status' = 'ask');
  r := pg_temp.rpc(u, format('public.clarify_message(%L, %L)', (pg_temp.d(d)).thread_root_id, 'my own words here'));
  b := pg_temp.begin_run((r ->> 'draft_id')::uuid);
  PERFORM pg_temp.chk('own words only', b ->> 'owner_instruction' = 'my own words here' AND jsonb_array_length(b -> 'owner_lines') = 0, b::text);
  UPDATE public.clarify_drafts SET state = 'failed' WHERE owner_id = u AND state = 'running';

  -- a pasted conversation: no label in the point run in any scope, no other speaker in the story run
  m := pg_temp.msg(u, E'Testa Ownerman: epsilon mine\n\nPat Kim: zeta theirs\n\nTesta Ownerman: eta mine\n\nPat Kim: theta theirs');
  r := pg_temp.rpc(u, format('public.clarify_start(%L)', m));
  d := (r ->> 'draft_id')::uuid;
  b := pg_temp.begin_run(d);
  PERFORM pg_temp.chk('paste: split, no labels, warns', b ->> 'status' = 'run' AND b::text LIKE '%zeta theirs%' AND b::text NOT ILIKE '%Pat Kim%' AND b::text NOT ILIKE '%Ownerman%' AND (pg_temp.d(d)).public_warning_needed AND NOT (m = ANY ((pg_temp.d(d)).sent_ids)), b::text);
  ids := ARRAY(SELECT sl.id FROM public.clarify_source_lines sl JOIN public.clarify_sources cs ON cs.id = sl.source_id WHERE cs.message_id = m AND cs.thread_root_id = (pg_temp.d(d)).thread_root_id ORDER BY sl.n);
  r := pg_temp.done_run(d, '{"decision":"draft","statement":"P1632 paste claim","cited":null}', jsonb_build_array(jsonb_build_object('label', 't', 'row_ids', to_jsonb(ids), 'drafted', true, 'reason_row_ids', to_jsonb(ids || m))));
  PERFORM pg_temp.chk('paste completes', r ->> 'status' = 'done' AND NOT r ? 'topics_error' AND NOT r ? 'plan_error', r::text);
  r := pg_temp.pub_point(d, 'private');
  PERFORM pg_temp.chk('paste: a tick list', r -> 'offer' ->> 'state' = 'ticks', r::text);
  PERFORM pg_temp.tick((r -> 'offer' ->> 'draft_id')::uuid);
  b := pg_temp.begin_run((r -> 'offer' ->> 'draft_id')::uuid);
  PERFORM pg_temp.chk('paste: story run has no other speaker', b::text LIKE '%epsilon mine%' AND b::text LIKE '%eta mine%' AND b::text NOT LIKE '%theirs%' AND b::text NOT ILIKE '%Pat Kim%', b::text);
  UPDATE public.clarify_drafts SET state = 'failed' WHERE owner_id = u AND state = 'running';
  r := pg_temp.rpc(u, 'public.clarify_start_chat(' || quote_literal(pg_temp.conv()) || ')');
  IF r ->> 'status' = 'started' THEN
    b := pg_temp.begin_run((r ->> 'draft_id')::uuid);
    PERFORM pg_temp.chk('chat scope: no labels', b ->> 'status' = 'run' AND b::text LIKE '%zeta theirs%' AND b::text NOT ILIKE '%Pat Kim%' AND b::text NOT ILIKE '%Ownerman%', left(b::text, 600));
    UPDATE public.clarify_drafts SET state = 'failed' WHERE owner_id = u AND state = 'running';
  ELSE
    PERFORM pg_temp.chk('chat scope starts', false, r::text);
  END IF;
  -- "Another" in the paste's thread
  -- reasons named on another person's row are dropped
  m := pg_temp.msg(o, 'not mine');
  cnt := cardinality(public._clarify_reason_rows(ARRAY[m], u, (pg_temp.d(d)).thread_root_id));
  PERFORM pg_temp.chk('another person''s reason row is dropped', cnt = 0);
  m := pg_temp.msg(u, 'mine indeed');
  PERFORM pg_temp.chk('CONTROL: the owner''s own row is kept', cardinality(public._clarify_reason_rows(ARRAY[m], u, (pg_temp.d(d)).thread_root_id)) = 1);

  -- erase of the owner: rows in the new tables
  PERFORM public.clarify_start_story('story') FROM (SELECT set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true)) z;
  PERFORM pg_temp.chk('there is something to erase', EXISTS (SELECT 1 FROM public.clarify_sources WHERE owner_id = u) AND EXISTS (SELECT 1 FROM public.clarify_thread_starts WHERE owner_id = u));
  -- erase of another person whose words a draft read: the draft in flight fails, their words leave; the owner's sources stay
  r := pg_temp.rpc(u, format('public.clarify_start(%L)', pg_temp.msg(u, 'P1632 erase press')));
  d := (r ->> 'draft_id')::uuid;
  PERFORM pg_temp.begin_run(d);
  UPDATE public.clarify_drafts SET derived_refs = ARRAY[public._chat_author_ref(o)] WHERE id = d;
  PERFORM public._clarify_erase_person(o);
  PERFORM pg_temp.chk('other person erased', (pg_temp.d(d)).error_code = 'erased' AND cardinality((pg_temp.d(d)).sent_ids) = 0 AND EXISTS (SELECT 1 FROM public.clarify_sources WHERE owner_id = u));
  PERFORM public._clarify_erase_person(u);
  PERFORM pg_temp.chk('owner erased', NOT EXISTS (SELECT 1 FROM public.clarify_sources WHERE owner_id = u) AND NOT EXISTS (SELECT 1 FROM public.clarify_source_lines WHERE owner_id = u) AND NOT EXISTS (SELECT 1 FROM public.clarify_thread_starts WHERE owner_id = u));
END $t$;
