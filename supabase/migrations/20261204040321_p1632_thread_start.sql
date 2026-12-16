-- client-safe: no table or column changes, every function keeps its name, arguments and grants, and fields are only added to the answers. Today's client ignores the new fields.
-- diffed against: 20261203170908_p1632_r1_review_fixes.sql
-- existing function redefined: clarify_start_story, _clarify_thread_mode, _clarify_story_message, clarify_story_publish, get_clarify_thread
-- new function (internal): _clarify_existing_story
-- Migration: P1632, what a thread was started for, and the thread that shows a story the owner already has on a point. Each body is the newest one, copied; a changed line carries "P1632 ts".
-- Spec: features/p1632_mirror_drafts_linked_owner_stories.md

-- The owner's story on the point this thread was started for, when they have one now. A story this thread itself published is not counted: the thread shows it as its own.
CREATE OR REPLACE FUNCTION public._clarify_existing_story(p_root uuid, p_owner uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT sp.story_id FROM public.clarify_thread_starts t
    JOIN public.story_points sp ON sp.point_id = t.partner_point_id AND sp.author_id = t.owner_id
   WHERE t.root_id = p_root AND t.owner_id = p_owner AND t.start_kind = 'for_point'
     AND NOT EXISTS (SELECT 1 FROM public.clarify_drafts d WHERE d.thread_root_id = p_root AND d.owner_id = p_owner AND d.published_story_id = sp.story_id)
   LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public._clarify_existing_story(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.clarify_start_story(p_kind text, p_point uuid DEFAULT NULL, p_story uuid DEFAULT NULL, p_doc uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_vis    text := 'public';
  v_locked boolean := false;
  v_act    public.clarify_drafts;
  v_root   public.chat_messages;
  v_sid    uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('story', 'for_point', 'for_story', 'for_doc') THEN
    RAISE EXCEPTION 'clarify: bad start' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('p1631:clarify:' || v_uid::text, 0));
  PERFORM public._clarify_sweep(v_uid);
  -- every id is checked here, at the start, because Clarify's functions skip the normal read rules; Publish checks them again
  IF p_kind = 'for_point' THEN
    IF p_point IS NULL OR NOT public._clarify_can_read_point(p_point, v_uid) THEN
      RETURN jsonb_build_object('status', 'refused', 'code', 'not_available');
    END IF;
    SELECT sp.story_id INTO v_sid FROM public.story_points sp WHERE sp.point_id = p_point AND sp.author_id = v_uid LIMIT 1;
    IF v_sid IS NOT NULL THEN
      -- P1632 ts: a thread of its own shows that story; it drafts nothing, so it needs no verified account and waits for no run. A thread of this point that holds no draft is used again.
      SELECT m.* INTO v_root FROM public.clarify_thread_starts t JOIN public.chat_messages m ON m.id = t.root_id AND m.deleted_at IS NULL -- P1632 ts
       WHERE t.owner_id = v_uid AND t.start_kind = 'for_point' AND t.partner_point_id = p_point -- P1632 ts
         AND NOT EXISTS (SELECT 1 FROM public.clarify_drafts d WHERE d.thread_root_id = t.root_id) -- P1632 ts
       ORDER BY t.created_at DESC, t.root_id LIMIT 1; -- P1632 ts
      IF NOT FOUND THEN -- P1632 ts
        v_root := public._clarify_new_root(v_uid, jsonb_build_object('start_kind', p_kind)); -- P1632 ts
        IF v_root.id IS NOT NULL THEN -- P1632 ts: with no Mirror the two ids are null and the story is still named
          INSERT INTO public.clarify_thread_starts (root_id, owner_id, start_kind, partner_point_id) VALUES (v_root.id, v_uid, p_kind, p_point); -- P1632 ts
        END IF; -- P1632 ts
      END IF; -- P1632 ts
      RETURN jsonb_build_object('status', 'existing_story', 'story_id', v_sid, 'thread_root_id', v_root.id, 'mirror_conversation_id', v_root.conversation_id); -- P1632 ts
    END IF;
    SELECT p.visibility::text INTO v_vis FROM public.points p WHERE p.id = p_point;
    v_locked := true;
  ELSIF p_kind = 'for_story' THEN
    SELECT s.visibility::text INTO v_vis FROM public.stories s WHERE s.id = p_story AND s.author_id = v_uid;
    IF v_vis IS NULL THEN
      RETURN jsonb_build_object('status', 'refused', 'code', 'not_available');
    END IF;
    IF EXISTS (SELECT 1 FROM public.point_chat_stories b WHERE b.story_id = p_story) THEN
      RETURN jsonb_build_object('status', 'refused', 'code', 'chat_bound'); -- a story bound to a chat card can never have a second point (P1631)
    END IF;
    IF EXISTS (SELECT 1 FROM public.doc_stories ds WHERE ds.story_id = p_story) THEN
      RETURN jsonb_build_object('status', 'story_in_doc');
    END IF;
    v_locked := true;
  ELSIF p_kind = 'for_doc' THEN
    SELECT c.visibility::text INTO v_vis FROM public.clarity_docs c WHERE c.id = p_doc AND c.owner_id = v_uid;
    IF v_vis IS NULL THEN
      RETURN jsonb_build_object('status', 'refused', 'code', 'not_available');
    END IF;
    v_locked := true;
  END IF;
  SELECT d.* INTO v_act FROM public.clarify_drafts d WHERE d.owner_id = v_uid AND d.state IN ('queued', 'running') ORDER BY d.created_at DESC LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('status', 'busy', 'thread_root_id', v_act.thread_root_id, 'mirror_conversation_id', v_act.mirror_conversation_id);
  END IF;
  IF NOT public._clarify_verified(v_uid) THEN
    RETURN jsonb_build_object('status', 'unverified');
  END IF;
  v_root := public._clarify_new_root(v_uid, jsonb_build_object('start_kind', p_kind));
  IF v_root.id IS NULL THEN
    RETURN jsonb_build_object('status', 'no_mirror');
  END IF;
  INSERT INTO public.clarify_thread_starts (root_id, owner_id, start_kind, partner_point_id, partner_story_id, doc_id)
  VALUES (v_root.id, v_uid, p_kind, CASE WHEN p_kind = 'for_point' THEN p_point END, CASE WHEN p_kind = 'for_story' THEN p_story END, CASE WHEN p_kind = 'for_doc' THEN p_doc END);
  RETURN jsonb_build_object('status', 'started', 'thread_root_id', v_root.id, 'mirror_conversation_id', v_root.conversation_id,
                            'start_kind', p_kind, 'visibility', v_vis, 'visibility_locked', v_locked);
END;
$function$;
REVOKE ALL ON FUNCTION public.clarify_start_story(text, uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clarify_start_story(text, uuid, uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public._clarify_thread_mode(p_root uuid, p_owner uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_l public.clarify_drafts;
  v_t public.clarify_thread_starts;
BEGIN
  SELECT d.* INTO v_l FROM public.clarify_drafts d
   WHERE d.thread_root_id = p_root AND d.owner_id = p_owner AND NOT d.waiting ORDER BY d.created_at DESC, d.id DESC LIMIT 1;
  IF NOT FOUND THEN
    SELECT t.* INTO v_t FROM public.clarify_thread_starts t WHERE t.root_id = p_root AND t.owner_id = p_owner;
    IF public._clarify_existing_story(p_root, p_owner) IS NOT NULL THEN RETURN 'existing_story'; END IF; -- P1632 ts: nothing is drafted here
    RETURN CASE WHEN v_t.start_kind IN ('for_point', 'for_doc') THEN 'story_new' WHEN v_t.start_kind = 'story' THEN 'story_first' WHEN v_t.start_kind = 'for_story' THEN 'point_new' ELSE 'point' END;
  END IF;
  IF v_l.kind = 'story' THEN
    IF v_l.state = 'ask' THEN RETURN 'ask_reason'; END IF;
    IF v_l.state = 'ticks' THEN RETURN 'ticks'; END IF;
    IF v_l.story_published_at IS NOT NULL THEN RETURN 'point'; END IF;
    RETURN 'story';
  END IF;
  IF v_l.kind = 'point' AND v_l.state = 'ask' THEN
    RETURN 'ask_takeaway';
  END IF;
  RETURN 'point';
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_thread_mode(uuid, uuid) FROM PUBLIC, anon, authenticated;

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
  IF p_mode IN ('story_new', 'ask_reason', 'ticks', 'story') AND public._clarify_has_label(p_text) THEN -- P1632 r1
    v_src := public._clarify_source_make(p_uid, p_root, 'paste', NULL, p_text, false, NULL, v_msg.id);
    v_reply := CASE WHEN v_src IS NULL THEN p_text END; -- P1632 r1: a labelled text is never one line of the owner's; with no words in it, it is the owner's own message
  END IF;
  IF v_src IS NOT NULL THEN
    v_ticks := ARRAY(SELECT l.id FROM public.clarify_source_lines l WHERE l.source_id = v_src ORDER BY l.n LIMIT 8);
    v_state := 'ticks';
  END IF;

  IF p_mode IN ('story_first', 'point_new') THEN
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
                            'kind', CASE WHEN p_mode IN ('ask_takeaway', 'story_first', 'point_new') THEN 'point' ELSE 'story' END, 'state', v_state);
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_story_message(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.clarify_story_publish(p_draft uuid, p_client_id uuid DEFAULT NULL, p_visibility text DEFAULT 'private', p_warning_ack boolean DEFAULT false, p_expected_text text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_d      public.clarify_drafts;
  v_ps     jsonb;
  v_gone   boolean;
  v_req    text;
  v_pt     public.points;
  v_doc    public.clarity_docs;
  v_card   uuid;
  v_story  uuid;
  v_linked boolean := false;
  v_code   text;
  v_added  boolean := false;
  v_msg    public.chat_messages;
  v_off    jsonb;
  v_res    jsonb;
  v_tags   text[];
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
  IF v_d.kind <> 'story' THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'no_story');
  END IF;
  -- once only: the answer to a retry comes before any check that the draft's later life may have changed
  IF v_d.story_published_at IS NOT NULL AND v_d.published_story_id IS NULL THEN -- P1632 r1: it was published and the story was deleted since
    RETURN jsonb_build_object('status', 'refused', 'code', 'story_deleted'); -- P1632 r1
  END IF; -- P1632 r1
  IF v_d.story_published_at IS NOT NULL OR v_d.published_story_id IS NOT NULL THEN
    v_off := public._clarify_offer_second(v_d.id, true, v_d.published_story_id);
    RETURN jsonb_build_object('status', 'already', 'story_id', v_d.published_story_id, 'offer', v_off);
  END IF;
  IF v_d.state <> 'done' OR v_d.story_text IS NULL THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'no_story');
  END IF;
  IF NOT public._clarify_verified(v_uid) THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'unverified');
  END IF;
  IF p_expected_text IS NOT NULL AND btrim(p_expected_text) IS DISTINCT FROM btrim(v_d.story_text) THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'changed');
  END IF;
  IF NOT public._clarify_story_is_latest(v_d) THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'earlier_version');
  END IF;
  -- the partner, read again now (every id is checked at the start and again here). A doc's row is locked first: its visibility cannot change between this check and the insert
  IF v_d.doc_id IS NOT NULL THEN
    SELECT c.* INTO v_doc FROM public.clarity_docs c WHERE c.id = v_d.doc_id AND c.owner_id = v_uid FOR UPDATE;
  END IF;
  v_ps := public._clarify_partner_state(v_d);
  v_gone := COALESCE((v_ps ->> 'has')::boolean AND (v_ps ->> 'gone')::boolean, false);
  IF v_d.link_point_id IS NOT NULL AND NOT v_gone THEN -- P1632 r1: moved up, the lock comes before the answer
    -- the point's row is locked from here to the end of the transaction: its visibility cannot change between this check and the insert
    SELECT p.* INTO v_pt FROM public.points p WHERE p.id = v_d.link_point_id FOR UPDATE;
    v_gone := NOT FOUND OR NOT public._clarify_can_read_point(v_d.link_point_id, v_uid); -- P1632 r1
  END IF; -- P1632 r1
  IF v_gone THEN -- P1632 r1: nothing is published under a choice the screen no longer shows: the draft is unlinked, a locked one is private with the normal switch, and the next Publish works
    UPDATE public.clarify_drafts d SET visibility = CASE WHEN d.visibility_locked THEN 'private' ELSE d.visibility END, visibility_locked = false, link_point_id = NULL, doc_id = NULL, -- P1632 r1
           partner_lost = true, updated_at = now() WHERE d.id = v_d.id; -- P1632 r1
    RETURN jsonb_build_object('status', 'refused', 'code', 'partner_gone'); -- P1632 r1
  END IF; -- P1632 r1
  IF v_d.link_point_id IS NOT NULL THEN -- P1632 r1
    v_req := v_pt.visibility::text; -- a story with a point has the point's visibility, locked or not
  ELSE
    v_req := CASE WHEN v_d.visibility_locked THEN v_ps ->> 'vis' ELSE v_d.visibility END;
  END IF;
  IF p_visibility IS DISTINCT FROM v_req THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'visibility_changed');
  END IF;
  IF v_req = 'public' AND NOT COALESCE(p_warning_ack, false) THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'needs_warning');
  END IF;
  v_tags := public._clarify_hashtags(v_d.story_text);
  IF cardinality(v_tags) > 20 THEN -- P1632 r1: the limit clarify_story_edit has
    RAISE EXCEPTION 'clarify: bad tags' USING ERRCODE = '22023'; -- P1632 r1
  END IF; -- P1632 r1

  IF v_d.link_point_id IS NOT NULL THEN -- P1632 r1
    IF EXISTS (SELECT 1 FROM public.story_points sp WHERE sp.point_id = v_d.link_point_id AND sp.author_id = v_uid) THEN
      RETURN jsonb_build_object('status', 'refused', 'code', 'existing_story', -- two tabs: one story per person per point
        'story_id', (SELECT sp.story_id FROM public.story_points sp WHERE sp.point_id = v_d.link_point_id AND sp.author_id = v_uid LIMIT 1)); -- P1632 ts
    END IF;
    IF v_pt.visibility = 'public'::public.content_visibility THEN
      INSERT INTO public.stories (author_id, content, tags, system_tags, visibility) VALUES (v_uid, v_d.story_text, v_tags, '{}', 'public'::public.content_visibility) RETURNING id INTO v_story;
      INSERT INTO public.story_points (story_id, point_id, author_id) VALUES (v_story, v_pt.id, v_uid);
      v_linked := true;
    ELSE
      -- only the card this pair's own point was published as: any other card of the point may be in a chat the owner did not choose for this story; the card row is locked too -- P1632 r1
      SELECT m.id INTO v_card FROM public.point_chat_shares s JOIN public.chat_messages m ON m.id = s.message_id
       WHERE s.point_id = v_pt.id AND m.deleted_at IS NULL AND m.attachment_kind = 'point' AND m.attachment_id = s.point_id
         AND s.draft_id = v_d.basis_draft_id AND s.shared_by = v_uid -- P1632 r1
         AND m.created_at >= COALESCE(public._chat_access_since(m.conversation_id, v_uid), 'infinity'::timestamptz)
       ORDER BY s.created_at DESC LIMIT 1 -- P1632 r1
         FOR SHARE OF m;
      IF v_card IS NOT NULL THEN
        v_res := public.point_chat_add_story(v_pt.id, v_card, v_d.story_text, v_tags);
        v_story := (v_res ->> 'story_id')::uuid;
        IF v_story IS NULL THEN
          RAISE EXCEPTION 'clarify: story not created' USING ERRCODE = 'P0001'; -- rolls the whole Publish back
        END IF;
        v_linked := true;
      ELSE -- P1632 r1: no card of its own: a private story and the link, on the owner's point or on another person's that the owner can read
        INSERT INTO public.stories (author_id, content, tags, system_tags, visibility) VALUES (v_uid, v_d.story_text, v_tags, '{}', 'private'::public.content_visibility) RETURNING id INTO v_story;
        INSERT INTO public.story_points (story_id, point_id, author_id) VALUES (v_story, v_pt.id, v_uid);
        v_linked := true;
      END IF; -- P1632 r1
    END IF;
  ELSE
    INSERT INTO public.stories (author_id, content, tags, system_tags, visibility) VALUES (v_uid, v_d.story_text, v_tags, '{}', v_req::public.content_visibility) RETURNING id INTO v_story;
    IF v_d.doc_id IS NOT NULL THEN -- P1632 r1
      INSERT INTO public.doc_stories (doc_id, story_id, position)
      VALUES (v_doc.id, v_story, COALESCE((SELECT max(ds.position) + 1 FROM public.doc_stories ds WHERE ds.doc_id = v_doc.id), 0));
      v_added := true;
    ELSIF v_req = 'public' THEN
      v_msg := public.send_chat_message(v_d.mirror_conversation_id, NULL, NULL, NULL, 'story', v_story, p_client_id);
      IF v_msg.attachment_id IS DISTINCT FROM v_story OR v_msg.attachment_kind IS DISTINCT FROM 'story' THEN
        RAISE EXCEPTION 'clarify: client id already used' USING ERRCODE = '22023'; -- a replayed id names an older message: nothing is published
      END IF;
    END IF;
  END IF;
  v_code := CASE WHEN v_d.partner_lost THEN 'partner_gone' END; -- P1632 r1
  UPDATE public.clarify_drafts d
     SET published_story_id = v_story, story_published_at = now(), first_published_at = COALESCE(d.first_published_at, now()), story_tags = v_tags, updated_at = now()
   WHERE d.id = v_d.id;
  v_off := public._clarify_offer_second(v_d.id, true, v_story);
  RETURN jsonb_build_object('status', 'published', 'story_id', v_story, 'visibility', v_req, 'linked', v_linked, 'link_code', v_code, 'doc_added', v_added,
                            'message_id', v_msg.id, 'offer', v_off);
END;
$function$;
REVOKE ALL ON FUNCTION public.clarify_story_publish(uuid, uuid, text, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clarify_story_publish(uuid, uuid, text, boolean, text) TO authenticated;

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
    'message_limit', CASE WHEN EXISTS (SELECT 1 FROM public.clarify_threads t WHERE t.root_id = p_thread_root AND t.owner_id = v_uid) THEN public._clarify_message_limit(p_thread_root, v_uid) END, -- P1632
    'start', (SELECT jsonb_build_object('kind', s.start_kind, 'point_id', s.partner_point_id, 'story_id', s.partner_story_id, 'doc_id', s.doc_id, -- P1632 ts: null when no story button started it
                                        'existing_story_id', public._clarify_existing_story(p_thread_root, v_uid)) -- P1632 ts
                FROM public.clarify_thread_starts s WHERE s.root_id = p_thread_root AND s.owner_id = v_uid)); -- P1632 ts
END;
$function$;
