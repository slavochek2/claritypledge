-- client-safe: P1725 guard-string alignment & forward protection trigger — preserves all exact P952 SECURITY DEFINER RAISE EXCEPTION messages from 20261201181407 while keeping every Round 1 hardening check, and adds a BEFORE INSERT trigger on chat_messages blocking forwards of listening_round/call system messages without replacing forward_chat_message.
-- diffed against: 20261201195226_p1725_listening_game_bell_and_payload.sql, 20261201194028_p1725_listening_game_hardening.sql, 20261201181407_p1725_listening_game.sql

-- ============================================================================
-- 1. Block forwarding of listening_round / call system lines via BEFORE INSERT trigger
-- ============================================================================
CREATE OR REPLACE FUNCTION public._lg_block_forward_system_line()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_src_kind text;
BEGIN
  IF NEW.kind = 'forward' AND NEW.forwarded_from_message_id IS NOT NULL THEN
    SELECT m.system_kind INTO v_src_kind
      FROM public.chat_messages m
     WHERE m.id = NEW.forwarded_from_message_id;
    IF v_src_kind IN ('call', 'call_unread', 'listening_round') THEN
      RAISE EXCEPTION 'chat: a call line cannot be forwarded' USING ERRCODE = '22023';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._lg_block_forward_system_line() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_p1725_block_forward_listening_round ON public.chat_messages;
CREATE TRIGGER trg_p1725_block_forward_listening_round
  BEFORE INSERT ON public.chat_messages
  FOR EACH ROW
  WHEN (NEW.kind = 'forward' AND NEW.forwarded_from_message_id IS NOT NULL)
  EXECUTE FUNCTION public._lg_block_forward_system_line();

-- ============================================================================
-- 2. lg_start_round: preserves exact P952 guard texts + all hardening checks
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

  IF NOT public._lg_is_in_call(v_call.id, v_uid) OR NOT public._lg_is_in_call(v_call.id, p_partner_id) THEN
    RAISE EXCEPTION 'listening_game: both participants must be in the call' USING ERRCODE = '42501';
  END IF;

  IF NOT public._lg_is_opted_in(v_conv.event_id, v_uid) OR NOT public._lg_is_opted_in(v_conv.event_id, p_partner_id) THEN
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
      'round_id', v_round_id,
      'starter_id', v_uid,
      'partner_id', p_partner_id,
      'speaker_id', v_speaker_id,
      'listener_id', v_listener_id,
      'point_id', p_point_id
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
-- 3. lg_flip_card: preserves exact P952 guard text + in-call presence check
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
-- 4. lg_ring_bell: preserves exact P952 guard texts + post-lock clock_timestamp()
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
-- 5. lg_submit_rating: preserves exact P952 guard text + round lock + duplicate reject + sealed purge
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

    DELETE FROM public.call_listening_sealed_ratings sr
     WHERE sr.check_id = v_check.id;
  END IF;

  RETURN to_jsonb(v_check);
END;
$$;
REVOKE ALL ON FUNCTION public.lg_submit_rating(uuid, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_submit_rating(uuid, integer, integer) TO authenticated;

-- ============================================================================
-- 6. lg_ask_again: preserves exact P952 guard text + in-call check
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
