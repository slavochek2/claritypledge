-- client-safe: only new functions. Nothing a deployed client calls is redefined here.
-- new function (client, authenticated): clarify_tick_lines, clarify_not_you, clarify_story_edit, clarify_story_publish
-- new function (service role): _clarify_story_begin, _clarify_story_complete
-- new function (internal): _clarify_offer_second, _clarify_link_story, _clarify_thread_mode, _clarify_message_limit, _clarify_story_message, _clarify_draft_story_json, _clarify_cited_file_lines,
--   _clarify_source_expire
-- Migration: P1632 step B2, the story run, the second-half offer, ticks, "Not you?", the owner's edit and the all-or-nothing story Publish.
-- Spec: features/p1632_mirror_drafts_linked_owner_stories.md (Solution 1, 3, 4, 6)

-- 1. the second half -----------------------------------------------------------------------------------------------------------------------------

-- Offers the other half of a pair, once per first half (offer_state), after the first half was published (p_published) or deleted. Returns {kind, draft_id, state} or NULL.
--   first half a point:  the story, as a queued draft ('ready'), a tick list ('tick') or a question ('ask'); a deleted first half offers it only when the material held it ('ready', 'tick').
--   first half a story:  the waiting point found by the same press, un-waited; or, when the press found no point and the story was published, the question "what did you take from it".
-- The second half takes the published first half's visibility, locked; after a delete it starts as it would from Clarify (private, with the switch).
CREATE OR REPLACE FUNCTION public._clarify_offer_second(p_first uuid, p_published boolean, p_story_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_d     public.clarify_drafts;
  v_w     public.clarify_drafts;
  v_b     public.clarify_drafts;
  v_vis   text;
  v_link  uuid;
  v_new   uuid;
  v_state text;
  v_kind  text;
BEGIN
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_first FOR UPDATE;
  IF NOT FOUND OR v_d.offer_state = 'offered' OR v_d.waiting THEN
    RETURN NULL;
  END IF;
  IF v_d.kind = 'point' THEN
    IF v_d.story_plan = 'none' OR (NOT p_published AND v_d.story_plan = 'ask') THEN
      RETURN NULL; -- nothing was found in the material to offer
    END IF;
    IF EXISTS (SELECT 1 FROM public.clarify_drafts e WHERE e.basis_draft_id = v_d.id AND e.kind = 'story') THEN
      UPDATE public.clarify_drafts d SET offer_state = 'offered' WHERE d.id = v_d.id;
      RETURN NULL;
    END IF;
    IF p_published THEN
      SELECT p.visibility::text INTO v_vis FROM public.points p WHERE p.id = v_d.point_id;
      v_link := CASE WHEN v_vis IS NOT NULL THEN v_d.point_id END;
    END IF;
    v_state := CASE v_d.story_plan WHEN 'ready' THEN 'queued' WHEN 'tick' THEN 'ticks' ELSE 'ask' END;
    v_kind := CASE v_d.story_plan WHEN 'ready' THEN 'story' WHEN 'tick' THEN 'ticks' ELSE 'reason' END;
    v_new := public._clarify_story_draft_new(v_d, v_state, v_d.plan_lines, v_link, COALESCE(v_vis, 'private'), v_vis IS NOT NULL, CASE WHEN v_state = 'queued' THEN NULL ELSE v_kind END, NULL);
    SELECT n.state INTO v_state FROM public.clarify_drafts n WHERE n.id = v_new;
    -- once for the whole chain of refined cards
    UPDATE public.clarify_drafts d SET offer_state = 'offered', offer_kind = v_kind
     WHERE d.owner_id = v_d.owner_id AND d.thread_root_id = v_d.thread_root_id AND d.kind = 'point'
       AND (d.id IN (v_d.id, v_d.plan_group) OR d.plan_group IN (v_d.id, v_d.plan_group));
    RETURN jsonb_build_object('kind', v_kind, 'draft_id', v_new, 'state', v_state);
  END IF;
  -- first half a story
  SELECT w.* INTO v_w FROM public.clarify_drafts w
   WHERE w.thread_root_id = v_d.thread_root_id AND w.owner_id = v_d.owner_id AND w.kind = 'point' AND w.waiting ORDER BY w.created_at DESC, w.id DESC LIMIT 1;
  IF FOUND THEN
    IF p_published THEN
      SELECT s.visibility::text INTO v_vis FROM public.stories s WHERE s.id = p_story_id;
    END IF;
    UPDATE public.clarify_drafts d
       SET waiting = false, created_at = clock_timestamp(), updated_at = now(), offer_state = 'offered', offer_kind = 'point',
           link_story_id = CASE WHEN v_vis IS NOT NULL THEN p_story_id END, visibility = COALESCE(v_vis, 'private'), visibility_locked = v_vis IS NOT NULL
     WHERE d.id = v_w.id;
    UPDATE public.clarify_drafts d SET offer_state = 'offered', offer_kind = 'point' WHERE d.id = v_d.id;
    RETURN jsonb_build_object('kind', 'point', 'draft_id', v_w.id, 'state', v_w.state);
  END IF;
  -- no waiting point: a story that came first because the press found no claim asks what the owner took from it
  IF p_published THEN
    SELECT b.* INTO v_b FROM public.clarify_drafts b WHERE b.id = v_d.basis_draft_id;
    IF FOUND AND v_b.state = 'refused' THEN
      SELECT s.visibility::text INTO v_vis FROM public.stories s WHERE s.id = p_story_id;
      INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, state, basis_draft_id,
                                         link_story_id, visibility, visibility_locked, offer_kind, created_at)
      VALUES (v_d.owner_id, v_d.mirror_conversation_id, v_d.thread_root_id, v_d.source_conversation_id, v_d.source_message_id, 'point', 'ask', v_d.id,
              CASE WHEN v_vis IS NOT NULL THEN p_story_id END, COALESCE(v_vis, 'private'), v_vis IS NOT NULL, 'takeaway', clock_timestamp())
      RETURNING id INTO v_new;
      UPDATE public.clarify_drafts d SET offer_state = 'offered', offer_kind = 'takeaway' WHERE d.id = v_d.id;
      RETURN jsonb_build_object('kind', 'takeaway', 'draft_id', v_new, 'state', 'ask');
    END IF;
  END IF;
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_offer_second(uuid, boolean, uuid) FROM PUBLIC, anon, authenticated;

