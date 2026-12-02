-- client-safe: P1725 freshness review hardening — enforces round.created_at >= _chat_access_since on all 7 round RPCs, re-verifies live topic visibility in lg_get_round_topic_preview, enforces call-alive check in lg_submit_rating, requires confirmed chat_call_seen.gone_at for pre-reveal 'left' and marks pre-reveal exit 'cancelled' in lg_end_round, and removes advisory lock from _trg_lg_end_on_call_delete to eliminate FK-cascade deadlock with _lg_on_call_member_leave. Existing RPC signatures and return shapes unchanged.
-- diffed against: 20261202055528_p1725_review_hardening.sql

-- ============================================================================
-- 1. lg_accept_round: add round.created_at >= v_access_since anti-oracle check
-- ============================================================================
CREATE OR REPLACE FUNCTION public.lg_accept_round(p_round_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid          uuid := auth.uid();
  v_conv_id      uuid;
  v_call_id      uuid;
  v_created_at   timestamptz;
  v_access_since timestamptz;
  v_call         public.chat_calls;
  v_round        public.call_listening_rounds;
  v_check        public.call_listening_checks;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT r.conversation_id, r.call_id, r.created_at INTO v_conv_id, v_call_id, v_created_at
    FROM public.call_listening_rounds r
   WHERE r.id = p_round_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;
  v_access_since := public._chat_access_since(v_conv_id, v_uid);
  IF v_access_since IS NULL OR v_created_at < v_access_since THEN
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

-- ============================================================================
-- 2. lg_decline_round: add round.created_at >= v_access_since check
-- ============================================================================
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
  v_uid          uuid := auth.uid();
  v_conv_id      uuid;
  v_call_id      uuid;
  v_created_at   timestamptz;
  v_access_since timestamptz;
  v_call         public.chat_calls;
  v_round        public.call_listening_rounds;
  v_reason       text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;

  v_reason := btrim(coalesce(p_reason, ''));
  IF length(v_reason) = 0 THEN
    RAISE EXCEPTION 'listening_game: decline reason is required' USING ERRCODE = '22023';
  END IF;
  IF length(v_reason) > 200 THEN
    RAISE EXCEPTION 'listening_game: decline reason must be 200 characters or fewer' USING ERRCODE = '22023';
  END IF;

  SELECT r.conversation_id, r.call_id, r.created_at INTO v_conv_id, v_call_id, v_created_at
    FROM public.call_listening_rounds r
   WHERE r.id = p_round_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;
  v_access_since := public._chat_access_since(v_conv_id, v_uid);
  IF v_access_since IS NULL OR v_created_at < v_access_since THEN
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

-- ============================================================================
-- 3. lg_cancel_round: add round.created_at >= v_access_since check
-- ============================================================================
CREATE OR REPLACE FUNCTION public.lg_cancel_round(p_round_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid          uuid := auth.uid();
  v_conv_id      uuid;
  v_call_id      uuid;
  v_created_at   timestamptz;
  v_access_since timestamptz;
  v_call         public.chat_calls;
  v_host_id      uuid;
  v_round        public.call_listening_rounds;
  v_check        public.call_listening_checks;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT r.conversation_id, r.call_id, r.created_at INTO v_conv_id, v_call_id, v_created_at
    FROM public.call_listening_rounds r
   WHERE r.id = p_round_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;
  v_access_since := public._chat_access_since(v_conv_id, v_uid);
  IF v_access_since IS NULL OR v_created_at < v_access_since THEN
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

-- ============================================================================
-- 4. lg_submit_rating: round.created_at >= v_access_since + v_call.ended_at check
-- ============================================================================
CREATE OR REPLACE FUNCTION public.lg_submit_rating(
  p_round_id    uuid,
  p_check_index integer,
  p_rating      integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid          uuid := auth.uid();
  v_conv_id      uuid;
  v_call_id      uuid;
  v_created_at   timestamptz;
  v_access_since timestamptz;
  v_call         public.chat_calls;
  v_round        public.call_listening_rounds;
  v_check        public.call_listening_checks;
  v_sp_rating    smallint;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_rating IS NULL OR p_rating < 0 OR p_rating > 10 THEN
    RAISE EXCEPTION 'listening_game: rating must be between 0 and 10' USING ERRCODE = '22023';
  END IF;

  SELECT r.conversation_id, r.call_id, r.created_at INTO v_conv_id, v_call_id, v_created_at
    FROM public.call_listening_rounds r
   WHERE r.id = p_round_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;
  v_access_since := public._chat_access_since(v_conv_id, v_uid);
  IF v_access_since IS NULL OR v_created_at < v_access_since THEN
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
         listener_rating = p_rating::smallint,
         verified_understanding = LEAST(v_sp_rating, p_rating::smallint),
         rating_gap = ABS(v_sp_rating - p_rating::smallint),
         revealed_at = now()
   WHERE id = v_check.id
  RETURNING * INTO v_check;

  DELETE FROM public.call_listening_sealed_ratings WHERE round_id = v_round.id;

  UPDATE public.call_listening_rounds
     SET speaker_slider = v_sp_rating,
         listener_slider = p_rating::smallint,
         verified_10_at = CASE
           WHEN v_sp_rating = 10 AND p_rating = 10 THEN COALESCE(v_round.verified_10_at, now())
           ELSE NULL
         END
   WHERE id = v_round.id
  RETURNING * INTO v_round;

  RETURN jsonb_build_object('round', to_jsonb(v_round), 'check', to_jsonb(v_check));
END;
$$;
REVOKE ALL ON FUNCTION public.lg_submit_rating(uuid, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_submit_rating(uuid, integer, integer) TO authenticated;

-- ============================================================================
-- 5. lg_update_slider: add round.created_at >= v_access_since check
-- ============================================================================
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
  v_uid          uuid := auth.uid();
  v_conv_id      uuid;
  v_call_id      uuid;
  v_created_at   timestamptz;
  v_access_since timestamptz;
  v_call         public.chat_calls;
  v_round        public.call_listening_rounds;
  v_check        public.call_listening_checks;
  v_new_sp       smallint;
  v_new_li       smallint;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_value IS NULL OR p_value < 0 OR p_value > 10 THEN
    RAISE EXCEPTION 'listening_game: rating must be between 0 and 10' USING ERRCODE = '22023';
  END IF;

  SELECT r.conversation_id, r.call_id, r.created_at INTO v_conv_id, v_call_id, v_created_at
    FROM public.call_listening_rounds r
   WHERE r.id = p_round_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;
  v_access_since := public._chat_access_since(v_conv_id, v_uid);
  IF v_access_since IS NULL OR v_created_at < v_access_since THEN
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

-- ============================================================================
-- 6. lg_end_round: round.created_at >= v_access_since, confirmed gone_at for pre-reveal 'left',
--    and pre-reveal exits set status = 'cancelled' (Codex #2, #3; Gemini #6)
-- ============================================================================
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
  v_uid               uuid := auth.uid();
  v_conv_id           uuid;
  v_call_id           uuid;
  v_created_at        timestamptz;
  v_access_since      timestamptz;
  v_call              public.chat_calls;
  v_host_id           uuid;
  v_round             public.call_listening_rounds;
  v_check             public.call_listening_checks;
  v_was_pending       boolean;
  v_pre_reveal        boolean;
  v_confirmed_left    boolean;
  v_new_sp            smallint;
  v_new_li            smallint;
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

  SELECT r.conversation_id, r.call_id, r.created_at INTO v_conv_id, v_call_id, v_created_at
    FROM public.call_listening_rounds r
   WHERE r.id = p_round_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;
  v_access_since := public._chat_access_since(v_conv_id, v_uid);
  IF v_access_since IS NULL OR v_created_at < v_access_since THEN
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

  v_pre_reveal := (v_check.id IS NULL OR v_check.revealed_at IS NULL);

  -- Non-host Listener cannot end pre-reveal without server-confirmed departure (chat_call_seen.gone_at IS NOT NULL).
  IF v_uid = v_round.listener_id
     AND v_host_id IS DISTINCT FROM v_uid
     AND v_pre_reveal THEN
    v_confirmed_left := (
      p_reason = 'left'
      AND v_round.call_id IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.chat_call_seen s
         WHERE s.call_id = v_round.call_id AND s.user_id = v_uid AND s.gone_at IS NOT NULL
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.chat_call_seen s
         WHERE s.call_id = v_round.call_id AND s.user_id = v_uid AND s.gone_at IS NULL
      )
    );
    IF NOT v_confirmed_left THEN
      RAISE EXCEPTION 'listening_game: submit your 0 to 10 rating before ending' USING ERRCODE = '42501';
    END IF;
  END IF;

  v_was_pending := (v_round.status = 'pending');
  v_new_sp := v_round.speaker_slider;
  v_new_li := v_round.listener_slider;

  IF p_final_slider IS NOT NULL AND NOT v_pre_reveal THEN
    IF v_uid = v_round.speaker_id THEN
      v_new_sp := p_final_slider;
    ELSIF v_uid = v_round.listener_id THEN
      v_new_li := p_final_slider;
    END IF;
  END IF;

  DELETE FROM public.call_listening_sealed_ratings WHERE round_id = v_round.id;

  UPDATE public.call_listening_rounds
     SET status = CASE WHEN v_was_pending OR v_pre_reveal THEN 'cancelled' ELSE 'ended' END,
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

  IF (v_was_pending OR v_pre_reveal) AND v_round.thread_root_id IS NOT NULL THEN
    UPDATE public.chat_messages
       SET deleted_at = now(), body = NULL
     WHERE id = v_round.thread_root_id AND deleted_at IS NULL;
  END IF;

  RETURN to_jsonb(v_round);
END;
$$;
REVOKE ALL ON FUNCTION public.lg_end_round(uuid, text, smallint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_end_round(uuid, text, smallint) TO authenticated;

-- ============================================================================
-- 7. lg_ring_bell: add round.created_at >= v_access_since check
-- ============================================================================
CREATE OR REPLACE FUNCTION public.lg_ring_bell(p_round_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid          uuid := auth.uid();
  v_conv_id      uuid;
  v_call_id      uuid;
  v_created_at   timestamptz;
  v_access_since timestamptz;
  v_call         public.chat_calls;
  v_round        public.call_listening_rounds;
  v_now          timestamptz;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT r.conversation_id, r.call_id, r.created_at INTO v_conv_id, v_call_id, v_created_at
    FROM public.call_listening_rounds r
   WHERE r.id = p_round_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;
  v_access_since := public._chat_access_since(v_conv_id, v_uid);
  IF v_access_since IS NULL OR v_created_at < v_access_since THEN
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
-- 8. _trg_lg_end_on_call_delete: omit advisory lock to avoid FK-cascade deadlock
-- ============================================================================
CREATE OR REPLACE FUNCTION public._trg_lg_end_on_call_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_round public.call_listening_rounds;
BEGIN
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
-- 9. lg_get_round_topic_preview: re-verify viewer's live visibility to point/story (Codex #1, Opus #1)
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
    SELECT pt.statement INTO v_text
      FROM public.points pt
     WHERE pt.id = v_round.point_id
       AND (
         pt.visibility = 'public'
         OR EXISTS (
           SELECT 1 FROM public.chat_messages m
            WHERE m.conversation_id = v_round.conversation_id
              AND m.attachment_kind = 'point'
              AND m.attachment_id = v_round.point_id
              AND m.deleted_at IS NULL
              AND m.created_at >= v_access_since
         )
       );
    IF v_text IS NULL THEN
      RETURN NULL;
    END IF;
    RETURN jsonb_build_object('kind', 'point', 'id', v_round.point_id, 'text', v_text);
  END IF;

  IF v_round.story_id IS NOT NULL THEN
    SELECT st.content INTO v_text
      FROM public.stories st
     WHERE st.id = v_round.story_id
       AND (
         st.visibility = 'public'
         OR st.author_id = v_uid
         OR EXISTS (
           SELECT 1 FROM public.chat_messages m
            WHERE m.conversation_id = v_round.conversation_id
              AND m.attachment_kind = 'story'
              AND m.attachment_id = v_round.story_id
              AND m.deleted_at IS NULL
              AND m.created_at >= v_access_since
         )
       );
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
