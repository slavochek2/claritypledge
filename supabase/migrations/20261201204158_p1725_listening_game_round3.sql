-- client-safe: P1725 review round 3 hardening — acquires conversation advisory lock p1725_lg_conv in lg_accept_round before locking chat_calls FOR SHARE -> call_listening_rounds FOR UPDATE, eliminating deadlock with chat_call_sweep + _lg_on_call_member_leave. Existing signature and return shape unchanged.
-- diffed against: 20261201202652_p1725_listening_game_round2.sql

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

  -- Peek conversation_id and call_id unlocked, then acquire the same conversation advisory lock
  -- used by lg_start_round and _lg_on_call_member_leave BEFORE locking chat_calls FOR SHARE ->
  -- call_listening_rounds FOR UPDATE (eliminates deadlock cycle with chat_call_sweep).
  SELECT r.conversation_id, r.call_id INTO v_conv_id, v_call_id
    FROM public.call_listening_rounds r
   WHERE r.id = p_round_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_call_id IS NULL THEN
    RAISE EXCEPTION 'listening_game: call has ended' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('p1725_lg_conv:' || v_conv_id::text));

  SELECT * INTO v_call FROM public.chat_calls c WHERE c.id = v_call_id FOR SHARE;
  IF NOT FOUND OR v_call.ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'listening_game: call has ended' USING ERRCODE = '22023';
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
