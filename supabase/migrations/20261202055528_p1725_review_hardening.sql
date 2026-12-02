-- client-safe: P1725 2026-12-02 review round 9 hardening — enforces NOT NULL on sealed ratings round_id, tightens topic auth (superseded_by IS NULL, author_id for unattached public stories, chat history cutoff), adds anti-oracle membership check + chat_calls FOR SHARE NOWAIT across all terminal RPCs, fixes lg_end_round NULL/spoofed-'left' answer-lock bypass and verified_10_at reset, adds advisory lock to call-end/delete triggers, and adds lg_get_round_topic_preview RPC for chat-shared private story previews. Existing RPC signatures and return shapes unchanged.
-- diffed against: 20261202040544_p1725_listening_game_redesign.sql

-- ============================================================================
-- 1. Guarantee call_listening_sealed_ratings.round_id is NOT NULL (GLM #2)
-- ============================================================================
UPDATE public.call_listening_sealed_ratings sr
   SET round_id = c.round_id
  FROM public.call_listening_checks c
 WHERE sr.check_id = c.id
   AND sr.round_id IS NULL;

DELETE FROM public.call_listening_sealed_ratings WHERE round_id IS NULL;

ALTER TABLE public.call_listening_sealed_ratings
  ALTER COLUMN round_id SET NOT NULL;

-- ============================================================================
-- 2. lg_start_round: current points only, author-owned public stories, history cutoff
-- ============================================================================
CREATE OR REPLACE FUNCTION public.lg_start_round(
  p_conversation_id uuid,
  p_partner_id      uuid,
  p_speaker_rating  smallint,
  p_point_id        uuid DEFAULT NULL,
  p_story_id        uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid          uuid := auth.uid();
  v_conv         public.chat_conversations;
  v_call         public.chat_calls;
  v_access_since timestamptz;
  v_round_id     uuid := gen_random_uuid();
  v_root_id      uuid;
  v_round        public.call_listening_rounds;
  v_check        public.call_listening_checks;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_partner_id IS NULL OR p_partner_id = v_uid THEN
    RAISE EXCEPTION 'listening_game: invalid partner' USING ERRCODE = '22023';
  END IF;
  IF p_speaker_rating IS NULL OR p_speaker_rating < 0 OR p_speaker_rating > 10 THEN
    RAISE EXCEPTION 'listening_game: rating must be between 0 and 10' USING ERRCODE = '22023';
  END IF;
  IF p_point_id IS NOT NULL AND p_story_id IS NOT NULL THEN
    RAISE EXCEPTION 'listening_game: choose at most one topic (point or story)' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_conv FROM public.chat_conversations c WHERE c.id = p_conversation_id;
  IF NOT FOUND OR v_conv.kind <> 'event' OR v_conv.event_id IS NULL THEN
    RAISE EXCEPTION 'listening_game: only available in event calls' USING ERRCODE = '42501';
  END IF;

  v_access_since := public._chat_access_since(p_conversation_id, v_uid);
  IF v_access_since IS NULL THEN
    RAISE EXCEPTION 'listening_game: not an event member' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('p1725_lg_conv:' || p_conversation_id::text));

  BEGIN
    SELECT * INTO v_call
      FROM public.chat_calls c
     WHERE c.conversation_id = p_conversation_id
       AND c.ended_at IS NULL
     ORDER BY c.started_at DESC
     LIMIT 1
     FOR SHARE NOWAIT;
  EXCEPTION WHEN lock_not_available THEN
    RAISE EXCEPTION 'listening_game: call ending' USING ERRCODE = '55P03';
  END;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: no active call' USING ERRCODE = '22023';
  END IF;

  IF NOT public._lg_is_in_call(v_call.id, v_uid) OR NOT public._lg_is_in_call(v_call.id, p_partner_id) THEN
    RAISE EXCEPTION 'listening_game: both participants must be in the call' USING ERRCODE = '42501';
  END IF;
  IF NOT public._lg_is_opted_in(v_conv.event_id, v_uid) OR NOT public._lg_is_opted_in(v_conv.event_id, p_partner_id) THEN
    RAISE EXCEPTION 'listening_game: both participants must be opted in' USING ERRCODE = '42501';
  END IF;

  -- Topic authorization (matches picker: current points + chat history cutoff; author's public stories or visible chat-attached stories):
  IF p_point_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.points pt
       WHERE pt.id = p_point_id
         AND pt.superseded_by IS NULL
    ) THEN
      RAISE EXCEPTION 'listening_game: point is not shared in this event chat' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.point_positions pp
       WHERE pp.point_id = p_point_id AND pp.user_id = v_uid
    ) THEN
      RAISE EXCEPTION 'listening_game: set your position on this point first' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.chat_messages m
       WHERE m.conversation_id = p_conversation_id
         AND m.attachment_kind = 'point'
         AND m.attachment_id = p_point_id
         AND m.deleted_at IS NULL
         AND m.created_at >= v_access_since
    ) THEN
      RAISE EXCEPTION 'listening_game: point is not shared in this event chat' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF p_story_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.stories st
       WHERE st.id = p_story_id
         AND (
           (st.author_id = v_uid AND st.visibility = 'public')
           OR EXISTS (
             SELECT 1 FROM public.chat_messages m
              WHERE m.conversation_id = p_conversation_id
                AND m.attachment_kind = 'story'
                AND m.attachment_id = p_story_id
                AND m.deleted_at IS NULL
                AND m.created_at >= v_access_since
           )
         )
    ) THEN
      RAISE EXCEPTION 'listening_game: story is not available in this event chat' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.call_listening_rounds r
     WHERE r.call_id = v_call.id
       AND r.status IN ('pending', 'active')
  ) THEN
    RAISE EXCEPTION 'listening_game: a listening round is already open' USING ERRCODE = '23505';
  END IF;

  INSERT INTO public.chat_messages (
    conversation_id, author_id, body, kind, system_kind, created_at
  ) VALUES (
    p_conversation_id,
    v_uid,
    jsonb_build_object(
      'v', 1,
      'round_id', v_round_id,
      'starter_id', v_uid,
      'partner_id', p_partner_id,
      'speaker_id', v_uid,
      'listener_id', p_partner_id,
      'point_id', p_point_id,
      'story_id', p_story_id
    )::text,
    'message',
    'listening_round',
    now()
  )
  RETURNING id INTO v_root_id;

  INSERT INTO public.call_listening_rounds (
    id, call_id, conversation_id, event_id, thread_root_id, point_id, story_id,
    starter_id, partner_id, speaker_id, listener_id,
    speaker_card, listener_card, status, current_check_index, created_at
  ) VALUES (
    v_round_id, v_call.id, p_conversation_id, v_conv.event_id, v_root_id, p_point_id, p_story_id,
    v_uid, p_partner_id, v_uid, p_partner_id,
    'speaker', 'listener', 'pending', 1, now()
  )
  RETURNING * INTO v_round;

  INSERT INTO public.call_listening_checks (
    round_id, conversation_id, check_index, asked_by,
    speaker_id, listener_id, speaker_answered, listener_answered, created_at
  ) VALUES (
    v_round_id, p_conversation_id, 1, v_uid,
    v_uid, p_partner_id, true, false, now()
  )
  RETURNING * INTO v_check;

  INSERT INTO public.call_listening_sealed_ratings (check_id, round_id, user_id, role, rating)
  VALUES (v_check.id, v_round_id, v_uid, 'speaker', p_speaker_rating);

  RETURN jsonb_build_object('round', to_jsonb(v_round), 'check', to_jsonb(v_check));
