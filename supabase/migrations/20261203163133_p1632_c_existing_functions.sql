-- client-safe: every function keeps its name, arguments and existing return fields; the changes only add fields and new refusals for rows today's client never makes (story drafts).
-- existing function redefined: _clarify_draft_mark_press, clarify_message, clarify_another, clarify_draft_delete, clarify_set_visibility, _clarify_begin, _clarify_begin_run, _clarify_begin_topic,
--   _clarify_complete_run, _clarify_topics_store, _clarify_topics_add, _clarify_topic_rows, get_clarify_topics, clarify_topic_pick, clarify_publish, get_clarify_thread,
--   _canvas_draft_material_expire, _clarify_erase_person
-- diffed against: 20261030080000_p1536_v6_engine.sql, 20261125104835_p1722_solo_clarify_in_the_mirror.sql, 20261125144241_p1722_fix_round_1.sql, 20261125151709_p1722_fix_round_3.sql, 20261125153115_p1722_fix_round_4.sql, 20261125154131_p1722_fix_round_5.sql, 20261125155646_p1722_fix_round_6.sql, 20261127052608_p1733_clarify_topics.sql, 20261127055044_p1733_fix_round_3.sql, 20261127060504_p1733_fix_round_4.sql, 20261127061843_p1733_fix_round_5.sql, 20261127075110_p1733_fix_round_9.sql, 20261127090024_p1733_fix_round_13.sql, 20261127092014_p1733_fix_round_14.sql
-- Migration: P1632 step C, the existing Clarify functions with the story half. Each body is the newest one, copied; a changed line carries "P1632".
-- Spec: features/p1632_mirror_drafts_linked_owner_stories.md

-- ==== _clarify_draft_mark_press from 20261127060504_p1733_fix_round_4.sql  (2 defs)
CREATE OR REPLACE FUNCTION public._clarify_draft_mark_press()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  -- at insert a follow-up draft (Another point, a typed message, a topic pick) carries no rec_* yet; only a recording press does
  NEW.is_press := NEW.instruction IS NULL AND NEW.kind <> 'story' AND NEW.state <> 'ask' -- P1632: a story draft or a question is never a press
    AND NOT NEW.topic_pick -- P1733 r4: a topic pick is never a press, even when no other draft is left
    AND (NEW.rec_kind IS NOT NULL
         OR NOT EXISTS (SELECT 1 FROM public.clarify_drafts e WHERE e.thread_root_id = NEW.thread_root_id));
  RETURN NEW;
END;
$function$;
-- ==== clarify_message from 20261125104835_p1722_solo_clarify_in_the_mirror.sql  (4 defs)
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
  SELECT d.* INTO v_last FROM public.clarify_drafts d
   WHERE d.thread_root_id = p_thread_root AND d.owner_id = v_uid AND NOT d.waiting -- P1632
   ORDER BY d.created_at DESC, d.id DESC LIMIT 1;
  IF NOT FOUND THEN -- P1631 r4: every draft of the thread was deleted; start again from the thread root, which still carries the copy of the pressed message
    IF NOT EXISTS (SELECT 1 FROM public.clarify_threads t WHERE t.root_id = p_thread_root AND t.owner_id = v_uid) THEN -- P1631 r4
      RAISE EXCEPTION 'clarify: thread not available' USING ERRCODE = '42501'; -- P1631 r4
    END IF; -- P1631 r4
    SELECT r.conversation_id, r.id, r.forwarded_from_message_id, (SELECT m.conversation_id FROM public.chat_messages m WHERE m.id = r.forwarded_from_message_id) -- P1631 r4
      INTO v_last.mirror_conversation_id, v_last.thread_root_id, v_last.source_message_id, v_last.source_conversation_id -- P1631 r4
      FROM public.chat_messages r WHERE r.id = p_thread_root AND r.deleted_at IS NULL; -- P1631 r4
    IF v_noanchor THEN -- P1722: the source is the reply sent below, and the Mirror is its conversation
      v_last.source_conversation_id := v_last.mirror_conversation_id;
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
  IF FOUND THEN -- P1632
    UPDATE public.clarify_drafts d SET story_plan = v_prev.story_plan, reason_line_ids = v_prev.reason_line_ids, plan_lines = v_prev.plan_lines, offer_state = v_prev.offer_state, -- P1632
           plan_group = COALESCE(v_prev.plan_group, v_prev.id), source_file_id = v_prev.source_file_id, -- P1632
           link_story_id = v_prev.link_story_id, visibility_locked = v_prev.visibility_locked, -- P1632
           visibility = CASE WHEN v_prev.visibility_locked THEN v_prev.visibility ELSE d.visibility END -- P1632
     WHERE d.id = v_id; -- P1632
  ELSE -- P1632
    PERFORM public._clarify_apply_start(v_id); -- P1632
  END IF; -- P1632
  UPDATE public.clarify_drafts d SET source_file_id = (SELECT s.id FROM public.clarify_sources s WHERE s.thread_root_id = p_thread_root AND s.owner_id = v_uid AND s.kind = 'file' AND s.expires_at > now() LIMIT 1) -- P1632
   WHERE d.id = v_id AND d.source_file_id IS NULL; -- P1632
  UPDATE public.clarify_drafts d SET created_at = clock_timestamp() WHERE d.id = v_id; -- P1631 r4: send_chat_message stamps the message with clock_timestamp(); the run must not be older than its own message
  RETURN jsonb_build_object('status', 'started', 'draft_id', v_id, 'message_id', v_msg.id, 'thread_root_id', v_last.thread_root_id, 'mirror_conversation_id', v_last.mirror_conversation_id);
END;
$function$
 ;
-- ==== clarify_another from 20261125104835_p1722_solo_clarify_in_the_mirror.sql  (3 defs)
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
      v_last.source_conversation_id := v_last.mirror_conversation_id; -- P1722
      SELECT m.id INTO v_last.source_message_id FROM public.chat_messages m -- P1722
       WHERE m.thread_root_id = p_thread_root AND m.author_id = v_uid AND m.kind = 'message' AND m.deleted_at IS NULL AND NULLIF(btrim(m.body), '') IS NOT NULL -- P1722
       ORDER BY m.created_at DESC, m.id DESC LIMIT 1; -- P1722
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
-- ==== clarify_draft_delete from 20261125144241_p1722_fix_round_1.sql  (3 defs)
CREATE OR REPLACE FUNCTION public.clarify_draft_delete(p_draft uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_d   public.clarify_drafts;
  v_off jsonb; -- P1632
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('p1631:clarify:' || v_uid::text, 0)); -- P1632: a delete now makes the other half
  PERFORM public._clarify_sweep(v_uid);
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft AND d.owner_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'clarify: draft not available' USING ERRCODE = '42501';
  END IF;
  IF v_d.state IN ('queued', 'running') THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'busy');
  END IF;
  IF v_d.point_id IS NOT NULL AND public._point_has_live_share(v_d.point_id) THEN -- P1631 publish
    RETURN jsonb_build_object('status', 'refused', 'code', 'published'); -- P1631 publish
  END IF; -- P1631 publish
  IF v_d.point_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.points p WHERE p.id = v_d.point_id AND p.visibility = 'public'::public.content_visibility) THEN -- P1722 S6: a public Clarify point keeps its draft while its owner exists
    RETURN jsonb_build_object('status', 'refused', 'code', 'published'); -- P1722 S6
  END IF; -- P1722 S6
  IF v_d.kind = 'story' AND v_d.story_published_at IS NOT NULL THEN -- P1632: a published story keeps its draft
    RETURN jsonb_build_object('status', 'refused', 'code', 'published'); -- P1632
  END IF; -- P1632
  -- P1632: the other half is offered when the first half goes, and only when no other version of it is left (before the delete: the offer copies from the row)
  IF (CASE WHEN v_d.kind = 'story' THEN NOT EXISTS (SELECT 1 FROM public.clarify_drafts o WHERE o.owner_id = v_uid AND o.thread_root_id = v_d.thread_root_id AND o.kind = 'story' AND o.id <> v_d.id -- P1632
                                                     AND (o.id = v_d.prior_draft_id OR o.prior_draft_id = v_d.id)) -- P1632
          ELSE v_d.state IN ('done', 'refused') AND v_d.first_published_at IS NULL -- P1632
               AND NOT EXISTS (SELECT 1 FROM public.clarify_drafts o WHERE o.owner_id = v_uid AND o.thread_root_id = v_d.thread_root_id AND o.kind = 'point' AND o.id <> v_d.id AND o.state = 'done' -- P1632
                                 AND (o.id = v_d.plan_group OR o.plan_group IN (v_d.id, v_d.plan_group))) END) THEN -- P1632
    v_off := public._clarify_offer_second(v_d.id, false, NULL); -- P1632
  END IF; -- P1632
  DELETE FROM public.clarify_drafts d WHERE d.id = v_d.id;
  RETURN jsonb_build_object('status', 'ok', 'point_kept', EXISTS (SELECT 1 FROM public.points p WHERE p.id = v_d.point_id), 'offer', v_off); -- P1632
END;
$$;
-- ==== clarify_set_visibility from 20261125151709_p1722_fix_round_3.sql  (3 defs)
CREATE OR REPLACE FUNCTION public.clarify_set_visibility(p_draft uuid, p_visibility text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_d   public.clarify_drafts;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  IF p_visibility IS NULL OR p_visibility NOT IN ('private', 'public') THEN
    RAISE EXCEPTION 'clarify: bad visibility' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('p1631:clarify:' || v_uid::text, 0));
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft AND d.owner_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'clarify: draft not available' USING ERRCODE = '42501';
  END IF;
  IF v_d.visibility_locked AND (CASE WHEN v_d.kind = 'story' THEN NOT COALESCE((public._clarify_partner_state(v_d) ->> 'gone')::boolean, false) -- P1632: the published partner fixes it, while it is there
       ELSE EXISTS (SELECT 1 FROM public.stories s WHERE s.id = v_d.link_story_id AND s.author_id = v_uid) END) THEN -- P1632
    RETURN jsonb_build_object('status', 'refused', 'code', 'locked'); -- P1632
  END IF; -- P1632
  IF v_d.kind = 'story' THEN -- P1632: the same switch on a story card
    IF v_d.state <> 'done' OR v_d.story_text IS NULL THEN -- P1632
      RETURN jsonb_build_object('status', 'refused', 'code', 'no_story'); -- P1632
    ELSIF v_d.story_published_at IS NOT NULL THEN -- P1632
      RETURN jsonb_build_object('status', 'refused', 'code', 'published'); -- P1632
    ELSIF NOT public._clarify_story_is_latest(v_d) THEN -- P1632
      RETURN jsonb_build_object('status', 'refused', 'code', 'earlier_version'); -- P1632
    END IF; -- P1632
    UPDATE public.clarify_drafts d SET visibility = p_visibility, visibility_locked = false, updated_at = now() WHERE d.id = v_d.id; -- P1632
    RETURN jsonb_build_object('status', 'ok', 'visibility', p_visibility, 'public_warning', true); -- P1632
  END IF; -- P1632
  IF v_d.waiting THEN -- P1632
    RETURN jsonb_build_object('status', 'refused', 'code', 'no_point'); -- P1632
  END IF; -- P1632
  IF v_d.state <> 'done' OR v_d.point_id IS NULL THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'no_point');
  END IF;
  -- ever published: the record on the draft itself, or a share row of its point (a card the owner deleted does not reopen the choice)
  IF v_d.first_published_at IS NOT NULL OR EXISTS (SELECT 1 FROM public.point_chat_shares s WHERE s.point_id = v_d.point_id) THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'published');
  END IF;
  -- only the latest card of the thread: the test the client draws Publish by, and clarify_publish uses for earlier_version
  IF NOT public._clarify_is_latest(v_d) THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'earlier_version');
  END IF;
  IF p_visibility = 'public' THEN
    -- S1: a point another account has answered can never be replaced by a public one
    IF public._clarify_answered(v_d.point_id, v_uid) THEN
      RETURN jsonb_build_object('status', 'refused', 'code', 'answered');
    END IF;
    -- T1: a point in a supersede chain (either direction) cannot be replaced: deleting it would cut the chain
    IF EXISTS (SELECT 1 FROM public.points x WHERE x.id = v_d.point_id AND x.superseded_by IS NOT NULL)
       OR EXISTS (SELECT 1 FROM public.points x WHERE x.superseded_by = v_d.point_id) THEN
      RETURN jsonb_build_object('status', 'refused', 'code', 'point_linked');
    END IF;
  END IF;
  UPDATE public.clarify_drafts d SET visibility = p_visibility, visibility_locked = false, updated_at = now() WHERE d.id = v_d.id; -- P1632: only reached unlocked, or with a partner that is gone
  RETURN jsonb_build_object('status', 'ok', 'visibility', p_visibility, 'public_warning', v_d.public_warning_needed);
