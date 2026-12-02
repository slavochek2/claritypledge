-- client-safe: P1725 P952 guard-string alignment on lg_start_round and lg_decline_round — keeps exact historical RAISE strings verbatim.
-- diffed against: 20261202055528_p1725_review_hardening.sql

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
    RAISE EXCEPTION 'listening_game: choose at most one point or story' USING ERRCODE = '22023';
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
  IF length(v_reason) = 0 THEN
    RAISE EXCEPTION 'listening_game: decline reason is required' USING ERRCODE = '22023';
  END IF;
  IF length(v_reason) > 200 THEN
    RAISE EXCEPTION 'listening_game: decline reason must be 200 characters or fewer' USING ERRCODE = '22023';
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
