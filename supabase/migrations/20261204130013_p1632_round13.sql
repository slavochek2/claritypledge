-- client-safe: no column, argument or grant changes; only the bodies of three internal functions change. clarify_story_publish may now answer {status:'refused', code:'card_gone'}
--   (p1632-screens adds the one-line notice; an older client treats an unknown refusal code as a generic refusal).
-- depends on 20261204130012_p1632_round12.sql.
-- diffed against: 20261204130012_p1632_round12.sql (clarify_story_publish, _clarify_guess_context, _clarify_guess_complete).
-- existing function redefined: clarify_story_publish, _clarify_guess_context, _clarify_guess_complete
-- Migration: P1632 round 24. (a) the card-gone refusal no longer says the link is gone: it forgets the card, keeps link_point_id, unlocks visibility (the normal switch), leaves partner_lost false,
--   and answers card_gone; partner_gone stays for a really gone point. (b) _clarify_guess_complete counts words on the whole guess (any whitespace is one separator) before cutting it to 120
--   characters. (c) place B reads only the owner's own typed lines near the card (_clarify_owner_line_ok: chat_messages has forwarded_from_message_id, attachment_id, context_conversation_id,
--   is_transcription and system_kind, so forwards, cards, recordings and markers are excluded). Changed lines carry "P1632 r24".
-- Spec: features/p1632_mirror_drafts_linked_owner_stories.md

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
      IF v_scard IS NOT NULL AND NOT public._clarify_card_ok(v_scard, v_pt.id, v_uid) THEN -- P1632 r22: the owner pressed "Publish to chat" and the card is gone (deleted, or the chat left)
        UPDATE public.clarify_thread_starts t SET card_message_id = NULL WHERE t.root_id = v_d.thread_root_id AND t.owner_id = v_uid; -- P1632 r22: the thread forgets the card
        UPDATE public.clarify_drafts d SET visibility_locked = false, updated_at = now() WHERE d.id = v_d.id; -- P1632 r24: the point is still there and still linked; only the chat is gone, so the normal switch shows and partner_lost stays false
        RETURN jsonb_build_object('status', 'refused', 'code', 'card_gone'); -- P1632 r24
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

CREATE OR REPLACE FUNCTION public._clarify_guess_context(p_d public.clarify_drafts)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_t      public.clarify_thread_starts;
  v_basis  public.clarify_drafts;
  v_place  text := p_d.guess_place;
  v_pid    uuid;
  v_sid    uuid;
  v_ids    uuid[] := '{}';
  v_point  jsonb;
  v_story  jsonb;
  v_doc    jsonb;
  v_rows   jsonb := '[]'::jsonb;
  v_own    jsonb := '[]'::jsonb;
  v_chars  integer := 0;
  v_e      record;