-- The link between a published point and the story its draft was started from, written after the final point exists (a draft's own point row is private, and a public story may not link to a
-- private point). Returns {linked, code}. The owner's story must still exist, not be bound to a chat card (P1631: such a story is never linked to another point) and not be public while the
-- point is private; a second story of the owner's on the same point is not made (UNIQUE (author_id, point_id)).
CREATE OR REPLACE FUNCTION public._clarify_link_story(p_d public.clarify_drafts, p_point uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_s   public.stories;
  v_pv  public.content_visibility;
  v_n   integer;
BEGIN
  IF p_d.link_story_id IS NULL OR p_point IS NULL THEN
    RETURN jsonb_build_object('linked', false);
  END IF;
  SELECT s.* INTO v_s FROM public.stories s WHERE s.id = p_d.link_story_id AND s.author_id = p_d.owner_id FOR SHARE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('linked', false, 'code', 'partner_gone');
  END IF;
  SELECT p.visibility INTO v_pv FROM public.points p WHERE p.id = p_point AND p.first_validator_id = p_d.owner_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('linked', false, 'code', 'no_point');
  END IF;
  IF EXISTS (SELECT 1 FROM public.story_points sp WHERE sp.story_id = v_s.id AND sp.point_id = p_point) THEN
    RETURN jsonb_build_object('linked', true);
  END IF;
  IF EXISTS (SELECT 1 FROM public.point_chat_stories b WHERE b.story_id = v_s.id) THEN
    RETURN jsonb_build_object('linked', false, 'code', 'story_bound');
  END IF;
  IF v_s.visibility = 'public'::public.content_visibility AND v_pv = 'private'::public.content_visibility THEN
    RETURN jsonb_build_object('linked', false, 'code', 'visibility');
  END IF;
  INSERT INTO public.story_points (story_id, point_id, author_id) VALUES (v_s.id, p_point, p_d.owner_id) ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN CASE WHEN v_n = 1 THEN jsonb_build_object('linked', true) ELSE jsonb_build_object('linked', false, 'code', 'existing_story') END;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_link_story(public.clarify_drafts, uuid) FROM PUBLIC, anon, authenticated;

-- 2. what a typed message does -------------------------------------------------------------------------------------------------------------------

-- The state of a thread as spec section 1 reads it: 'ask_reason' / 'ask_takeaway' (a question is showing: the next message is the answer), 'ticks' (a tick list: the next message counts as "none of
-- these, my own words"), 'story' (a story draft not yet published: the next message corrects it), 'story_new' (a story button's thread with no draft yet), 'story_first' (Share a Story:
-- the first message is pressed, the story comes first), 'point_new' ("+ Add a point": the first message makes the point, linked to the story), 'point' (as today).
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

-- The longest message the thread's state accepts: 500 characters for a point (as today), 10,000 for an answer or a story correction.
CREATE OR REPLACE FUNCTION public._clarify_message_limit(p_root uuid, p_owner uuid)
RETURNS integer
LANGUAGE sql
STABLE
SET search_path TO ''
AS $function$
  SELECT CASE WHEN public._clarify_thread_mode(p_root, p_owner) = 'point' THEN 500 ELSE 10000 END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_message_limit(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- The owner's next message in a thread whose state is not 'point' (called by clarify_message under the per-owner lock, after it checked the thread is the owner's). The message is posted in the
-- thread (its first 4,000 characters: the chat's limit), and the whole text is kept on the new draft in reply_text (10,000). Returns the same shape as clarify_message.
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
  v_smode  text;
  v_lines  uuid[] := '{}';
  v_ticks  uuid[] := '{}';
  v_reason uuid[] := '{}';
  v_state  text := 'queued';
BEGIN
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

  -- an answer that is a pasted conversation follows the file rules (spec section 4): the named owner's lines, or a tick list. A correction counts as one only when its names are clear.
  IF p_mode IN ('story_new', 'ask_reason', 'ticks', 'story') AND public._clarify_has_label(p_text)
     AND (p_mode <> 'story' OR (public._clarify_parse_speakers(p_text, NULL) ->> 'clear')::boolean) THEN
    v_src := public._clarify_source_make(p_uid, p_root, 'paste', NULL, p_text, false, NULL, v_msg.id);
  END IF;
  IF v_src IS NOT NULL THEN
    v_reply := NULL;
    SELECT s.mode INTO v_smode FROM public.clarify_sources s WHERE s.id = v_src;
    IF v_smode = 'owner_named' THEN
      v_lines := ARRAY(SELECT l.id FROM public.clarify_source_lines l JOIN public.clarify_sources s ON s.id = l.source_id WHERE l.source_id = v_src AND l.speaker = s.owner_label ORDER BY l.n);
    ELSE
      v_ticks := ARRAY(SELECT l.id FROM public.clarify_source_lines l WHERE l.source_id = v_src ORDER BY l.n LIMIT 8);
    END IF;
    v_state := CASE WHEN cardinality(v_ticks) > 0 THEN 'ticks' ELSE 'queued' END;
    v_reason := ARRAY(SELECT l.id FROM public.clarify_source_lines l WHERE l.source_id = v_src ORDER BY l.n LIMIT 8);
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
    DELETE FROM public.clarify_drafts d WHERE d.id = v_l.id; -- the question is answered
  ELSIF p_mode = 'story' THEN
    -- a correction: a new card, and the old one reads "Earlier version"; what the earlier corrections added is kept (they are lines of the next run)
    INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, reply_text, basis_draft_id, prior_draft_id,
                                       owner_line_ids, ticked_line_ids, link_point_id, doc_id, visibility, visibility_locked, source_file_id, public_warning_needed)
    VALUES (p_uid, v_conv, p_root, v_l.source_conversation_id, CASE WHEN v_noanchor THEN v_msg.id ELSE v_l.source_message_id END, 'story', v_reply, v_l.basis_draft_id, v_l.id,
            v_l.owner_line_ids, v_l.ticked_line_ids, v_l.link_point_id, v_l.doc_id, v_l.visibility, v_l.visibility_locked, v_l.source_file_id, true)
    RETURNING id INTO v_id;
  ELSE
    -- an answer to a question, or "none of these, here are my own words" on a tick list: a story from the owner's words alone
    INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, reply_text, basis_draft_id,
                                       link_point_id, doc_id, visibility, visibility_locked, public_warning_needed)
    VALUES (p_uid, v_conv, p_root, v_l.source_conversation_id, CASE WHEN v_noanchor THEN v_msg.id ELSE v_l.source_message_id END, 'story', v_reply, v_l.basis_draft_id,
            v_l.link_point_id, v_l.doc_id, v_l.visibility, v_l.visibility_locked, true)
    RETURNING id INTO v_id;
    DELETE FROM public.clarify_drafts d WHERE d.id = v_l.id;
  END IF;
  IF v_src IS NOT NULL THEN
    UPDATE public.clarify_drafts d
       SET owner_line_ids = d.owner_line_ids || v_lines, plan_lines = v_ticks, reason_line_ids = v_reason, source_file_id = v_src,
           state = v_state, offer_kind = CASE WHEN v_state = 'ticks' THEN 'ticks' END
     WHERE d.id = v_id;
  END IF;
  UPDATE public.clarify_drafts d SET created_at = clock_timestamp() WHERE d.id = v_id;
  RETURN jsonb_build_object('status', 'started', 'draft_id', v_id, 'message_id', v_msg.id, 'thread_root_id', p_root, 'mirror_conversation_id', v_conv,
                            'kind', CASE WHEN p_mode IN ('ask_takeaway', 'story_first', 'point_new') THEN 'point' ELSE 'story' END, 'state', v_state);
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_story_message(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;

-- 3. the story run -------------------------------------------------------------------------------------------------------------------------------

-- Begin a story run (service role). The payload holds ONLY the owner's lines: the lines picked by the server (spec section 4), the owner's earlier corrections of this story, each with its own
-- id, the current correction (owner_instruction) and the story being corrected. Never point text, topic names, quotes or anyone else's line.
--   {status:'run', draft_id, run_token, owner_id, reserved_usd, kind:'story', owner_lines:[{id,text}], owner_instruction, previous_story}
CREATE OR REPLACE FUNCTION public._clarify_story_begin(p_draft uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_d      public.clarify_drafts;
  v_ids    uuid[];
  v_lines  jsonb := '[]'::jsonb;
  v_e      record;
  v_txt    text;
  v_prior  public.clarify_drafts;
  v_prev   text;
  v_hops   integer := 0;
  v_locked uuid[];
  v_spend  uuid;
  v_usd    numeric;
  v_corr   jsonb := '[]'::jsonb;
  v_sent   uuid[] := '{}';
BEGIN
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft;
  IF NOT FOUND OR v_d.kind <> 'story' THEN
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  IF v_d.state IN ('done', 'refused', 'failed', 'capped') THEN
    RETURN jsonb_build_object('status', v_d.state);
  END IF;
  IF v_d.state IN ('ticks', 'ask') THEN
    RETURN jsonb_build_object('status', 'gone');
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
  -- an unverified account gets no story: nothing is reserved for a story that cannot be published
  IF NOT public._clarify_verified(v_d.owner_id) THEN
    UPDATE public.clarify_drafts d SET state = 'failed', error_code = 'unverified', updated_at = now() WHERE d.id = p_draft AND d.state = 'queued';
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  -- the owner's lines, in the order the draft keeps them; a line that is no longer the owner's own, or whose source expired, is dropped
  FOR v_e IN SELECT u.id, u.o FROM unnest(v_d.owner_line_ids) WITH ORDINALITY AS u(id, o) ORDER BY u.o LOOP
    v_txt := public._clarify_line_text(v_e.id::text, v_d.owner_id, v_d);
    IF v_txt IS NOT NULL THEN
      v_lines := v_lines || jsonb_build_object('id', v_e.id, 'text', v_txt);
      v_ids := array_append(v_ids, v_e.id);
    END IF;
  END LOOP;
  -- the earlier corrections of this story: each is one of the owner's lines with its own id (the draft that carried it), OLDEST first (the chain is walked newest to oldest, each is put in front)
  v_prior := v_d;
  WHILE v_prior.prior_draft_id IS NOT NULL AND v_hops < 20 LOOP
    SELECT p.* INTO v_prior FROM public.clarify_drafts p WHERE p.id = v_prior.prior_draft_id AND p.owner_id = v_d.owner_id;
    EXIT WHEN NOT FOUND;
    v_hops := v_hops + 1;
    v_prev := COALESCE(v_prev, v_prior.story_text); -- the newest card that holds a story: a failed or asking run in between holds none
    IF v_prior.reply_text IS NOT NULL THEN
      v_corr := jsonb_build_array(jsonb_build_object('id', v_prior.id, 'text', left(v_prior.reply_text, 10000))) || v_corr;
    END IF;
  END LOOP;
  v_lines := v_lines || v_corr;
  IF jsonb_array_length(v_lines) = 0 AND v_d.reply_text IS NULL THEN
    UPDATE public.clarify_drafts d SET state = 'failed', error_code = 'no_lines', updated_at = now() WHERE d.id = p_draft AND d.state = 'queued';
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  -- lock the chat rows read, FOR SHARE SKIP LOCKED, as the point run does: a row an erase holds is never read
  IF cardinality(COALESCE(v_ids, '{}')) > 0 THEN
    SELECT COALESCE(array_agg(q.id), '{}') INTO v_locked FROM (
      SELECT m.id FROM public.chat_messages m WHERE m.id = ANY (v_ids) ORDER BY m.created_at, m.id FOR SHARE SKIP LOCKED) q;
    IF EXISTS (SELECT 1 FROM public.chat_messages m WHERE m.id = ANY (v_ids) AND NOT (m.id = ANY (v_locked))) THEN
      RETURN jsonb_build_object('status', 'busy', 'reason', 'locked');
    END IF;
    -- a source line a concurrent erase or expiry holds is skipped by SKIP LOCKED: it must not be sent, so the run waits (busy), exactly as for a chat row
    SELECT COALESCE(array_agg(q.id), '{}') INTO v_locked FROM (
      SELECT l.id FROM public.clarify_source_lines l WHERE l.id = ANY (v_ids) ORDER BY l.n FOR SHARE SKIP LOCKED) q;
    IF EXISTS (SELECT 1 FROM public.clarify_source_lines l WHERE l.id = ANY (v_ids) AND NOT (l.id = ANY (v_locked))) THEN
      RETURN jsonb_build_object('status', 'busy', 'reason', 'locked');
    END IF;
  END IF;
  IF NOT pg_try_advisory_xact_lock_shared(hashtext('p1520_mirror_context')) THEN
    RETURN jsonb_build_object('status', 'busy', 'reason', 'locked');
  END IF;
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
  v_sent := COALESCE(v_ids, '{}');
  UPDATE public.clarify_drafts d
     SET state = 'running', started_at = now(), spend_id = v_spend, error_code = NULL, derived_refs = '{}', sent_ids = v_sent, updated_at = now()
   WHERE d.id = p_draft;
  RETURN jsonb_build_object('status', 'run', 'draft_id', p_draft, 'run_token', v_spend, 'owner_id', v_d.owner_id, 'reserved_usd', v_usd, 'kind', 'story',
                            'owner_lines', v_lines, 'owner_instruction', v_d.reply_text, 'previous_story', v_prev);
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_story_begin(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._clarify_story_begin(uuid) TO service_role;

-- Complete a story run (service role). p_result is {decision:'story', text, cited:[ids]} or {decision:'ask'} (also what the edge function sends when a sentence cited nothing or a line outside the
-- given set: the draft is thrown away and the Mirror asks instead). A story is kept only if its cited ids are all lines this run was given (the owner's lines, the earlier corrections, or
-- 'instruction' when the run had a correction) and it has at least one. Model text loses every '#', so every #tag in a story was typed by the owner (P1722).
CREATE OR REPLACE FUNCTION public._clarify_story_complete(p_draft uuid, p_result jsonb, p_usd numeric, p_run uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_d       public.clarify_drafts;
  v_charge  numeric;
  v_text    text;
  v_cited   text[];
  v_allowed text[];
  v_el      jsonb;
  v_bad     boolean := false;
  v_prior   public.clarify_drafts;
  v_hops    integer := 0;
BEGIN
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft FOR UPDATE;
  IF NOT FOUND THEN
    IF p_run IS NOT NULL THEN
      PERFORM public._mirror_settle(p_run, COALESCE(p_usd, (SELECT s.reserved_usd FROM public.mirror_ai_spend s WHERE s.id = p_run)));
    END IF;
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  v_charge := COALESCE(p_usd, (SELECT s.reserved_usd FROM public.mirror_ai_spend s WHERE s.id = p_run));
  IF v_d.kind <> 'story' OR v_d.state <> 'running' OR v_d.spend_id IS DISTINCT FROM p_run THEN
    IF p_run IS NOT NULL THEN
      PERFORM public._mirror_settle(p_run, v_charge);
    END IF;
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  IF p_result IS NULL OR jsonb_typeof(p_result) <> 'object' OR p_result ->> 'decision' NOT IN ('story', 'ask') THEN
    v_bad := true;
  ELSIF p_result ->> 'decision' = 'ask' THEN
    UPDATE public.clarify_drafts d SET state = 'refused', story_text = NULL, cited_line_ids = '{}', error_code = NULL, updated_at = now() WHERE d.id = v_d.id;
    PERFORM public._mirror_settle(v_d.spend_id, v_charge);
    RETURN jsonb_build_object('status', 'refused', 'ask', true);
  ELSE
    v_text := btrim(replace(COALESCE(p_result ->> 'text', ''), '#', ''));
    IF char_length(v_text) NOT BETWEEN 1 AND 10000 OR jsonb_typeof(p_result -> 'cited') IS DISTINCT FROM 'array' OR jsonb_array_length(p_result -> 'cited') NOT BETWEEN 1 AND 60 THEN
      v_bad := true;
    END IF;
    IF NOT v_bad THEN
      v_allowed := ARRAY(SELECT x::text FROM unnest(v_d.sent_ids) x);
      IF v_d.reply_text IS NOT NULL THEN
        v_allowed := array_append(v_allowed, 'instruction');
      END IF;
      v_prior := v_d;
      WHILE v_prior.prior_draft_id IS NOT NULL AND v_hops < 20 LOOP
        SELECT p.* INTO v_prior FROM public.clarify_drafts p WHERE p.id = v_prior.prior_draft_id AND p.owner_id = v_d.owner_id;
        EXIT WHEN NOT FOUND;
        v_hops := v_hops + 1;
        IF v_prior.reply_text IS NOT NULL THEN
          v_allowed := array_append(v_allowed, v_prior.id::text);
        END IF;
      END LOOP;
      v_cited := '{}';
      FOR v_el IN SELECT e FROM jsonb_array_elements(p_result -> 'cited') e LOOP
        IF jsonb_typeof(v_el) <> 'string' OR NOT ((v_el #>> '{}') = ANY (v_allowed)) THEN
          v_bad := true;
        ELSIF NOT ((v_el #>> '{}') = ANY (v_cited)) THEN
          v_cited := array_append(v_cited, v_el #>> '{}');
        END IF;
      END LOOP;
    END IF;
  END IF;
  IF v_bad THEN
    UPDATE public.clarify_drafts d SET state = 'failed', error_code = 'bad_output', updated_at = now() WHERE d.id = v_d.id;
    PERFORM public._mirror_settle(v_d.spend_id, v_charge);
    RETURN jsonb_build_object('status', 'failed', 'code', 'bad_output');
  END IF;
  UPDATE public.clarify_drafts d
     SET state = 'done', story_text = v_text, story_tags = '{}', cited_line_ids = v_cited, error_code = NULL, updated_at = now()
   WHERE d.id = v_d.id;
  PERFORM public._mirror_settle(v_d.spend_id, v_charge);
  RETURN jsonb_build_object('status', 'done');
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_story_complete(uuid, jsonb, numeric, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._clarify_story_complete(uuid, jsonb, numeric, uuid) TO service_role;

-- 4. ticks, "Not you?", edit ----------------------------------------------------------------------------------------------------------------------

-- The owner ticks lines on a tick list. Only candidate lines of that list count, at most 8; unticked lines are never used. None ticked means the Mirror asks for the owner's own words (the list
-- becomes a question). Answers {status:'started', draft_id, two_labels} (the story run is queued), {status:'ask', draft_id}, {status:'busy'}.
CREATE OR REPLACE FUNCTION public.clarify_tick_lines(p_draft uuid, p_line_ids uuid[])
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_d      public.clarify_drafts;
  v_ticked uuid[];
  v_two    boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('p1631:clarify:' || v_uid::text, 0));
  PERFORM public._clarify_sweep(v_uid);
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft AND d.owner_id = v_uid AND d.kind = 'story' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'clarify: draft not available' USING ERRCODE = '42501';
  END IF;
  IF v_d.state <> 'ticks' THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'not_ticks', 'state', v_d.state);
  END IF;
  v_ticked := ARRAY(SELECT DISTINCT u FROM unnest(COALESCE(p_line_ids, '{}')) u WHERE u = ANY (v_d.plan_lines));
  IF cardinality(v_ticked) > 8 OR cardinality(v_ticked) < cardinality(ARRAY(SELECT DISTINCT u FROM unnest(COALESCE(p_line_ids, '{}')) u)) THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'bad_lines'); -- a line that is not on the list, or too many
  END IF;
  IF cardinality(v_ticked) = 0 THEN
    UPDATE public.clarify_drafts d SET state = 'ask', offer_kind = 'reason', ticked_line_ids = '{}', updated_at = now() WHERE d.id = v_d.id;
    RETURN jsonb_build_object('status', 'ask', 'draft_id', v_d.id);
  END IF;
  IF EXISTS (SELECT 1 FROM public.clarify_drafts a WHERE a.owner_id = v_uid AND a.state IN ('queued', 'running')) THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;
  v_two := (SELECT count(DISTINCT l.speaker) FROM public.clarify_source_lines l WHERE l.id = ANY (v_ticked) AND l.speaker IS NOT NULL) > 1;
  UPDATE public.clarify_drafts d
     SET state = 'queued', owner_line_ids = v_d.owner_line_ids || v_ticked, ticked_line_ids = v_ticked, offer_kind = NULL, error_code = NULL, updated_at = now(), created_at = clock_timestamp()
   WHERE d.id = v_d.id;
  RETURN jsonb_build_object('status', 'started', 'draft_id', v_d.id, 'two_labels', COALESCE(v_two, false));
END;
$function$;
REVOKE ALL ON FUNCTION public.clarify_tick_lines(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clarify_tick_lines(uuid, uuid[]) TO authenticated;

-- "Not you?" on a file that names the owner: the story built from the owner's named lines is dropped and the same question as a file without names is asked (the tick list, over the lines the
-- model named as the reason, whoever said them). The source reads as unnamed from then on. Refused once the story is published.
CREATE OR REPLACE FUNCTION public.clarify_not_you(p_draft uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_uid  uuid := auth.uid();
  v_d    public.clarify_drafts;
  v_new  uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('p1631:clarify:' || v_uid::text, 0));
  PERFORM public._clarify_sweep(v_uid);
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft AND d.owner_id = v_uid AND d.kind = 'story' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'clarify: draft not available' USING ERRCODE = '42501';
  END IF;
  IF v_d.story_published_at IS NOT NULL THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'published');
  END IF;
  IF v_d.state IN ('queued', 'running') THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'busy');
  END IF;
  IF v_d.source_file_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.clarify_sources s WHERE s.id = v_d.source_file_id AND s.owner_id = v_uid AND s.mode = 'owner_named') THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'not_named');
  END IF;
  UPDATE public.clarify_sources s SET mode = 'tick' WHERE s.id = v_d.source_file_id;
  -- the same question as a file without names: the lines named as the reason, whoever said them, read from the story's own draft (its first half may be gone)
  v_new := public._clarify_story_draft_new(v_d, 'ticks', v_d.reason_line_ids, v_d.link_point_id, v_d.visibility, v_d.visibility_locked, 'ticks', v_d.doc_id);
  UPDATE public.clarify_drafts d SET basis_draft_id = v_d.basis_draft_id WHERE d.id = v_new;
  -- a first half of the same source not yet offered its story follows
  UPDATE public.clarify_drafts d SET plan_lines = d.reason_line_ids, story_plan = 'tick'
   WHERE d.owner_id = v_uid AND d.source_file_id = v_d.source_file_id AND d.kind = 'point' AND d.story_plan = 'ready' AND cardinality(d.reason_line_ids) > 0;
  -- every unpublished story of the same source and chain goes: each was written from the wrong person's lines
  DELETE FROM public.clarify_drafts d
   WHERE d.owner_id = v_uid AND d.kind = 'story' AND d.source_file_id = v_d.source_file_id AND d.id <> v_new AND d.story_published_at IS NULL AND d.state NOT IN ('queued', 'running')
     AND (d.id = v_d.id OR d.basis_draft_id IS NOT DISTINCT FROM v_d.basis_draft_id);
  RETURN jsonb_build_object('status', 'ok', 'draft_id', v_new, 'state', 'ticks');
END;
$function$;
REVOKE ALL ON FUNCTION public.clarify_not_you(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clarify_not_you(uuid) TO authenticated;

-- The owner edits a story card (10,000 characters, as /create). The edit is the owner's own text; tags are the #tags in it by the rule points use, never anything else.
CREATE OR REPLACE FUNCTION public.clarify_story_edit(p_draft uuid, p_text text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_uid  uuid := auth.uid();
  v_d    public.clarify_drafts;
  v_text text := btrim(COALESCE(p_text, ''));
  v_tags text[];
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  IF char_length(v_text) NOT BETWEEN 1 AND 10000 THEN
    RAISE EXCEPTION 'clarify: bad story' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('p1631:clarify:' || v_uid::text, 0));
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft AND d.owner_id = v_uid AND d.kind = 'story' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'clarify: draft not available' USING ERRCODE = '42501';
  END IF;
  IF v_d.state <> 'done' OR v_d.story_text IS NULL THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'no_story');
  END IF;
  IF v_d.story_published_at IS NOT NULL THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'published');
  END IF;
  IF NOT public._clarify_story_is_latest(v_d) THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'earlier_version');
  END IF;
  v_tags := public._clarify_hashtags(v_text);
  IF cardinality(v_tags) > 20 THEN
    RAISE EXCEPTION 'clarify: bad tags' USING ERRCODE = '22023';
  END IF;
  IF v_text = btrim(v_d.story_text) THEN
    RETURN jsonb_build_object('status', 'ok', 'changed', false, 'tags', to_jsonb(v_d.story_tags));
  END IF;
  UPDATE public.clarify_drafts d SET story_text = v_text, story_tags = v_tags, updated_at = now() WHERE d.id = v_d.id;
  RETURN jsonb_build_object('status', 'ok', 'changed', true, 'tags', to_jsonb(v_tags));
