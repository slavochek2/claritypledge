-- client-safe: one column with a default, two function bodies; no argument or grant changes. get_clarify_thread's answer gains one field per draft (press_chosen).
-- P1632 decision 34, round 2 (founder, 2026-12-08: drop "I found 1 point" for a point chosen from several).
-- Tapping the press's own point reveals it by clearing press_hidden, which erased the only sign that the owner chose it, so the
-- real-model run on TEST still showed "I found 1 point". press_chosen keeps that sign; the client says nothing of the count when it is set.
-- diffed against: 20261207120002_p1632_r20.sql (and the live TEST definitions, pg_get_functiondef, which match it). Only the lines marked "P1632 d34 r2" differ.
-- existing function redefined: clarify_topic_pick, get_clarify_thread
-- Tests: supabase/tests/p1632_choose_first.sql (C3, F2)

ALTER TABLE public.clarify_topic_sets ADD COLUMN IF NOT EXISTS press_chosen boolean NOT NULL DEFAULT false; -- P1632 d34 r2

CREATE OR REPLACE FUNCTION public.clarify_topic_pick(p_topic uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid  uuid := auth.uid();
  v_t    public.clarify_topics;
  v_s    public.clarify_topic_sets;
  v_st   text;
  v_id   uuid;
  v_conv uuid;
  v_root uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('p1631:clarify:' || v_uid::text, 0));
  -- P1733 r9: the rows the new draft will reference, before the sweep or the topic is locked (no lock on the read; owner checked below)
  SELECT s.mirror_conversation_id, s.thread_root_id INTO v_conv, v_root
    FROM public.clarify_topics t JOIN public.clarify_topic_sets s ON s.id = t.set_id WHERE t.id = p_topic AND s.owner_id = v_uid;
  IF v_conv IS NOT NULL THEN
    PERFORM public._clarify_hold_mirror(v_conv, v_root); -- P1733 r9
  END IF;
  PERFORM public._clarify_sweep(v_uid);
  SELECT t.* INTO v_t FROM public.clarify_topics t WHERE t.id = p_topic FOR UPDATE;
  IF FOUND THEN
    SELECT s.* INTO v_s FROM public.clarify_topic_sets s WHERE s.id = v_t.set_id;
  END IF;
  IF v_t.id IS NULL OR v_s.id IS NULL OR v_s.owner_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'clarify: topic not available' USING ERRCODE = '42501';
  END IF;
  IF v_t.draft_id IS NOT NULL AND v_s.press_hidden AND v_t.draft_id = v_s.press_draft_id
     AND NOT public._clarify_is_latest((SELECT d FROM public.clarify_drafts d WHERE d.id = v_t.draft_id)) THEN -- P1632 d34 r1 (Opus #1)
    v_t.draft_id := NULL; -- P1632 d34 r1: a later card replaced the waiting press draft, so showing it would show an earlier version: this point is drafted afresh below
  END IF; -- P1632 d34 r1
  IF v_t.draft_id IS NOT NULL THEN
    IF v_s.press_hidden AND v_t.draft_id = v_s.press_draft_id THEN -- P1632 decision 34: the owner chose the press's own point: it shows now, with no model call
      UPDATE public.clarify_topic_sets ts SET press_hidden = false, press_chosen = true WHERE ts.id = v_s.id; -- P1632 d34 r2: the owner chose it, remembered after it shows
    END IF;
    SELECT d.state INTO v_st FROM public.clarify_drafts d WHERE d.id = v_t.draft_id;
    RETURN jsonb_build_object('status', 'open', 'draft_id', v_t.draft_id, 'state', v_st);
  END IF;
  IF EXISTS (SELECT 1 FROM public.clarify_drafts d WHERE d.owner_id = v_uid AND d.state IN ('queued', 'running')) THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;
  BEGIN
    INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, topic_pick, source_file_id) -- P1733 r4; P1632
    VALUES (v_uid, v_s.mirror_conversation_id, v_s.thread_root_id, v_s.source_conversation_id, v_s.source_message_id, true, v_s.source_id) -- P1733 r4; P1632: the file or pasted conversation it reads
    RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('status', 'busy');
  END;
  UPDATE public.clarify_topics t SET draft_id = v_id WHERE t.id = v_t.id;
  RETURN jsonb_build_object('status', 'started', 'draft_id', v_id);
END;
$function$;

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
        'ever_published', (d.first_published_at IS NOT NULL OR EXISTS (SELECT 1 FROM public.point_chat_shares s2 WHERE s2.point_id = d.point_id)), -- P1722: a card of a draft that was ever posted can no longer change visibility
        'press_hidden', EXISTS (SELECT 1 FROM public.clarify_topic_sets ts WHERE ts.press_draft_id = d.id AND ts.press_hidden), -- P1632 d34 r1 (Opus #2): in the same read as the draft
        'press_chosen', EXISTS (SELECT 1 FROM public.clarify_topic_sets ts WHERE ts.press_draft_id = d.id AND ts.press_chosen), -- P1632 d34 r2: picked from several, then shown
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
