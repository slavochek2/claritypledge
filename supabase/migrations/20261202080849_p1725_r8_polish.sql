-- client-safe: P1725 round 8 polish — blocks stale gone_at after rejoin in lg_end_round, aligns lg_ring_bell with live-round visibility + call-alive check on lg_ring_bell & lg_update_slider, adds pre-reveal cancellation + root cleanup to _lg_on_call_member_leave & _trg_lg_end_on_call_delete, and allows point creator in lg_get_round_topic_preview. Existing RPC signatures and return shapes unchanged.
-- diffed against: 20261202072744_p1725_freshness_hardening.sql

-- ============================================================================
-- 1. lg_update_slider: explicit call-alive check after FOR SHARE NOWAIT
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
-- 2. lg_end_round: reject stale gone_at after rejoin (require !_lg_is_in_call AND gone_at)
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

  -- Non-host Listener cannot end pre-reveal unless confirmed gone AND not re-present via fresh pass.
  IF v_uid = v_round.listener_id
     AND v_host_id IS DISTINCT FROM v_uid
     AND v_pre_reveal THEN
    v_confirmed_left := (
      p_reason = 'left'
      AND v_round.call_id IS NOT NULL
      AND NOT public._lg_is_in_call(v_round.call_id, v_uid)
      AND EXISTS (
        SELECT 1 FROM public.chat_call_seen s
         WHERE s.call_id = v_round.call_id AND s.user_id = v_uid AND s.gone_at IS NOT NULL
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
-- 3. lg_ring_bell: allow active call member who RSVPed after round start + call-alive check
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
  v_status       text;
  v_created_at   timestamptz;
  v_access_since timestamptz;
  v_call         public.chat_calls;
  v_round        public.call_listening_rounds;
  v_now          timestamptz;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT r.conversation_id, r.call_id, r.status, r.created_at
    INTO v_conv_id, v_call_id, v_status, v_created_at
    FROM public.call_listening_rounds r
   WHERE r.id = p_round_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;
  v_access_since := public._chat_access_since(v_conv_id, v_uid);
  IF v_access_since IS NULL OR (v_status <> 'active' AND v_created_at < v_access_since) THEN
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
-- 4. Triggers: preserve pre-reveal cancellation + root cleanup on leave & call delete
-- ============================================================================
CREATE OR REPLACE FUNCTION public._lg_on_call_member_leave()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_conv_id    uuid;
  v_round      public.call_listening_rounds;
  v_pre_reveal boolean;
BEGIN
  IF OLD.gone_at IS NULL AND NEW.gone_at IS NOT NULL THEN
    SELECT c.conversation_id INTO v_conv_id FROM public.chat_calls c WHERE c.id = NEW.call_id;
    IF v_conv_id IS NOT NULL THEN
      PERFORM pg_advisory_xact_lock(hashtext('p1725_lg_conv:' || v_conv_id::text));
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.chat_call_seen s
       WHERE s.call_id = NEW.call_id
         AND s.user_id = NEW.user_id
         AND s.gone_at IS NULL
    ) THEN
      FOR v_round IN
        SELECT * FROM public.call_listening_rounds r
         WHERE r.call_id = NEW.call_id
           AND r.status IN ('pending', 'active')
           AND (r.starter_id = NEW.user_id OR r.partner_id = NEW.user_id)
           FOR UPDATE
      LOOP
        DELETE FROM public.call_listening_sealed_ratings WHERE round_id = v_round.id;

        v_pre_reveal := (
          v_round.status = 'pending'
          OR NOT EXISTS (
            SELECT 1 FROM public.call_listening_checks c
             WHERE c.round_id = v_round.id AND c.check_index = 1 AND c.revealed_at IS NOT NULL
          )
        );

        IF v_pre_reveal THEN
          UPDATE public.call_listening_rounds
             SET status = 'cancelled',
                 ended_by = NEW.user_id,
                 end_reason = 'left',
                 ended_at = now()
           WHERE id = v_round.id;

          IF v_round.thread_root_id IS NOT NULL THEN
            UPDATE public.chat_messages
               SET deleted_at = now(), body = NULL
             WHERE id = v_round.thread_root_id AND deleted_at IS NULL;
          END IF;
        ELSE
          UPDATE public.call_listening_rounds
             SET status = 'ended',
                 ended_by = NEW.user_id,
                 end_reason = 'left',
                 ended_at = now()
           WHERE id = v_round.id;
        END IF;
      END LOOP;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._lg_on_call_member_leave() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._trg_lg_end_on_call_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_round      public.call_listening_rounds;
  v_pre_reveal boolean;
BEGIN
  FOR v_round IN
    SELECT * FROM public.call_listening_rounds r
     WHERE r.call_id = OLD.id
       AND r.status IN ('pending', 'active')
       FOR UPDATE
  LOOP
    DELETE FROM public.call_listening_sealed_ratings WHERE round_id = v_round.id;

    v_pre_reveal := (
      v_round.status = 'pending'
      OR NOT EXISTS (
        SELECT 1 FROM public.call_listening_checks c
         WHERE c.round_id = v_round.id AND c.check_index = 1 AND c.revealed_at IS NOT NULL
      )
    );

    UPDATE public.call_listening_rounds
       SET status = CASE WHEN v_pre_reveal THEN 'cancelled' ELSE 'ended' END,
           end_reason = 'call_ended',
           ended_at = now()
     WHERE id = v_round.id;

    IF v_pre_reveal AND v_round.thread_root_id IS NOT NULL THEN
      UPDATE public.chat_messages
         SET deleted_at = now(), body = NULL
       WHERE id = v_round.thread_root_id AND deleted_at IS NULL;
    END IF;
  END LOOP;
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION public._trg_lg_end_on_call_delete() FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 5. lg_get_round_topic_preview: allow point creator (first_validator_id) too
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
         OR pt.first_validator_id = v_uid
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