END;
$function$;
REVOKE ALL ON FUNCTION public.clarify_story_edit(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clarify_story_edit(uuid, text) TO authenticated;

-- 5. Publish a story --------------------------------------------------------------------------------------------------------------------------------

-- Publish a story draft (spec section 3). One transaction: the story, its link or its doc entry, the card in the Mirror and the mark on the draft are all made or none is (nothing here swallows an
-- error). The per-owner lock and the draft's row lock make a second press, a second tab or a retry answer 'already' with the same story id, before any other check except access.
-- Answers: {status:'published', story_id, visibility, linked, link_code, doc_added, message_id, offer} | {status:'already', story_id, offer} | {status:'refused', code}.
-- Refusals: no_story, unverified, changed, earlier_version, visibility_changed, needs_warning, existing_story, point_gone, no_mirror.
-- What a Publish makes, by what the story is linked to:
--   a public point                                 a public story and the link
--   a private point with a live card in a chat     point_chat_add_story on that card (the card's readers read it; the button reads "Publish to chat")
--   a private point with no live card              a private story and the link, readable by its owner only
--   nothing, public                                a public story, its card posted in the Mirror chat
--   nothing, private                               a private story only its owner can read, posted nowhere
--   a doc                                          a story with the doc's visibility, added to the doc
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
  IF v_d.visibility_locked AND v_gone THEN
    UPDATE public.clarify_drafts d SET visibility_locked = false, visibility = 'private', updated_at = now() WHERE d.id = v_d.id; -- a locked draft whose partner is gone is private with the normal switch
    v_d.visibility_locked := false;
    v_d.visibility := 'private';
  END IF;
  IF v_d.link_point_id IS NOT NULL AND NOT v_gone THEN
    -- the point's row is locked from here to the end of the transaction: its visibility cannot change between this check and the insert
    SELECT p.* INTO v_pt FROM public.points p WHERE p.id = v_d.link_point_id FOR UPDATE;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('status', 'refused', 'code', 'point_gone');
    END IF;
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

  IF v_d.link_point_id IS NOT NULL AND NOT v_gone THEN
    IF EXISTS (SELECT 1 FROM public.story_points sp WHERE sp.point_id = v_d.link_point_id AND sp.author_id = v_uid) THEN
      RETURN jsonb_build_object('status', 'refused', 'code', 'existing_story'); -- two tabs: one story per person per point
    END IF;
    IF v_pt.visibility = 'public'::public.content_visibility THEN
      INSERT INTO public.stories (author_id, content, tags, system_tags, visibility) VALUES (v_uid, v_d.story_text, v_tags, '{}', 'public'::public.content_visibility) RETURNING id INTO v_story;
      INSERT INTO public.story_points (story_id, point_id, author_id) VALUES (v_story, v_pt.id, v_uid);
      v_linked := true;
    ELSE
      -- the card this pair's own point was published as (the share written for the basis draft), else the newest live card of the point; the card row is locked too
      SELECT m.id INTO v_card FROM public.point_chat_shares s JOIN public.chat_messages m ON m.id = s.message_id
       WHERE s.point_id = v_pt.id AND m.deleted_at IS NULL AND m.attachment_kind = 'point' AND m.attachment_id = s.point_id
         AND m.created_at >= COALESCE(public._chat_access_since(m.conversation_id, v_uid), 'infinity'::timestamptz)
       ORDER BY (s.draft_id IS NOT DISTINCT FROM v_d.basis_draft_id) DESC, s.created_at DESC LIMIT 1
         FOR SHARE OF m;
      IF v_card IS NOT NULL THEN
        v_res := public.point_chat_add_story(v_pt.id, v_card, v_d.story_text, v_tags);
        v_story := (v_res ->> 'story_id')::uuid;
        IF v_story IS NULL THEN
          RAISE EXCEPTION 'clarify: story not created' USING ERRCODE = 'P0001'; -- rolls the whole Publish back
        END IF;
        v_linked := true;
      ELSIF v_pt.first_validator_id = v_uid THEN
        INSERT INTO public.stories (author_id, content, tags, system_tags, visibility) VALUES (v_uid, v_d.story_text, v_tags, '{}', 'private'::public.content_visibility) RETURNING id INTO v_story;
        INSERT INTO public.story_points (story_id, point_id, author_id) VALUES (v_story, v_pt.id, v_uid);
        v_linked := true;
      ELSE
        RETURN jsonb_build_object('status', 'refused', 'code', 'point_gone');
      END IF;
    END IF;
  ELSE
    INSERT INTO public.stories (author_id, content, tags, system_tags, visibility) VALUES (v_uid, v_d.story_text, v_tags, '{}', v_req::public.content_visibility) RETURNING id INTO v_story;
    IF v_d.doc_id IS NOT NULL AND NOT v_gone THEN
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
  v_code := CASE WHEN v_d.link_point_id IS NOT NULL AND v_gone THEN 'partner_gone' WHEN v_d.doc_id IS NOT NULL AND v_gone THEN 'partner_gone' END;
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

-- 6. reads and the 30-day expiry ------------------------------------------------------------------------------------------------------------------

-- Cited rows of a file or pasted conversation, in the shape _clarify_cited_rows returns (the owner's own sources only).
CREATE OR REPLACE FUNCTION public._clarify_cited_file_lines(p_ids jsonb, p_uid uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', l.id, 'text', left(l.text, 4000), 'at', s.created_at) ORDER BY i.o), '[]'::jsonb)
    FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p_ids) = 'array' THEN p_ids ELSE '[]'::jsonb END) WITH ORDINALITY AS i(id, o)
    JOIN public.clarify_source_lines l ON l.id::text = i.id AND l.owner_id = p_uid
    JOIN public.clarify_sources s ON s.id = l.source_id AND s.expires_at > now();
$function$;
REVOKE ALL ON FUNCTION public._clarify_cited_file_lines(jsonb, uuid) FROM PUBLIC, anon, authenticated;

-- The keys a draft gains for the screen (merged into get_clarify_thread's draft object). Only the owner's own words are returned, and only to the owner (the caller passes auth.uid()).
CREATE OR REPLACE FUNCTION public._clarify_draft_story_json(p_d public.clarify_drafts, p_uid uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_ps     jsonb := public._clarify_partner_state(p_d);
  v_gone   boolean := COALESCE((v_ps ->> 'has')::boolean AND (v_ps ->> 'gone')::boolean, false);
  v_src    public.clarify_sources;
  v_cited  jsonb;
  v_ticks  jsonb := NULL;
  v_two    boolean := false;
BEGIN
  IF p_d.source_file_id IS NOT NULL THEN
    SELECT s.* INTO v_src FROM public.clarify_sources s WHERE s.id = p_d.source_file_id AND s.owner_id = p_uid AND s.expires_at > now();
  END IF;
  IF p_d.kind = 'story' AND p_d.state = 'done' THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object('id', c.id, 'text', c.t) ORDER BY c.o), '[]'::jsonb) INTO v_cited
      FROM (SELECT x.id, x.o, public._clarify_line_text(x.id, p_uid, p_d) AS t FROM unnest(p_d.cited_line_ids) WITH ORDINALITY AS x(id, o) WHERE x.id <> 'instruction') c WHERE c.t IS NOT NULL;
  END IF;
  IF p_d.state = 'ticks' THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object('id', l.id, 'text', l.text) ORDER BY l.n), '[]'::jsonb) INTO v_ticks
      FROM public.clarify_source_lines l WHERE l.id = ANY (p_d.plan_lines) AND l.owner_id = p_uid;
    IF v_ticks = '[]'::jsonb THEN
      SELECT COALESCE(jsonb_agg(jsonb_build_object('id', m.id, 'text', left(public._clarify_row_text(m), 4000)) ORDER BY m.created_at, m.id), '[]'::jsonb) INTO v_ticks
        FROM public.chat_messages m WHERE m.id = ANY (p_d.plan_lines) AND public._clarify_owner_line_ok(m, p_uid);
    END IF;
  END IF;
  IF cardinality(p_d.ticked_line_ids) > 0 THEN
    v_two := (SELECT count(DISTINCT l.speaker) FROM public.clarify_source_lines l WHERE l.id = ANY (p_d.ticked_line_ids) AND l.speaker IS NOT NULL) > 1;
  END IF;
  RETURN jsonb_build_object(
    'kind', p_d.kind, 'story_text', p_d.story_text, 'story_tags', to_jsonb(p_d.story_tags), 'reply_text', p_d.reply_text,
    'link_point_id', p_d.link_point_id, 'link_story_id', p_d.link_story_id, 'doc_id', p_d.doc_id,
    'published_story_id', p_d.published_story_id, 'story_published', p_d.story_published_at IS NOT NULL,
    'partner_gone', v_gone, 'visibility_locked', p_d.visibility_locked AND NOT v_gone,
    'visibility', CASE WHEN p_d.visibility_locked AND v_gone THEN 'private' ELSE p_d.visibility END,
    'story_plan', p_d.story_plan, 'offer_state', p_d.offer_state, 'offer_kind', p_d.offer_kind,
    'is_latest_story', CASE WHEN p_d.kind = 'story' THEN public._clarify_story_is_latest(p_d) END,
    'cited_lines', v_cited, 'tick_lines', v_ticks, 'ticked_line_ids', to_jsonb(p_d.ticked_line_ids), 'two_labels', v_two,
    'source', CASE WHEN v_src.id IS NOT NULL THEN jsonb_build_object('id', v_src.id, 'kind', v_src.kind, 'name', v_src.name, 'mode', v_src.mode, 'cut', v_src.cut,
                                                                     'chars_kept', v_src.chars_kept, 'chars_total', v_src.chars_total) END);
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_draft_story_json(public.clarify_drafts, uuid) FROM PUBLIC, anon, authenticated;

