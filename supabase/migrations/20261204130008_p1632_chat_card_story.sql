-- client-safe: clarify_start_story gains a fifth argument with a default (p_card), so every four-argument call still resolves to it; the four-argument overload is dropped in the same file, so
--   no call is ambiguous. clarify_thread_starts gains a nullable column (no client reads or writes it). The thread's draft objects gain one key, `to_chat`, which an older client ignores.
--   P1632 is unreleased: the only caller of the new argument ships with this branch.
-- depends on 20261204130002_p1632_guesses.sql and 20261204130007_p1632_picked_intention.sql.
-- diffed against: 20261204130002_p1632_guesses.sql (clarify_start_story), 20261204040321_p1632_thread_start.sql (clarify_story_publish), 20261203170908_p1632_r1_review_fixes.sql (_clarify_draft_story_json).
-- existing function redefined: clarify_start_story (new signature), clarify_story_publish, _clarify_draft_story_json
-- Migration: P1632 round 20 (decision 31). "+ Add a story" on a chat point card starts a for_point thread that carries the card's chat message id. The server checks it is a live card of that
--   private point in a chat the caller can read, keeps it on the thread's start row, and Publish binds the story to it (point_chat_stories with the message id, through point_chat_add_story)
--   instead of only linking it. Changed lines carry "P1632 r20".
-- Spec: features/p1632_mirror_drafts_linked_owner_stories.md

ALTER TABLE public.clarify_thread_starts ADD COLUMN IF NOT EXISTS card_message_id uuid REFERENCES public.chat_messages(id) ON DELETE SET NULL; -- P1632 r20

