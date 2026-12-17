-- client-safe: same name, arguments, answer and grants; no table or column changes.
-- diffed against: 20261204130001_p1632_merge_p1775_round_2.sql (clarify_another)
-- existing function redefined: clarify_another
-- Migration: P1871. A point drafted from a tapped Mirror suggestion (clarify_another with an instruction, after a press the Mirror refused) never got
--   the story offer a direct press gets, because clarify_another never set story_plan. A tapped suggestion now takes the story plan the thread's newest press, when refused,
--   already made (story_plan, plan_lines, reason_line_ids, and the press as plan_group so one offer covers every card from it; that press was planned only for a verified owner), unless after that press the thread
--   published a point (even one since deleted), has a story or made an offer. "Another point" without an instruction is unchanged. One added statement, marked P1871.
-- Spec: features/p1871_tapped_suggestion_point_gets_no_story_offer.md

CREATE OR REPLACE FUNCTION public.clarify_another(p_thread_root uuid, p_instruction text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid   uuid := auth.uid();
  v_last  public.clarify_drafts;
  v_instr text := NULLIF(btrim(COALESCE(p_instruction, '')), '');
  v_id    uuid;
  v_remote uuid; -- P1775
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  IF v_instr IS NOT NULL AND char_length(v_instr) > 500 THEN
    RAISE EXCEPTION 'clarify: instruction too long' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('p1631:clarify:' || v_uid::text, 0));
  PERFORM public._clarify_sweep(v_uid);
  IF NOT EXISTS (SELECT 1 FROM public.clarify_threads t WHERE t.root_id = p_thread_root AND t.owner_id = v_uid) THEN -- P1631 r4: the thread's owner only, checked up front as clarify_message does
    RAISE EXCEPTION 'clarify: thread not available' USING ERRCODE = '42501'; -- P1631 r4
  END IF; -- P1631 r4
  v_remote := public._clarify_newpoint_source(p_thread_root, v_uid); -- P1775
  IF v_remote IS NOT NULL AND public._chat_access_since(v_remote, v_uid) IS NULL THEN -- P1775: removed from the chat since the press
    RAISE EXCEPTION 'chat: not available' USING ERRCODE = '42501';
  END IF;
  IF v_remote IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.chat_messages lr WHERE lr.id = p_thread_root AND lr.deleted_at IS NULL) THEN -- P1775 r2: the owner deleted the thread
    RAISE EXCEPTION 'clarify: thread not available' USING ERRCODE = '42501';
  END IF;
  SELECT d.* INTO v_last FROM public.clarify_drafts d
   WHERE d.thread_root_id = p_thread_root AND d.owner_id = v_uid AND NOT d.waiting -- P1632
   ORDER BY d.created_at DESC, d.id DESC LIMIT 1;
  IF NOT FOUND THEN -- P1631 r4: every draft of the thread was deleted; start again from the thread root, which still carries the copy of the pressed message
    SELECT r.conversation_id, r.id, r.forwarded_from_message_id, (SELECT m.conversation_id FROM public.chat_messages m WHERE m.id = r.forwarded_from_message_id) -- P1631 r4
      INTO v_last.mirror_conversation_id, v_last.thread_root_id, v_last.source_message_id, v_last.source_conversation_id -- P1631 r4
      FROM public.chat_messages r WHERE r.id = p_thread_root AND r.deleted_at IS NULL; -- P1631 r4
    IF v_last.source_message_id IS NULL AND v_last.mirror_conversation_id IS NOT NULL -- P1722: a Mirror New point made from nothing copies no message; the owner's newest live reply in the thread is the source
       AND EXISTS (SELECT 1 FROM public.clarify_threads t JOIN public.chat_conversations c ON c.id = v_last.mirror_conversation_id AND c.kind = 'mirror' AND c.owner_id = v_uid -- P1722
                    WHERE t.root_id = p_thread_root AND t.owner_id = v_uid AND t.scope = 'chat') THEN -- P1722
      v_last.source_conversation_id := COALESCE(v_remote, v_last.mirror_conversation_id); -- P1722; P1775: the recorded chat, outside the Mirror
      SELECT m.id INTO v_last.source_message_id FROM public.chat_messages m -- P1722
       WHERE m.thread_root_id = p_thread_root AND m.author_id = v_uid AND m.kind = 'message' AND m.deleted_at IS NULL AND NULLIF(btrim(m.body), '') IS NOT NULL -- P1722
       ORDER BY m.created_at DESC, m.id DESC LIMIT 1; -- P1722
      IF v_last.source_message_id IS NULL AND EXISTS (SELECT 1 FROM public.clarify_sources s WHERE s.thread_root_id = p_thread_root AND s.owner_id = v_uid AND s.kind = 'file' AND s.expires_at > now()) THEN -- P1632 r1
        v_last.source_message_id := p_thread_root; -- P1632 r1: a file's thread starts from its root, as clarify_start_file does
      END IF; -- P1632 r1
    END IF; -- P1722
    IF v_last.source_message_id IS NULL OR v_last.source_conversation_id IS NULL THEN -- P1631 r4
      RAISE EXCEPTION 'clarify: thread not available' USING ERRCODE = '42501'; -- P1631 r4
    END IF; -- P1631 r4
  END IF; -- P1631 r4
  IF EXISTS (SELECT 1 FROM public.clarify_drafts d WHERE d.owner_id = v_uid AND d.state IN ('queued', 'running')) THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;
  BEGIN
    INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, instruction)
    VALUES (v_uid, v_last.mirror_conversation_id, v_last.thread_root_id, v_last.source_conversation_id, v_last.source_message_id, v_instr)
    RETURNING id INTO v_id;
    PERFORM public._clarify_apply_start(v_id); -- P1632: a thread started from the owner's story keeps its partner
    UPDATE public.clarify_drafts d SET story_plan = r.story_plan, plan_lines = r.plan_lines, reason_line_ids = r.reason_line_ids, plan_group = r.id -- P1871: a tapped suggestion takes the story plan its refused press already made; every card from one press is one chain, offered once
      FROM (SELECT o.id, o.state, o.created_at, o.story_plan, o.plan_lines, o.reason_line_ids FROM public.clarify_drafts o -- P1871: the thread's newest press (a call thread holds several)
             WHERE o.thread_root_id = p_thread_root AND o.owner_id = v_uid AND o.id <> v_id AND o.is_press -- P1871
             ORDER BY o.created_at DESC, o.id DESC LIMIT 1) r -- P1871
     WHERE d.id = v_id AND v_instr IS NOT NULL AND d.link_story_id IS NULL -- P1871: only a tapped suggestion; "Another point" is unchanged
       AND r.state = 'refused' AND r.story_plan <> 'none' -- P1871: that press was refused and planned (planned only for a verified owner)
       AND NOT EXISTS (SELECT 1 FROM public.clarify_drafts o WHERE o.thread_root_id = p_thread_root AND o.owner_id = v_uid AND o.id <> v_id -- P1871: never a second offer for this press:
                        AND (o.created_at, o.id) > (r.created_at, r.id) -- P1871: counting only what came after it (earlier presses of the call had their own)
                        AND ((o.kind = 'point' AND o.first_published_at IS NOT NULL) OR o.kind = 'story' OR o.offer_state <> 'none')); -- P1871: a published point (even if since deleted), a story or an offer ends it; an unpublished one does not, as with a direct press
    UPDATE public.clarify_drafts d SET source_file_id = (SELECT s.id FROM public.clarify_sources s WHERE s.thread_root_id = p_thread_root AND s.owner_id = v_uid AND s.kind = 'file' AND s.expires_at > now() LIMIT 1) -- P1632: the same file
     WHERE d.id = v_id; -- P1632
    UPDATE public.clarify_drafts d SET created_at = clock_timestamp() WHERE d.id = v_id; -- P1631 r4: stamped as clarify_message stamps its run
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('status', 'busy');
  END;
  RETURN jsonb_build_object('status', 'started', 'draft_id', v_id, 'thread_root_id', v_last.thread_root_id, 'mirror_conversation_id', v_last.mirror_conversation_id);
END;
$function$
;
