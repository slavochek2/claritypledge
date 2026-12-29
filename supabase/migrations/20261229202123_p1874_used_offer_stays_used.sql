-- client-safe: same names, arguments, answers and grants; no table or column changes.
-- diffed against: 20261229195552_p1874_typed_reply_story_offer.sql (clarify_message), 20261217094709_p1871_suggestion_point_story_offer.sql (clarify_another)
-- existing functions redefined: clarify_message, clarify_another
-- Migration: P1874 review round 1. A press whose own offer was already used gives its story plan to nobody. The story such a press made can be deleted, and the
--   check on later rows alone then forgot the offer: the next typed reply or tapped suggestion was offered the same story again, with a second model run.
--   One added condition in each function, marked P1874 r1.
-- Spec: features/p1874_typed_reply_after_refused_press_gets_no_story_offer.md

CREATE OR REPLACE FUNCTION public.clarify_message(p_thread_root uuid, p_text text, p_target uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid   uuid := auth.uid();
  v_last  public.clarify_drafts;
  v_text  text := NULLIF(btrim(COALESCE(p_text, '')), '');
  v_msg   public.chat_messages;
  v_id    uuid;
  v_noanchor boolean := false; -- P1722: a Mirror New point made from nothing: its root copies no message, so the owner's own reply is the source
  v_mode  text; -- P1632
  v_prev  public.clarify_drafts; -- P1632: the card this message changes
  v_first boolean; -- P1632 r1: the thread has no draft yet
  v_remote uuid; -- P1775: the recorded chat of an anchor-less New point made outside the Mirror
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  IF v_text IS NULL OR char_length(v_text) > 10000 THEN -- P1632: the thread's own limit is checked below, once the thread is known to be the caller's
    RAISE EXCEPTION 'clarify: bad message' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('p1631:clarify:' || v_uid::text, 0));
  PERFORM public._clarify_sweep(v_uid);
  IF NOT EXISTS (SELECT 1 FROM public.clarify_threads t WHERE t.root_id = p_thread_root AND t.owner_id = v_uid) THEN
    RAISE EXCEPTION 'clarify: thread not available' USING ERRCODE = '42501';
  END IF;
  IF p_target IS NOT NULL AND NOT EXISTS ( -- P1631 r5: the card a Mention in chat names: the caller's own, in this thread, made
    SELECT 1 FROM public.clarify_drafts d WHERE d.id = p_target AND d.owner_id = v_uid AND d.thread_root_id = p_thread_root AND d.state = 'done' AND d.point_id IS NOT NULL) THEN -- P1631 r5
    RAISE EXCEPTION 'clarify: draft not available' USING ERRCODE = '42501'; -- P1631 r5
  END IF; -- P1631 r5
  v_mode := CASE WHEN p_target IS NOT NULL THEN 'point' ELSE public._clarify_thread_mode(p_thread_root, v_uid) END; -- P1632: a message aimed at a point card changes that card
  IF char_length(v_text) > (CASE WHEN v_mode = 'point' THEN 500 ELSE 10000 END) THEN -- P1632
    RAISE EXCEPTION 'clarify: bad message' USING ERRCODE = '22023'; -- P1632
  END IF; -- P1632
  IF v_mode <> 'point' THEN -- P1632
    RETURN public._clarify_story_message(v_uid, p_thread_root, v_text, v_mode); -- P1632
  END IF; -- P1632
  -- P1722: a Mirror New point made from nothing: a 'chat'-scope thread whose root is a Clarify row in the owner's Mirror that copies no message
  SELECT true INTO v_noanchor FROM public.chat_messages r JOIN public.clarify_threads t ON t.root_id = r.id AND t.owner_id = v_uid AND t.scope = 'chat'
    JOIN public.chat_conversations c ON c.id = r.conversation_id AND c.kind = 'mirror' AND c.owner_id = v_uid
   WHERE r.id = p_thread_root AND r.deleted_at IS NULL AND r.kind = 'clarify' AND r.forwarded_from_message_id IS NULL;
  v_noanchor := COALESCE(v_noanchor, false);
  v_remote := public._clarify_newpoint_source(p_thread_root, v_uid); -- P1775
  IF v_remote IS NOT NULL AND public._chat_access_since(v_remote, v_uid) IS NULL THEN -- P1775: a person removed from the chat since the press is refused, nothing sent
    RAISE EXCEPTION 'chat: not available' USING ERRCODE = '42501';
  END IF;
  IF v_remote IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.chat_messages lr WHERE lr.id = p_thread_root AND lr.deleted_at IS NULL) THEN -- P1775 r2: the owner deleted the thread
    RAISE EXCEPTION 'clarify: thread not available' USING ERRCODE = '42501';
  END IF;
  SELECT d.* INTO v_last FROM public.clarify_drafts d
   WHERE d.thread_root_id = p_thread_root AND d.owner_id = v_uid AND NOT d.waiting -- P1632
   ORDER BY d.created_at DESC, d.id DESC LIMIT 1;
  v_first := NOT FOUND; -- P1632 r1
  IF NOT FOUND THEN -- P1631 r4: every draft of the thread was deleted; start again from the thread root, which still carries the copy of the pressed message
    IF NOT EXISTS (SELECT 1 FROM public.clarify_threads t WHERE t.root_id = p_thread_root AND t.owner_id = v_uid) THEN -- P1631 r4
      RAISE EXCEPTION 'clarify: thread not available' USING ERRCODE = '42501'; -- P1631 r4
    END IF; -- P1631 r4
    SELECT r.conversation_id, r.id, r.forwarded_from_message_id, (SELECT m.conversation_id FROM public.chat_messages m WHERE m.id = r.forwarded_from_message_id) -- P1631 r4
      INTO v_last.mirror_conversation_id, v_last.thread_root_id, v_last.source_message_id, v_last.source_conversation_id -- P1631 r4
      FROM public.chat_messages r WHERE r.id = p_thread_root AND r.deleted_at IS NULL; -- P1631 r4
    IF v_noanchor THEN -- P1722: the source is the reply sent below, and the Mirror is its conversation
      v_last.source_conversation_id := COALESCE(v_remote, v_last.mirror_conversation_id); -- P1775: the recorded chat, outside the Mirror
    ELSIF v_last.source_message_id IS NULL OR v_last.source_conversation_id IS NULL THEN -- P1631 r4
      RAISE EXCEPTION 'clarify: thread not available' USING ERRCODE = '42501'; -- P1631 r4
    END IF; -- P1631 r4
  END IF; -- P1631 r4
  IF v_noanchor AND v_last.mirror_conversation_id IS NULL THEN -- P1722: the root is gone
    RAISE EXCEPTION 'clarify: thread not available' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.clarify_drafts d WHERE d.owner_id = v_uid AND d.state IN ('queued', 'running')) THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;
  v_msg := public.send_chat_message(v_last.mirror_conversation_id, v_text, NULL, p_thread_root);
  INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, instruction, refine_target_id) -- P1631 r5
  VALUES (v_uid, v_last.mirror_conversation_id, v_last.thread_root_id, v_last.source_conversation_id, CASE WHEN v_noanchor THEN v_msg.id ELSE v_last.source_message_id END, v_text, p_target) -- P1631 r5; P1722: a root with no copied message reads from the reply just sent
  RETURNING id INTO v_id; -- a unique_violation (a race past the lock) rolls the whole call back, the message with it
  -- P1632: a file thread keeps reading its file; a changed card keeps its story link, its locked visibility and the plan for the other half (offered once for the whole chain)
  SELECT d.* INTO v_prev FROM public.clarify_drafts d -- P1632
   WHERE d.thread_root_id = p_thread_root AND d.owner_id = v_uid AND d.kind = 'point' AND d.state = 'done' AND d.point_id IS NOT NULL AND NOT d.waiting AND (p_target IS NULL OR d.id = p_target) -- P1632
   ORDER BY d.created_at DESC, d.id DESC LIMIT 1; -- P1632
  IF FOUND AND v_prev.first_published_at IS NOT NULL THEN -- P1632 r1: after a published card a new message makes a new point: private, unlinked, with a plan and an offer of its own (this run names no reason, so Publish asks for it)
    UPDATE public.clarify_drafts d SET story_plan = CASE WHEN public._clarify_verified(v_uid) THEN 'ask' ELSE 'none' END, source_file_id = v_prev.source_file_id WHERE d.id = v_id; -- P1632 r1
  ELSIF FOUND THEN -- P1632
    UPDATE public.clarify_drafts d SET story_plan = v_prev.story_plan, reason_line_ids = v_prev.reason_line_ids, plan_lines = v_prev.plan_lines, offer_state = v_prev.offer_state, -- P1632
           plan_group = COALESCE(v_prev.plan_group, v_prev.id), source_file_id = v_prev.source_file_id, -- P1632
           link_story_id = v_prev.link_story_id, visibility_locked = v_prev.visibility_locked, -- P1632
           visibility = CASE WHEN v_prev.visibility_locked THEN v_prev.visibility ELSE d.visibility END -- P1632
     WHERE d.id = v_id; -- P1632
  ELSE -- P1632
    PERFORM public._clarify_apply_start(v_id); -- P1632
    UPDATE public.clarify_drafts d SET story_plan = 'ask' WHERE d.id = v_id AND v_first AND d.link_story_id IS NULL AND public._clarify_verified(v_uid); -- P1632 r1: "New point": its story is offered after Publish (spec section 2). This run names no reason, so Publish asks for it
    UPDATE public.clarify_drafts d SET story_plan = r.story_plan, plan_lines = r.plan_lines, reason_line_ids = r.reason_line_ids, plan_group = r.id -- P1874: a typed reply takes the story plan its refused press already made, as a tapped suggestion does (P1871, clarify_another); every card from one press shares one offer
      FROM (SELECT o.id, o.state, o.created_at, o.story_plan, o.plan_lines, o.reason_line_ids, o.offer_state FROM public.clarify_drafts o -- P1874: the thread's newest press (a call thread holds several)
             WHERE o.thread_root_id = p_thread_root AND o.owner_id = v_uid AND o.id <> v_id AND o.is_press -- P1874
             ORDER BY o.created_at DESC, o.id DESC LIMIT 1) r -- P1874
     WHERE d.id = v_id AND d.link_story_id IS NULL -- P1874
       AND r.offer_state = 'none' -- P1874 r1: the press's own offer is still open; its story may since be deleted
       AND r.state = 'refused' AND r.story_plan <> 'none' -- P1874: that press was refused and planned (planned only for a verified owner)
       AND NOT EXISTS (SELECT 1 FROM public.clarify_drafts o WHERE o.thread_root_id = p_thread_root AND o.owner_id = v_uid AND o.id <> v_id -- P1874: never a second offer for this press
                        AND (o.created_at, o.id) > (r.created_at, r.id) -- P1874
                        AND ((o.kind = 'point' AND o.first_published_at IS NOT NULL) OR o.kind = 'story' OR o.offer_state <> 'none')); -- P1874: a published point (even if since deleted), a story or an offer ends it; an unpublished one does not
  END IF; -- P1632
  UPDATE public.clarify_drafts d SET source_file_id = (SELECT s.id FROM public.clarify_sources s WHERE s.thread_root_id = p_thread_root AND s.owner_id = v_uid AND s.kind = 'file' AND s.expires_at > now() LIMIT 1) -- P1632
   WHERE d.id = v_id AND d.source_file_id IS NULL; -- P1632
  UPDATE public.clarify_drafts d SET created_at = clock_timestamp() WHERE d.id = v_id; -- P1631 r4: send_chat_message stamps the message with clock_timestamp(); the run must not be older than its own message
  RETURN jsonb_build_object('status', 'started', 'draft_id', v_id, 'message_id', v_msg.id, 'thread_root_id', v_last.thread_root_id, 'mirror_conversation_id', v_last.mirror_conversation_id);
END;
$function$
;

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
      FROM (SELECT o.id, o.state, o.created_at, o.story_plan, o.plan_lines, o.reason_line_ids, o.offer_state FROM public.clarify_drafts o -- P1871: the thread's newest press (a call thread holds several)
             WHERE o.thread_root_id = p_thread_root AND o.owner_id = v_uid AND o.id <> v_id AND o.is_press -- P1871
             ORDER BY o.created_at DESC, o.id DESC LIMIT 1) r -- P1871
     WHERE d.id = v_id AND v_instr IS NOT NULL AND d.link_story_id IS NULL -- P1871: only a tapped suggestion; "Another point" is unchanged
       AND r.offer_state = 'none' -- P1874 r1: the press's own offer is still open; its story may since be deleted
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
