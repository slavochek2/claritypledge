-- client-safe: P1725 review round 1 hardening — widens call_id FK to ON DELETE SET NULL (preserves history past 35-day call sweep), enforces chat_my_access().since on SELECT RLS, adds chat_call_seen leave trigger, adds lg_get_opted_in_users RPC, tightens presence/point/locking/duplicate/auth checks, and protects listening_round system messages from edit/delete. Existing RPC signatures and return shapes unchanged.
-- diffed against: 20261201181407_p1725_listening_game.sql, 20261125151453_p1711_call_ringing_round1.sql

-- ============================================================================
-- 1. Preserve listening history beyond 35-day chat_calls sweep (Codex #3)
-- ============================================================================
ALTER TABLE public.call_listening_rounds
  ALTER COLUMN call_id DROP NOT NULL;

ALTER TABLE public.call_listening_rounds
  DROP CONSTRAINT IF EXISTS call_listening_rounds_call_id_fkey;

ALTER TABLE public.call_listening_rounds
  ADD CONSTRAINT call_listening_rounds_call_id_fkey
  FOREIGN KEY (call_id) REFERENCES public.chat_calls(id) ON DELETE SET NULL;

-- ============================================================================
-- 2. Enforce chat_my_access().since history cutoff on SELECT RLS (Codex #2, Opus #5)
-- ============================================================================
DROP POLICY IF EXISTS call_listening_rounds_select ON public.call_listening_rounds;
CREATE POLICY call_listening_rounds_select
  ON public.call_listening_rounds
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.chat_my_access() a
       WHERE a.conversation_id = call_listening_rounds.conversation_id
         AND (
           call_listening_rounds.created_at >= a.since
           OR call_listening_rounds.status IN ('pending', 'active')
         )
    )
  );

DROP POLICY IF EXISTS call_listening_checks_select ON public.call_listening_checks;
CREATE POLICY call_listening_checks_select
  ON public.call_listening_checks
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
        FROM public.call_listening_rounds r
        JOIN public.chat_my_access() a ON a.conversation_id = r.conversation_id
       WHERE r.id = call_listening_checks.round_id
         AND (
           r.created_at >= a.since
           OR r.status IN ('pending', 'active')
         )
    )
  );

