-- client-safe: one function body; no column, argument or grant changes. get_clarify_thread's answer gains one field per draft (story_cards).
-- P1857 round 7, D98: after a story is published in a call, "Open meeting chat" opens Meeting chat on the story's own card. Where that card is
-- (and whether there is one) is decided by clarify_story_publish (the thread's bound card, else the point's newest share; a refused post leaves
-- none), so the client cannot work it out: it reads the story's card messages here, as a point draft reads its cards in 'published'. Review
-- rounds 2 to 6 of round 7 found every client-side way (a read for the card's message, a search of the loaded chat) racing the press or
-- naming the wrong card.
-- The owner's own messages only (author_id = auth.uid(): the card is posted by its author), so the subquery uses chat_messages_author.
-- diffed against: 20261208013000_p1632_topic_pick_in_thread.sql (and the live TEST definition, pg_get_functiondef, which matches it).
-- Only the lines marked "P1857 r7 D98" differ.
-- existing function redefined: get_clarify_thread
-- Tests: src/tests/p1857-round7-story-card.test.tsx (the client read), e2e/p1857-round7.spec.ts (D98 step, against TEST); supabase/tests/p1632_choose_first.sql (F3) still covers the rest of the answer.

CREATE OR REPLACE FUNCTION public.get_clarify_thread(p_thread_root uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'thread_root_id', p_thread_root,
    'drafts', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', d.id,
        'state', CASE WHEN (d.state = 'running' AND d.started_at < now() - interval '5 minutes')
                        OR (d.state = 'queued' AND d.updated_at < now() - interval '5 minutes') THEN 'failed' ELSE d.state END,
        'error_code', CASE WHEN (d.state = 'running' AND d.started_at < now() - interval '5 minutes')
                        OR (d.state = 'queued' AND d.updated_at < now() - interval '5 minutes') THEN 'abandoned' ELSE d.error_code END,
        'instruction', d.instruction,
        'created_at', d.created_at,
        'refine_target_id', d.refine_target_id, -- P1631 r5: the card this card replaced, when it did
        'run_kind', d.run_kind, 'guess_for', d.guess_for, 'guess_place', d.guess_place, 'guess_picked', d.guess_picked, 'guess_state', d.guess_state, -- P1632 r15
        'guesses', CASE WHEN d.state = 'guesses' THEN d.guesses END, -- P1632 r15
        'source_kind', (SELECT c.kind FROM public.chat_conversations c WHERE c.id = d.source_conversation_id), -- P1631 publish: a Mirror-sourced card has no chat to publish into
        'published', COALESCE((SELECT jsonb_agg(jsonb_build_object('conversation_id', s.conversation_id, 'message_id', s.message_id) ORDER BY s.created_at) -- P1631 publish
                                 FROM public.point_chat_shares s JOIN public.chat_messages m ON m.id = s.message_id -- P1631 publish
                                WHERE s.point_id = p.id AND m.deleted_at IS NULL AND m.attachment_kind = 'point' AND m.attachment_id = s.point_id), '[]'::jsonb), -- P1631 publish
        'visibility', d.visibility, -- P1722: the owner's choice for this card, private until they switch it
        'story_cards', COALESCE((SELECT jsonb_agg(jsonb_build_object('conversation_id', m.conversation_id, 'message_id', m.id) ORDER BY m.created_at) -- P1857 r7 D98
                                   FROM public.chat_messages m -- P1857 r7 D98: the owner's own story card messages (chat_messages_author index)
                                  WHERE d.published_story_id IS NOT NULL AND m.author_id = v_uid AND m.deleted_at IS NULL -- P1857 r7 D98
                                    AND m.attachment_kind = 'story' AND m.attachment_id = d.published_story_id), '[]'::jsonb), -- P1857 r7 D98
        'ever_published', (d.first_published_at IS NOT NULL OR EXISTS (SELECT 1 FROM public.point_chat_shares s2 WHERE s2.point_id = d.point_id)), -- P1722: a card of a draft that was ever posted can no longer change visibility
        'press_hidden', EXISTS (SELECT 1 FROM public.clarify_topic_sets ts WHERE ts.press_draft_id = d.id AND ts.press_hidden), -- P1632 d34 r1 (Opus #2): in the same read as the draft
        'press_chosen', EXISTS (SELECT 1 FROM public.clarify_topic_sets ts WHERE ts.press_draft_id = d.id AND ts.press_chosen), -- P1632 d34 r2: picked from several, then shown
        'topic_pick', d.topic_pick, -- P1632 d34 r3: drafted from a tapped topic, so chosen from a list (review r32: the choice is the draft's own, not the thread's)
        'is_latest', public._clarify_is_latest(d), -- P1722 S5: the card Publish and the visibility switch belong to, the same test set_visibility and publish refuse earlier_version by
        'public_warning', d.public_warning_needed, -- P1722: server-derived; false only for a draft read from the owner's own typed words in the owner's Mirror
        'point', CASE WHEN p.id IS NOT NULL THEN jsonb_build_object(
                   'id', p.id, 'statement', p.statement, 'tags', to_jsonb(COALESCE(p.tags, '{}'::text[])), 'point_visibility', p.visibility::text,
                   'owner_position', (SELECT pp.position::text FROM public.point_positions pp WHERE pp.point_id = p.id AND pp.user_id = v_uid)) END,
        'suggestions', d.suggestions,
        'cited', CASE WHEN d.cited IS NULL THEN NULL ELSE jsonb_build_object(
          'a', public._clarify_cited_rows(d.cited -> 'a', v_uid) || public._clarify_cited_recording_rows(d.cited -> 'a', v_uid) || public._clarify_cited_file_lines(d.cited -> 'a', v_uid), -- P1631 recording; P1632
          'b', public._clarify_cited_rows(d.cited -> 'b', v_uid) || public._clarify_cited_recording_rows(d.cited -> 'b', v_uid) || public._clarify_cited_file_lines(d.cited -> 'b', v_uid)) END -- P1631 recording; P1632
      ) || public._clarify_draft_story_json(d, v_uid) -- P1632: the story fields
       ORDER BY d.created_at, d.id)
      FROM public.clarify_drafts d
      LEFT JOIN public.points p ON p.id = d.point_id AND p.first_validator_id = v_uid
     WHERE d.thread_root_id = p_thread_root AND d.owner_id = v_uid AND NOT d.waiting), '[]'::jsonb), -- P1632: a point saved for later is not shown yet
    'mode', CASE WHEN EXISTS (SELECT 1 FROM public.clarify_threads t WHERE t.root_id = p_thread_root AND t.owner_id = v_uid) THEN public._clarify_thread_mode(p_thread_root, v_uid) END, -- P1632
    'message_limit', CASE WHEN EXISTS (SELECT 1 FROM public.clarify_threads t WHERE t.root_id = p_thread_root AND t.owner_id = v_uid) THEN public._clarify_message_limit(p_thread_root, v_uid) END, -- P1632
    'start', (SELECT jsonb_build_object('kind', s.start_kind, 'point_id', s.partner_point_id, 'story_id', s.partner_story_id, 'doc_id', s.doc_id, -- P1632 ts: null when no story button started it
                                        'existing_story_id', public._clarify_existing_story(p_thread_root, v_uid)) -- P1632 ts
                FROM public.clarify_thread_starts s WHERE s.root_id = p_thread_root AND s.owner_id = v_uid)); -- P1632 ts
END;
$function$;
