-- client-safe: three function bodies; no column, argument or grant changes. get_clarify_thread's answer gains one field per draft (press_hidden).
-- diffed against: the live self-hosted TEST definitions (pg_get_functiondef, 2026-12-07), whose latest migrations are 20261207120000_p1632_choose_first.sql
--   (clarify_topic_pick), 20261207120001_p1632_story_posted_in_chat.sql (clarify_story_publish) and 20261204130002_p1632_guesses.sql (get_clarify_thread).
--   Only the lines marked "P1632 d34 r1" or "P1632 d35 r1" differ.
-- existing function redefined: clarify_topic_pick, clarify_story_publish, get_clarify_thread
-- Tests: supabase/tests/p1632_choose_first.sql (C2, E2, F)
-- P1632 review of decisions 34 and 35, round 1 (Opus findings):
--   Opus #1 a tap on the waiting press draft's topic after another point's card is done drafts that point afresh, since showing the press draft would show an
--           earlier version that has no Publish.
--   Opus #2 get_clarify_thread says which drafts are waiting (press_hidden), so the drafts read alone keeps a waiting draft out of sight, with no flash before
--           the topic read lands.
--   Opus #5 Publish to chat of a story whose card's chat the owner can no longer post in publishes the story under its card with no message of its own,
--           where it failed with a raw error.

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
      UPDATE public.clarify_topic_sets ts SET press_hidden = false WHERE ts.id = v_s.id;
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

CREATE OR REPLACE FUNCTION public.clarify_story_publish(p_draft uuid, p_client_id uuid DEFAULT NULL::uuid, p_visibility text DEFAULT 'private'::text, p_warning_ack boolean DEFAULT false, p_expected_text text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_scard  uuid; -- P1632 r20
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
      -- P1632 r20 (decision 31): a thread started from a chat card binds the story to THAT card, read again now (it may have been deleted, or the owner may have left the chat)
      SELECT t.card_message_id INTO v_scard FROM public.clarify_thread_starts t WHERE t.root_id = v_d.thread_root_id AND t.owner_id = v_uid; -- P1632 r20
      IF v_scard IS NOT NULL AND NOT public._clarify_card_ok(v_scard, v_pt.id, v_uid) THEN -- P1632 r22: the owner pressed "Publish to chat" and the card is gone (deleted, or the chat left)
        UPDATE public.clarify_thread_starts t SET card_message_id = NULL WHERE t.root_id = v_d.thread_root_id AND t.owner_id = v_uid; -- P1632 r22: the thread forgets the card
        -- P1632 r25: the point is still there and still linked, so the draft keeps its visibility lock (a story of a private point is always created private, so an unlocked switch would be dead) and partner_lost stays false
        RETURN jsonb_build_object('status', 'refused', 'code', 'card_gone'); -- P1632 r25
      END IF; -- P1632 r22
      IF v_scard IS NOT NULL THEN -- P1632 r20
        SELECT m.id INTO v_card FROM public.chat_messages m WHERE m.id = v_scard FOR SHARE OF m; -- P1632 r20
      END IF; -- P1632 r20
      IF v_card IS NULL THEN -- P1632 r20
      SELECT m.id INTO v_card FROM public.point_chat_shares s JOIN public.chat_messages m ON m.id = s.message_id
       WHERE s.point_id = v_pt.id AND m.deleted_at IS NULL AND m.attachment_kind = 'point' AND m.attachment_id = s.point_id
         AND s.draft_id = v_d.basis_draft_id AND s.shared_by = v_uid -- P1632 r1
         AND m.created_at >= COALESCE(public._chat_access_since(m.conversation_id, v_uid), 'infinity'::timestamptz)
       ORDER BY s.created_at DESC LIMIT 1 -- P1632 r1
         FOR SHARE OF m;
      END IF; -- P1632 r20
      IF v_card IS NOT NULL THEN
        v_res := public.point_chat_add_story(v_pt.id, v_card, v_d.story_text, v_tags);
        v_story := (v_res ->> 'story_id')::uuid;
        IF v_story IS NULL THEN
          RAISE EXCEPTION 'clarify: story not created' USING ERRCODE = 'P0001'; -- rolls the whole Publish back
        END IF;
        v_linked := true;
        -- P1632 decision 35 (founder, 2026-12-07): the story also shows in that chat as its own card, posted by its author in the card's thread, and read by
        -- the card's readers (point_chat_stories). Same transaction: if the post fails, nothing is published.
        BEGIN -- P1632 d35 r1 (Opus #5)
          v_msg := public.send_chat_message((SELECT m.conversation_id FROM public.chat_messages m WHERE m.id = v_card), NULL, NULL,
                                            (SELECT m.thread_root_id FROM public.chat_messages m WHERE m.id = v_card), 'story', v_story, p_client_id);
        EXCEPTION WHEN insufficient_privilege THEN -- P1632 d35 r1: the owner may no longer post there (the other person blocked them or left, the thread's root is gone);
          v_msg := NULL;                           -- the story is still published under its card, as before decision 35, with no message of its own
        END; -- P1632 d35 r1
        IF v_msg.id IS NOT NULL AND (v_msg.attachment_id IS DISTINCT FROM v_story OR v_msg.attachment_kind IS DISTINCT FROM 'story') THEN -- P1632 d35 r1: v_msg.id
          RAISE EXCEPTION 'clarify: client id already used' USING ERRCODE = '22023'; -- a replayed id names an older message: nothing is published
        END IF;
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
