-- client-safe: same names, arguments and grants. A pasted conversation sent to Share a Story now answers kind 'story', state 'ticks' (it was kind 'point', state 'queued'); today's client reads both.
-- depends on 20261204100000_p1775, 20261204110000_p1775_fix_round_1 and 20261204120000_p1775_fix_round_1b (P1775 must ship first or with this).
-- diffed against: 20261204040321_p1632_thread_start.sql (_clarify_story_message), 20261204100001_p1632_merge_p1775.sql and 20261204120000_p1775_fix_round_1b.sql (_clarify_begin)
-- existing function redefined: _clarify_story_message, _clarify_begin
-- Migration: P1632, browser bugs of round 13. A changed line carries "P1632 r13".
--   1. A thread a story button started read the Mirror around it, so an older message's reason became the story. Its press now reads only its own rows.
--   2/3. A pasted conversation sent to Share a Story went through the point press (and so could read other rows, or be refused with no tick list). It now becomes the story's tick list at once, as on every other story path.
--   _clarify_begin is P1632's merged body with P1775 round 1b's one line added unchanged (tagged "P1775 r1"): 20261204120000 had again dropped P1632's changes.
-- Spec: features/p1632_mirror_drafts_linked_owner_stories.md

CREATE OR REPLACE FUNCTION public._clarify_story_message(p_uid uuid, p_root uuid, p_text text, p_mode text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_l      public.clarify_drafts;
  v_t      public.clarify_thread_starts;
  v_msg    public.chat_messages;
  v_conv   uuid;
  v_id     uuid;
  v_noanchor boolean := false;
  v_ps     jsonb;
  v_vis    text;
  v_reply  text := p_text;
  v_src    uuid;
  v_ticks  uuid[] := '{}';
  v_state  text := 'queued';
  v_list   boolean := false; -- P1632 r1: the question answered was a tick list
  v_other  uuid[]; -- P1632 r1
BEGIN
  IF p_mode = 'existing_story' THEN -- P1632 ts: refused before anything is posted or drafted; the words stay in the box
    RETURN jsonb_build_object('status', 'refused', 'code', 'existing_story', 'story_id', public._clarify_existing_story(p_root, p_uid)); -- P1632 ts
  END IF; -- P1632 ts
  IF EXISTS (SELECT 1 FROM public.clarify_drafts d WHERE d.owner_id = p_uid AND d.state IN ('queued', 'running')) THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;
  SELECT d.* INTO v_l FROM public.clarify_drafts d
   WHERE d.thread_root_id = p_root AND d.owner_id = p_uid AND NOT d.waiting ORDER BY d.created_at DESC, d.id DESC LIMIT 1;
  SELECT r.conversation_id INTO v_conv FROM public.chat_messages r WHERE r.id = p_root AND r.deleted_at IS NULL;
  IF v_conv IS NULL THEN
    RAISE EXCEPTION 'clarify: thread not available' USING ERRCODE = '42501';
  END IF;
  SELECT true INTO v_noanchor FROM public.chat_messages r WHERE r.id = p_root AND r.kind = 'clarify' AND r.forwarded_from_message_id IS NULL;
  v_noanchor := COALESCE(v_noanchor, false);
  v_msg := public.send_chat_message(v_conv, left(p_text, 4000), NULL, p_root);

  -- an answer that is a pasted conversation follows the file rules (spec section 4): the named owner's lines, or a tick list. A correction follows the same rules. -- P1632 r1
  IF p_mode IN ('story_new', 'ask_reason', 'ticks', 'story', 'story_first') AND public._clarify_has_label(p_text) THEN -- P1632 r1; P1632 r13: Share a Story too
    v_src := public._clarify_source_make(p_uid, p_root, 'paste', NULL, p_text, false, NULL, v_msg.id);
    v_reply := CASE WHEN v_src IS NULL THEN p_text END; -- P1632 r1: a labelled text is never one line of the owner's; with no words in it, it is the owner's own message
  END IF;
  IF v_src IS NOT NULL THEN
    v_ticks := ARRAY(SELECT l.id FROM public.clarify_source_lines l WHERE l.source_id = v_src ORDER BY l.n LIMIT 8);
    v_state := 'ticks';
  END IF;

  IF p_mode = 'story_first' AND v_src IS NOT NULL THEN -- P1632 r13: a pasted conversation to Share a Story is the story's tick list at once (spec section 4); no point press reads it
    INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, reply_text, visibility, owes_takeaway, public_warning_needed) -- P1632 r13
    VALUES (p_uid, v_conv, p_root, v_conv, v_msg.id, 'story', v_reply, 'public', true, true) -- P1632 r13: public as Share a Story's other stories; no point was found, so Publish asks what they took from it
    RETURNING id INTO v_id; -- P1632 r13
  ELSIF p_mode IN ('story_first', 'point_new') THEN
    INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, instruction, reply_text)
    VALUES (p_uid, v_conv, p_root, v_conv, v_msg.id, CASE WHEN p_mode = 'point_new' THEN left(p_text, 500) END, p_text)
    RETURNING id INTO v_id;
    PERFORM public._clarify_apply_start(v_id);
  ELSIF p_mode = 'story_new' THEN
    SELECT t.* INTO v_t FROM public.clarify_thread_starts t WHERE t.root_id = p_root AND t.owner_id = p_uid;
    INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, reply_text, link_point_id, doc_id, public_warning_needed)
    VALUES (p_uid, v_conv, p_root, v_conv, v_msg.id, 'story', v_reply, v_t.partner_point_id, v_t.doc_id, true)
    RETURNING id INTO v_id;
    -- the partner fixes the visibility from the start; a partner that is gone leaves a private draft with the normal switch
    SELECT d.* INTO v_l FROM public.clarify_drafts d WHERE d.id = v_id;
    v_ps := public._clarify_partner_state(v_l);
    IF (v_ps ->> 'has')::boolean AND NOT (v_ps ->> 'gone')::boolean THEN
      UPDATE public.clarify_drafts d SET visibility = v_ps ->> 'vis', visibility_locked = true WHERE d.id = v_id;
    ELSE
      UPDATE public.clarify_drafts d SET visibility = 'private', visibility_locked = false WHERE d.id = v_id;
    END IF;
  ELSIF p_mode = 'ask_takeaway' THEN
    -- the answer always makes a point draft, as an instruction does today; the story it follows fixes the visibility
    INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, instruction, reply_text, refine_target_id,
                                       link_story_id, visibility, visibility_locked, basis_draft_id)
    VALUES (p_uid, v_conv, p_root, v_l.source_conversation_id, CASE WHEN v_noanchor THEN v_msg.id ELSE v_l.source_message_id END, left(p_text, 500), p_text, NULL,
            v_l.link_story_id, v_l.visibility, v_l.visibility_locked, v_l.basis_draft_id)
    RETURNING id INTO v_id;
    UPDATE public.clarify_drafts d SET source_file_id = (SELECT s.id FROM public.clarify_sources s WHERE s.thread_root_id = p_root AND s.owner_id = p_uid AND s.kind = 'file' AND s.expires_at > now() LIMIT 1) -- P1632 r1: in a file's thread the run reads the file, as clarify_message does
     WHERE d.id = v_id; -- P1632 r1
    DELETE FROM public.clarify_drafts d WHERE d.id = v_l.id; -- the question is answered
  ELSIF p_mode = 'story' THEN
    -- a correction: a new card, and the old one reads "Earlier version"; what the earlier corrections added is kept (they are lines of the next run)
    INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, reply_text, basis_draft_id, prior_draft_id,
                                       owes_takeaway, -- P1632 r1
                                       owner_line_ids, ticked_line_ids, link_point_id, doc_id, visibility, visibility_locked, source_file_id, public_warning_needed)
    VALUES (p_uid, v_conv, p_root, v_l.source_conversation_id, CASE WHEN v_noanchor THEN v_msg.id ELSE v_l.source_message_id END, 'story', v_reply, v_l.basis_draft_id, v_l.id,
            v_l.owes_takeaway, -- P1632 r1
            v_l.owner_line_ids, v_l.ticked_line_ids, v_l.link_point_id, v_l.doc_id, v_l.visibility, v_l.visibility_locked, v_l.source_file_id, true)
    RETURNING id INTO v_id;
  ELSE
    -- an answer to a question, or "none of these, here are my own words" on a tick list: a story from the owner's words alone
    v_list := v_l.state = 'ticks' OR cardinality(v_l.plan_lines) > 0; -- P1632 r1: ticking none turns the list into the question and leaves plan_lines
    v_other := public._clarify_other_ticks(v_l.ticked_line_ids, v_l.plan_lines); -- P1632 r1
    INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, reply_text, basis_draft_id,
                                       prior_draft_id, owner_line_ids, ticked_line_ids, source_file_id, -- P1632 r1: the tick list of a correction, answered with own words, keeps the story it corrects
                                       owes_takeaway, -- P1632 r1
                                       link_point_id, doc_id, visibility, visibility_locked, public_warning_needed)
    VALUES (p_uid, v_conv, p_root, v_l.source_conversation_id, CASE WHEN v_noanchor THEN v_msg.id ELSE v_l.source_message_id END, 'story', v_reply, v_l.basis_draft_id,
            CASE WHEN public._clarify_reply_words(v_l) IS NOT NULL THEN v_l.id ELSE v_l.prior_draft_id END, CASE WHEN v_list THEN ARRAY(SELECT u FROM unnest(v_l.owner_line_ids) WITH ORDINALITY AS q(u, o) WHERE u = ANY (v_other) ORDER BY o) ELSE v_l.owner_line_ids END, -- P1632 r1: "none of these": no line of any list or earlier story, but
            CASE WHEN v_list THEN v_other ELSE v_l.ticked_line_ids END, COALESCE(CASE WHEN NOT v_list AND v_src IS NULL THEN v_l.source_file_id END, (SELECT -- P1632 r1: the lines ticked in another source; a plain question keeps the file it was asked about
 p.source_file_id FROM public.clarify_drafts p WHERE p.id = v_l.prior_draft_id)), -- P1632 r1
            v_l.owes_takeaway, -- P1632 r1
            v_l.link_point_id, v_l.doc_id, v_l.visibility, v_l.visibility_locked, true)
    RETURNING id INTO v_id;
    IF public._clarify_reply_words(v_l) IS NULL THEN -- P1632 r1
      DELETE FROM public.clarify_drafts d WHERE d.id = v_l.id;
    ELSE -- P1632 r1: the question holds words the owner typed: it stays in the chain, hidden
      UPDATE public.clarify_drafts d SET waiting = true, state = 'failed', error_code = 'erased' WHERE d.id = v_l.id; -- P1632 r1
    END IF; -- P1632 r1
  END IF;
  IF v_src IS NOT NULL THEN
    UPDATE public.clarify_drafts d SET plan_lines = v_ticks, source_file_id = COALESCE(d.source_file_id, v_src), state = v_state, offer_kind = 'ticks' WHERE d.id = v_id; -- P1632 r1
  END IF;
  UPDATE public.clarify_drafts d SET created_at = clock_timestamp(), reply_message_id = v_msg.id WHERE d.id = v_id; -- P1632 r1
  RETURN jsonb_build_object('status', 'started', 'draft_id', v_id, 'message_id', v_msg.id, 'thread_root_id', p_root, 'mirror_conversation_id', v_conv,
                            'kind', CASE WHEN p_mode = 'story_first' AND v_src IS NOT NULL THEN 'story' -- P1632 r13
                                         WHEN p_mode IN ('ask_takeaway', 'story_first', 'point_new') THEN 'point' ELSE 'story' END, 'state', v_state);
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_story_message(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;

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
  v_remote      boolean := false; -- P1775: an anchor-less New point made outside the Mirror: the owner's replies in the thread are all it reads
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
  IF public._clarify_reply_wait(v_d) IS NOT NULL THEN -- P1632 r1
    RETURN public._clarify_reply_wait(v_d); -- P1632 r1
  END IF; -- P1632 r1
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
  v_remote := public._clarify_newpoint_source(v_d.thread_root_id, v_d.owner_id) IS NOT DISTINCT FROM v_d.source_conversation_id
              AND public._clarify_newpoint_source(v_d.thread_root_id, v_d.owner_id) IS NOT NULL; -- P1775
  -- a whole-chat thread outlives its anchor: when the anchor was deleted or its author erased, the run moves to the newest eligible top-level row (the same filter as clarify_start_chat's anchor) -- P1631 chat scope fixes
  IF NOT v_remote AND COALESCE((SELECT t.scope FROM public.clarify_threads t WHERE t.root_id = v_d.thread_root_id), 'message') = 'chat' -- P1631 chat scope fixes; P1775: never re-anchored on a row of the source chat
     AND NOT EXISTS (SELECT 1 FROM public.chat_messages sm WHERE sm.id = v_d.source_message_id AND sm.thread_root_id = v_d.thread_root_id AND sm.deleted_at IS NULL) THEN -- P1722 V1: an anchor-less New point thread's source is the owner's own reply inside the thread; never replaced by an older Mirror row
    SELECT m.id INTO v_anchor FROM public.chat_messages m -- P1631 chat scope fixes
     WHERE m.conversation_id = v_d.source_conversation_id AND m.kind = 'message' AND m.context_conversation_id IS NULL -- P1631 chat scope fixes
       AND (m.thread_root_id IS NULL -- P1631 chat scope fixes
            OR (v_mirror AND m.is_transcription -- P1722 T2: the same rule as clarify_start_chat: in the Mirror a transcribed line inside an outside-rounds root (a stored recording) is an anchor
                AND EXISTS (SELECT 1 FROM public.chat_messages r WHERE r.id = m.thread_root_id AND r.system_kind IS NOT NULL)))
       AND m.system_kind IS NULL AND m.deleted_at IS NULL AND m.created_at >= v_since AND m.created_at <= v_d.created_at -- P1631 chat scope fixes
       AND (NOT v_event OR m.is_transcription = false) -- P1631 event only
       AND (v_mirror OR m.is_transcription = false OR NOT COALESCE((SELECT (r.forward_snapshot ->> 'new_point')::boolean FROM public.chat_messages r WHERE r.id = v_d.thread_root_id), false)) -- P1775 r1: a New point thread never re-anchors on a transcribed line outside the Mirror (the press's own rule)
       AND (NOT v_mirror OR public._clarify_mirror_row_ok(m, v_d.owner_id)) -- P1722: in the Mirror never a card, a forward or a Clarify or canvas thread row
       AND public._clarify_row_text(m) IS NOT NULL -- P1631 chat scope fixes
     ORDER BY m.created_at DESC, m.id DESC LIMIT 1; -- P1631 chat scope fixes
    IF v_anchor IS NOT NULL AND v_anchor IS DISTINCT FROM v_d.source_message_id THEN -- P1631 chat scope fixes
      UPDATE public.clarify_drafts d SET source_message_id = v_anchor WHERE d.id = p_draft AND d.state = 'queued'; -- P1631 chat scope fixes
      v_d.source_message_id := v_anchor; -- P1631 chat scope fixes
    END IF; -- P1631 chat scope fixes
  END IF; -- P1631 chat scope fixes
  SELECT m.* INTO v_src FROM public.chat_messages m
   WHERE m.id = v_d.source_message_id AND m.deleted_at IS NULL
     AND CASE WHEN v_remote -- P1775: the source is the owner's own reply inside this Mirror thread; its date is not compared with the source chat's join date
              THEN m.thread_root_id = v_d.thread_root_id AND m.conversation_id = v_d.mirror_conversation_id AND m.author_id = v_d.owner_id AND m.kind = 'message'
              ELSE m.created_at >= v_since END;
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
         WHERE NOT v_outside AND NOT v_remote AND (x.id = v_root OR x.thread_root_id = v_root) AND x.id <> v_src.id -- P1775
           AND NOT (v_scope = 'chat' AND v_event AND v_src.system_kind IS NOT NULL) -- P1631 event only: at an event a whole-chat run never reads the thread of a round or session root
           AND x.conversation_id = v_d.source_conversation_id
           AND x.kind = 'message' AND x.context_conversation_id IS NULL
           AND (NOT v_mirror OR public._clarify_mirror_row_ok(x, v_d.owner_id)) -- P1722
           AND x.deleted_at IS NULL AND x.created_at >= v_since AND x.created_at <= v_d.created_at
         ORDER BY x.created_at DESC, x.id DESC
         LIMIT CASE WHEN v_session THEN 720 ELSE 100 END) s
       WHERE COALESCE(s.before, 0) < c_chars / 2);
  -- P1632 r1: a long or pasted answer to "What did you take from it?" goes whole, as a row of the thread (the instruction and the owner's messages keep their 500 characters). In a thread on a pressed message it is no source row.
  IF v_d.reply_message_id IS NOT NULL AND v_d.reply_message_id <> v_src.id AND (char_length(public._clarify_reply_words(v_d)) > 500 OR public._clarify_has_label(v_d.reply_text)) AND NOT (v_d.reply_message_id = ANY (v_thread_ids)) THEN -- P1632 r1
    v_thread_ids := v_thread_ids || ARRAY(SELECT x.id FROM public.chat_messages x WHERE x.id = v_d.reply_message_id AND x.author_id = v_d.owner_id AND x.deleted_at IS NULL); -- P1632 r1
  END IF; -- P1632 r1
  SELECT COALESCE(sum(public._mirror_ask_row_chars(x)), 0) INTO v_thread_chars
    FROM public.chat_messages x WHERE x.id = ANY (v_thread_ids || ARRAY[v_src.id]);

  -- the main chat of the source conversation up to the press, newest first within what is left of the budget
  v_chat_ids := ARRAY(
      SELECT s.id FROM (
        SELECT x.id, sum(public._mirror_ask_row_chars(x)) OVER (ORDER BY x.created_at DESC, x.id DESC
                 ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS before
          FROM public.chat_messages x
         WHERE x.conversation_id = v_d.source_conversation_id AND NOT v_remote -- P1775: no line of the source chat, spoken or typed
           AND NOT EXISTS (SELECT 1 FROM public.clarify_thread_starts st WHERE st.root_id = v_d.thread_root_id) -- P1632 r13: a thread a story button started reads only its own rows, never the Mirror around it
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
  v_warn := NOT ((v_mirror OR v_remote) AND NOT EXISTS ( -- P1775: the same rule for an anchor-less New point, which reads only the owner's typed replies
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
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', t.id, 'text', CASE WHEN t.id = v_d.reply_message_id THEN left(public._clarify_full_text(t, v_d.owner_id), 10000) ELSE left(public._clarify_row_text(t), 4000) END) ORDER BY t.created_at, t.id), '[]'::jsonb) -- P1632 r1
    INTO v_thread FROM public.chat_messages t
   WHERE t.id = ANY (v_thread_ids) AND t.deleted_at IS NULL AND public._clarify_row_text(t) IS NOT NULL;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', t.id, 'text', left(public._clarify_row_text(t), 4000)) ORDER BY t.created_at, t.id), '[]'::jsonb)
    INTO v_chat FROM public.chat_messages t
   WHERE t.id = ANY (v_chat_ids) AND t.deleted_at IS NULL AND public._clarify_row_text(t) IS NOT NULL;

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
   WHERE d2.owner_id = v_d.owner_id AND d2.source_conversation_id = v_d.source_conversation_id AND d2.state = 'done' AND public._clarify_may_repeat(d2, v_d, v_all) /* P1632 r1 */; -- P1631 r6: every done card, the refined one too (an instruction run may still answer `new`)
  -- points already published into this chat that the presser can read are not to be repeated either: live cards only, never from before the presser could read the chat -- P1631 scope
  SELECT v_already || COALESCE(jsonb_agg(q.statement ORDER BY q.created_at, q.point_id), '[]'::jsonb) INTO v_already FROM ( -- P1631 scope
    SELECT p.statement, s.created_at, s.point_id FROM public.point_chat_shares s -- P1631 scope
      JOIN public.chat_messages m ON m.id = s.message_id JOIN public.points p ON p.id = s.point_id -- P1631 scope
     WHERE s.conversation_id = v_d.source_conversation_id AND m.deleted_at IS NULL -- P1631 scope
       AND m.attachment_kind = 'point' AND m.attachment_id = s.point_id AND m.created_at >= v_since -- P1631 scope
       AND (NOT v_event OR m.thread_root_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.chat_messages rr WHERE rr.id = m.thread_root_id -- P1631 event only: at an event not a card inside a round, outside-rounds or session thread
             AND (rr.system_kind IS NOT NULL OR EXISTS (SELECT 1 FROM public.transcribe_session_threads sst WHERE sst.root_message_id = rr.id)))) -- P1631 adversary fixes
       AND NOT EXISTS (SELECT 1 FROM public.clarify_drafts d4 WHERE d4.owner_id = v_d.owner_id AND (d4.source_conversation_id = v_d.source_conversation_id -- P1631 scope
                              OR NOT public._clarify_may_repeat(d4, v_d, v_all)) -- P1632 r1: a file's point is not sent by way of its card either
                        AND d4.state = 'done' AND d4.point_id = s.point_id)) q; -- P1631 scope: same point once

  -- what the owner typed in this thread (their own directions, newest 20, oldest first) -- P1631 r3
  SELECT COALESCE(jsonb_agg(left(o.body, 500) ORDER BY o.created_at, o.id), '[]'::jsonb) INTO v_owner_msgs FROM ( -- P1631 r3
    SELECT COALESCE(public._clarify_full_text(m, v_d.owner_id), m.body) AS body /* P1632 r1: judged whole */, m.created_at, m.id FROM public.chat_messages m -- P1631 r3
     WHERE m.thread_root_id = v_d.thread_root_id AND m.author_id = v_d.owner_id AND m.kind = 'message' -- P1631 r3
       AND m.deleted_at IS NULL AND NULLIF(btrim(m.body), '') IS NOT NULL -- P1631 r3
       AND m.created_at <= v_d.created_at -- P1631 r4
       AND public._clarify_may_direct(m, v_d.owner_id) -- P1632 r1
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

  -- P1632: a conversation the owner pasted goes as its split lines, without labels, in every scope; the last line stands where the message stood. The rows sent are the lines, never the message.
  -- P1632 r1: only now, when the run is certain: a run that stops before leaves no source row
  v_lines := public._clarify_split_rows(jsonb_build_array(jsonb_build_object('id', v_src.id, 'text', v_text)), v_d.owner_id, v_d.thread_root_id); -- P1632
  IF jsonb_array_length(v_lines) > 0 AND (v_lines -> 0 ->> 'id')::uuid IS DISTINCT FROM v_src.id THEN -- P1632
    v_split := true; -- P1632
    SELECT l.source_id INTO v_paste FROM public.clarify_source_lines l WHERE l.id = (v_lines -> 0 ->> 'id')::uuid; -- P1632
    v_source := (v_source - 'id' - 'text') || (v_lines -> -1); -- P1632
  END IF; -- P1632
  v_thread := public._clarify_split_rows(v_thread, v_d.owner_id, v_d.thread_root_id); -- P1632 r1: each list by itself (the function tests every row)
  v_chat := public._clarify_split_rows(v_chat, v_d.owner_id, v_d.thread_root_id); -- P1632 r1
  IF v_split THEN -- P1632
    v_thread := v_thread || (v_lines - -1); -- P1632
  END IF; -- P1632
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_thread || v_chat || jsonb_build_array(v_source)) e JOIN public.clarify_source_lines l ON l.id = (e ->> 'id')::uuid) THEN -- P1632
    v_split := true; -- P1632
    v_warn := true; -- P1632: another person's words may be in it
  END IF; -- P1632

  UPDATE public.clarify_drafts d
     SET state = 'running', started_at = now(), spend_id = v_spend, error_code = NULL,
         derived_refs = COALESCE(v_refs, '{}'), updated_at = now(), public_warning_needed = v_warn, -- P1722
         sent_ids = CASE WHEN v_split THEN ARRAY(SELECT (e ->> 'id')::uuid FROM jsonb_array_elements(v_thread || v_chat || jsonb_build_array(v_source)) e) ELSE v_all END, -- P1632
         source_file_id = COALESCE(v_paste, d.source_file_id), -- P1632
         source_ids = d.source_ids || ARRAY(SELECT DISTINCT q FROM public.clarify_drafts d2 JOIN public.points p ON p.id = d2.point_id, unnest(d2.source_ids) q -- P1632 r1: the sources behind already_drafted, as derived_refs above
                                             WHERE d2.owner_id = v_d.owner_id AND d2.source_conversation_id = v_d.source_conversation_id AND d2.state = 'done' AND NOT (q = ANY (d.source_ids)) AND public._clarify_may_repeat(d2, v_d, v_all)), -- P1632 r1
         refine_target_id = CASE WHEN v_d.instruction IS NOT NULL THEN v_latest_id ELSE NULL END -- P1631 r7: only a run with an instruction refines a card
   WHERE d.id = p_draft;

  RETURN jsonb_build_object(
    'status', 'run',
    'draft_id', p_draft,
    'run_token', v_spend, -- P1631
    'owner_id', v_d.owner_id,
    'reserved_usd', v_usd,
    'owner_instruction', public._clarify_instruction(v_d), -- P1632 r1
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