END;
$$;
REVOKE ALL ON FUNCTION public.lg_start_round(uuid, uuid, smallint, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_start_round(uuid, uuid, smallint, uuid, uuid) TO authenticated;

-- ============================================================================
-- 3. Anti-oracle membership check + universal lock order across all 7 round RPCs
-- ============================================================================
CREATE OR REPLACE FUNCTION public.lg_accept_round(p_round_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_conv_id uuid;
  v_call_id uuid;
  v_call    public.chat_calls;
  v_round   public.call_listening_rounds;
  v_check   public.call_listening_checks;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT r.conversation_id, r.call_id INTO v_conv_id, v_call_id
    FROM public.call_listening_rounds r
   WHERE r.id = p_round_id;
  IF NOT FOUND OR public._chat_access_since(v_conv_id, v_uid) IS NULL THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('p1725_lg_conv:' || v_conv_id::text));

  IF v_call_id IS NULL THEN
    RAISE EXCEPTION 'listening_game: call has ended' USING ERRCODE = '22023';
  END IF;

  BEGIN
    SELECT * INTO v_call FROM public.chat_calls c WHERE c.id = v_call_id FOR SHARE NOWAIT;
  EXCEPTION WHEN lock_not_available THEN
    RAISE EXCEPTION 'listening_game: call ending' USING ERRCODE = '55P03';
  END;
  IF NOT FOUND OR v_call.ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'listening_game: call has ended' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_round FROM public.call_listening_rounds r WHERE r.id = p_round_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_round.partner_id <> v_uid THEN
    RAISE EXCEPTION 'listening_game: only the invited partner can accept' USING ERRCODE = '42501';
  END IF;
  IF v_round.status <> 'pending' THEN
    RAISE EXCEPTION 'listening_game: round is not pending' USING ERRCODE = '22023';
  END IF;

  IF NOT public._lg_is_in_call(v_round.call_id, v_uid) THEN
    RAISE EXCEPTION 'listening_game: must be in the call to accept' USING ERRCODE = '42501';
  END IF;
  IF NOT public._lg_is_in_call(v_round.call_id, v_round.starter_id) THEN
    RAISE EXCEPTION 'listening_game: starter has left the call' USING ERRCODE = '22023';
  END IF;
  IF NOT public._lg_is_opted_in(v_round.event_id, v_uid) OR NOT public._lg_is_opted_in(v_round.event_id, v_round.starter_id) THEN
    RAISE EXCEPTION 'listening_game: both participants must be opted in' USING ERRCODE = '42501';
  END IF;

  UPDATE public.call_listening_rounds
     SET status = 'active',
         accepted_at = now()
   WHERE id = v_round.id
  RETURNING * INTO v_round;

  SELECT * INTO v_check
    FROM public.call_listening_checks c
   WHERE c.round_id = v_round.id AND c.check_index = 1;

  RETURN jsonb_build_object('round', to_jsonb(v_round), 'check', to_jsonb(v_check));
END;
$$;
REVOKE ALL ON FUNCTION public.lg_accept_round(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_accept_round(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.lg_decline_round(
  p_round_id uuid,
  p_reason   text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_conv_id uuid;
  v_call_id uuid;
  v_call    public.chat_calls;
  v_round   public.call_listening_rounds;
  v_reason  text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;

  v_reason := btrim(coalesce(p_reason, ''));
  IF length(v_reason) = 0 OR length(v_reason) > 200 THEN
    RAISE EXCEPTION 'listening_game: decline reason required (1 to 200 characters)' USING ERRCODE = '22023';
  END IF;

  SELECT r.conversation_id, r.call_id INTO v_conv_id, v_call_id
    FROM public.call_listening_rounds r
   WHERE r.id = p_round_id;
  IF NOT FOUND OR public._chat_access_since(v_conv_id, v_uid) IS NULL THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('p1725_lg_conv:' || v_conv_id::text));

  IF v_call_id IS NOT NULL THEN
    BEGIN
      SELECT * INTO v_call FROM public.chat_calls c WHERE c.id = v_call_id FOR SHARE NOWAIT;
    EXCEPTION WHEN lock_not_available THEN
      RAISE EXCEPTION 'listening_game: call ending' USING ERRCODE = '55P03';
    END;
  END IF;

  SELECT * INTO v_round FROM public.call_listening_rounds r WHERE r.id = p_round_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_round.partner_id <> v_uid THEN
    RAISE EXCEPTION 'listening_game: only the invited partner can decline' USING ERRCODE = '42501';
  END IF;
  IF v_round.status <> 'pending' THEN
    RAISE EXCEPTION 'listening_game: round is not pending' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.call_listening_declines (round_id, speaker_id, listener_id, reason)
  VALUES (v_round.id, v_round.speaker_id, v_round.listener_id, v_reason)
  ON CONFLICT (round_id) DO UPDATE SET reason = EXCLUDED.reason;

  DELETE FROM public.call_listening_sealed_ratings WHERE round_id = v_round.id;

  UPDATE public.call_listening_rounds
     SET status = 'declined',
         ended_by = v_uid,
         end_reason = 'declined',
         ended_at = now()
   WHERE id = v_round.id
  RETURNING * INTO v_round;

  IF v_round.thread_root_id IS NOT NULL THEN
    UPDATE public.chat_messages
       SET deleted_at = now(), body = NULL
     WHERE id = v_round.thread_root_id AND deleted_at IS NULL;
  END IF;

  RETURN to_jsonb(v_round);
END;
$$;
REVOKE ALL ON FUNCTION public.lg_decline_round(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_decline_round(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.lg_cancel_round(p_round_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_conv_id uuid;
  v_call_id uuid;
  v_call    public.chat_calls;
  v_host_id uuid;
  v_round   public.call_listening_rounds;
  v_check   public.call_listening_checks;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT r.conversation_id, r.call_id INTO v_conv_id, v_call_id
    FROM public.call_listening_rounds r
   WHERE r.id = p_round_id;
  IF NOT FOUND OR public._chat_access_since(v_conv_id, v_uid) IS NULL THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('p1725_lg_conv:' || v_conv_id::text));

  IF v_call_id IS NOT NULL THEN
    BEGIN
      SELECT * INTO v_call FROM public.chat_calls c WHERE c.id = v_call_id FOR SHARE NOWAIT;
    EXCEPTION WHEN lock_not_available THEN
      RAISE EXCEPTION 'listening_game: call ending' USING ERRCODE = '55P03';
    END;
  END IF;

  SELECT * INTO v_round FROM public.call_listening_rounds r WHERE r.id = p_round_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT e.host_id INTO v_host_id FROM public.events e WHERE e.id = v_round.event_id;
  IF v_uid <> v_round.starter_id AND v_host_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'listening_game: only the starter or host can cancel' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_check FROM public.call_listening_checks c
   WHERE c.round_id = v_round.id AND c.check_index = 1;

  IF v_round.status NOT IN ('pending', 'active') THEN
    RAISE EXCEPTION 'listening_game: round is not pending' USING ERRCODE = '22023';
  END IF;
  IF v_round.status = 'active' AND v_check.revealed_at IS NOT NULL THEN
    RAISE EXCEPTION 'listening_game: round is already revealed' USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.call_listening_sealed_ratings WHERE round_id = v_round.id;

  UPDATE public.call_listening_rounds
     SET status = 'cancelled',
         ended_by = v_uid,
         end_reason = 'cancelled',
         ended_at = now()
   WHERE id = v_round.id
  RETURNING * INTO v_round;

  IF v_round.thread_root_id IS NOT NULL THEN
    UPDATE public.chat_messages
       SET deleted_at = now(), body = NULL
     WHERE id = v_round.thread_root_id AND deleted_at IS NULL;
  END IF;

  RETURN to_jsonb(v_round);
END;
$$;
REVOKE ALL ON FUNCTION public.lg_cancel_round(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_cancel_round(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.lg_submit_rating(
  p_round_id    uuid,
  p_check_index integer,
  p_rating      smallint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid        uuid := auth.uid();
  v_conv_id    uuid;
  v_call_id    uuid;
  v_call       public.chat_calls;
  v_round      public.call_listening_rounds;
  v_check      public.call_listening_checks;
  v_sp_rating  smallint;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_rating IS NULL OR p_rating < 0 OR p_rating > 10 THEN
    RAISE EXCEPTION 'listening_game: rating must be between 0 and 10' USING ERRCODE = '22023';
  END IF;

  SELECT r.conversation_id, r.call_id INTO v_conv_id, v_call_id
    FROM public.call_listening_rounds r
   WHERE r.id = p_round_id;
  IF NOT FOUND OR public._chat_access_since(v_conv_id, v_uid) IS NULL THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('p1725_lg_conv:' || v_conv_id::text));

  IF v_call_id IS NOT NULL THEN
    BEGIN
      SELECT * INTO v_call FROM public.chat_calls c WHERE c.id = v_call_id FOR SHARE NOWAIT;
    EXCEPTION WHEN lock_not_available THEN
      RAISE EXCEPTION 'listening_game: call ending' USING ERRCODE = '55P03';
    END;
  END IF;

  SELECT * INTO v_round FROM public.call_listening_rounds r WHERE r.id = p_round_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_round.status <> 'active' THEN
    RAISE EXCEPTION 'listening_game: round is not active' USING ERRCODE = '22023';
  END IF;
  IF NOT public._lg_is_in_call(v_round.call_id, v_uid) THEN
    RAISE EXCEPTION 'listening_game: must be in the call to submit a rating' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_check
    FROM public.call_listening_checks c
   WHERE c.round_id = p_round_id AND c.check_index = p_check_index
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: check not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_check.revealed_at IS NOT NULL THEN
    RAISE EXCEPTION 'listening_game: check already revealed' USING ERRCODE = '22023';
  END IF;

  IF v_uid <> v_check.speaker_id AND v_uid <> v_check.listener_id THEN
    RAISE EXCEPTION 'listening_game: only the pair can submit ratings' USING ERRCODE = '42501';
  END IF;
  IF v_uid = v_check.speaker_id THEN
    RAISE EXCEPTION 'listening_game: already answered' USING ERRCODE = '23505';
  END IF;
  IF v_check.listener_answered THEN
    RAISE EXCEPTION 'listening_game: already answered' USING ERRCODE = '23505';
  END IF;

  SELECT sr.rating INTO v_sp_rating
    FROM public.call_listening_sealed_ratings sr
   WHERE sr.check_id = v_check.id
     AND sr.user_id = v_check.speaker_id;

  IF v_sp_rating IS NULL THEN
    RAISE EXCEPTION 'listening_game: speaker rating missing' USING ERRCODE = '55000';
  END IF;

  UPDATE public.call_listening_checks
     SET listener_answered = true,
         speaker_rating = v_sp_rating,
         listener_rating = p_rating,
         verified_understanding = LEAST(v_sp_rating, p_rating),
         rating_gap = ABS(v_sp_rating - p_rating),
         revealed_at = now()
   WHERE id = v_check.id
  RETURNING * INTO v_check;

  DELETE FROM public.call_listening_sealed_ratings WHERE round_id = v_round.id;

  UPDATE public.call_listening_rounds
     SET speaker_slider = v_sp_rating,
         listener_slider = p_rating,
         verified_10_at = CASE
           WHEN v_sp_rating = 10 AND p_rating = 10 THEN COALESCE(v_round.verified_10_at, now())
           ELSE NULL
         END
   WHERE id = v_round.id
  RETURNING * INTO v_round;

  RETURN jsonb_build_object('round', to_jsonb(v_round), 'check', to_jsonb(v_check));
END;
$$;
REVOKE ALL ON FUNCTION public.lg_submit_rating(uuid, integer, smallint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_submit_rating(uuid, integer, smallint) TO authenticated;

CREATE OR REPLACE FUNCTION public.lg_update_slider(
  p_round_id uuid,
  p_value    smallint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid      uuid := auth.uid();
  v_conv_id  uuid;
  v_call_id  uuid;
  v_call     public.chat_calls;
  v_round    public.call_listening_rounds;
  v_check    public.call_listening_checks;
  v_new_sp   smallint;
  v_new_li   smallint;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_value IS NULL OR p_value < 0 OR p_value > 10 THEN
    RAISE EXCEPTION 'listening_game: rating must be between 0 and 10' USING ERRCODE = '22023';
  END IF;

  SELECT r.conversation_id, r.call_id INTO v_conv_id, v_call_id
    FROM public.call_listening_rounds r
   WHERE r.id = p_round_id;
  IF NOT FOUND OR public._chat_access_since(v_conv_id, v_uid) IS NULL THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('p1725_lg_conv:' || v_conv_id::text));

  IF v_call_id IS NOT NULL THEN
    BEGIN
      SELECT * INTO v_call FROM public.chat_calls c WHERE c.id = v_call_id FOR SHARE NOWAIT;
    EXCEPTION WHEN lock_not_available THEN
      RAISE EXCEPTION 'listening_game: call ending' USING ERRCODE = '55P03';
    END;
  END IF;

  SELECT * INTO v_round FROM public.call_listening_rounds r WHERE r.id = p_round_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_round.status <> 'active' THEN
    RAISE EXCEPTION 'listening_game: round is not active' USING ERRCODE = '22023';
  END IF;
  IF v_uid <> v_round.speaker_id AND v_uid <> v_round.listener_id THEN
    RAISE EXCEPTION 'listening_game: only the pair can update sliders' USING ERRCODE = '42501';
  END IF;
  IF NOT public._lg_is_in_call(v_round.call_id, v_uid) THEN
    RAISE EXCEPTION 'listening_game: must be in the call to update slider' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_check FROM public.call_listening_checks c
   WHERE c.round_id = v_round.id AND c.check_index = 1;
  IF NOT FOUND OR v_check.revealed_at IS NULL THEN
    RAISE EXCEPTION 'listening_game: check 1 is not yet revealed' USING ERRCODE = '22023';
  END IF;

  v_new_sp := CASE WHEN v_uid = v_round.speaker_id THEN p_value ELSE v_round.speaker_slider END;
  v_new_li := CASE WHEN v_uid = v_round.listener_id THEN p_value ELSE v_round.listener_slider END;

  UPDATE public.call_listening_rounds
     SET speaker_slider = v_new_sp,
         listener_slider = v_new_li,
         verified_10_at = CASE
           WHEN v_new_sp = 10 AND v_new_li = 10 THEN COALESCE(v_round.verified_10_at, now())
           ELSE NULL
         END
   WHERE id = v_round.id
  RETURNING * INTO v_round;

  RETURN to_jsonb(v_round);
END;
$$;
REVOKE ALL ON FUNCTION public.lg_update_slider(uuid, smallint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_update_slider(uuid, smallint) TO authenticated;

CREATE OR REPLACE FUNCTION public.lg_end_round(
  p_round_id     uuid,
  p_reason       text DEFAULT 'ended',
  p_final_slider smallint DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid         uuid := auth.uid();
  v_conv_id     uuid;
  v_call_id     uuid;
  v_call        public.chat_calls;
  v_host_id     uuid;
  v_round       public.call_listening_rounds;
  v_check       public.call_listening_checks;
  v_was_pending boolean;
  v_new_sp      smallint;
  v_new_li      smallint;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_reason IS NULL OR p_reason NOT IN ('ended', 'left') THEN
    RAISE EXCEPTION 'listening_game: invalid end reason' USING ERRCODE = '22023';
  END IF;
  IF p_final_slider IS NOT NULL AND (p_final_slider < 0 OR p_final_slider > 10) THEN
    RAISE EXCEPTION 'listening_game: rating must be between 0 and 10' USING ERRCODE = '22023';
  END IF;

  SELECT r.conversation_id, r.call_id INTO v_conv_id, v_call_id
    FROM public.call_listening_rounds r
   WHERE r.id = p_round_id;
  IF NOT FOUND OR public._chat_access_since(v_conv_id, v_uid) IS NULL THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('p1725_lg_conv:' || v_conv_id::text));

  IF v_call_id IS NOT NULL THEN
    BEGIN
      SELECT * INTO v_call FROM public.chat_calls c WHERE c.id = v_call_id FOR SHARE NOWAIT;
    EXCEPTION WHEN lock_not_available THEN
      RAISE EXCEPTION 'listening_game: call ending' USING ERRCODE = '55P03';
    END;
  END IF;

  SELECT * INTO v_round FROM public.call_listening_rounds r WHERE r.id = p_round_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;

  -- Authorize caller BEFORE returning any row data (even for already-terminal rounds).
  SELECT e.host_id INTO v_host_id FROM public.events e WHERE e.id = v_round.event_id;
  IF v_uid <> v_round.speaker_id
     AND v_uid <> v_round.listener_id
     AND v_host_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'listening_game: only a pair member or the host can end a round' USING ERRCODE = '42501';
  END IF;

  IF v_round.status NOT IN ('pending', 'active') THEN
    RETURN to_jsonb(v_round);
  END IF;

  SELECT * INTO v_check FROM public.call_listening_checks c
   WHERE c.round_id = v_round.id AND c.check_index = 1;

  -- Non-host Listener cannot end while Check 1 is unrevealed unless server confirms they left the call (Codex #1, Opus #1).
  IF v_uid = v_round.listener_id
     AND v_host_id IS DISTINCT FROM v_uid
     AND (v_check.id IS NULL OR v_check.revealed_at IS NULL) THEN
    IF p_reason = 'ended' OR public._lg_is_in_call(v_round.call_id, v_uid) THEN
      RAISE EXCEPTION 'listening_game: submit your 0 to 10 rating before ending' USING ERRCODE = '42501';
    END IF;
  END IF;

  v_was_pending := (v_round.status = 'pending');
  v_new_sp := v_round.speaker_slider;
  v_new_li := v_round.listener_slider;

  IF p_final_slider IS NOT NULL AND v_check.id IS NOT NULL AND v_check.revealed_at IS NOT NULL THEN
    IF v_uid = v_round.speaker_id THEN
      v_new_sp := p_final_slider;
    ELSIF v_uid = v_round.listener_id THEN
      v_new_li := p_final_slider;
    END IF;
  END IF;

  DELETE FROM public.call_listening_sealed_ratings WHERE round_id = v_round.id;

  UPDATE public.call_listening_rounds
     SET status = 'ended',
         speaker_slider = v_new_sp,
         listener_slider = v_new_li,
         verified_10_at = CASE
           WHEN v_new_sp = 10 AND v_new_li = 10 THEN COALESCE(v_round.verified_10_at, now())
           ELSE NULL
         END,
         ended_by = v_uid,
         end_reason = p_reason,
         ended_at = now()
   WHERE id = v_round.id
  RETURNING * INTO v_round;

  IF (v_was_pending OR v_check.revealed_at IS NULL) AND v_round.thread_root_id IS NOT NULL THEN
    UPDATE public.chat_messages
       SET deleted_at = now(), body = NULL
     WHERE id = v_round.thread_root_id AND deleted_at IS NULL;
  END IF;

  RETURN to_jsonb(v_round);
END;
$$;
REVOKE ALL ON FUNCTION public.lg_end_round(uuid, text, smallint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_end_round(uuid, text, smallint) TO authenticated;

CREATE OR REPLACE FUNCTION public.lg_ring_bell(p_round_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_conv_id uuid;
  v_call_id uuid;
  v_call    public.chat_calls;
  v_round   public.call_listening_rounds;
  v_now     timestamptz;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT r.conversation_id, r.call_id INTO v_conv_id, v_call_id
    FROM public.call_listening_rounds r
   WHERE r.id = p_round_id;
  IF NOT FOUND OR public._chat_access_since(v_conv_id, v_uid) IS NULL THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('p1725_lg_conv:' || v_conv_id::text));

  IF v_call_id IS NOT NULL THEN
    BEGIN
      SELECT * INTO v_call FROM public.chat_calls c WHERE c.id = v_call_id FOR SHARE NOWAIT;
    EXCEPTION WHEN lock_not_available THEN
      RAISE EXCEPTION 'listening_game: call ending' USING ERRCODE = '55P03';
    END;
  END IF;

  SELECT * INTO v_round FROM public.call_listening_rounds r WHERE r.id = p_round_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_round.status <> 'active' THEN
    RAISE EXCEPTION 'listening_game: round is not active' USING ERRCODE = '22023';
  END IF;
  IF NOT public._lg_is_in_call(v_round.call_id, v_uid) THEN
    RAISE EXCEPTION 'listening_game: only people in the call can ring' USING ERRCODE = '42501';
  END IF;

  v_now := clock_timestamp();
  IF v_round.last_ring_at IS NOT NULL AND v_now - v_round.last_ring_at < interval '1 second' THEN
    RAISE EXCEPTION 'listening_game: ring cooldown' USING ERRCODE = '22023';
  END IF;

  UPDATE public.call_listening_rounds
     SET last_ring_by = v_uid,
         last_ring_at = v_now,
         ring_seq = ring_seq + 1
   WHERE id = v_round.id
  RETURNING * INTO v_round;

  RETURN to_jsonb(v_round);
END;
$$;
REVOKE ALL ON FUNCTION public.lg_ring_bell(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_ring_bell(uuid) TO authenticated;

-- ============================================================================
-- 4. Advisory lock in call-end and call-delete triggers (Codex #3, Gemini #2)
-- ============================================================================
CREATE OR REPLACE FUNCTION public._trg_lg_end_on_call_end()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_round public.call_listening_rounds;
BEGIN
  IF NEW.conversation_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('p1725_lg_conv:' || NEW.conversation_id::text));
  END IF;

  FOR v_round IN
    SELECT * FROM public.call_listening_rounds r
     WHERE r.call_id = NEW.id
       AND r.status IN ('pending', 'active')
       FOR UPDATE
  LOOP
    DELETE FROM public.call_listening_sealed_ratings WHERE round_id = v_round.id;

    UPDATE public.call_listening_rounds
       SET status = 'ended',
           end_reason = 'call_ended',
           ended_at = NEW.ended_at
     WHERE id = v_round.id;
  END LOOP;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._trg_lg_end_on_call_end() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._trg_lg_end_on_call_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_round public.call_listening_rounds;
BEGIN
  IF OLD.conversation_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('p1725_lg_conv:' || OLD.conversation_id::text));
  END IF;

  FOR v_round IN
    SELECT * FROM public.call_listening_rounds r
     WHERE r.call_id = OLD.id
       AND r.status IN ('pending', 'active')
       FOR UPDATE
  LOOP
    DELETE FROM public.call_listening_sealed_ratings WHERE round_id = v_round.id;

    UPDATE public.call_listening_rounds
       SET status = 'ended',
           end_reason = 'call_ended',
           ended_at = now()
     WHERE id = v_round.id;
  END LOOP;
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION public._trg_lg_end_on_call_delete() FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 5. Authorized topic preview RPC (Opus #13: Listener reads chat-shared private story)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.lg_get_round_topic_preview(p_round_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid          uuid := auth.uid();
  v_round        public.call_listening_rounds;
  v_access_since timestamptz;
  v_text         text;
BEGIN
  IF v_uid IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_round FROM public.call_listening_rounds r WHERE r.id = p_round_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  v_access_since := public._chat_access_since(v_round.conversation_id, v_uid);
  IF v_access_since IS NULL OR v_round.created_at < v_access_since THEN
    RETURN NULL;
  END IF;

  IF v_round.point_id IS NOT NULL THEN
    SELECT pt.statement INTO v_text FROM public.points pt WHERE pt.id = v_round.point_id;
    IF v_text IS NULL THEN
      RETURN NULL;
    END IF;
    RETURN jsonb_build_object('kind', 'point', 'id', v_round.point_id, 'text', v_text);
  END IF;

  IF v_round.story_id IS NOT NULL THEN
    SELECT st.content INTO v_text FROM public.stories st WHERE st.id = v_round.story_id;
    IF v_text IS NULL THEN
      RETURN NULL;
    END IF;
    RETURN jsonb_build_object('kind', 'story', 'id', v_round.story_id, 'text', v_text);
  END IF;

  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.lg_get_round_topic_preview(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_get_round_topic_preview(uuid) TO authenticated;
