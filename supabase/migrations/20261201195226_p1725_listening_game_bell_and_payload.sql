-- client-safe: P1725 hardening follow-up — keeps snake_case keys (round_id/starter_id/partner_id/speaker_id/listener_id/point_id) in lg_start_round chat_messages JSON payload and raises explicit bell cooldown error in lg_ring_bell using post-lock clock_timestamp().
-- diffed against: 20261201194028_p1725_listening_game_hardening.sql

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