BEGIN
  SELECT t.* INTO v_t FROM public.clarify_thread_starts t WHERE t.root_id = p_d.thread_root_id AND t.owner_id = p_d.owner_id;
  IF p_d.basis_draft_id IS NOT NULL THEN
    SELECT b.* INTO v_basis FROM public.clarify_drafts b WHERE b.id = p_d.basis_draft_id AND b.owner_id = p_d.owner_id;
  END IF;
  -- the point and the story
  v_pid := COALESCE(CASE WHEN v_place = 'B' THEN v_t.partner_point_id END, p_d.link_point_id, v_basis.point_id, p_d.point_id);
  v_sid := COALESCE(CASE WHEN v_place = 'D' THEN v_t.partner_story_id END, p_d.link_story_id, v_basis.published_story_id);
  IF v_pid IS NOT NULL AND public._clarify_can_read_point(v_pid, p_d.owner_id) THEN
    SELECT jsonb_build_object('id', p.id, 'text', p.statement, -- P1632 r18: the owner's own vote on the point, so a guess explains the owner's stance and never the other side's
             'owner_position', (SELECT CASE WHEN pp.position::text LIKE '%disagree' THEN 'disagree' WHEN pp.position::text LIKE '%agree' THEN 'agree' ELSE 'unsure' END
                                  FROM public.point_positions pp WHERE pp.point_id = p.id AND pp.user_id = p_d.owner_id))
      INTO v_point FROM public.points p WHERE p.id = v_pid;
  END IF;
  IF v_sid IS NOT NULL THEN
    SELECT jsonb_build_object('id', s.id, 'text', left(s.content, 10000)) INTO v_story FROM public.stories s WHERE s.id = v_sid AND s.author_id = p_d.owner_id;
  END IF;
  IF COALESCE(v_t.doc_id, p_d.doc_id) IS NOT NULL THEN
    SELECT jsonb_build_object('id', c.id, 'title', c.title, 'stories', COALESCE((SELECT jsonb_agg(left(s.content, 4000) ORDER BY ds.position)
                                FROM public.doc_stories ds JOIN public.stories s ON s.id = ds.story_id AND s.author_id = p_d.owner_id WHERE ds.doc_id = c.id), '[]'::jsonb))
      INTO v_doc FROM public.clarity_docs c WHERE c.id = COALESCE(v_t.doc_id, p_d.doc_id) AND c.owner_id = p_d.owner_id;
  END IF;
  -- the rows the point came from: what the owner's press read (its sent_ids), for the press behind this question or behind the partner point
  IF v_basis.id IS NOT NULL THEN
    v_ids := COALESCE(v_basis.sent_ids, '{}');
  ELSIF v_pid IS NOT NULL THEN
    SELECT COALESCE(x.sent_ids, '{}') INTO v_ids FROM public.clarify_drafts x WHERE x.owner_id = p_d.owner_id AND x.point_id = v_pid AND x.kind = 'point' ORDER BY x.created_at DESC LIMIT 1;
  END IF;
  -- P1632 r22: place B from a chat card: the owner's own messages around the card (an hour before it and after it, the 60 closest), in the card's chat, as place A has the owner's lines of its press
  IF v_place = 'B' AND v_t.card_message_id IS NOT NULL THEN
    v_ids := v_ids || ARRAY(SELECT x.id FROM public.chat_messages c JOIN public.chat_messages x ON x.conversation_id = c.conversation_id
                             WHERE c.id = v_t.card_message_id AND public._clarify_owner_line_ok(x, p_d.owner_id) -- P1632 r24: the owner's own typed lines only: no forward, card, agent reply, recording line or marker row, so those cannot crowd typed ones out of the 60
                               AND x.system_kind IS NULL
                               AND x.created_at BETWEEN c.created_at - interval '1 hour' AND c.created_at + interval '1 hour' -- P1632 r23: an hour either side of the card
                             ORDER BY abs(extract(epoch FROM x.created_at - c.created_at)), x.id LIMIT 60); -- P1632 r23: the 60 closest to the card
  END IF;
  FOR v_e IN
    SELECT r.id, r.txt, r.at FROM (SELECT q.*, row_number() OVER (PARTITION BY q.own ORDER BY q.at DESC, q.id) AS rn FROM ( -- P1632 r18: the owner's own lines get 60 of the 100 places, everyone else's 40, so a long pasted conversation cannot crowd the owner out
      SELECT m.id, public._clarify_row_text(m) AS txt, m.created_at AS at, (m.author_id = p_d.owner_id) AS own FROM public.chat_messages m
       WHERE m.id = ANY (COALESCE(v_ids, '{}')) AND m.deleted_at IS NULL AND m.system_kind IS NULL -- P1632 r18: a round or session marker row ("session|...") is no line of anyone
         AND m.created_at >= COALESCE(public._chat_access_since(m.conversation_id, p_d.owner_id), 'infinity'::timestamptz)
      UNION ALL
      SELECT l.id, l.text, s.created_at, false FROM public.clarify_source_lines l JOIN public.clarify_sources s ON s.id = l.source_id
       WHERE l.id = ANY (COALESCE(v_ids, '{}')) AND s.owner_id = p_d.owner_id AND s.expires_at > now()) q
     WHERE q.txt IS NOT NULL) r WHERE r.rn <= CASE WHEN r.own THEN 60 ELSE 40 END ORDER BY r.at DESC, r.id LIMIT 100
  LOOP
    EXIT WHEN v_chars + char_length(v_e.txt) > 40000;
    v_chars := v_chars + char_length(v_e.txt);
    v_rows := jsonb_build_array(jsonb_build_object('id', v_e.id, 'text', v_e.txt,
                'who', CASE WHEN public._clarify_line_text(v_e.id::text, p_d.owner_id, p_d) IS NOT NULL THEN 'owner' ELSE 'other' END)) || v_rows; -- oldest first
  END LOOP;
  -- the owner's own earlier replies in this thread
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', m.id, 'text', left(m.body, 4000)) ORDER BY m.created_at, m.id), '[]'::jsonb) INTO v_own
    FROM public.chat_messages m WHERE m.thread_root_id = p_d.thread_root_id AND m.author_id = p_d.owner_id AND m.kind = 'message' AND m.deleted_at IS NULL AND NULLIF(btrim(m.body), '') IS NOT NULL;
  RETURN jsonb_build_object('point', v_point, 'story', v_story, 'doc', v_doc, 'rows', v_rows, 'owner_lines', v_own,
    'usable', (v_point IS NOT NULL OR v_story IS NOT NULL OR jsonb_array_length(v_rows) > 0 OR jsonb_array_length(v_own) > 0
               OR jsonb_array_length(COALESCE(v_doc -> 'stories', '[]'::jsonb)) > 0)
              AND CASE v_place WHEN 'A' THEN v_point IS NOT NULL WHEN 'B' THEN v_point IS NOT NULL -- P1632 r16: the thing the question is about must still be there
                               WHEN 'C' THEN v_doc IS NOT NULL WHEN 'D' THEN v_story IS NOT NULL WHEN 'E' THEN v_story IS NOT NULL ELSE true END); -- P1632 r16
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_guess_context(public.clarify_drafts) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._clarify_guess_complete(p_draft uuid, p_result jsonb, p_usd numeric, p_run uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_d      public.clarify_drafts;
  v_charge numeric := COALESCE(p_usd, (SELECT s.reserved_usd FROM public.mirror_ai_spend s WHERE s.id = p_run));
  v_ctx    jsonb;
  v_dec    text := CASE WHEN jsonb_typeof(p_result) = 'object' THEN p_result ->> 'decision' END;
  v_keep   jsonb := '[]'::jsonb;
  v_drop   integer := 0;
  v_g      jsonb;
  v_txt    text;
  v_own    uuid[];
BEGIN
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft FOR UPDATE;
  IF NOT FOUND OR v_d.run_kind IS DISTINCT FROM 'guess' OR v_d.guess_state IS DISTINCT FROM 'running' OR v_d.spend_id IS DISTINCT FROM p_run THEN
    IF p_run IS NOT NULL THEN
      PERFORM public._mirror_settle(p_run, v_charge); -- a no-op when the cancel already settled it
    END IF;
    RETURN jsonb_build_object('status', 'gone'); -- a late result: thrown away, never stored over the owner's answer
  END IF;
  PERFORM public._mirror_settle(p_run, v_charge);
  v_ctx := public._clarify_guess_context(v_d);
  IF v_dec = 'guesses' AND jsonb_typeof(p_result -> 'guesses') = 'array' THEN
    FOR v_g IN SELECT e FROM jsonb_array_elements(p_result -> 'guesses') e LOOP
      -- P1632 r24: whitespace of every kind is one separator; the words are counted on the WHOLE trimmed guess, then it is cut to 120 characters, so a longer guess is dropped, never kept as a fragment
      v_txt := CASE WHEN jsonb_typeof(v_g) = 'string' THEN NULLIF(btrim(regexp_replace(v_g #>> '{}', '\s+', ' ', 'g')), '') END; -- P1632 r24
      IF v_txt IS NOT NULL AND cardinality(string_to_array(v_txt, ' ')) > 14 THEN -- P1632 r24
        v_txt := NULL; -- P1632 r24
      ELSE -- P1632 r24
        v_txt := NULLIF(btrim(left(v_txt, 120)), ''); -- P1632 r24
      END IF; -- P1632 r24
      IF v_txt IS NULL OR public._clarify_guess_quotes(v_txt, v_ctx -> 'rows') OR jsonb_array_length(v_keep) >= 3 THEN
        v_drop := v_drop + 1;
      ELSE
        v_keep := v_keep || to_jsonb(v_txt);
      END IF;
    END LOOP;
    IF jsonb_array_length(v_keep) > 0 THEN
      UPDATE public.clarify_drafts d SET state = 'guesses', guess_state = NULL, guesses = v_keep, updated_at = now() WHERE d.id = v_d.id;
      RETURN jsonb_build_object('status', 'guesses', 'draft_id', v_d.id, 'guesses', v_keep, 'dropped', v_drop);
    END IF;
  ELSIF v_dec = 'draft' AND v_d.guess_for = 'story' AND v_d.guess_place IN ('A', 'E')
        AND NOT EXISTS (SELECT 1 FROM public.clarify_drafts x WHERE x.owner_id = v_d.owner_id AND x.state IN ('queued', 'running')) THEN
    v_own := ARRAY(SELECT (e ->> 'id')::uuid FROM jsonb_array_elements(v_ctx -> 'rows') e WHERE e ->> 'who' = 'owner');
    IF cardinality(v_own) > 0 THEN -- a story from the owner's own lines only: an ordinary story run on this row
      UPDATE public.clarify_drafts d SET state = 'queued', run_kind = NULL, guess_state = NULL, guesses = NULL, owner_line_ids = v_own, spend_id = NULL,
             started_at = NULL, offer_kind = NULL, updated_at = now() WHERE d.id = v_d.id;
      RETURN jsonb_build_object('status', 'queued', 'draft_id', v_d.id);
    END IF;
  END IF;
  -- 'ask', a 'draft' that cannot be one, nothing left after the checks, or a bad answer: the question stays, without guesses
  UPDATE public.clarify_drafts d SET guess_state = NULL, guesses = NULL, updated_at = now() WHERE d.id = v_d.id;
  RETURN jsonb_build_object('status', 'ask', 'draft_id', v_d.id, 'dropped', v_drop);
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_guess_complete(uuid, jsonb, numeric, uuid) FROM PUBLIC, anon, authenticated;