-- ============================================================================
-- 3. Authoritative live call presence helper (Codex #5, Opus #1)
-- ============================================================================
CREATE OR REPLACE FUNCTION public._lg_is_in_call(p_call_id uuid, p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p_call_id IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.chat_calls c
       WHERE c.id = p_call_id AND c.ended_at IS NULL
    )
    AND (
      EXISTS (
        SELECT 1 FROM public.chat_call_seen s
         WHERE s.call_id = p_call_id
           AND s.user_id = p_uid
           AND s.gone_at IS NULL
      )
      OR (
        EXISTS (
          SELECT 1 FROM public.chat_call_passes p
           WHERE p.call_id = p_call_id
             AND p.user_id = p_uid
             AND p.issued_at >= now() - interval '5 minutes'
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.chat_call_seen s
           WHERE s.call_id = p_call_id
             AND s.user_id = p_uid
             AND s.gone_at IS NOT NULL
        )
      )
    );
$$;
REVOKE ALL ON FUNCTION public._lg_is_in_call(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 4. Unified opt-in roster RPC matching _lg_is_opted_in (Gemini #3, Codex #10)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.lg_get_opted_in_users(p_event_id uuid)
RETURNS TABLE (user_id uuid)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_conv_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT c.id INTO v_conv_id
    FROM public.chat_conversations c
   WHERE c.kind = 'event' AND c.event_id = p_event_id
   LIMIT 1;

  IF v_conv_id IS NULL OR public._chat_access_since(v_conv_id, v_uid) IS NULL THEN
    RAISE EXCEPTION 'listening_game: event not available' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH candidates AS (
    SELECT m.profile_id FROM public.event_room_members m
     WHERE m.event_id = p_event_id AND m.profile_id IS NOT NULL
    UNION
    SELECT p.profile_id FROM public.event_preparations p
     WHERE p.event_id = p_event_id AND p.profile_id IS NOT NULL
  )
  SELECT cand.profile_id AS user_id
    FROM candidates cand
    LEFT JOIN public.event_room_members m
      ON m.event_id = p_event_id AND m.profile_id = cand.profile_id
    LEFT JOIN public.event_preparations p
      ON p.event_id = p_event_id AND p.profile_id = cand.profile_id
   WHERE COALESCE(m.opted_in, p.opted_in, false) = true;
END;
$$;
REVOKE ALL ON FUNCTION public.lg_get_opted_in_users(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_get_opted_in_users(uuid) TO authenticated;

-- ============================================================================
-- 5. Hardened lg_start_round: lock open call FOR SHARE + verify point in chat
-- ============================================================================
CREATE OR REPLACE FUNCTION public.lg_start_round(
  p_conversation_id uuid,
  p_partner_id      uuid,
  p_starter_role    text DEFAULT 'speaker',
  p_point_id        uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid           uuid := auth.uid();
  v_conv          public.chat_conversations;
  v_call          public.chat_calls;
  v_since         timestamptz;
  v_speaker_id    uuid;
  v_listener_id   uuid;
  v_round_id      uuid := gen_random_uuid();
  v_root_id       uuid;
  v_round         public.call_listening_rounds;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_starter_role NOT IN ('speaker', 'listener') THEN
    RAISE EXCEPTION 'listening_game: invalid role' USING ERRCODE = '22023';
  END IF;
  IF p_partner_id IS NULL OR p_partner_id = v_uid THEN
    RAISE EXCEPTION 'listening_game: invalid partner' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_conv FROM public.chat_conversations c WHERE c.id = p_conversation_id;
  IF NOT FOUND OR v_conv.kind <> 'event' OR v_conv.event_id IS NULL THEN
    RAISE EXCEPTION 'listening_game: only available in event calls' USING ERRCODE = '22023';
  END IF;

  v_since := public._chat_access_since(p_conversation_id, v_uid);
  IF v_since IS NULL THEN
    RAISE EXCEPTION 'listening_game: not an event member' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('p1725_lg_conv:' || p_conversation_id::text));

  -- Lock the active call row FOR SHARE so call-end UPDATE cannot interleave with round creation
  SELECT * INTO v_call
    FROM public.chat_calls c
   WHERE c.conversation_id = p_conversation_id
     AND c.ended_at IS NULL
   ORDER BY c.started_at DESC
   LIMIT 1
     FOR SHARE;
  IF NOT FOUND OR v_call.ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'listening_game: no active call' USING ERRCODE = '22023';
  END IF;

  IF NOT public._lg_is_in_call(v_call.id, v_uid) THEN
    RAISE EXCEPTION 'listening_game: both participants must be in the call' USING ERRCODE = '42501';
  END IF;
  IF NOT public._lg_is_in_call(v_call.id, p_partner_id) THEN
    RAISE EXCEPTION 'listening_game: both participants must be in the call' USING ERRCODE = '42501';
  END IF;

  IF NOT public._lg_is_opted_in(v_conv.event_id, v_uid) THEN
    RAISE EXCEPTION 'listening_game: both participants must be opted in' USING ERRCODE = '42501';
  END IF;
  IF NOT public._lg_is_opted_in(v_conv.event_id, p_partner_id) THEN
    RAISE EXCEPTION 'listening_game: both participants must be opted in' USING ERRCODE = '42501';
  END IF;

  IF p_point_id IS NOT NULL THEN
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
         AND m.created_at >= v_since
    ) THEN
      RAISE EXCEPTION 'listening_game: point is not shared in this event chat' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.call_listening_rounds r
     WHERE r.call_id = v_call.id
       AND r.status IN ('pending', 'active')
  ) THEN
    RAISE EXCEPTION 'listening_game: a listening round is already open' USING ERRCODE = '23505';
  END IF;

  IF p_starter_role = 'speaker' THEN
    v_speaker_id  := v_uid;
    v_listener_id := p_partner_id;
  ELSE
    v_speaker_id  := p_partner_id;
    v_listener_id := v_uid;
  END IF;

  INSERT INTO public.chat_messages (
    conversation_id, author_id, body, kind, system_kind, created_at
  ) VALUES (
    p_conversation_id,
    v_uid,
    jsonb_build_object(
      'v', 1,
      'roundId', v_round_id,
      'starterId', v_uid,
      'partnerId', p_partner_id,
      'speakerId', v_speaker_id,
      'listenerId', v_listener_id,
      'pointId', p_point_id
    )::text,
    'message',
    'listening_round',
    clock_timestamp()
  )
  RETURNING id INTO v_root_id;

  UPDATE public.chat_conversations
     SET last_message_at = clock_timestamp()
   WHERE id = p_conversation_id;

  INSERT INTO public.call_listening_rounds (
    id, call_id, conversation_id, event_id, thread_root_id, point_id,
    starter_id, partner_id, speaker_id, listener_id,
    speaker_card, listener_card, status
  ) VALUES (
    v_round_id, v_call.id, p_conversation_id, v_conv.event_id, v_root_id, p_point_id,
    v_uid, p_partner_id, v_speaker_id, v_listener_id,
    'speaker', 'listener', 'pending'
  )
  RETURNING * INTO v_round;

  RETURN to_jsonb(v_round);
END;
$$;
REVOKE ALL ON FUNCTION public.lg_start_round(uuid, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_start_round(uuid, uuid, text, uuid) TO authenticated;

-- ============================================================================
-- 6. Hardened lg_accept_round: verify call open + BOTH pair members in call & opted in
-- ============================================================================
CREATE OR REPLACE FUNCTION public.lg_accept_round(p_round_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_round public.call_listening_rounds;
  v_call  public.chat_calls;
  v_check public.call_listening_checks;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_round FROM public.call_listening_rounds r
   WHERE r.id = p_round_id
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_round.partner_id <> v_uid THEN
    RAISE EXCEPTION 'listening_game: only the invited partner can accept' USING ERRCODE = '42501';
  END IF;
  IF v_round.status <> 'pending' THEN
    RAISE EXCEPTION 'listening_game: round is not pending' USING ERRCODE = '22023';
  END IF;

  IF v_round.call_id IS NULL THEN
    RAISE EXCEPTION 'listening_game: call has ended' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_call FROM public.chat_calls c WHERE c.id = v_round.call_id FOR SHARE;
  IF NOT FOUND OR v_call.ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'listening_game: call has ended' USING ERRCODE = '22023';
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
         accepted_at = now(),
         current_check_index = 1
   WHERE id = v_round.id
  RETURNING * INTO v_round;

  INSERT INTO public.call_listening_checks (
    round_id, conversation_id, check_index, asked_by, speaker_id, listener_id
  ) VALUES (
    v_round.id, v_round.conversation_id, 1, v_uid, v_round.speaker_id, v_round.listener_id
  )
  RETURNING * INTO v_check;

  RETURN jsonb_build_object(
    'round', to_jsonb(v_round),
    'check', to_jsonb(v_check)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.lg_accept_round(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_accept_round(uuid) TO authenticated;

-- ============================================================================
-- 7. Hardened lg_flip_card: require caller still in call
-- ============================================================================
CREATE OR REPLACE FUNCTION public.lg_flip_card(p_round_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_round public.call_listening_rounds;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_round FROM public.call_listening_rounds r
   WHERE r.id = p_round_id
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_round.status <> 'active' THEN
    RAISE EXCEPTION 'listening_game: round is not active' USING ERRCODE = '22023';
  END IF;
  IF NOT public._lg_is_in_call(v_round.call_id, v_uid) THEN
    RAISE EXCEPTION 'listening_game: must be in the call to flip card' USING ERRCODE = '42501';
  END IF;

  IF v_uid = v_round.speaker_id THEN
    UPDATE public.call_listening_rounds
       SET speaker_card = CASE WHEN speaker_card = 'speaker' THEN 'listener' ELSE 'speaker' END
     WHERE id = v_round.id
    RETURNING * INTO v_round;
    RETURN to_jsonb(v_round);
  ELSIF v_uid = v_round.listener_id THEN
    UPDATE public.call_listening_rounds
       SET listener_card = CASE WHEN listener_card = 'speaker' THEN 'listener' ELSE 'speaker' END
     WHERE id = v_round.id
    RETURNING * INTO v_round;
    RETURN to_jsonb(v_round);
  ELSE
    RAISE EXCEPTION 'listening_game: only the wearer can flip their own card' USING ERRCODE = '42501';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.lg_flip_card(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_flip_card(uuid) TO authenticated;

-- ============================================================================
-- 8. Hardened lg_ring_bell: use clock_timestamp() AFTER lock acquisition (Opus #15)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.lg_ring_bell(p_round_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_round public.call_listening_rounds;
  v_now   timestamptz;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_round FROM public.call_listening_rounds r
   WHERE r.id = p_round_id
     FOR UPDATE;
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
    RETURN to_jsonb(v_round);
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
-- 9. Hardened lg_submit_rating: lock round first, check in-call, reject duplicate, clean sealed rows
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
  v_uid             uuid := auth.uid();
  v_round           public.call_listening_rounds;
  v_check           public.call_listening_checks;
  v_is_speaker      boolean;
  v_speaker_rating  smallint;
  v_listener_rating smallint;
  v_inserted        integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_rating IS NULL OR p_rating < 0 OR p_rating > 10 THEN
    RAISE EXCEPTION 'listening_game: rating must be between 0 and 10' USING ERRCODE = '22023';
  END IF;

  -- Lock round BEFORE check to serialize against lg_end_round / opt-out / leave triggers (Opus #7)
  SELECT * INTO v_round FROM public.call_listening_rounds r
   WHERE r.id = p_round_id
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_round.status <> 'active' THEN
    RAISE EXCEPTION 'listening_game: round is not active' USING ERRCODE = '22023';
  END IF;
  IF NOT public._lg_is_in_call(v_round.call_id, v_uid) THEN
    RAISE EXCEPTION 'listening_game: must be in the call to submit a rating' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_check FROM public.call_listening_checks c
   WHERE c.round_id = p_round_id AND c.check_index = p_check_index
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: check not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_check.revealed_at IS NOT NULL THEN
    RAISE EXCEPTION 'listening_game: check already revealed' USING ERRCODE = '22023';
  END IF;

  IF v_uid = v_check.speaker_id THEN
    v_is_speaker := true;
  ELSIF v_uid = v_check.listener_id THEN
    v_is_speaker := false;
  ELSE
    RAISE EXCEPTION 'listening_game: only the pair can submit ratings' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.call_listening_sealed_ratings (check_id, user_id, rating)
  VALUES (v_check.id, v_uid, p_rating::smallint)
  ON CONFLICT (check_id, user_id) DO NOTHING;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  IF v_inserted = 0 THEN
    RAISE EXCEPTION 'listening_game: already answered' USING ERRCODE = '23505';
  END IF;

  UPDATE public.call_listening_checks
     SET speaker_answered  = speaker_answered  OR v_is_speaker,
         listener_answered = listener_answered OR (NOT v_is_speaker)
   WHERE id = v_check.id
  RETURNING * INTO v_check;

  IF v_check.speaker_answered AND v_check.listener_answered THEN
    SELECT sr.rating INTO v_speaker_rating
      FROM public.call_listening_sealed_ratings sr
     WHERE sr.check_id = v_check.id AND sr.user_id = v_check.speaker_id;

    SELECT sr.rating INTO v_listener_rating
      FROM public.call_listening_sealed_ratings sr
     WHERE sr.check_id = v_check.id AND sr.user_id = v_check.listener_id;

    UPDATE public.call_listening_checks
       SET speaker_rating         = v_speaker_rating,
           listener_rating        = v_listener_rating,
           verified_understanding = LEAST(v_speaker_rating, v_listener_rating),
           rating_gap             = ABS(v_speaker_rating - v_listener_rating),
           revealed_at            = now()
     WHERE id = v_check.id
    RETURNING * INTO v_check;

    -- Purge now-redundant sealed rows after atomic publication (Gemini M4)
    DELETE FROM public.call_listening_sealed_ratings sr
     WHERE sr.check_id = v_check.id;
  END IF;

  RETURN to_jsonb(v_check);
END;
$$;
REVOKE ALL ON FUNCTION public.lg_submit_rating(uuid, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_submit_rating(uuid, integer, integer) TO authenticated;

-- ============================================================================
-- 10. Hardened lg_ask_again: verify caller is in call
-- ============================================================================
CREATE OR REPLACE FUNCTION public.lg_ask_again(p_round_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid           uuid := auth.uid();
  v_round         public.call_listening_rounds;
  v_prev          public.call_listening_checks;
  v_next_idx      integer;
  v_speaker_id    uuid;
  v_listener_id   uuid;
  v_check         public.call_listening_checks;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_round FROM public.call_listening_rounds r
   WHERE r.id = p_round_id
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_round.status <> 'active' THEN
    RAISE EXCEPTION 'listening_game: round is not active' USING ERRCODE = '22023';
  END IF;
  IF v_uid NOT IN (v_round.speaker_id, v_round.listener_id) THEN
    RAISE EXCEPTION 'listening_game: only the pair can ask again' USING ERRCODE = '42501';
  END IF;
  IF NOT public._lg_is_in_call(v_round.call_id, v_uid) THEN
    RAISE EXCEPTION 'listening_game: must be in the call to ask again' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_prev FROM public.call_listening_checks c
   WHERE c.round_id = v_round.id AND c.check_index = v_round.current_check_index;
  IF FOUND AND v_prev.revealed_at IS NULL THEN
    RAISE EXCEPTION 'listening_game: current check is not yet revealed' USING ERRCODE = '22023';
  END IF;

  IF v_round.speaker_card = 'listener' AND v_round.listener_card = 'speaker' THEN
    v_speaker_id  := v_round.listener_id;
    v_listener_id := v_round.speaker_id;
  ELSE
    v_speaker_id  := v_round.speaker_id;
    v_listener_id := v_round.listener_id;
  END IF;

  v_next_idx := v_round.current_check_index + 1;

  UPDATE public.call_listening_rounds
     SET current_check_index = v_next_idx
   WHERE id = v_round.id
  RETURNING * INTO v_round;

  INSERT INTO public.call_listening_checks (
    round_id, conversation_id, check_index, asked_by, speaker_id, listener_id
  ) VALUES (
    v_round.id, v_round.conversation_id, v_next_idx, v_uid, v_speaker_id, v_listener_id
  )
  RETURNING * INTO v_check;

  RETURN jsonb_build_object(
    'round', to_jsonb(v_round),
    'check', to_jsonb(v_check)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.lg_ask_again(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_ask_again(uuid) TO authenticated;

-- ============================================================================
-- 11. Hardened lg_end_round: authorize caller BEFORE terminal early return (Codex #1, Opus #4)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.lg_end_round(
  p_round_id uuid,
  p_reason   text DEFAULT 'ended'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid         uuid := auth.uid();
  v_round       public.call_listening_rounds;
  v_host_id     uuid;
  v_was_pending boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_reason NOT IN ('ended', 'left') THEN
    RAISE EXCEPTION 'listening_game: invalid end reason' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_round FROM public.call_listening_rounds r
   WHERE r.id = p_round_id
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT e.host_id INTO v_host_id FROM public.events e WHERE e.id = v_round.event_id;

  -- Authorize BEFORE any return path (including already-terminal rows)
  IF v_uid <> v_round.speaker_id
     AND v_uid <> v_round.listener_id
     AND v_host_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'listening_game: only a pair member or the host can end a round' USING ERRCODE = '42501';
  END IF;

  IF v_round.status NOT IN ('pending', 'active') THEN
    RETURN to_jsonb(v_round);
  END IF;

  v_was_pending := (v_round.status = 'pending');

  UPDATE public.call_listening_rounds
     SET status = CASE WHEN v_was_pending THEN 'cancelled' ELSE 'ended' END,
         paused = false,
         paused_by = NULL,
         paused_at = NULL,
         ended_by = v_uid,
         end_reason = p_reason,
         ended_at = now()
   WHERE id = v_round.id
  RETURNING * INTO v_round;

  IF v_was_pending AND v_round.thread_root_id IS NOT NULL THEN
    UPDATE public.chat_messages
       SET deleted_at = now(), body = NULL
     WHERE id = v_round.thread_root_id AND deleted_at IS NULL;
  END IF;

  RETURN to_jsonb(v_round);
END;
$$;
REVOKE ALL ON FUNCTION public.lg_end_round(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_end_round(uuid, text) TO authenticated;

-- ============================================================================
-- 12. Lifecycle trigger: end open round when either pair member leaves call (Gemini #1, GLM #1, Codex #4, Opus #2)
-- ============================================================================
CREATE OR REPLACE FUNCTION public._lg_on_call_member_leave()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_round public.call_listening_rounds;
BEGIN
  IF OLD.gone_at IS NULL AND NEW.gone_at IS NOT NULL THEN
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
        IF v_round.status = 'pending' THEN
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
                 paused = false,
                 paused_by = NULL,
                 paused_at = NULL,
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

DROP TRIGGER IF EXISTS trg_p1725_end_rounds_on_member_leave ON public.chat_call_seen;
CREATE TRIGGER trg_p1725_end_rounds_on_member_leave
  AFTER UPDATE OF gone_at ON public.chat_call_seen
  FOR EACH ROW
  WHEN (OLD.gone_at IS NULL AND NEW.gone_at IS NOT NULL)
  EXECUTE FUNCTION public._lg_on_call_member_leave();

-- ============================================================================
-- 13. Protect listening_round system messages from edit/delete/forward (Opus #6)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.edit_chat_message(p_message uuid, p_body text)
RETURNS public.chat_messages
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid  uuid := auth.uid();
  v_msg  public.chat_messages;
  v_body text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_msg FROM public.chat_messages m
   WHERE m.id = p_message AND m.author_id = v_uid AND m.deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'chat: message not available' USING ERRCODE = '42501';
  END IF;
  IF v_msg.system_kind IN ('call', 'call_unread', 'listening_round') THEN
    RAISE EXCEPTION 'chat: a call line cannot be changed' USING ERRCODE = '22023';
  END IF;
  PERFORM public._chat_assert_can_post(v_msg.conversation_id, v_uid);
  IF v_msg.created_at < public._chat_access_since(v_msg.conversation_id, v_uid) THEN
    RAISE EXCEPTION 'chat: message not available' USING ERRCODE = '42501';
  END IF;

  v_body := NULLIF(btrim(COALESCE(p_body, '')), '');
  IF v_body IS NULL AND v_msg.attachment_id IS NULL AND v_msg.forward_snapshot IS NULL THEN
    RAISE EXCEPTION 'chat: empty message' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_body) > 4000 THEN
    RAISE EXCEPTION 'chat: message too long' USING ERRCODE = '22023';
  END IF;

  UPDATE public.chat_messages m SET body = v_body, edited_at = now()
   WHERE m.id = v_msg.id
  RETURNING * INTO v_msg;
  RETURN v_msg;
END;
$$;
REVOKE ALL ON FUNCTION public.edit_chat_message(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.edit_chat_message(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.delete_chat_message(p_message uuid)
RETURNS public.chat_messages
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_msg public.chat_messages;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_msg FROM public.chat_messages m WHERE m.id = p_message AND m.author_id = v_uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'chat: message not available' USING ERRCODE = '42501';
  END IF;
  IF v_msg.system_kind IN ('call', 'call_unread', 'listening_round') THEN
    RAISE EXCEPTION 'chat: a call line cannot be changed' USING ERRCODE = '22023';
  END IF;
  IF v_msg.deleted_at IS NOT NULL THEN
    RETURN v_msg;
  END IF;
  UPDATE public.chat_messages m
     SET body = NULL, deleted_at = now(),
         attachment_kind = NULL, attachment_id = NULL,
         forward_snapshot = NULL, forward_author_id = NULL
   WHERE m.id = v_msg.id
  RETURNING * INTO v_msg;
  RETURN v_msg;
END;
$$;
REVOKE ALL ON FUNCTION public.delete_chat_message(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_chat_message(uuid) TO authenticated;