CREATE OR REPLACE FUNCTION public._clarify_card_ok(p_card uuid, p_point uuid, p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  -- the same one answer point_chat_add_story gives: a live card of this private point, shared in a chat the caller can still read
  SELECT EXISTS (
    SELECT 1 FROM public.chat_messages m
      JOIN public.point_chat_shares s ON s.message_id = m.id AND s.point_id = p_point
      JOIN public.points p ON p.id = p_point AND p.visibility = 'private'
     WHERE m.id = p_card AND m.deleted_at IS NULL AND m.attachment_kind = 'point' AND m.attachment_id = p_point
       AND m.created_at >= COALESCE(public._chat_access_since(m.conversation_id, p_uid), 'infinity'::timestamptz));
$function$;
REVOKE ALL ON FUNCTION public._clarify_card_ok(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;

DROP FUNCTION IF EXISTS public.clarify_start_story(text, uuid, uuid, uuid); -- P1632 r20: replaced by the five-argument form below

CREATE OR REPLACE FUNCTION public.clarify_start_story(p_kind text, p_point uuid DEFAULT NULL, p_story uuid DEFAULT NULL, p_doc uuid DEFAULT NULL, p_card uuid DEFAULT NULL)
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
  v_g      public.clarify_drafts; -- P1632 r15
  v_gid    uuid; -- P1632 r15
  v_card   uuid; -- P1632 r20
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
    -- P1632 r20 (decision 31): pressed on a point card in a chat: the card's message id. It counts only when it is a live card of THIS private point in a chat the caller can read;
    -- anything else is refused. A public point's story is never bound to a card, so the id is ignored there.
    IF p_card IS NOT NULL AND v_vis = 'private' THEN -- P1632 r20
      IF NOT public._clarify_card_ok(p_card, p_point, v_uid) THEN -- P1632 r20
        RETURN jsonb_build_object('status', 'refused', 'code', 'not_available'); -- P1632 r20
      END IF; -- P1632 r20
      v_card := p_card; -- P1632 r20
    END IF; -- P1632 r20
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
  INSERT INTO public.clarify_thread_starts (root_id, owner_id, start_kind, partner_point_id, partner_story_id, doc_id, card_message_id)
  VALUES (v_root.id, v_uid, p_kind, CASE WHEN p_kind = 'for_point' THEN p_point END, CASE WHEN p_kind = 'for_story' THEN p_story END, CASE WHEN p_kind = 'for_doc' THEN p_doc END, v_card); -- P1632 r20
  -- P1632 r15: places B, C and D: with context, a guess run comes before the question
  IF p_kind <> 'story' THEN -- P1632 r15
    v_g.owner_id := v_uid; v_g.thread_root_id := v_root.id; v_g.guess_place := CASE p_kind WHEN 'for_point' THEN 'B' WHEN 'for_doc' THEN 'C' ELSE 'D' END; -- P1632 r15
    IF (public._clarify_guess_context(v_g) ->> 'usable')::boolean THEN -- P1632 r15
      INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, state, guess_state, run_kind, guess_for, guess_place, -- P1632 r15
                                         link_point_id, link_story_id, doc_id, visibility, visibility_locked, public_warning_needed) -- P1632 r15
      VALUES (v_uid, v_root.conversation_id, v_root.id, v_root.conversation_id, v_root.id, CASE WHEN p_kind = 'for_story' THEN 'point' ELSE 'story' END, 'ask', 'queued', 'guess', -- P1632 r15: the question shows at once
              CASE WHEN p_kind = 'for_story' THEN 'point' ELSE 'story' END, v_g.guess_place, -- P1632 r15
              CASE WHEN p_kind = 'for_point' THEN p_point END, CASE WHEN p_kind = 'for_story' THEN p_story END, CASE WHEN p_kind = 'for_doc' THEN p_doc END, -- P1632 r15
              v_vis, v_locked, true) -- P1632 r15: the partner's visibility, as the story_new path sets it
      RETURNING id INTO v_gid; -- P1632 r15
    END IF; -- P1632 r15
  END IF; -- P1632 r15
  RETURN jsonb_build_object('status', 'started', 'thread_root_id', v_root.id, 'mirror_conversation_id', v_root.conversation_id,
                            'start_kind', p_kind, 'visibility', v_vis, 'visibility_locked', v_locked,
                            'draft_id', v_gid, 'state', CASE WHEN v_gid IS NOT NULL THEN 'queued' END); -- P1632 r15: a guess run to start
END;
$function$;
REVOKE ALL ON FUNCTION public.clarify_start_story(text, uuid, uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clarify_start_story(text, uuid, uuid, uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.clarify_story_publish(p_draft uuid, p_client_id uuid DEFAULT NULL, p_visibility text DEFAULT 'private', p_warning_ack boolean DEFAULT false, p_expected_text text DEFAULT NULL)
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
      IF v_scard IS NOT NULL AND public._clarify_card_ok(v_scard, v_pt.id, v_uid) THEN -- P1632 r20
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
  v_tochat boolean := false; -- P1632 r20
BEGIN
  IF p_d.source_file_id IS NOT NULL THEN
    SELECT s.* INTO v_src FROM public.clarify_sources s WHERE s.id = p_d.source_file_id AND s.owner_id = p_uid AND s.expires_at > now();
  END IF;
  IF p_d.kind = 'story' AND p_d.state = 'done' THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object('id', c.id, 'text', c.t) ORDER BY c.o), '[]'::jsonb) INTO v_cited
      FROM (SELECT x.id, x.o, CASE WHEN x.id = 'instruction' THEN public._clarify_reply_words(p_d) -- P1632 r1: the typed answer
                                   ELSE COALESCE(public._clarify_line_text(x.id, p_uid, p_d), -- P1632 r1: or an earlier correction
                                                 (SELECT public._clarify_reply_words(e) FROM public.clarify_drafts e WHERE e.id::text = x.id AND e.owner_id = p_uid AND e.thread_root_id = p_d.thread_root_id AND e.kind = 'story')) END AS t -- P1632 r1
              FROM unnest(p_d.cited_line_ids) WITH ORDINALITY AS x(id, o)) c WHERE c.t IS NOT NULL; -- P1632 r1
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
    v_two := EXISTS (SELECT 1 FROM public.clarify_source_lines l WHERE l.id = ANY (p_d.ticked_line_ids) AND l.speaker IS NOT NULL GROUP BY l.source_id HAVING count(DISTINCT l.speaker) > 1); -- P1632 r1: inside one source
  END IF;
  -- P1632 r20 (decision 31): a story draft of a thread started from a live chat card publishes to that chat
  v_tochat := p_d.kind = 'story' AND EXISTS (SELECT 1 FROM public.clarify_thread_starts t JOIN public.chat_messages m ON m.id = t.card_message_id AND m.deleted_at IS NULL -- P1632 r20
                                              WHERE t.root_id = p_d.thread_root_id AND t.owner_id = p_uid); -- P1632 r20
  RETURN jsonb_build_object(
    'to_chat', v_tochat, -- P1632 r20
    'kind', p_d.kind, 'story_text', p_d.story_text, 'story_tags', to_jsonb(p_d.story_tags), 'reply_text', public._clarify_reply_words(p_d), -- P1632 r1
    'link_point_id', p_d.link_point_id, 'link_story_id', p_d.link_story_id, 'doc_id', p_d.doc_id,
    'published_story_id', p_d.published_story_id, 'story_published', p_d.story_published_at IS NOT NULL,
    'partner_gone', v_gone OR p_d.partner_lost, 'visibility_locked', p_d.visibility_locked AND NOT v_gone,
    'visibility', CASE WHEN p_d.visibility_locked AND v_gone THEN 'private'
                       -- P1632 r1: what clarify_story_publish will require now. A point needs none of this: its partner is a story, and a story's visibility never changes
                       WHEN p_d.kind = 'story' AND p_d.story_published_at IS NULL AND (p_d.visibility_locked OR p_d.link_point_id IS NOT NULL) THEN COALESCE(v_ps ->> 'vis', p_d.visibility) -- P1632 r1
                       ELSE p_d.visibility END,
    'story_plan', p_d.story_plan, 'offer_state', p_d.offer_state, 'offer_kind', p_d.offer_kind,
    'is_latest_story', CASE WHEN p_d.kind = 'story' THEN public._clarify_story_is_latest(p_d) END,
    'cited_lines', v_cited, 'tick_lines', v_ticks, 'ticked_line_ids', to_jsonb(p_d.ticked_line_ids), 'two_labels', v_two,
    'source', CASE WHEN v_src.id IS NOT NULL THEN jsonb_build_object('id', v_src.id, 'kind', v_src.kind, 'name', v_src.name, 'mode', v_src.mode, 'cut', v_src.cut,
                                                                     'chars_kept', v_src.chars_kept, 'chars_total', v_src.chars_total) END);
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_draft_story_json(public.clarify_drafts, uuid) FROM PUBLIC, anon, authenticated;