END;
$$;
-- ==== _clarify_begin from 20261125153115_p1722_fix_round_4.sql  (16 defs)
CREATE OR REPLACE FUNCTION public._clarify_begin(p_draft uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  -- 100,000 characters of conversation at about 3 per token is about 33,000 tokens; with the 23,000 of the bundled prompt the call stays inside the
  -- 63,000 input tokens that canvas_max_usd reserves for. The handler trims again by its own estimate before it calls the model.
  c_chars       constant integer := 100000;
  c_rows        constant integer := 2000;
  v_d           public.clarify_drafts;
  v_since       timestamptz;
  v_src         public.chat_messages;
  v_root        uuid;
  v_outside     boolean;
  v_session     boolean;
  v_thread_ids  uuid[];
  v_chat_ids    uuid[];
  v_locked      uuid[];
  v_all         uuid[];
  v_thread_chars integer;
  v_refs        text[];
  v_spend       uuid;
  v_usd         numeric;
  v_source      jsonb;
  v_thread      jsonb;
  v_chat        jsonb;
  v_already     jsonb;
  v_text        text;
  v_owner_msgs  jsonb; -- P1631 r3
  v_latest      text; -- P1631 r3
  v_latest_id   uuid; -- P1631 r4
  v_scope       text; -- P1631 scope
  v_anchor      uuid; -- P1631 chat scope fixes
  v_event       boolean; -- P1631 event only
  v_mirror      boolean; -- P1722: the source is the owner's own Mirror
  v_warn        boolean := true; -- P1722: the Public warning, false only for a draft read from the owner's own typed words
  v_lines       jsonb; -- P1632: the pressed row, split when it is a pasted conversation
  v_paste       uuid; -- P1632: the source the pressed row was split into
  v_split       boolean := false; -- P1632
BEGIN
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  IF v_d.state IN ('done', 'refused', 'failed', 'capped') THEN
    RETURN jsonb_build_object('status', v_d.state);
  END IF;
  IF v_d.state = 'running' THEN
    IF v_d.started_at > now() - interval '5 minutes' THEN
      RETURN jsonb_build_object('status', 'busy');
    END IF;
    -- a dead run: charged in full, failed
    PERFORM public._clarify_sweep(v_d.owner_id);
    RETURN jsonb_build_object('status', 'failed');
  END IF;
  IF v_d.updated_at < now() - interval '5 minutes' THEN -- P1631
    -- a draft nobody started within the abandon window is failed `abandoned`, as get_clarify_thread already reports it -- P1631
    PERFORM public._clarify_sweep(v_d.owner_id); -- P1631
    RETURN jsonb_build_object('status', 'failed'); -- P1631
  END IF; -- P1631
  IF COALESCE((SELECT t.scope FROM public.clarify_threads t WHERE t.root_id = v_d.thread_root_id), 'message') = 'recording' THEN -- P1631 recording
    RETURN public._clarify_begin_recording(p_draft); -- P1631 recording: a live recording reads transcribe_messages, never chat_messages
  END IF; -- P1631 recording

  v_since := public._chat_access_since(v_d.source_conversation_id, v_d.owner_id);
  IF v_since IS NULL THEN
    UPDATE public.clarify_drafts d SET state = 'failed', error_code = 'no_access', updated_at = now() WHERE d.id = p_draft AND d.state = 'queued';
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  -- the table-privacy exclusions below apply at an EVENT only: in a DM or a group a recording is the conversation -- P1631 event only
  SELECT COALESCE((SELECT c.kind = 'event' FROM public.chat_conversations c WHERE c.id = v_d.source_conversation_id), false) INTO v_event; -- P1631 event only
  SELECT COALESCE((SELECT c.kind = 'mirror' AND c.owner_id = v_d.owner_id FROM public.chat_conversations c WHERE c.id = v_d.source_conversation_id), false) INTO v_mirror; -- P1722
  -- a whole-chat thread outlives its anchor: when the anchor was deleted or its author erased, the run moves to the newest eligible top-level row (the same filter as clarify_start_chat's anchor) -- P1631 chat scope fixes
  IF COALESCE((SELECT t.scope FROM public.clarify_threads t WHERE t.root_id = v_d.thread_root_id), 'message') = 'chat' -- P1631 chat scope fixes
     AND NOT EXISTS (SELECT 1 FROM public.chat_messages sm WHERE sm.id = v_d.source_message_id AND sm.thread_root_id = v_d.thread_root_id AND sm.deleted_at IS NULL) THEN -- P1722 V1: an anchor-less New point thread's source is the owner's own reply inside the thread; never replaced by an older Mirror row
    SELECT m.id INTO v_anchor FROM public.chat_messages m -- P1631 chat scope fixes
     WHERE m.conversation_id = v_d.source_conversation_id AND m.kind = 'message' AND m.context_conversation_id IS NULL -- P1631 chat scope fixes
       AND (m.thread_root_id IS NULL -- P1631 chat scope fixes
            OR (v_mirror AND m.is_transcription -- P1722 T2: the same rule as clarify_start_chat: in the Mirror a transcribed line inside an outside-rounds root (a stored recording) is an anchor
                AND EXISTS (SELECT 1 FROM public.chat_messages r WHERE r.id = m.thread_root_id AND r.system_kind IS NOT NULL)))
       AND m.system_kind IS NULL AND m.deleted_at IS NULL AND m.created_at >= v_since AND m.created_at <= v_d.created_at -- P1631 chat scope fixes
       AND (NOT v_event OR m.is_transcription = false) -- P1631 event only
       AND (NOT v_mirror OR public._clarify_mirror_row_ok(m, v_d.owner_id)) -- P1722: in the Mirror never a card, a forward or a Clarify or canvas thread row
       AND public._clarify_row_text(m) IS NOT NULL -- P1631 chat scope fixes
     ORDER BY m.created_at DESC, m.id DESC LIMIT 1; -- P1631 chat scope fixes
    IF v_anchor IS NOT NULL AND v_anchor IS DISTINCT FROM v_d.source_message_id THEN -- P1631 chat scope fixes
      UPDATE public.clarify_drafts d SET source_message_id = v_anchor WHERE d.id = p_draft AND d.state = 'queued'; -- P1631 chat scope fixes
      v_d.source_message_id := v_anchor; -- P1631 chat scope fixes
    END IF; -- P1631 chat scope fixes
  END IF; -- P1631 chat scope fixes
  SELECT m.* INTO v_src FROM public.chat_messages m
   WHERE m.id = v_d.source_message_id AND m.deleted_at IS NULL AND m.created_at >= v_since;
  IF NOT FOUND OR public._clarify_row_text(v_src) IS NULL THEN
    UPDATE public.clarify_drafts d SET state = 'failed', error_code = 'source_gone', updated_at = now() WHERE d.id = p_draft AND d.state = 'queued';
    RETURN jsonb_build_object('status', 'gone');
  END IF;

  SELECT COALESCE((SELECT t.scope FROM public.clarify_threads t WHERE t.root_id = v_d.thread_root_id), 'message') INTO v_scope; -- P1631 scope: read before the row selection, which depends on it

  -- the pressed message's thread, as clarify_chat_message copies it: an outside-rounds root carries its message alone; a session thread is wider
  v_root := COALESCE(v_src.thread_root_id, v_src.id);
  SELECT r.system_kind = 'outside_rounds', EXISTS (SELECT 1 FROM public.transcribe_session_threads st WHERE st.root_message_id = r.id)
    INTO v_outside, v_session FROM public.chat_messages r WHERE r.id = v_root;
  v_session := COALESCE(v_session, false);
  v_outside := COALESCE(v_outside, false) AND NOT v_session AND NOT v_mirror; -- P1722 V2: in the Mirror a recording's lines are the replies of its outside-rounds root, so they are the thread

  v_thread_ids := ARRAY(
      SELECT s.id FROM (
        SELECT x.id, sum(public._mirror_ask_row_chars(x)) OVER (ORDER BY x.created_at DESC, x.id DESC
                 ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS before
          FROM public.chat_messages x
         WHERE NOT v_outside AND (x.id = v_root OR x.thread_root_id = v_root) AND x.id <> v_src.id
           AND NOT (v_scope = 'chat' AND v_event AND v_src.system_kind IS NOT NULL) -- P1631 event only: at an event a whole-chat run never reads the thread of a round or session root
           AND x.conversation_id = v_d.source_conversation_id
           AND x.kind = 'message' AND x.context_conversation_id IS NULL
           AND (NOT v_mirror OR public._clarify_mirror_row_ok(x, v_d.owner_id)) -- P1722
           AND x.deleted_at IS NULL AND x.created_at >= v_since AND x.created_at <= v_d.created_at
         ORDER BY x.created_at DESC, x.id DESC
         LIMIT CASE WHEN v_session THEN 720 ELSE 100 END) s
       WHERE COALESCE(s.before, 0) < c_chars / 2);
  SELECT COALESCE(sum(public._mirror_ask_row_chars(x)), 0) INTO v_thread_chars
    FROM public.chat_messages x WHERE x.id = ANY (v_thread_ids || ARRAY[v_src.id]);

  -- the main chat of the source conversation up to the press, newest first within what is left of the budget
  v_chat_ids := ARRAY(
      SELECT s.id FROM (
        SELECT x.id, sum(public._mirror_ask_row_chars(x)) OVER (ORDER BY x.created_at DESC, x.id DESC
                 ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS before
          FROM public.chat_messages x
         WHERE x.conversation_id = v_d.source_conversation_id
           AND (x.thread_root_id IS NULL -- P1631 scope
                OR (v_scope = 'chat' AND (NOT v_event OR NOT EXISTS (SELECT 1 FROM public.chat_messages r -- P1631 event only: a whole chat also reads ordinary thread replies; at an event never a round, outside-rounds or session thread
                      WHERE r.id = x.thread_root_id AND (r.system_kind IS NOT NULL -- P1631 scope
                            OR EXISTS (SELECT 1 FROM public.transcribe_session_threads st WHERE st.root_message_id = r.id)))))) -- P1631 event only
           AND (v_scope <> 'chat' OR NOT v_event OR x.system_kind IS NULL) -- P1631 event only: at an event a whole-chat run never sends a round-thread or session root row
           AND (NOT v_event OR x.is_transcription = false OR x.author_id = v_d.owner_id) -- P1631 event only: at an event surrounding chat is typed messages and the presser's own transcribed lines, in every scope
           AND x.kind = 'message' AND x.context_conversation_id IS NULL
           AND (NOT v_mirror OR public._clarify_mirror_row_ok(x, v_d.owner_id)) -- P1722: forwards and shared cards are never model rows in the Mirror
           AND x.id <> v_src.id AND NOT (x.id = ANY (v_thread_ids))
           AND x.deleted_at IS NULL AND x.created_at >= v_since AND x.created_at <= v_d.created_at
         ORDER BY x.created_at DESC, x.id DESC LIMIT c_rows) s
       WHERE COALESCE(s.before, 0) < GREATEST(c_chars - v_thread_chars, 0));

  -- ONE lock pass over every row read, FOR SHARE SKIP LOCKED (see _mirror_begin_job): a row an erase or an edit holds is never read, never sent, and
  -- absent from derived_refs, which are computed from exactly the rows locked and read below.
  SELECT COALESCE(array_agg(q.id), '{}') INTO v_locked FROM (
    SELECT m.id FROM public.chat_messages m
     WHERE m.id = ANY (v_thread_ids || v_chat_ids || ARRAY[v_src.id])
     ORDER BY m.created_at, m.id FOR SHARE SKIP LOCKED) q;
  IF NOT (v_src.id = ANY (v_locked)) THEN
    RETURN jsonb_build_object('status', 'busy', 'reason', 'locked'); -- P1631
  END IF;
  v_thread_ids := ARRAY(SELECT u FROM unnest(v_thread_ids) u WHERE u = ANY (v_locked));
  v_chat_ids   := ARRAY(SELECT u FROM unnest(v_chat_ids) u WHERE u = ANY (v_locked));
  v_all := v_thread_ids || v_chat_ids || ARRAY[v_src.id];
  -- P1722: the Public warning is skipped only when the source is the owner's Mirror and every row read is a typed message or voice note of the owner's own
  -- (no transcribed line, forward or shared card). Any other draft warns, and so does a draft whose rows are unknown (the column default is true).
  v_warn := NOT (v_mirror AND NOT EXISTS (
    SELECT 1 FROM public.chat_messages w
     WHERE w.id = ANY (v_all)
       AND NOT (w.kind = 'message' AND w.author_id = v_d.owner_id AND w.is_transcription = false
                AND w.forwarded_from_message_id IS NULL AND w.attachment_id IS NULL)));

  -- erasure takes this lock exclusively before it scrubs derived work; TRY, never wait (a wait while holding the rows above could close a cycle)
  IF NOT pg_try_advisory_xact_lock_shared(hashtext('p1520_mirror_context')) THEN
    RETURN jsonb_build_object('status', 'busy', 'reason', 'locked'); -- P1631
  END IF;

  -- the source row again, now that it is locked: an edit or an erase may have changed it
  SELECT m.* INTO v_src FROM public.chat_messages m WHERE m.id = v_src.id;
  v_text := public._clarify_row_text(v_src);
  IF v_src.deleted_at IS NOT NULL OR v_text IS NULL THEN
    UPDATE public.clarify_drafts d SET state = 'failed', error_code = 'source_gone', updated_at = now() WHERE d.id = p_draft AND d.state = 'queued';
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  IF v_src.author_id = v_d.owner_id THEN v_text := public._clarify_full_text(v_src, v_d.owner_id); END IF; -- P1632: the whole answer, not the 4,000 characters the chat shows
  v_source := jsonb_build_object('id', v_src.id, 'text', left(v_text, CASE WHEN v_src.author_id = v_d.owner_id AND v_d.reply_text IS NOT NULL THEN 10000 ELSE 4000 END), 'is_pressed', true, -- P1632
                                 'pressed_author', CASE WHEN v_src.author_id = v_d.owner_id THEN 'owner' ELSE 'other' END); -- P1631 r3: who wrote the pressed row, never a name
  IF v_scope <> 'message' THEN -- P1631 scope
    v_source := v_source - 'pressed_author'; -- P1631 scope: a thread or a whole chat is the subject, so no one row's author is aimed at
  END IF; -- P1631 scope
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', t.id, 'text', left(public._clarify_row_text(t), 4000)) ORDER BY t.created_at, t.id), '[]'::jsonb)
    INTO v_thread FROM public.chat_messages t
   WHERE t.id = ANY (v_thread_ids) AND t.deleted_at IS NULL AND public._clarify_row_text(t) IS NOT NULL;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', t.id, 'text', left(public._clarify_row_text(t), 4000)) ORDER BY t.created_at, t.id), '[]'::jsonb)
    INTO v_chat FROM public.chat_messages t
   WHERE t.id = ANY (v_chat_ids) AND t.deleted_at IS NULL AND public._clarify_row_text(t) IS NOT NULL;

  -- P1632: a conversation the owner pasted goes as its split lines, without labels, in every scope; the last line stands where the message stood. The rows sent are the lines, never the message.
  v_lines := public._clarify_split_rows(jsonb_build_array(jsonb_build_object('id', v_src.id, 'text', v_text)), v_d.owner_id, v_d.thread_root_id); -- P1632
  IF jsonb_array_length(v_lines) > 0 AND (v_lines -> 0 ->> 'id')::uuid IS DISTINCT FROM v_src.id THEN -- P1632
    v_split := true; -- P1632
    SELECT l.source_id INTO v_paste FROM public.clarify_source_lines l WHERE l.id = (v_lines -> 0 ->> 'id')::uuid; -- P1632
    v_source := (v_source - 'id' - 'text') || (v_lines -> -1); -- P1632
  END IF; -- P1632
  IF v_thread::text LIKE '%:%' THEN -- P1632
    v_thread := public._clarify_split_rows(v_thread, v_d.owner_id, v_d.thread_root_id); -- P1632
    v_chat := public._clarify_split_rows(v_chat, v_d.owner_id, v_d.thread_root_id); -- P1632
  END IF; -- P1632
  IF v_split THEN -- P1632
    v_thread := v_thread || (v_lines - -1); -- P1632
  END IF; -- P1632
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_thread || v_chat || jsonb_build_array(v_source)) e JOIN public.clarify_source_lines l ON l.id = (e ->> 'id')::uuid) THEN -- P1632
    v_split := true; -- P1632
    v_warn := true; -- P1632: another person's words may be in it
  END IF; -- P1632

  -- whose words are in it, from exactly the rows read
  SELECT array_remove(array_agg(DISTINCT public._chat_author_ref(t.author_id)), NULL) INTO v_refs
    FROM public.chat_messages t WHERE t.id = ANY (v_all) AND t.deleted_at IS NULL AND t.author_id IS NOT NULL;

  -- the owner's newest draft, or the one a Mention in chat named: the statement a refine starts from -- P1631 r5 (moved above already_drafted, which leaves it out)
  SELECT p.statement, d3.id INTO v_latest, v_latest_id FROM public.clarify_drafts d3 JOIN public.points p ON p.id = d3.point_id -- P1631 r3
   WHERE d3.thread_root_id = v_d.thread_root_id AND d3.owner_id = v_d.owner_id AND d3.state = 'done' AND d3.id <> v_d.id AND NOT d3.waiting -- P1631 r3; P1632
   ORDER BY (v_d.instruction IS NOT NULL AND d3.id IS NOT DISTINCT FROM v_d.refine_target_id) DESC, d3.created_at DESC, d3.id DESC LIMIT 1; -- P1631 r5: the named card first, then the newest

  -- the points this presser already made from this conversation: not to be repeated
  SELECT COALESCE(jsonb_agg(p.statement ORDER BY d2.created_at, d2.id), '[]'::jsonb) INTO v_already
    FROM public.clarify_drafts d2 JOIN public.points p ON p.id = d2.point_id
   WHERE d2.owner_id = v_d.owner_id AND d2.source_conversation_id = v_d.source_conversation_id AND d2.state = 'done'; -- P1631 r6: every done card, the refined one too (an instruction run may still answer `new`)
  -- points already published into this chat that the presser can read are not to be repeated either: live cards only, never from before the presser could read the chat -- P1631 scope
  SELECT v_already || COALESCE(jsonb_agg(q.statement ORDER BY q.created_at, q.point_id), '[]'::jsonb) INTO v_already FROM ( -- P1631 scope
    SELECT p.statement, s.created_at, s.point_id FROM public.point_chat_shares s -- P1631 scope
      JOIN public.chat_messages m ON m.id = s.message_id JOIN public.points p ON p.id = s.point_id -- P1631 scope
     WHERE s.conversation_id = v_d.source_conversation_id AND m.deleted_at IS NULL -- P1631 scope
       AND m.attachment_kind = 'point' AND m.attachment_id = s.point_id AND m.created_at >= v_since -- P1631 scope
       AND (NOT v_event OR m.thread_root_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.chat_messages rr WHERE rr.id = m.thread_root_id -- P1631 event only: at an event not a card inside a round, outside-rounds or session thread
             AND (rr.system_kind IS NOT NULL OR EXISTS (SELECT 1 FROM public.transcribe_session_threads sst WHERE sst.root_message_id = rr.id)))) -- P1631 adversary fixes
       AND NOT EXISTS (SELECT 1 FROM public.clarify_drafts d4 WHERE d4.owner_id = v_d.owner_id AND d4.source_conversation_id = v_d.source_conversation_id -- P1631 scope
                        AND d4.state = 'done' AND d4.point_id = s.point_id)) q; -- P1631 scope: same point once

  -- what the owner typed in this thread (their own directions, newest 20, oldest first) -- P1631 r3
  SELECT COALESCE(jsonb_agg(left(public._clarify_strip_labels(o.body), 500) ORDER BY /* P1632 */ o.created_at, o.id), '[]'::jsonb) INTO v_owner_msgs FROM ( -- P1631 r3
    SELECT m.body, m.created_at, m.id FROM public.chat_messages m -- P1631 r3
     WHERE m.thread_root_id = v_d.thread_root_id AND m.author_id = v_d.owner_id AND m.kind = 'message' -- P1631 r3
       AND m.deleted_at IS NULL AND NULLIF(btrim(m.body), '') IS NOT NULL -- P1631 r3
       AND m.created_at <= v_d.created_at -- P1631 r4
     ORDER BY m.created_at DESC, m.id DESC LIMIT 20) o; -- P1631 r3

  -- the words behind those statements are in this run too: their authors' refs are this draft's refs (so erasing one of them reaches this draft) -- P1631
  SELECT array_remove(array_agg(DISTINCT r.ref), NULL) INTO v_refs FROM ( -- P1631
    SELECT unnest(COALESCE(v_refs, '{}')) AS ref -- P1631
    UNION -- P1631
    SELECT unnest(d2.derived_refs) AS ref -- P1631
      FROM public.clarify_drafts d2 JOIN public.points p ON p.id = d2.point_id -- P1631
     WHERE d2.owner_id = v_d.owner_id AND d2.source_conversation_id = v_d.source_conversation_id AND d2.state = 'done') r; -- P1631
  -- the same for the points published into this chat that are in already_drafted: the refs of the drafts that made them (same filter: live card, readable by the presser) -- P1631 review fixes
  SELECT array_remove(array_agg(DISTINCT r.ref), NULL) INTO v_refs FROM ( -- P1631 review fixes
    SELECT unnest(COALESCE(v_refs, '{}')) AS ref -- P1631 review fixes
    UNION -- P1631 review fixes
    SELECT unnest(d5.derived_refs) AS ref FROM public.clarify_drafts d5 -- P1631 review fixes
     WHERE d5.state = 'done' AND d5.point_id IN ( -- P1631 review fixes
       SELECT s.point_id FROM public.point_chat_shares s JOIN public.chat_messages m ON m.id = s.message_id -- P1631 review fixes
        WHERE s.conversation_id = v_d.source_conversation_id AND m.deleted_at IS NULL -- P1631 review fixes
          AND (NOT v_event OR m.thread_root_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.chat_messages rr WHERE rr.id = m.thread_root_id -- P1631 event only: the same set as already_drafted
                AND (rr.system_kind IS NOT NULL OR EXISTS (SELECT 1 FROM public.transcribe_session_threads sst WHERE sst.root_message_id = rr.id)))) -- P1631 adversary fixes
          AND m.attachment_kind = 'point' AND m.attachment_id = s.point_id AND m.created_at >= v_since)) r; -- P1631 review fixes
  -- and the publisher's own ref for each published point shown: their words are the statement (so erasing the publisher reaches this draft) -- P1631 adversary fixes
  SELECT array_remove(array_agg(DISTINCT r.ref), NULL) INTO v_refs FROM ( -- P1631 adversary fixes
    SELECT unnest(COALESCE(v_refs, '{}')) AS ref -- P1631 adversary fixes
    UNION -- P1631 adversary fixes
    SELECT public._chat_author_ref(s.shared_by) AS ref FROM public.point_chat_shares s JOIN public.chat_messages m ON m.id = s.message_id -- P1631 adversary fixes
     WHERE s.conversation_id = v_d.source_conversation_id AND m.deleted_at IS NULL -- P1631 adversary fixes
       AND (NOT v_event OR m.thread_root_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.chat_messages rr WHERE rr.id = m.thread_root_id -- P1631 event only
             AND (rr.system_kind IS NOT NULL OR EXISTS (SELECT 1 FROM public.transcribe_session_threads sst WHERE sst.root_message_id = rr.id)))) -- P1631 adversary fixes
       AND m.attachment_kind = 'point' AND m.attachment_id = s.point_id AND m.created_at >= v_since) r; -- P1631 adversary fixes

  -- the draft row, and its state again: another start may have run while this one waited
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft FOR UPDATE;
  IF v_d.state <> 'queued' THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;

  v_usd := (public._mirror_limits() ->> 'canvas_max_usd')::numeric;
  v_spend := public._mirror_reserve(v_d.owner_id, 'canvas', v_usd);
  IF v_spend IS NULL THEN
    UPDATE public.clarify_drafts d SET state = 'capped', error_code = 'cap', updated_at = now() WHERE d.id = p_draft;
    RETURN jsonb_build_object('status', 'capped');
  END IF;

  UPDATE public.clarify_drafts d
     SET state = 'running', started_at = now(), spend_id = v_spend, error_code = NULL,
         derived_refs = COALESCE(v_refs, '{}'), updated_at = now(), public_warning_needed = v_warn, -- P1722
         sent_ids = CASE WHEN v_split THEN ARRAY(SELECT (e ->> 'id')::uuid FROM jsonb_array_elements(v_thread || v_chat || jsonb_build_array(v_source)) e) ELSE v_all END, -- P1632
         source_file_id = COALESCE(v_paste, d.source_file_id), -- P1632
         refine_target_id = CASE WHEN v_d.instruction IS NOT NULL THEN v_latest_id ELSE NULL END -- P1631 r7: only a run with an instruction refines a card
   WHERE d.id = p_draft;

  RETURN jsonb_build_object(
    'status', 'run',
    'draft_id', p_draft,
    'run_token', v_spend, -- P1631
    'owner_id', v_d.owner_id,
    'reserved_usd', v_usd,
    'owner_instruction', CASE WHEN public._clarify_has_label(v_d.instruction) THEN public._clarify_strip_labels(v_d.instruction) ELSE v_d.instruction END, -- P1632
    'source_message', v_source,
    'thread', v_thread,
    'surrounding_chat', v_chat,
    'already_drafted', v_already,
    'owner_messages', v_owner_msgs, -- P1631 r3
    'latest_draft', v_latest, -- P1631 r3
    'scope', v_scope); -- P1631 scope
