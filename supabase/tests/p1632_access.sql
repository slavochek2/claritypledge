-- P1632 test: a second account reads none of the new tables and columns; every id is checked at the start and at Publish; an unverified account. Needs p1632_helpers.sql first.
DO $t$
DECLARE
  u uuid := pg_temp.u(); o uuid := pg_temp.o(); r jsonb; d uuid; src uuid; root uuid; q text; tb text; n int; e text; p uuid; s uuid; doc uuid; c text; cols text[];
BEGIN
  PERFORM pg_temp.chk('two accounts', u IS NOT NULL AND o IS NOT NULL AND u <> o);
  r := pg_temp.rpc(u, $q$public.clarify_start_file('a.txt', E'one line\n\nanother line')$q$);
  PERFORM pg_temp.chk('file starts', r ->> 'status' = 'started', r::text);
  src := (r ->> 'source_id')::uuid; root := (r ->> 'thread_root_id')::uuid; d := (r ->> 'draft_id')::uuid;
  INSERT INTO public.clarify_thread_starts (root_id, owner_id, start_kind) VALUES (root, u, 'story');
  -- each new table: the owner reads a row, the second account reads none, and nobody writes; the control drops the policy protection (opens it) and the second account then reads
  FOREACH tb IN ARRAY ARRAY['clarify_sources', 'clarify_source_lines', 'clarify_thread_starts', 'clarify_drafts'] LOOP
    q := format('(SELECT count(*) FROM public.%I WHERE owner_id = %L)', tb, u);
    PERFORM pg_temp.chk('owner reads ' || tb, (pg_temp.rpc(u, q))::text::int > 0);
    PERFORM pg_temp.chk('second account reads none of ' || tb, (pg_temp.rpc(o, q))::text::int = 0);
    EXECUTE format('CREATE POLICY zz_open ON public.%I FOR SELECT TO authenticated USING (true)', tb);
    PERFORM pg_temp.chk('CONTROL: with the policy opened the second account reads ' || tb, (pg_temp.rpc(o, q))::text::int > 0);
    EXECUTE format('DROP POLICY zz_open ON public.%I', tb);
    FOREACH c IN ARRAY ARRAY['INSERT', 'UPDATE', 'DELETE'] LOOP
      PERFORM pg_temp.chk(c || ' on ' || tb || ' is refused', NOT has_table_privilege('authenticated', 'public.' || tb, c) AND NOT has_table_privilege('anon', 'public.' || tb, c));
    END LOOP;
    PERFORM pg_temp.chk('anon reads nothing of ' || tb, NOT has_table_privilege('anon', 'public.' || tb, 'SELECT'));
    -- control: the owner's own policy dropped, the owner reads none (so the policy is what lets them)
  END LOOP;
  EXECUTE 'DROP POLICY clarify_sources_select ON public.clarify_sources';
  PERFORM pg_temp.chk('CONTROL: without the policy the owner reads none', (pg_temp.rpc(u, format('(SELECT count(*) FROM public.clarify_sources WHERE owner_id = %L)', u)))::text::int = 0);
  EXECUTE 'CREATE POLICY clarify_sources_select ON public.clarify_sources FOR SELECT TO authenticated USING (owner_id = (SELECT auth.uid()))';
  -- new columns: the granted ones give the second account nothing (row policy), the server's own are not granted at all
  FOREACH c IN ARRAY ARRAY['kind','story_text','story_tags','link_point_id','link_story_id','doc_id','published_story_id','story_published_at','cited_line_ids','ticked_line_ids','offer_state','offer_kind',
                           'reply_text','story_plan','waiting','visibility_locked'] LOOP
    PERFORM pg_temp.chk('column granted ' || c, has_column_privilege('authenticated', 'public.clarify_drafts', c, 'SELECT'));
    PERFORM pg_temp.chk('second account reads no ' || c, (pg_temp.rpc(o, format('(SELECT count(*) FROM (SELECT %I FROM public.clarify_drafts WHERE owner_id = %L) x)', c, u)))::text::int = 0);
  END LOOP;
  FOREACH c IN ARRAY ARRAY['source_file_id','reason_line_ids','plan_lines','owner_line_ids','basis_draft_id','prior_draft_id','plan_group','source_ids','partner_lost','reply_message_id','owes_takeaway'] LOOP
    PERFORM pg_temp.chk('server column refused ' || c, pg_temp.err(u, format('(SELECT %I FROM public.clarify_drafts LIMIT 1)', c)) LIKE '42501%');
    PERFORM pg_temp.chk('server column not granted ' || c, NOT has_column_privilege('authenticated', 'public.clarify_drafts', c, 'SELECT') AND NOT has_column_privilege('anon', 'public.clarify_drafts', c, 'SELECT'));
  END LOOP;
  PERFORM pg_temp.chk('server column refused has_reasons', pg_temp.err(u, '(SELECT has_reasons FROM public.clarify_topic_sets LIMIT 1)') LIKE '42501%'
     AND NOT has_column_privilege('authenticated', 'public.clarify_topic_sets', 'has_reasons', 'SELECT'));
  FOREACH c IN ARRAY ARRAY['owner_label','speakers','message_id','text_hash'] LOOP
    PERFORM pg_temp.chk('server column refused ' || c, pg_temp.err(u, format('(SELECT %I FROM public.clarify_sources LIMIT 1)', c)) LIKE '42501%');
  END LOOP;
  PERFORM pg_temp.chk('speaker refused', pg_temp.err(u, '(SELECT speaker FROM public.clarify_source_lines LIMIT 1)') LIKE '42501%');
  PERFORM pg_temp.chk('end_pos refused', pg_temp.err(u, '(SELECT end_pos FROM public.clarify_source_lines LIMIT 1)') LIKE '42501%'
     AND NOT has_column_privilege('authenticated', 'public.clarify_source_lines', 'end_pos', 'SELECT') AND NOT has_column_privilege('anon', 'public.clarify_source_lines', 'end_pos', 'SELECT'));
  -- no internal function can be called by a person; the six new public ones can, and not by anon
  SELECT count(*) INTO n FROM pg_proc f WHERE f.pronamespace = 'public'::regnamespace AND f.proname ~ '^_clarify_' AND (has_function_privilege('authenticated', f.oid, 'EXECUTE') OR has_function_privilege('anon', f.oid, 'EXECUTE'))
     AND f.proname IN ('_clarify_name_norm','_clarify_parse_speakers','_clarify_split_text','_clarify_has_label','_clarify_may_direct','_clarify_label_blocks','_clarify_source_make','_clarify_full_text',
       '_clarify_paste_source','_clarify_split_rows','_clarify_reply_held', '_clarify_reply_wait', '_clarify_turn_lines','_clarify_other_ticks','_clarify_may_repeat','_clarify_instruction','_clarify_reply_words','_clarify_reason_rows','_clarify_owner_line_ok','_clarify_can_read_point','_clarify_hashtags','_clarify_verified','_clarify_line_text','_clarify_partner_state',
       '_clarify_story_is_latest','_clarify_new_root','_clarify_existing_story','_clarify_guess_context','_clarify_guess_quotes','_clarify_guess_end','_clarify_guess_begin','_clarify_guess_complete','_clarify_drafts_guess','_clarify_story_draft_new','_clarify_apply_start','_clarify_story_plan','_clarify_offer_second','_clarify_link_story','_clarify_thread_mode','_clarify_message_limit',
       '_clarify_story_message','_clarify_draft_story_json','_clarify_cited_file_lines','_clarify_source_expire','_clarify_begin_file','_clarify_story_begin','_clarify_story_complete',
       '_clarify_begin','_clarify_begin_run','_clarify_complete_run','_clarify_begin_topic','_clarify_topics_store','_clarify_topics_add','_clarify_topic_rows','_clarify_erase_person');
  PERFORM pg_temp.chk('internal functions are not callable', n = 0, n::text);
  SELECT count(*) INTO n FROM pg_proc f WHERE f.pronamespace = 'public'::regnamespace AND f.proname IN ('clarify_start_story','clarify_start_file','clarify_tick_lines','clarify_story_edit','clarify_story_publish')
     AND has_function_privilege('authenticated', f.oid, 'EXECUTE') AND NOT has_function_privilege('anon', f.oid, 'EXECUTE');
  PERFORM pg_temp.chk('five public functions', n = 5, n::text);
  UPDATE public.clarify_drafts SET state = 'failed' WHERE id = d;

  -- ids at the start: someone else's private point, story and doc answer one refusal; CONTROL: the owner's own ones start
  p := pg_temp.point(o, 'private', 'P1632 other private');
  INSERT INTO public.stories (author_id, content, tags, system_tags, visibility) VALUES (o, 'other story', '{}', '{}', 'public') RETURNING id INTO s;
  INSERT INTO public.clarity_docs (owner_id, title, visibility) VALUES (o, 'other doc', 'public') RETURNING id INTO doc;
  PERFORM pg_temp.chk('other point', pg_temp.rpc(u, format('public.clarify_start_story(%L, %L)', 'for_point', p)) ->> 'code' = 'not_available');
  PERFORM pg_temp.chk('other story', pg_temp.rpc(u, format('public.clarify_start_story(%L, NULL, %L)', 'for_story', s)) ->> 'code' = 'not_available');
  PERFORM pg_temp.chk('other doc', pg_temp.rpc(u, format('public.clarify_start_story(%L, NULL, NULL, %L)', 'for_doc', doc)) ->> 'code' = 'not_available');
  PERFORM pg_temp.chk('missing point', pg_temp.rpc(u, format('public.clarify_start_story(%L, %L)', 'for_point', gen_random_uuid())) ->> 'code' = 'not_available');
  -- ids at Publish (a draft that came to hold them anyway): never linked, never written to their doc
  r := pg_temp.pub_story(pg_temp.story(p, NULL, 'private', true), 'private');
  PERFORM pg_temp.chk('publish on another person''s private point publishes nothing', r ->> 'code' = 'partner_gone' AND NOT EXISTS (SELECT 1 FROM public.story_points WHERE point_id = p), r::text);
  r := pg_temp.pub_story(pg_temp.story(NULL, doc, 'public', true), 'public');
  PERFORM pg_temp.chk('publish into another person''s doc is refused', NOT EXISTS (SELECT 1 FROM public.doc_stories WHERE doc_id = doc) AND r ->> 'code' = 'partner_gone', r::text);
  d := pg_temp.press('P1632 claim for other story', false);
  UPDATE public.clarify_drafts SET link_story_id = s WHERE id = d;
  r := pg_temp.pub_point(d, 'private');
  PERFORM pg_temp.chk('another person''s story is never linked', r ->> 'code' = 'partner_gone' AND NOT EXISTS (SELECT 1 FROM public.story_points WHERE story_id = s), r::text);
  -- another person's drafts
  d := pg_temp.story();
  FOREACH q IN ARRAY ARRAY['public.clarify_story_publish(%L)', 'public.clarify_story_edit(%L, ''x'')', 'public.clarify_tick_lines(%L, ''{}'')', 'public.clarify_draft_delete(%L)', 'public.clarify_set_visibility(%L, ''public'')'] LOOP
    PERFORM pg_temp.chk('second account: ' || q, pg_temp.err(o, format(q, d)) LIKE '42501%');
  END LOOP;
  r := pg_temp.rpc(o, format('public.get_clarify_thread(%L)', (pg_temp.d(d)).thread_root_id));
  PERFORM pg_temp.chk('thread read by another', r -> 'drafts' = '[]'::jsonb AND r -> 'mode' = 'null'::jsonb, r::text);
  r := pg_temp.rpc(u, format('public.get_clarify_thread(%L)', (pg_temp.d(d)).thread_root_id));
  PERFORM pg_temp.chk('CONTROL: the owner reads it', r -> 'drafts' -> 0 ->> 'story_text' = 'My story text.' AND (r ->> 'message_limit')::int = 10000 AND r ->> 'mode' = 'story', r::text);

  -- unverified
  UPDATE public.profiles SET is_verified = false WHERE id = u;
  PERFORM pg_temp.chk('unverified start', pg_temp.rpc(u, 'public.clarify_start_story(''story'')') ->> 'status' = 'unverified');
  PERFORM pg_temp.chk('unverified publish', pg_temp.pub_story(d, 'private') ->> 'code' = 'unverified');
  r := pg_temp.rpc(u, format('public.clarify_start(%L)', pg_temp.msg(u, 'P1632 unverified words')));
  r := pg_temp.begin_run((r ->> 'draft_id')::uuid);
  PERFORM pg_temp.chk('unverified press still makes points, is asked for no reasons', r ->> 'status' = 'run' AND NOT r ? 'want_reasons', r::text);
  UPDATE public.clarify_drafts SET state = 'failed' WHERE owner_id = u AND state = 'running';
  UPDATE public.profiles SET is_verified = true WHERE id = u;
  PERFORM pg_temp.chk('CONTROL: verified publishes', pg_temp.pub_story(d, 'private') ->> 'status' = 'published');
END $t$;