-- The 30-day expiry (called by the existing hourly job, _canvas_draft_material_expire: no new job). For every source past its expires_at: its topic sets (labels, quotes and rows), its unpublished
-- drafts, the ticks and cited lines kept on drafts that stay (a published point's draft), the file's name on its thread root, and the lines. Published points and stories stay.
-- Returns how many sources it removed.
CREATE OR REPLACE FUNCTION public._clarify_source_expire()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_ids    uuid[];
  v_roots  uuid[];
  v_points uuid[];
BEGIN
  -- drafts before sources, the order the owner's own calls lock them in
  PERFORM d.id FROM public.clarify_drafts d JOIN public.clarify_sources s ON s.id = d.source_file_id WHERE s.expires_at < now() ORDER BY d.id FOR UPDATE OF d;
  SELECT COALESCE(array_agg(q.id), '{}'), COALESCE(array_agg(q.thread_root_id) FILTER (WHERE q.kind = 'file'), '{}') INTO v_ids, v_roots FROM (
    SELECT s.id, s.thread_root_id, s.kind FROM public.clarify_sources s WHERE s.expires_at < now() ORDER BY s.id FOR UPDATE SKIP LOCKED) q;
  IF cardinality(v_ids) = 0 THEN
    RETURN 0;
  END IF;
  DELETE FROM public.clarify_topic_sets t WHERE t.source_id = ANY (v_ids);
  -- an unpublished draft goes: a story draft not yet published, a point draft whose point was never posted or made public. Its private point goes too, as an erase deletes it (the point
  -- holds the file's words); a point a story of the owner's is linked to stays, and so does any point with a live card or a public one (those drafts are not doomed).
  SELECT COALESCE(array_agg(d.point_id) FILTER (WHERE d.point_id IS NOT NULL), '{}') INTO v_points FROM public.clarify_drafts d
   WHERE d.source_file_id = ANY (v_ids) AND d.story_published_at IS NULL AND d.first_published_at IS NULL
     AND (d.point_id IS NULL OR (NOT public._point_has_live_share(d.point_id)
                                 AND NOT EXISTS (SELECT 1 FROM public.points p WHERE p.id = d.point_id AND p.visibility = 'public'::public.content_visibility)));
  DELETE FROM public.clarify_drafts d
   WHERE d.source_file_id = ANY (v_ids) AND d.story_published_at IS NULL AND d.first_published_at IS NULL
     AND (d.point_id IS NULL OR d.point_id = ANY (v_points));
  DELETE FROM public.points p
   WHERE p.id = ANY (v_points) AND p.visibility = 'private'::public.content_visibility AND NOT public._point_has_live_share(p.id)
     AND NOT EXISTS (SELECT 1 FROM public.story_points sp WHERE sp.point_id = p.id);
  -- what stays (a draft behind a published point or story) keeps no word the file gave it: the model's suggestions and grounding, the owner's correction, the picked lines
  UPDATE public.clarify_drafts d
     SET plan_lines = '{}', reason_line_ids = '{}', ticked_line_ids = '{}', cited_line_ids = '{}', owner_line_ids = '{}', suggestions = NULL, cited = NULL, reply_text = NULL, source_file_id = NULL, updated_at = now()
   WHERE d.source_file_id = ANY (v_ids);
  UPDATE public.chat_messages m
     SET forward_snapshot = (COALESCE(m.forward_snapshot, '{}'::jsonb) - 'file_name') || jsonb_build_object('file_expired', true)
   WHERE m.id = ANY (v_roots) AND m.kind = 'clarify';
  DELETE FROM public.clarify_sources s WHERE s.id = ANY (v_ids);
  RETURN cardinality(v_ids);
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_source_expire() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._clarify_source_expire() TO service_role;