END;
$function$
 ;
-- ==== _clarify_begin_run from 20261127061843_p1733_fix_round_5.sql  (3 defs)
CREATE OR REPLACE FUNCTION public._clarify_begin_run(p_draft uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_out jsonb;
  v_rd  public.clarify_drafts; -- P1632
BEGIN
  SELECT d.* INTO v_rd FROM public.clarify_drafts d WHERE d.id = p_draft; -- P1632
  -- P1733 r4: a pick is routed by the draft's own mark, not by its topic still existing: _clarify_begin_topic fails it source_gone when the topic is gone
  -- (erasure deleted the set), so a pick never falls through to an ordinary draft on the current window
  IF EXISTS (SELECT 1 FROM public.clarify_drafts d WHERE d.id = p_draft AND d.topic_pick) -- P1733 r4
     OR EXISTS (SELECT 1 FROM public.clarify_topics t JOIN public.clarify_topic_sets s ON s.id = t.set_id
              WHERE t.draft_id = p_draft AND s.press_draft_id IS DISTINCT FROM p_draft) THEN
    v_out := public._clarify_begin_topic(p_draft); -- P1733 r5
  ELSE -- P1733 r5
    IF v_rd.kind = 'story' THEN -- P1632
      v_out := public._clarify_story_begin(p_draft); -- P1632
    ELSIF EXISTS (SELECT 1 FROM public.clarify_sources s WHERE s.id = v_rd.source_file_id AND s.kind = 'file') -- P1632: a paste is split inside _clarify_begin
       OR (v_rd.source_file_id IS NULL AND v_rd.is_press AND EXISTS (SELECT 1 FROM public.chat_messages r WHERE r.id = v_rd.thread_root_id AND r.forward_snapshot ? 'file_expired')) THEN -- P1632: an expired file's press never reads anything else
      v_out := public._clarify_begin_file(p_draft); -- P1632
    ELSE -- P1632
      v_out := public._clarify_begin(p_draft);
    END IF; -- P1632
    IF v_out ->> 'status' = 'run' AND COALESCE(v_rd.is_press, false) THEN -- P1632: read once, above
      v_out := v_out || jsonb_build_object('want_topics', true);
      IF public._clarify_verified(v_rd.owner_id) THEN -- P1632: an unverified account is offered no story
        v_out := v_out || jsonb_build_object('want_reasons', true); -- P1632
      END IF; -- P1632
    END IF;
  END IF; -- P1733 r5
  -- P1733 r4: an abandoned "Show 5 more" of this owner is settled at their next press too, not only at their next "Show 5 more".
  -- P1733 r5: after the begin, which holds the draft: drafts, then sets, then spend rows, the order erasure takes them in
  PERFORM public._clarify_topics_sweep(d.owner_id) FROM public.clarify_drafts d WHERE d.id = p_draft; -- P1733 r5
  RETURN v_out;
END;
$function$;
-- ==== _clarify_begin_topic from 20261127060504_p1733_fix_round_4.sql  (3 defs)
CREATE OR REPLACE FUNCTION public._clarify_begin_topic(p_draft uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_d       public.clarify_drafts;
  v_t       public.clarify_topics;
  v_s       public.clarify_topic_sets;
  v_r       jsonb;
  v_ids     uuid[];
  v_live    uuid[];
  v_focus   uuid[];
  v_src     jsonb;
  v_chat    jsonb;
  v_already jsonb;
  v_refs    text[];
  v_usd     numeric;
  v_spend   uuid;
BEGIN
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  IF v_d.state IN ('done', 'refused', 'failed', 'capped') THEN
    RETURN jsonb_build_object('status', v_d.state);
  END IF;
  IF v_d.state = 'running' THEN
    IF v_d.started_at > now() - interval '5 minutes' THEN
      RETURN jsonb_build_object('status', 'busy');
    END IF;
    PERFORM public._clarify_sweep(v_d.owner_id);
    RETURN jsonb_build_object('status', 'failed');
  END IF;
  IF v_d.updated_at < now() - interval '5 minutes' THEN
    PERFORM public._clarify_sweep(v_d.owner_id);
    RETURN jsonb_build_object('status', 'failed');
  END IF;

  SELECT t.* INTO v_t FROM public.clarify_topics t WHERE t.draft_id = p_draft;
  IF FOUND THEN
    SELECT s.* INTO v_s FROM public.clarify_topic_sets s WHERE s.id = v_t.set_id;
  END IF;
  IF v_t.id IS NULL OR v_s.id IS NULL OR v_s.owner_id IS DISTINCT FROM v_d.owner_id THEN
    UPDATE public.clarify_drafts d SET state = 'failed', error_code = 'source_gone', updated_at = now() WHERE d.id = p_draft AND d.state = 'queued';
    RETURN jsonb_build_object('status', 'gone');
  END IF;

  v_r := public._clarify_topic_rows(v_s.id);
  IF v_r ->> 'status' = 'busy' THEN
    RETURN jsonb_build_object('status', 'busy', 'reason', 'locked');
  END IF;
  IF v_r ->> 'status' <> 'ok' THEN
    UPDATE public.clarify_drafts d SET state = 'failed', error_code = COALESCE(v_r ->> 'code', 'source_gone'), updated_at = now() WHERE d.id = p_draft AND d.state = 'queued';
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  v_ids  := ARRAY(SELECT (e #>> '{}')::uuid FROM jsonb_array_elements(v_r -> 'ids') e);
  v_live := ARRAY(SELECT (e #>> '{}')::uuid FROM jsonb_array_elements(v_r -> 'live') e);
  v_focus := ARRAY(SELECT u FROM unnest(v_t.row_ids) u WHERE u = ANY (v_ids));
  IF cardinality(v_focus) = 0 THEN
    IF v_t.row_ids && v_live THEN
      RETURN jsonb_build_object('status', 'busy', 'reason', 'locked'); -- an erase or an edit holds the topic's rows
    END IF;
    UPDATE public.clarify_drafts d SET state = 'failed', error_code = 'source_gone', updated_at = now() WHERE d.id = p_draft AND d.state = 'queued';
    RETURN jsonb_build_object('status', 'gone');
  END IF;

  -- the newest of the topic's rows is the source row; every other row of the set is context, oldest first
  SELECT x.e INTO v_src FROM jsonb_array_elements(v_r -> 'rows') WITH ORDINALITY AS x(e, o)
   WHERE (x.e ->> 'id')::uuid = ANY (v_focus) ORDER BY x.o DESC LIMIT 1;
  SELECT COALESCE(jsonb_agg(x.e ORDER BY x.o), '[]'::jsonb) INTO v_chat FROM jsonb_array_elements(v_r -> 'rows') WITH ORDINALITY AS x(e, o); -- P1733 r1: every row of the set, the source row included, in time order

  -- the points this presser already made from this conversation: not to be repeated; their refs are this run's refs too (as in _clarify_begin)
  SELECT COALESCE(jsonb_agg(p.statement ORDER BY d2.created_at, d2.id), '[]'::jsonb) INTO v_already
    FROM public.clarify_drafts d2 JOIN public.points p ON p.id = d2.point_id
   WHERE d2.owner_id = v_d.owner_id AND d2.source_conversation_id = v_d.source_conversation_id AND d2.state = 'done';
  SELECT array_remove(array_agg(DISTINCT r.ref), NULL) INTO v_refs FROM (
    SELECT jsonb_array_elements_text(v_r -> 'refs') AS ref
    UNION
    SELECT unnest(d2.derived_refs) AS ref
      FROM public.clarify_drafts d2 JOIN public.points p ON p.id = d2.point_id
     WHERE d2.owner_id = v_d.owner_id AND d2.source_conversation_id = v_d.source_conversation_id AND d2.state = 'done') r;

  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft FOR UPDATE;
  IF v_d.state <> 'queued' THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;
  v_usd := (public._mirror_limits() ->> 'canvas_max_usd')::numeric;
  v_spend := public._mirror_reserve(v_d.owner_id, 'canvas', v_usd);
  IF v_spend IS NULL THEN
    UPDATE public.clarify_drafts d SET state = 'capped', error_code = 'cap', updated_at = now() WHERE d.id = p_draft;
    RETURN jsonb_build_object('status', 'capped');
  END IF;
  UPDATE public.clarify_drafts d
     SET state = 'running', started_at = now(), spend_id = v_spend, error_code = NULL,
         derived_refs = COALESCE(v_refs, '{}'), sent_ids = v_ids, updated_at = now(),
         public_warning_needed = COALESCE((v_r ->> 'warn')::boolean, true), refine_target_id = NULL
   WHERE d.id = p_draft;

  RETURN jsonb_build_object(
    'status', 'run',
    'draft_id', p_draft,
    'run_token', v_spend,
    'owner_id', v_d.owner_id,
    'reserved_usd', v_usd,
    'owner_instruction', NULL,
    'source_message', v_src || jsonb_build_object('is_pressed', true),
    'thread', '[]'::jsonb,
    'surrounding_chat', v_chat,
    'already_drafted', v_already,
    'owner_messages', '[]'::jsonb,
    'latest_draft', NULL,
    'scope', 'topic',
    'rows_kind', CASE WHEN v_s.scope = 'recording' THEN 'recording' ELSE 'text' END,
    'focus_ids', to_jsonb(v_focus),
    -- P1733 r4: the quote only while one of the topic's rows read now still holds it (get_clarify_topics' rule since r2); otherwise the label goes alone
    'picked_topic', jsonb_build_object('label', v_t.label, 'quote', CASE WHEN v_t.quote IS NOT NULL AND EXISTS ( -- P1733 r4
                      SELECT 1 FROM jsonb_array_elements(v_r -> 'rows') AS x(e) -- P1733 r4
                       WHERE (x.e ->> 'id')::uuid = ANY (v_focus) AND strpos(x.e ->> 'text', v_t.quote) > 0) THEN v_t.quote END)); -- P1733 r4
END;
$function$;
-- ==== _clarify_complete from 20261125154131_p1722_fix_round_5.sql  (8 defs)
CREATE OR REPLACE FUNCTION public._clarify_complete(p_draft uuid, p_result jsonb, p_usd numeric, p_run uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_d        public.clarify_drafts;
  v_reserved numeric;
  v_charge   numeric;
  v_decision text;
  v_stmt     text;
  v_a        jsonb := '[]'::jsonb;
  v_b        jsonb := '[]'::jsonb;
  v_sugg     jsonb := '[]'::jsonb;
  v_el       jsonb;
  v_pid      uuid;
  v_bad      boolean := false;
  v_target   text; -- P1631 r3
BEGIN
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft FOR UPDATE;
  IF NOT FOUND THEN
    IF p_run IS NOT NULL THEN -- P1631 r2: the draft is gone (deleted or erased): its run's reservation must not stay held; _mirror_settle touches a row only while still `reserved`
      PERFORM public._mirror_settle(p_run, COALESCE(p_usd, (SELECT s.reserved_usd FROM public.mirror_ai_spend s WHERE s.id = p_run))); -- P1631 r2
    END IF; -- P1631 r2
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  SELECT s.reserved_usd INTO v_reserved FROM public.mirror_ai_spend s WHERE s.id = p_run; -- P1631
  v_charge := COALESCE(p_usd, v_reserved);
  IF v_d.state <> 'running' OR v_d.spend_id IS DISTINCT FROM p_run THEN -- P1631
    IF p_run IS NOT NULL THEN -- P1631
      PERFORM public._mirror_settle(p_run, v_charge); -- P1631
    END IF;
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  IF v_d.first_published_at IS NOT NULL THEN -- P1722 X1: a published draft keeps the point it was published with; a late completion settles its spend and changes nothing else
    PERFORM public._mirror_settle(v_d.spend_id, v_charge);
    UPDATE public.clarify_drafts d SET state = 'failed', error_code = COALESCE(d.error_code, 'published'), updated_at = now() WHERE d.id = v_d.id;
    RETURN jsonb_build_object('status', 'gone');
  END IF;

  IF p_result IS NULL OR jsonb_typeof(p_result) <> 'object' THEN
    v_bad := true;
  ELSE
    v_decision := p_result ->> 'decision';
    IF v_decision = 'draft' THEN
      v_target := p_result ->> 'target'; -- P1631 r3: validated here; absent or null means the latest
      IF v_target IS NOT NULL AND v_target NOT IN ('latest', 'new') THEN -- P1631 r3
        v_bad := true; -- P1631 r3
      END IF; -- P1631 r3
      v_stmt := btrim(replace(COALESCE(p_result ->> 'statement', ''), '#', '')); -- P1722: model text never holds a '#', so every #tag in a draft was typed by the owner
      IF char_length(v_stmt) NOT BETWEEN 1 AND 300 THEN
        v_bad := true;
      END IF;
      IF NOT v_bad AND p_result -> 'cited' IS NOT NULL AND jsonb_typeof(p_result -> 'cited') = 'object' THEN
        v_a := COALESCE(p_result -> 'cited' -> 'a', '[]'::jsonb);
        v_b := COALESCE(p_result -> 'cited' -> 'b', '[]'::jsonb);
      ELSIF NOT v_bad AND p_result -> 'cited' IS NOT NULL AND jsonb_typeof(p_result -> 'cited') <> 'null' THEN
        v_bad := true;
      END IF;
      IF NOT v_bad AND (jsonb_typeof(v_a) <> 'array' OR jsonb_typeof(v_b) <> 'array'
                        OR jsonb_array_length(v_a) > 20 OR jsonb_array_length(v_b) > 20) THEN
        v_bad := true;
      END IF;
      IF NOT v_bad THEN
        FOR v_el IN SELECT e FROM jsonb_array_elements(v_a || v_b) e LOOP
          -- one test per IF branch: the cast to uuid must only run on text that has the shape of one
          IF jsonb_typeof(v_el) <> 'string' THEN
            v_bad := true;
          ELSIF (v_el #>> '{}') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
            v_bad := true;
          ELSIF NOT ((v_el #>> '{}')::uuid = ANY (v_d.sent_ids)) THEN
            v_bad := true;
          END IF;
        END LOOP;
      END IF;
    ELSIF v_decision = 'refuse' THEN
      -- an explicit instruction always drafts: a refusal answering one is not an answer
      IF v_d.instruction IS NOT NULL THEN
        v_bad := true;
      ELSIF jsonb_typeof(p_result -> 'suggestions') = 'array' THEN
        -- P1631: distinct strings only (the client keys its chips by text), first occurrence wins, at most 3
        SELECT COALESCE(jsonb_agg(to_jsonb(s.t) ORDER BY s.o), '[]'::jsonb) INTO v_sugg FROM ( -- P1631
          SELECT q.t, q.o FROM (SELECT btrim(e #>> '{}') AS t, min(o) AS o FROM jsonb_array_elements(p_result -> 'suggestions') WITH ORDINALITY AS x(e, o) -- P1631
           WHERE jsonb_typeof(e) = 'string' AND char_length(btrim(e #>> '{}')) BETWEEN 1 AND 200 GROUP BY btrim(e #>> '{}')) q -- P1631
           ORDER BY q.o LIMIT 3) s; -- P1631
      END IF;
      -- P1631: a refusal with nothing to offer after filtering is not an answer: bad_output (settled at the actual cost below)
      IF NOT v_bad AND jsonb_array_length(v_sugg) = 0 THEN -- P1631
        v_bad := true; -- P1631
      END IF; -- P1631
    ELSE
      v_bad := true;
    END IF;
  END IF;

  IF v_bad THEN
    UPDATE public.clarify_drafts d SET state = 'failed', error_code = 'bad_output', updated_at = now() WHERE d.id = v_d.id;
    PERFORM public._mirror_settle(v_d.spend_id, v_charge);
    RETURN jsonb_build_object('status', 'failed', 'code', 'bad_output');
  END IF;

  -- P1631 r5: no refine-in-place. A refine result is this run's own draft row with its own new point, below; the owner's earlier card, its point and its position are left exactly as they were.

  IF v_decision = 'draft' THEN
    INSERT INTO public.points (statement, first_validator_id, visibility, tags, system_tags)
    VALUES (v_stmt, v_d.owner_id, 'private'::public.content_visibility, '{}', '{}')
    RETURNING id INTO v_pid;
    UPDATE public.clarify_drafts d
       SET state = 'done', point_id = v_pid, cited = jsonb_build_object('a', v_a, 'b', v_b), suggestions = NULL, error_code = NULL, updated_at = now(),
           refine_target_id = CASE WHEN v_d.instruction IS NOT NULL AND COALESCE(v_target, 'latest') = 'latest' THEN v_d.refine_target_id ELSE NULL END -- P1631 r5: set only when this card refines another
     WHERE d.id = v_d.id;
    PERFORM public._mirror_settle(v_d.spend_id, v_charge);
    RETURN jsonb_build_object('status', 'done', 'point_id', v_pid);
  END IF;

  UPDATE public.clarify_drafts d
     SET state = 'refused', suggestions = v_sugg, cited = NULL, error_code = NULL, updated_at = now()
   WHERE d.id = v_d.id;
  PERFORM public._mirror_settle(v_d.spend_id, v_charge);
  RETURN jsonb_build_object('status', 'refused');
END;
$function$
 ;
-- ==== _clarify_complete_run from 20261127075110_p1733_fix_round_9.sql  (3 defs)
CREATE OR REPLACE FUNCTION public._clarify_complete_run(p_draft uuid, p_result jsonb, p_usd numeric, p_run uuid, p_topics jsonb DEFAULT NULL, p_kept uuid[] DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_out  jsonb;
  v_conv uuid;
  v_root uuid;
  v_rd   public.clarify_drafts; -- P1632
  v_ids  uuid[] := '{}'; -- P1632
  v_plan jsonb; -- P1632
BEGIN
  SELECT d.* INTO v_rd FROM public.clarify_drafts d WHERE d.id = p_draft; -- P1632: no lock, the kind never changes
  IF v_rd.kind = 'story' THEN -- P1632
    RETURN public._clarify_story_complete(p_draft, p_result, p_usd, p_run); -- P1632
  END IF; -- P1632
  IF p_topics IS NOT NULL THEN -- P1733 r9: only a run that may store a set inserts rows referencing the Mirror conversation
    SELECT d.mirror_conversation_id, d.thread_root_id INTO v_conv, v_root FROM public.clarify_drafts d WHERE d.id = p_draft; -- no lock: read only to name the rows
    PERFORM public._clarify_hold_mirror(v_conv, v_root); -- P1733 r9: before _clarify_complete locks the draft
  END IF;
  v_out := public._clarify_complete(p_draft, p_result, p_usd, p_run);
  IF p_topics IS NOT NULL AND v_out ->> 'status' IN ('done', 'refused') THEN
    BEGIN
      PERFORM public._clarify_topics_store(p_draft, p_run, p_topics, p_kept);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'clarify topics: store failed (%)', SQLSTATE;
      v_out := v_out || jsonb_build_object('topics_error', SQLSTATE); -- P1733 r4: the edge function logs this code; the draft is unaffected
    END;
  END IF;
  -- P1632: the plan for the other half. Reasons come from the topic the draft is about: the picked topic's stored ones, or a press's drafted topic, else the first topic that has any.
  IF v_out ->> 'status' IN ('done', 'refused') AND (v_rd.topic_pick OR v_rd.is_press) THEN -- P1632
    BEGIN -- P1632
      IF v_rd.topic_pick THEN -- P1632
        SELECT t.reason_ids INTO v_ids FROM public.clarify_topics t WHERE t.draft_id = p_draft LIMIT 1; -- P1632
      ELSIF jsonb_typeof(p_topics) = 'array' THEN -- P1632
        SELECT ARRAY(SELECT CASE WHEN jsonb_typeof(r) = 'string' AND (r #>> '{}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN (r #>> '{}')::uuid END -- P1632
                       FROM jsonb_array_elements(x.e -> 'reason_row_ids') r) INTO v_ids -- P1632
          FROM jsonb_array_elements(p_topics) WITH ORDINALITY AS x(e, o) -- P1632
         WHERE jsonb_typeof(x.e) = 'object' AND jsonb_typeof(x.e -> 'reason_row_ids') = 'array' -- P1632
           AND (COALESCE(x.e -> 'drafted' = 'true'::jsonb, false) -- P1632: a drafted topic without reasons means none: another topic's reason is not this point's
                OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_topics) z WHERE jsonb_typeof(z) = 'object' AND z -> 'drafted' = 'true'::jsonb)) -- P1632
         ORDER BY jsonb_array_length(x.e -> 'reason_row_ids') = 0, x.o LIMIT 1; -- P1632
      END IF; -- P1632
      v_ids := ARRAY(SELECT u FROM unnest(COALESCE(v_ids, '{}')) WITH ORDINALITY AS q(u, o) -- P1632: only rows this run read and kept
                      WHERE u IS NOT NULL AND u = ANY (COALESCE((SELECT d.sent_ids FROM public.clarify_drafts d WHERE d.id = p_draft), '{}')) AND (p_kept IS NULL OR u = ANY (p_kept)) ORDER BY o); -- P1632
      v_plan := public._clarify_story_plan(p_draft, v_ids); -- P1632
      v_out := v_out || jsonb_build_object('found_point', v_plan -> 'found_point', 'found_story', v_plan -> 'found_story', -- P1632
                                           'next_draft_id', v_plan -> 'next_draft_id', 'next_state', v_plan -> 'next_state'); -- P1632
    EXCEPTION WHEN OTHERS THEN -- P1632: the paid draft is never lost to its other half
      RAISE WARNING 'clarify story plan: failed (%)', SQLSTATE; -- P1632
      v_out := v_out || jsonb_build_object('plan_error', SQLSTATE); -- P1632
    END; -- P1632
  END IF; -- P1632
  RETURN v_out;
END;
$function$;
-- ==== _clarify_topics_store from 20261127090024_p1733_fix_round_13.sql  (3 defs)
CREATE OR REPLACE FUNCTION public._clarify_topics_store(p_draft uuid, p_run uuid, p_topics jsonb, p_kept uuid[])
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_d      public.clarify_drafts;
  v_scope  text;
  v_room   uuid;
  v_read   uuid[];
  v_start  timestamptz;
  v_oldest timestamptz;
  v_newest timestamptz;
  v_seat   uuid;
  v_since  timestamptz;
  v_pm     integer;
  v_pn     integer;
  v_set    uuid;
  v_cited  uuid[];
BEGIN
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft FOR UPDATE;
  IF NOT FOUND OR NOT v_d.is_press OR v_d.spend_id IS DISTINCT FROM p_run OR v_d.state NOT IN ('done', 'refused') THEN
    RETURN NULL;
  END IF;
  IF p_topics IS NULL OR jsonb_typeof(p_topics) <> 'array' OR jsonb_array_length(p_topics) = 0 THEN
    RETURN NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM public.clarify_topic_sets s WHERE s.press_draft_id = p_draft) THEN
    RETURN NULL;
  END IF;
  SELECT COALESCE(t.scope, 'message'), t.recording_room_id INTO v_scope, v_room FROM public.clarify_threads t WHERE t.root_id = v_d.thread_root_id;
  v_scope := COALESCE(v_scope, 'message');
  IF EXISTS (SELECT 1 FROM public.clarify_sources fs WHERE fs.id = v_d.source_file_id AND fs.kind = 'file') THEN -- P1632
    v_scope := 'file'; -- P1632
  END IF; -- P1632
  v_read := CASE WHEN p_kept IS NULL THEN v_d.sent_ids ELSE ARRAY(SELECT u FROM unnest(v_d.sent_ids) u WHERE u = ANY (p_kept)) END;
  IF COALESCE(cardinality(v_read), 0) = 0 THEN
    RETURN NULL;
  END IF;

  -- the partial-read line (spec Solution 6): only where older lines existed and were not read. It may over-report (an older line the press would not have read
  -- anyway), never under-report; the sentence stays true either way ("Read the last ~N minutes." / "Read the latest N messages.").
  IF v_scope = 'recording' THEN
    IF v_room IS NULL THEN
      RETURN NULL;
    END IF;
    SELECT min(x.spoken_at) INTO v_start FROM public.transcribe_messages x WHERE x.room_id = v_room;
    SELECT min(x.spoken_at), max(x.spoken_at) INTO v_oldest, v_newest FROM public.transcribe_messages x WHERE x.id = ANY (v_read);
    SELECT m.id INTO v_seat FROM public.transcribe_room_members m WHERE m.room_id = v_room AND m.profile_id = v_d.owner_id;
    IF cardinality(v_read) < cardinality(v_d.sent_ids) OR EXISTS (
         SELECT 1 FROM public.transcribe_messages x
          WHERE x.room_id = v_room AND x.spoken_at < v_oldest AND NULLIF(btrim(x.text), '') IS NOT NULL
            AND ((v_d.rec_kind = 'round' AND x.dest_kind = 'round' AND x.dest_round_id = v_d.rec_round_id AND x.dest_table_no = v_d.rec_table_no)
                 OR (v_d.rec_kind = 'own' AND x.member_id = v_seat)
                 OR v_d.rec_kind = 'room')) THEN
      v_pm := GREATEST(1, ceil(extract(epoch FROM (v_newest - v_oldest)) / 60))::integer;
    END IF;
  ELSIF v_scope IN ('chat', 'thread', 'message') THEN -- P1733 r4: a message press reads its surrounding chat too, and the trim can drop it
    SELECT min(m.created_at) INTO v_oldest FROM public.chat_messages m WHERE m.id = ANY (v_read);
    v_since := public._chat_access_since(v_d.source_conversation_id, v_d.owner_id);
    IF cardinality(v_read) < cardinality(v_d.sent_ids) OR EXISTS (
         SELECT 1 FROM public.chat_messages x
          WHERE x.conversation_id = v_d.source_conversation_id AND x.kind = 'message' AND x.deleted_at IS NULL
            AND x.created_at < v_oldest AND (v_since IS NULL OR x.created_at >= v_since)) THEN
      v_pn := cardinality(v_read);
    END IF;
  END IF;

  INSERT INTO public.clarify_topic_sets (owner_id, thread_root_id, press_draft_id, mirror_conversation_id, source_conversation_id, source_message_id, scope,
                                          room_id, rec_start, read_ids, derived_refs, partial_minutes, partial_messages,
                                          press_created_at, press_id, -- P1733 r13
                                          source_id) -- P1632: the set goes when the file or pasted conversation it was made from goes
  VALUES (v_d.owner_id, v_d.thread_root_id, v_d.id, v_d.mirror_conversation_id, v_d.source_conversation_id, v_d.source_message_id, v_scope,
          v_room, v_start, v_read, v_d.derived_refs, v_pm, v_pn,
          v_d.created_at, v_d.id, -- P1632
          (SELECT fs.id FROM public.clarify_source_lines l JOIN public.clarify_sources fs ON fs.id = l.source_id WHERE l.id = ANY (v_read) ORDER BY fs.expires_at, fs.id LIMIT 1)) -- P1632; P1733 r13: the press's place in the thread, kept when its card is deleted
  RETURNING id INTO v_set;
  PERFORM public._clarify_topics_add(v_set, p_topics, 0, CASE WHEN v_d.state = 'done' THEN v_d.id END);
  IF NOT EXISTS (SELECT 1 FROM public.clarify_topics t WHERE t.set_id = v_set) THEN
    DELETE FROM public.clarify_topic_sets s WHERE s.id = v_set; -- the set this call just made, empty
    RETURN NULL;
  END IF;
  -- the drafted point is one of the topics: when the model marked none, it is the topic that shares the most rows with the draft's cited lines
  IF v_d.state = 'done' AND NOT EXISTS (SELECT 1 FROM public.clarify_topics t WHERE t.draft_id = v_d.id) THEN
    v_cited := ARRAY(SELECT (e #>> '{}')::uuid FROM jsonb_array_elements(COALESCE(v_d.cited -> 'a', '[]'::jsonb) || COALESCE(v_d.cited -> 'b', '[]'::jsonb)) e);
    UPDATE public.clarify_topics t SET draft_id = v_d.id
     WHERE t.id = (SELECT c.id FROM public.clarify_topics c
                    WHERE c.set_id = v_set AND c.row_ids && v_cited
                    ORDER BY (SELECT count(*) FROM unnest(c.row_ids) u WHERE u = ANY (v_cited)) DESC, c.position
                    LIMIT 1);
  END IF;
  RETURN v_set;
END;
$function$;
-- ==== _clarify_topics_add from 20261127055044_p1733_fix_round_3.sql  (2 defs)
CREATE OR REPLACE FUNCTION public._clarify_topics_add(p_set uuid, p_topics jsonb, p_run integer, p_drafted uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  c_uuid   constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_s      public.clarify_topic_sets;
  v_el     jsonb;
  v_label  text;
  v_ids    uuid[];
  v_quote  text;
  v_first  timestamptz;
  v_minute integer;
  v_pos    integer;
  v_link   boolean;
  v_linked boolean := false;
  v_added  integer := 0;
BEGIN
  SELECT s.* INTO v_s FROM public.clarify_topic_sets s WHERE s.id = p_set;
  IF NOT FOUND OR p_topics IS NULL OR jsonb_typeof(p_topics) <> 'array' THEN
    RETURN 0;
  END IF;
  SELECT COALESCE(max(t.position), 0) INTO v_pos FROM public.clarify_topics t WHERE t.set_id = p_set;
  FOR v_el IN SELECT x.e FROM jsonb_array_elements(p_topics) WITH ORDINALITY AS x(e, o) ORDER BY x.o LIMIT 20 LOOP
    EXIT WHEN v_added >= 5;
    CONTINUE WHEN jsonb_typeof(v_el) <> 'object';
    CONTINUE WHEN jsonb_typeof(v_el -> 'label') IS DISTINCT FROM 'string' OR jsonb_typeof(v_el -> 'row_ids') IS DISTINCT FROM 'array';
    v_label := btrim(left(btrim(regexp_replace(replace(v_el ->> 'label', '#', ''), '[[:space:]]+', ' ', 'g')), 80));
    CONTINUE WHEN v_label = '';
    -- the cast runs only inside the CASE, on text that has the shape of a uuid
    v_ids := ARRAY(
      SELECT q.u FROM (
        SELECT DISTINCT CASE WHEN jsonb_typeof(e) = 'string' AND (e #>> '{}') ~* c_uuid THEN (e #>> '{}')::uuid END AS u
          FROM jsonb_array_elements(v_el -> 'row_ids') e) q
       WHERE q.u IS NOT NULL AND q.u = ANY (v_s.read_ids)
       ORDER BY q.u LIMIT 20);
    CONTINUE WHEN cardinality(v_ids) = 0;
    v_quote := CASE WHEN jsonb_typeof(v_el -> 'quote') = 'string' THEN NULLIF(btrim(v_el ->> 'quote'), '') END;
    IF v_quote IS NOT NULL AND (char_length(v_quote) > 300 OR NOT (
         EXISTS (SELECT 1 FROM public.clarify_source_lines sl WHERE sl.id = ANY (v_ids) AND sl.owner_id = v_s.owner_id AND strpos(sl.text, v_quote) > 0) OR -- P1632
         (v_s.scope <> 'recording' AND EXISTS (SELECT 1 FROM public.chat_messages m
                                                WHERE m.id = ANY (v_ids) AND strpos(COALESCE(public._clarify_row_text(m), ''), v_quote) > 0))
         OR (v_s.scope = 'recording' AND EXISTS (SELECT 1 FROM public.transcribe_messages x WHERE x.id = ANY (v_ids) AND strpos(x.text, v_quote) > 0)))) THEN
      v_quote := NULL;
    END IF;
    CONTINUE WHEN EXISTS (SELECT 1 FROM public.clarify_topics t WHERE t.set_id = p_set AND t.row_ids = v_ids AND t.quote IS NOT DISTINCT FROM v_quote);
    v_minute := NULL;
    IF v_s.scope = 'recording' AND v_s.rec_start IS NOT NULL THEN
      SELECT min(x.spoken_at) INTO v_first FROM public.transcribe_messages x WHERE x.id = ANY (v_ids);
      IF v_first IS NOT NULL THEN
        v_minute := GREATEST(0, floor(extract(epoch FROM (v_first - v_s.rec_start)) / 60))::integer;
      END IF;
    END IF;
    v_link := p_drafted IS NOT NULL AND NOT v_linked AND COALESCE((v_el -> 'drafted') = 'true'::jsonb, false); -- P1733 r3
    v_pos := v_pos + 1;
    INSERT INTO public.clarify_topics (set_id, position, label, row_ids, quote, anchor_minute, run, draft_id, reason_ids) -- P1632
    VALUES (p_set, v_pos, v_label, v_ids, v_quote, v_minute, p_run, CASE WHEN v_link THEN p_drafted END,
            public._clarify_reason_rows(ARRAY(SELECT q.u FROM ( -- P1632: only rows this set read; everyone else's are dropped in _clarify_reason_rows
              SELECT CASE WHEN jsonb_typeof(e) = 'string' AND (e #>> '{}') ~* c_uuid THEN (e #>> '{}')::uuid END AS u, o -- P1632
                FROM jsonb_array_elements(CASE WHEN jsonb_typeof(v_el -> 'reason_row_ids') = 'array' THEN v_el -> 'reason_row_ids' ELSE '[]'::jsonb END) WITH ORDINALITY AS r(e, o)) q -- P1632
             WHERE q.u = ANY (v_s.read_ids) ORDER BY q.o), v_s.owner_id, v_s.thread_root_id)); -- P1632
    v_linked := v_linked OR v_link;
    v_added := v_added + 1;
  END LOOP;
  RETURN v_added;
END;
$function$;
-- ==== _clarify_topic_rows from 20261127052608_p1733_clarify_topics.sql  (1 defs)
CREATE OR REPLACE FUNCTION public._clarify_topic_rows(p_set uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_s      public.clarify_topic_sets;
  v_since  timestamptz;
  v_seat   uuid;
  v_live   uuid[];
  v_locked uuid[];
  v_rows   jsonb;
  v_refs   text[];
  v_mirror boolean;
  v_warn   boolean := true;
  v_flive  uuid[]; -- P1632
  v_flock  uuid[]; -- P1632
BEGIN
  SELECT s.* INTO v_s FROM public.clarify_topic_sets s WHERE s.id = p_set;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'gone', 'code', 'source_gone');
  END IF;
  v_since := public._chat_access_since(v_s.source_conversation_id, v_s.owner_id);
  IF v_since IS NULL THEN
    RETURN jsonb_build_object('status', 'gone', 'code', 'no_access');
  END IF;
  IF v_s.scope = 'recording' THEN
    SELECT m.id INTO v_seat FROM public.transcribe_room_members m WHERE m.room_id = v_s.room_id AND m.profile_id = v_s.owner_id;
    IF v_seat IS NULL THEN
      RETURN jsonb_build_object('status', 'gone', 'code', 'no_access');
    END IF;
    v_live := ARRAY(SELECT x.id FROM public.transcribe_messages x
                     WHERE x.id = ANY (v_s.read_ids) AND x.room_id = v_s.room_id AND NULLIF(btrim(x.text), '') IS NOT NULL);
    SELECT COALESCE(array_agg(q.id), '{}') INTO v_locked FROM (
      SELECT x.id FROM public.transcribe_messages x WHERE x.id = ANY (v_live) ORDER BY x.spoken_at, x.id FOR SHARE SKIP LOCKED) q;
    SELECT COALESCE(jsonb_agg(jsonb_build_object('id', t.id, 'text', left(t.text, 4000)) ORDER BY t.spoken_at, t.id), '[]'::jsonb)
      INTO v_rows FROM public.transcribe_messages t WHERE t.id = ANY (v_locked);
    SELECT array_remove(array_agg(DISTINCT public._chat_author_ref(m.profile_id)), NULL) INTO v_refs
      FROM public.transcribe_room_members m
     WHERE m.id IN (SELECT t.member_id FROM public.transcribe_messages t WHERE t.id = ANY (v_locked));
  ELSE
    SELECT COALESCE((SELECT c.kind = 'mirror' AND c.owner_id = v_s.owner_id FROM public.chat_conversations c WHERE c.id = v_s.source_conversation_id), false) INTO v_mirror;
    v_live := ARRAY(SELECT m.id FROM public.chat_messages m
                     WHERE m.id = ANY (v_s.read_ids) AND m.conversation_id = v_s.source_conversation_id
                       AND m.deleted_at IS NULL AND m.created_at >= v_since AND public._clarify_row_text(m) IS NOT NULL);
    SELECT COALESCE(array_agg(q.id), '{}') INTO v_locked FROM (
      SELECT m.id FROM public.chat_messages m WHERE m.id = ANY (v_live) ORDER BY m.created_at, m.id FOR SHARE SKIP LOCKED) q;
    SELECT COALESCE(jsonb_agg(jsonb_build_object('id', t.id, 'text', left(public._clarify_row_text(t), 4000)) ORDER BY t.created_at, t.id), '[]'::jsonb)
      INTO v_rows FROM public.chat_messages t WHERE t.id = ANY (v_locked);
    SELECT array_remove(array_agg(DISTINCT public._chat_author_ref(t.author_id)), NULL) INTO v_refs
      FROM public.chat_messages t WHERE t.id = ANY (v_locked) AND t.author_id IS NOT NULL;
    -- the Public warning is skipped only as _clarify_begin skips it: the owner's own Mirror, every row read a typed message or voice note of the owner's own
    v_warn := NOT (v_mirror AND cardinality(v_locked) > 0 AND NOT EXISTS (
      SELECT 1 FROM public.chat_messages w
       WHERE w.id = ANY (v_locked)
         AND NOT (w.kind = 'message' AND w.author_id = v_s.owner_id AND w.is_transcription = false
                  AND w.forwarded_from_message_id IS NULL AND w.attachment_id IS NULL)));
    -- P1632: the lines of a file or pasted conversation of the owner's that the set read
    v_flive := ARRAY(SELECT l.id FROM public.clarify_source_lines l JOIN public.clarify_sources fs ON fs.id = l.source_id -- P1632
                      WHERE l.id = ANY (v_s.read_ids) AND fs.owner_id = v_s.owner_id AND fs.thread_root_id = v_s.thread_root_id AND fs.expires_at > now() -- P1632
                        AND NOT EXISTS (SELECT 1 FROM public.chat_messages dm WHERE dm.id = fs.message_id AND dm.deleted_at IS NOT NULL)); -- P1632
    IF cardinality(v_flive) > 0 THEN -- P1632
      SELECT COALESCE(array_agg(q.id), '{}') INTO v_flock FROM ( -- P1632
        SELECT l.id FROM public.clarify_source_lines l WHERE l.id = ANY (v_flive) ORDER BY l.source_id, l.n FOR SHARE SKIP LOCKED) q; -- P1632
      SELECT v_rows || COALESCE(jsonb_agg(jsonb_build_object('id', l.id, 'text', l.text) ORDER BY l.source_id, l.n), '[]'::jsonb) INTO v_rows -- P1632
        FROM public.clarify_source_lines l WHERE l.id = ANY (v_flock); -- P1632
      v_live := v_live || v_flive; -- P1632
      v_locked := v_locked || v_flock; -- P1632
      v_warn := true; -- P1632
    END IF; -- P1632
  END IF;
  IF NOT pg_try_advisory_xact_lock_shared(hashtext('p1520_mirror_context')) THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;
  RETURN jsonb_build_object('status', 'ok', 'rows', v_rows, 'ids', to_jsonb(v_locked), 'live', to_jsonb(v_live),
                            'refs', to_jsonb(COALESCE(v_refs, '{}')), 'warn', v_warn);
END;
$function$;
-- ==== _clarify_more_begin from 20261127092014_p1733_fix_round_14.sql  (4 defs)
CREATE OR REPLACE FUNCTION public._clarify_more_begin(p_set uuid, p_owner uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_s     public.clarify_topic_sets;
  v_r     jsonb;
  v_src   jsonb;
  v_chat  jsonb;
  v_shown jsonb;
  v_usd   numeric;
  v_spend uuid;
BEGIN
  SELECT s.* INTO v_s FROM public.clarify_topic_sets s WHERE s.id = p_set FOR UPDATE; -- P1733 r9: own set first, before the sweep holds any other
  IF NOT FOUND OR v_s.owner_id IS DISTINCT FROM p_owner THEN
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  -- P1733 r14: a set the read no longer shows (a newer press or a newer set of its owner in its thread, as in get_clarify_topics since round 13)
  -- spends nothing: a tab still showing the old list would pay for topics nobody sees (Codex r14b #2)
  IF EXISTS (SELECT 1 FROM public.clarify_drafts n WHERE n.thread_root_id = v_s.thread_root_id AND n.owner_id = v_s.owner_id AND n.is_press -- P1733 r14
               AND (n.created_at, n.id) > (v_s.press_created_at, v_s.press_id)) -- P1733 r14
     OR EXISTS (SELECT 1 FROM public.clarify_topic_sets o WHERE o.thread_root_id = v_s.thread_root_id AND o.owner_id = v_s.owner_id -- P1733 r14
               AND (o.press_created_at, o.press_id) > (v_s.press_created_at, v_s.press_id)) THEN -- P1733 r14
    RETURN jsonb_build_object('status', 'gone'); -- P1733 r14
  END IF; -- P1733 r14
  PERFORM public._clarify_topics_sweep(p_owner); -- P1733 r9: after the own lock; SKIP LOCKED, so it never waits
  SELECT s.* INTO v_s FROM public.clarify_topic_sets s WHERE s.id = p_set; -- P1733 r9: the sweep may have failed this set
  IF v_s.more_state = 'running' THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;
  IF v_s.more_state = 'exhausted' THEN
    RETURN jsonb_build_object('status', 'exhausted');
  END IF;
  IF v_s.more_runs >= 3 THEN
    RETURN jsonb_build_object('status', 'cap_reached');
  END IF;
  v_r := public._clarify_topic_rows(p_set);
  IF v_r ->> 'status' = 'busy' OR (v_r ->> 'status' = 'ok' AND jsonb_array_length(v_r -> 'rows') = 0 AND jsonb_array_length(v_r -> 'live') > 0) THEN
    RETURN jsonb_build_object('status', 'busy', 'reason', 'locked');
  END IF;
  IF v_r ->> 'status' <> 'ok' OR jsonb_array_length(v_r -> 'rows') = 0 THEN
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('label', t.label, 'row_ids', to_jsonb(t.row_ids)) ORDER BY t.position), '[]'::jsonb)
    INTO v_shown FROM public.clarify_topics t WHERE t.set_id = p_set;
  SELECT x.e INTO v_src FROM jsonb_array_elements(v_r -> 'rows') WITH ORDINALITY AS x(e, o) ORDER BY x.o DESC LIMIT 1;
  SELECT COALESCE(jsonb_agg(x.e ORDER BY x.o), '[]'::jsonb) INTO v_chat FROM jsonb_array_elements(v_r -> 'rows') WITH ORDINALITY AS x(e, o); -- P1733 r1: every row of the set, the source row included, in time order

  v_usd := (public._mirror_limits() ->> 'canvas_max_usd')::numeric;
  v_spend := public._mirror_reserve(p_owner, 'canvas', v_usd);
  IF v_spend IS NULL THEN
    UPDATE public.clarify_topic_sets s SET more_state = 'capped', more_error = 'cap', updated_at = now() WHERE s.id = p_set;
    RETURN jsonb_build_object('status', 'capped');
  END IF;
  UPDATE public.clarify_topic_sets s
     SET more_state = 'running', more_spend_id = v_spend, more_started_at = now(), more_error = NULL, updated_at = now()
   WHERE s.id = p_set;
  RETURN jsonb_build_object(
    'status', 'run',
    'set_id', p_set,
    'draft_id', p_set,
    'run_token', v_spend,
    'owner_id', p_owner,
    'reserved_usd', v_usd,
    'owner_instruction', NULL,
    'source_message', v_src || jsonb_build_object('is_pressed', true),
    'thread', '[]'::jsonb,
    'surrounding_chat', v_chat,
    'already_drafted', '[]'::jsonb,
    'scope', 'topics_more',
    'rows_kind', CASE WHEN v_s.scope = 'recording' THEN 'recording' ELSE 'text' END,
    'shown_topics', v_shown);
END;
$function$;
-- ==== get_clarify_topics from 20261127090024_p1733_fix_round_13.sql  (6 defs)
CREATE OR REPLACE FUNCTION public.get_clarify_topics(p_thread_root uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
             'id', s.id,
             'press_draft_id', s.press_draft_id,
             'scope', s.scope,
             'created_at', s.created_at,
             'partial_minutes', s.partial_minutes,
             'partial_messages', s.partial_messages,
             'more_runs', s.more_runs,
             -- a run nobody finished within the window reads as failed; the next press settles it (_clarify_topics_sweep)
             'more_state', CASE WHEN s.more_state = 'running' AND s.more_started_at < now() - interval '5 minutes' THEN 'failed' ELSE s.more_state END,
             'topics', COALESCE((
               SELECT jsonb_agg(jsonb_build_object('id', t.id, 'label', t.label,
                                                   'quote', CASE WHEN t.quote IS NOT NULL AND EXISTS ( -- P1733 r2: only while a row the owner can read now holds it
                                                              SELECT 1 FROM jsonb_array_elements(public._clarify_cited_rows(to_jsonb(t.row_ids), v_uid) -- P1733 r2
                                                                                               || public._clarify_cited_recording_rows(to_jsonb(t.row_ids), v_uid) || public._clarify_cited_file_lines(to_jsonb(t.row_ids), v_uid)) AS r(e) -- P1733 r2; P1632
                                                               WHERE strpos(r.e ->> 'text', t.quote) > 0) THEN t.quote END, -- P1733 r2
                                                   'anchor_minute', t.anchor_minute, 'run', t.run,
                                                   'draft_id', t.draft_id, 'draft_state', d.state) ORDER BY t.position)
                 FROM public.clarify_topics t LEFT JOIN public.clarify_drafts d ON d.id = t.draft_id
                WHERE t.set_id = s.id), '[]'::jsonb))
           ORDER BY s.press_created_at, s.press_id) -- P1733 r13
      FROM public.clarify_topic_sets s
     WHERE s.thread_root_id = p_thread_root AND s.owner_id = v_uid
       -- P1733 r10: only the thread's newest press may show its set; a newer press, whatever its outcome, hides the older list.
       -- P1733 r13: compared by the press's own place (press_created_at, press_id), copied onto the set when it was stored, so a deleted press card or a
       -- retried press (same row, same created_at, a later set) does not change which list is the newest
       AND NOT EXISTS (SELECT 1 FROM public.clarify_drafts n -- P1733 r13
                        WHERE n.thread_root_id = s.thread_root_id AND n.owner_id = s.owner_id AND n.is_press -- P1733 r13
                          AND (n.created_at, n.id) > (s.press_created_at, s.press_id)) -- P1733 r13
       AND NOT EXISTS (SELECT 1 FROM public.clarify_topic_sets o -- P1733 r13: a newer press's set, also after that press's card was deleted
                        WHERE o.thread_root_id = s.thread_root_id AND o.owner_id = s.owner_id -- P1733 r13
                          AND (o.press_created_at, o.press_id) > (s.press_created_at, s.press_id))), '[]'::jsonb); -- P1733 r12
END;
$function$;
-- ==== get_clarify_thread from 20261125144241_p1722_fix_round_1.sql  (6 defs)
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
        'source_kind', (SELECT c.kind FROM public.chat_conversations c WHERE c.id = d.source_conversation_id), -- P1631 publish: a Mirror-sourced card has no chat to publish into
        'published', COALESCE((SELECT jsonb_agg(jsonb_build_object('conversation_id', s.conversation_id, 'message_id', s.message_id) ORDER BY s.created_at) -- P1631 publish
                                 FROM public.point_chat_shares s JOIN public.chat_messages m ON m.id = s.message_id -- P1631 publish
                                WHERE s.point_id = p.id AND m.deleted_at IS NULL AND m.attachment_kind = 'point' AND m.attachment_id = s.point_id), '[]'::jsonb), -- P1631 publish
        'visibility', d.visibility, -- P1722: the owner's choice for this card, private until they switch it
        'ever_published', (d.first_published_at IS NOT NULL OR EXISTS (SELECT 1 FROM public.point_chat_shares s2 WHERE s2.point_id = d.point_id)), -- P1722: a card of a draft that was ever posted can no longer change visibility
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
    'message_limit', CASE WHEN EXISTS (SELECT 1 FROM public.clarify_threads t WHERE t.root_id = p_thread_root AND t.owner_id = v_uid) THEN public._clarify_message_limit(p_thread_root, v_uid) END); -- P1632
END;
$function$
 ;
-- ==== _canvas_draft_material_expire from 20261030080000_p1536_v6_engine.sql  (1 defs)
CREATE OR REPLACE FUNCTION public._canvas_draft_material_expire()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  n integer;
BEGIN
  -- ONE statement, no advisory lock. The rows it deletes are already unreadable by time: every reader of the extracted text either
  -- is an open draft (no expiry), or checks material_until < now() first (the fork refuses 'expired'; the offers settlement and the
  -- state read compare material_until too), and the one direct read, the owner's list of labels and sizes, never carries the text.
  -- So the job needs no owner lock, and it can never be pushed past the 30 days by a busy owner (material_until is 719 hours after
  -- Publish; the hourly run deletes within the next hour). A fork never copies a partial set: it share-locks the source's rows first
  -- and refuses 'expired' if any listed row is gone or the time has passed.
  -- The rows are locked first, in id order (a fork locks the same rows FOR SHARE in the same order), so this statement waits for a
  -- fork that is copying them and cannot cross with it; it holds no lock but these row locks.
  WITH doomed AS (
    SELECT m.id FROM public.canvas_draft_material m
      JOIN public.canvas_drafts d ON d.id = m.draft_id
     WHERE d.state = 'published' AND d.material_until IS NOT NULL AND d.material_until < now()
     ORDER BY m.id FOR UPDATE OF m)
  DELETE FROM public.canvas_draft_material m USING doomed WHERE m.id = doomed.id;
  GET DIAGNOSTICS n = ROW_COUNT;
  BEGIN -- P1632: the same hourly job removes files and pasted conversations after 30 days; a failure here never undoes the deletes above
    n := n + public._clarify_source_expire(); -- P1632
  EXCEPTION WHEN OTHERS THEN -- P1632
    RAISE WARNING 'clarify source expiry failed (%)', SQLSTATE; -- P1632
  END; -- P1632
  RETURN n;
END;
$$;
-- ==== _clarify_erase_person from 20261127060504_p1733_fix_round_4.sql  (8 defs)
CREATE OR REPLACE FUNCTION public._clarify_erase_person(p_uid uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ref    text := public._chat_author_ref(p_uid);
  v_points uuid[];
  v_found  boolean; -- P1733 r4
BEGIN
  PERFORM 1 FROM public.clarify_drafts d WHERE d.derived_refs @> ARRAY[v_ref] ORDER BY d.id FOR UPDATE;
  v_found := FOUND; -- P1733 r4
  -- P1733: a topic set that read the erased person's words goes whole (its labels and quotes are made from them), and so do the erased person's own sets;
  -- P1733 r4: after the draft lock above, so a press that was finishing (it holds its draft) has committed its set and this statement sees it; the sets are
  -- then locked before their spend rows, the order a "Show 5 more" completion takes them in
  PERFORM 1 FROM public.clarify_topic_sets ts WHERE ts.derived_refs @> ARRAY[v_ref] OR ts.owner_id = p_uid ORDER BY ts.id FOR UPDATE; -- P1733 r4
  UPDATE public.mirror_ai_spend s SET actual_usd = s.reserved_usd, state = 'settled', settled_at = now() -- P1733: an in-flight "Show 5 more" is charged in full
   WHERE s.state = 'reserved' AND s.id IN (SELECT ts.more_spend_id FROM public.clarify_topic_sets ts WHERE (ts.derived_refs @> ARRAY[v_ref] OR ts.owner_id = p_uid) AND ts.more_state = 'running'); -- P1733
  DELETE FROM public.clarify_topic_sets ts WHERE ts.derived_refs @> ARRAY[v_ref] OR ts.owner_id = p_uid; -- P1733
  -- P1632: the erased person's own files, pasted conversations and story starts (also gone with their Mirror; explicit, so no copy depends on the order of an erase)
  DELETE FROM public.clarify_sources cs WHERE cs.owner_id = p_uid; -- P1632
  DELETE FROM public.clarify_thread_starts ts WHERE ts.owner_id = p_uid; -- P1632
  IF NOT v_found THEN -- P1733 r4
    RETURN;
  END IF;
  -- a refused draft's suggestions are model text made from the erased person's words: cleared on every draft that is not in flight (an in-flight draft is failed and cleared below) -- P1631 erase scoped
  UPDATE public.clarify_drafts d SET suggestions = NULL -- P1631 erase scoped
   WHERE d.derived_refs @> ARRAY[v_ref] AND d.suggestions IS NOT NULL AND d.state NOT IN ('queued', 'running'); -- P1631 erase scoped
  -- a draft that read the erased person's words keeps its state and point (the point is its author's sentence): only the ref leaves it, so the statements below see only drafts whose run is in flight -- P1631 erase keeps held points
  -- P1722 S7: except a draft behind a PUBLIC point. That point stays readable (public-point erasure rule), but anyone can read it, so the draft shows as erased and the ref stays for the statements below
  UPDATE public.clarify_drafts d SET derived_refs = array_remove(d.derived_refs, v_ref) -- P1631 erase keeps held points
   WHERE d.derived_refs @> ARRAY[v_ref] AND d.state NOT IN ('queued', 'running') -- P1631 erase keeps held points
     AND NOT EXISTS (SELECT 1 FROM public.points pu WHERE pu.id = d.point_id AND pu.visibility = 'public'::public.content_visibility); -- P1722 S7
  SELECT COALESCE(array_agg(d.point_id), '{}') INTO v_points
    FROM public.clarify_drafts d WHERE d.derived_refs @> ARRAY[v_ref] AND d.point_id IS NOT NULL;
  -- a run in flight is dead: its reservation is charged in full (the model may have been called), as the sweep does; the run's late completion settles nothing twice -- P1631
  UPDATE public.mirror_ai_spend s SET actual_usd = s.reserved_usd, state = 'settled', settled_at = now() -- P1631
   WHERE s.state = 'reserved' AND s.id IN (SELECT d.spend_id FROM public.clarify_drafts d -- P1631
                                           WHERE d.derived_refs @> ARRAY[v_ref] AND d.state = 'running' AND d.spend_id IS NOT NULL); -- P1631
  UPDATE public.clarify_drafts d
     SET state = 'failed', error_code = 'erased',
         point_id = CASE WHEN EXISTS (SELECT 1 FROM public.points pu WHERE pu.id = d.point_id AND pu.visibility = 'public'::public.content_visibility) THEN d.point_id END, -- P1722 S7: the pointer to a public point stays (the letter guards read it)
         suggestions = NULL, cited = NULL,
         derived_refs = '{}', sent_ids = '{}', updated_at = now()
   WHERE d.derived_refs @> ARRAY[v_ref];
  DELETE FROM public.points p WHERE p.id = ANY (v_points) AND p.visibility = 'private'::public.content_visibility; -- P1631 r2: whoever holds a position on it, it is derived from the erased words; positions go with it
END;
$$;
-- ==== clarify_topic_pick from 20261127075110_p1733_fix_round_9.sql  (3 defs)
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
  IF v_t.draft_id IS NOT NULL THEN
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
-- ==== clarify_publish from 20261125155646_p1722_fix_round_6.sql  (9 defs)
CREATE OR REPLACE FUNCTION public.clarify_publish(p_draft uuid, p_client_id uuid DEFAULT NULL::uuid, p_visibility text DEFAULT 'private', p_warning_ack boolean DEFAULT false, p_expected_statement text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp' -- P1722 X3: the older trigger functions on points and story_points name `points` unqualified (see the header); every reference below is still schema-qualified
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_d      public.clarify_drafts;
  v_p      public.points;
  v_pos   public.point_positions."position"%TYPE;
  v_has_pos boolean;
  v_kind   text;
  v_thread uuid;
  v_live   public.chat_messages;
  v_mirror boolean := false;
  v_new    uuid;
  v_res    jsonb;
  v_code   text;
  v_tags   text[];
  v_lk     jsonb; -- P1632
  v_off    jsonb; -- P1632
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  IF p_visibility IS NULL OR p_visibility NOT IN ('private', 'public') THEN
    RAISE EXCEPTION 'clarify: bad visibility' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('p1631:clarify:' || v_uid::text, 0));
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft AND d.owner_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'clarify: draft not available' USING ERRCODE = '42501';
  END IF;
  IF v_d.state <> 'done' OR v_d.point_id IS NULL OR v_d.kind <> 'point' OR v_d.waiting THEN -- P1632
    RETURN jsonb_build_object('status', 'refused', 'code', 'no_point');
  END IF;
  -- Z2: the owner's position row is locked first, as the position path does (it locks the position, then the point). R1: it is read and locked once; the public copy below is made from this value,
  -- so a withdrawal cannot slip in between the check and the copy. A missing position is answered `no_position` further down, in its old place in the order of checks.
  SELECT pp."position" INTO v_pos FROM public.point_positions pp
   WHERE pp.point_id = v_d.point_id AND pp.user_id = v_uid
   FOR UPDATE;
  v_has_pos := FOUND;
  -- P1722: the draft's point is private until a Public publish replaces it, and public after (a retry, or a re-post of a deleted public card)
  SELECT p.* INTO v_p FROM public.points p
   WHERE p.id = v_d.point_id AND p.first_validator_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'no_point');
  END IF;
  -- S2: a card already posted for this point in the source chat is the answer to a retry, before any check that the draft's later life may have changed
  SELECT m.* INTO v_live
    FROM public.point_chat_shares s JOIN public.chat_messages m ON m.id = s.message_id
   WHERE s.point_id = v_p.id AND s.conversation_id = v_d.source_conversation_id
     AND m.deleted_at IS NULL AND m.attachment_kind = 'point' AND m.attachment_id = s.point_id
   ORDER BY s.created_at DESC LIMIT 1;
  IF FOUND THEN
    UPDATE public.clarify_drafts d SET first_published_at = COALESCE(d.first_published_at, now()) WHERE d.id = v_d.id;
    v_lk := public._clarify_link_story(v_d, v_p.id); -- P1632: a retry checks the link, makes it when it is missing, never twice
    v_off := public._clarify_offer_second(v_d.id, true, NULL); -- P1632: and the offer, once
    RETURN jsonb_build_object('status', 'already', 'message_id', v_live.id, 'conversation_id', v_live.conversation_id, 'thread_root_id', v_live.thread_root_id,
                              'linked', v_lk -> 'linked', 'link_code', v_lk -> 'code', 'offer', v_off); -- P1632
  END IF;
  -- P1632: a locked point whose story is gone is private again, with the normal switch
  IF v_d.visibility_locked AND v_d.link_story_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.stories s WHERE s.id = v_d.link_story_id AND s.author_id = v_uid FOR SHARE) THEN -- P1632
    UPDATE public.clarify_drafts d SET visibility_locked = false, visibility = 'private', updated_at = now() WHERE d.id = v_d.id; -- P1632
    v_d.visibility_locked := false; -- P1632
    v_d.visibility := 'private'; -- P1632
  END IF; -- P1632
  -- Z1: the wording the screen showed is the wording published; another tab's edit answers `changed`
  IF p_expected_statement IS NOT NULL AND btrim(p_expected_statement) IS DISTINCT FROM btrim(v_p.statement) THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'changed');
  END IF;
  -- S4: what the user saw is what is published. A stale screen, or an old caller, never publishes something other than it showed.
  IF p_visibility IS DISTINCT FROM v_d.visibility THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'visibility_changed');
  END IF;
  IF v_d.visibility = 'public' AND v_p.visibility = 'private'::public.content_visibility AND v_d.public_warning_needed AND NOT COALESCE(p_warning_ack, false) THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'needs_warning');
  END IF;
  IF NOT public._clarify_is_latest(v_d) THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'earlier_version');
  END IF;
  IF NOT v_has_pos THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'no_position');
  END IF;
  SELECT c.kind INTO v_kind FROM public.chat_conversations c WHERE c.id = v_d.source_conversation_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'needs_target');
  END IF;
  IF v_kind = 'mirror' THEN -- P1722: the card goes back into the same Mirror main chat; no picker is needed. Only the owner's own Mirror can be a source.
    IF v_d.source_conversation_id IS DISTINCT FROM v_d.mirror_conversation_id THEN
      RETURN jsonb_build_object('status', 'refused', 'code', 'needs_target');
    END IF;
    v_mirror := true;
  END IF;
  IF NOT v_mirror THEN
    -- a reply in a thread publishes into that thread, while the thread root is still there and readable; anything else goes to the main chat
    SELECT r.id INTO v_thread
      FROM public.chat_messages s
      JOIN public.chat_messages r ON r.id = s.thread_root_id
     WHERE s.id = v_d.source_message_id AND r.conversation_id = v_d.source_conversation_id AND r.deleted_at IS NULL
       AND s.deleted_at IS NULL -- P1631 publish fixes: a deleted reply goes to the main chat
       AND r.thread_root_id IS NULL
       AND r.created_at >= COALESCE(public._chat_access_since(r.conversation_id, v_uid), 'infinity'::timestamptz);
    IF v_thread IS NULL AND COALESCE((SELECT t.scope FROM public.clarify_threads t WHERE t.root_id = v_d.thread_root_id), 'message') = 'thread' THEN -- P1631 into thread: a point about the whole thread
      SELECT s.id INTO v_thread FROM public.chat_messages s -- P1631 into thread: the pressed first message is the thread root
       WHERE s.id = v_d.source_message_id AND s.conversation_id = v_d.source_conversation_id AND s.deleted_at IS NULL -- P1631 into thread
         AND s.thread_root_id IS NULL -- P1631 into thread
         AND s.created_at >= COALESCE(public._chat_access_since(s.conversation_id, v_uid), 'infinity'::timestamptz); -- P1631 into thread
    END IF; -- P1631 into thread
  END IF; -- P1722: a Mirror source never posts into a thread (the Mirror agent answers inside a message's thread, which would otherwise route the card there)

  IF v_d.visibility = 'public' AND v_p.visibility = 'private'::public.content_visibility THEN
    -- S1: a point another account has answered is never replaced (the replacement deletes the private point and, with it, their positions and history). A card posted before P1722 whose
    -- message was hard-deleted leaves no share row, so this test is on the point itself.
    IF public._clarify_answered(v_p.id, v_uid) THEN
      RETURN jsonb_build_object('status', 'refused', 'code', 'answered');
    END IF;
    -- Public: a new public point replaces the private one, all inside one sub-block. A refusal at any step raises and the block rolls back, so a refused publish leaves the private
    -- point, the owner's position and the draft pointer exactly as they were (a returned 'refused' alone would not undo the writes before it).
    IF EXISTS (SELECT 1 FROM public.point_chat_shares x WHERE x.point_id = v_p.id)
       OR EXISTS (SELECT 1 FROM public.point_chat_stories x WHERE x.point_id = v_p.id)
       OR EXISTS (SELECT 1 FROM public.letter_point_responses x WHERE x.point_id = v_p.id)
       OR EXISTS (SELECT 1 FROM public.event_round_tables x WHERE x.topic_point_id = v_p.id)
       OR EXISTS (SELECT 1 FROM public.badge_points x WHERE x.point_id = v_p.id)
       OR v_p.superseded_by IS NOT NULL -- T1: deleting the private point would cut a supersede chain (incoming links SET NULL; the replacement carries no outgoing one)
       OR EXISTS (SELECT 1 FROM public.points x WHERE x.superseded_by = v_p.id) THEN -- T1
      RETURN jsonb_build_object('status', 'refused', 'code', 'point_linked');
    END IF;
    -- S8: the system tags the private point carries (the story st tags a link synced onto it) go to the public one; a canvas_ box tag cannot (a public point may not carry one)
    SELECT COALESCE(array_agg(t ORDER BY t), '{}') INTO v_tags FROM unnest(v_p.system_tags) t WHERE lower(t) NOT LIKE 'canvas\_%';
    BEGIN
      INSERT INTO public.points (statement, first_validator_id, visibility, tags, system_tags)
      VALUES (v_p.statement, v_uid, 'public'::public.content_visibility, COALESCE(v_p.tags, '{}'), v_tags)
      RETURNING id INTO v_new;
      -- one fresh owner position, the value read and locked above (the private point's history and any other position go with it)
      INSERT INTO public.point_positions (point_id, user_id, "position")
      VALUES (v_new, v_uid, v_pos);
      -- the owner's own links move to the public point (a private story may hold a public point; the reverse is what P586 forbids)
      UPDATE public.story_points sp SET point_id = v_new WHERE sp.point_id = v_p.id;
      UPDATE public.story_point_history h SET point_id = v_new WHERE h.point_id = v_p.id;
      UPDATE public.canvas_draft_points cp SET point_id = v_new WHERE cp.point_id = v_p.id;
      UPDATE public.canvas_added_stories cs SET point_id = v_new WHERE cs.point_id = v_p.id;
      UPDATE public.clarify_drafts d SET point_id = v_new, updated_at = now() WHERE d.point_id = v_p.id;
      UPDATE public.clarify_drafts d SET link_point_id = v_new, visibility = CASE WHEN d.visibility_locked THEN 'public' ELSE d.visibility END, updated_at = now() -- P1632: the owner's story drafts follow the point
       WHERE d.link_point_id = v_p.id AND d.owner_id = v_uid AND d.story_published_at IS NULL; -- P1632
      UPDATE public.clarify_thread_starts ts SET partner_point_id = v_new WHERE ts.partner_point_id = v_p.id AND ts.owner_id = v_uid; -- P1632
      DELETE FROM public.points p WHERE p.id = v_p.id;
      v_res := public._point_chat_publish(v_new, v_d.source_conversation_id, v_thread, p_client_id, v_d.id);
      IF v_res ->> 'status' IS DISTINCT FROM 'published' THEN
        RAISE EXCEPTION '%', COALESCE(v_res ->> 'code', 'not_available') USING ERRCODE = 'P1722';
      END IF;
      v_lk := public._clarify_link_story(v_d, v_new); -- P1632: the link is part of the same Publish
      IF v_d.link_story_id IS NOT NULL AND NOT (v_lk ->> 'linked')::boolean AND v_lk ->> 'code' IS DISTINCT FROM 'partner_gone' THEN -- P1632
        RAISE EXCEPTION '%', COALESCE(v_lk ->> 'code', 'not_linked') USING ERRCODE = 'P1722'; -- P1632: nothing is published
      END IF; -- P1632
    EXCEPTION WHEN SQLSTATE 'P1722' THEN
      GET STACKED DIAGNOSTICS v_code = MESSAGE_TEXT;
      RETURN jsonb_build_object('status', 'refused', 'code', v_code);
    END;
  ELSE
    BEGIN -- P1632: the card and the link together
      v_res := public._point_chat_publish(v_p.id, v_d.source_conversation_id, v_thread, p_client_id, v_d.id);
      IF v_res ->> 'status' = 'published' THEN -- P1632
        v_lk := public._clarify_link_story(v_d, v_p.id); -- P1632
        IF v_d.link_story_id IS NOT NULL AND NOT (v_lk ->> 'linked')::boolean AND v_lk ->> 'code' IS DISTINCT FROM 'partner_gone' THEN -- P1632
          RAISE EXCEPTION '%', COALESCE(v_lk ->> 'code', 'not_linked') USING ERRCODE = 'P1722'; -- P1632
        END IF; -- P1632
      END IF; -- P1632
    EXCEPTION WHEN SQLSTATE 'P1722' THEN -- P1632
      GET STACKED DIAGNOSTICS v_code = MESSAGE_TEXT; -- P1632
      RETURN jsonb_build_object('status', 'refused', 'code', v_code); -- P1632
    END; -- P1632
  END IF;
  IF v_res ->> 'status' = 'published' THEN
    UPDATE public.clarify_drafts d SET first_published_at = COALESCE(d.first_published_at, now()) WHERE d.id = v_d.id;
    v_off := public._clarify_offer_second(v_d.id, true, NULL); -- P1632: the other half, once, in the same transaction
    v_res := v_res || jsonb_build_object('linked', COALESCE((v_lk ->> 'linked')::boolean, false), 'link_code', v_lk -> 'code', 'offer', v_off); -- P1632
  END IF;
  RETURN v_res;
END;
$function$;
