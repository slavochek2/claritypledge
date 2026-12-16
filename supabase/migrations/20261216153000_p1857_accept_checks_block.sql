-- P1857: accepting a listening request checks a block again, in every kind of call. lg_start_round already refuses a
-- request between two people when one blocked the other; a block made while the request waited was caught one-on-one only.
--
-- diffed against: 20261206100000_p1779_canvas_points_in_rounds.sql (lg_accept_round). Body extracted verbatim, changed
--   only where marked P1857.
-- client-safe: the signature, the default and the return shape stay; the refusal is one the client already shows.
-- Order: after 20261216055408_p1857_one_tap_rounds.sql. Privileges are kept by CREATE OR REPLACE.
-- Rollback: re-apply lg_accept_round from the file named above.

CREATE OR REPLACE FUNCTION public.lg_accept_round(p_round_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid          uuid := auth.uid();
  v_conv_id      uuid;
  v_call_id      uuid;
  v_created_at   timestamptz;
  v_access_since timestamptz;
  v_kind         text;
  v_call         public.chat_calls;
  v_round        public.call_listening_rounds;
  v_check        public.call_listening_checks;
  v_canvas_id    uuid;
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
  SELECT c.kind INTO v_kind FROM public.chat_conversations c WHERE c.id = v_conv_id;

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
  -- P1857: a block made while the request waited stops the yes, in every kind of call.
  IF public._chat_blocked_either(v_uid, v_round.starter_id) THEN
    RAISE EXCEPTION 'listening_game: cannot play with this person' USING ERRCODE = '42501';
  END IF;

  IF v_kind = 'event' THEN
    IF NOT public._lg_is_opted_in(v_round.event_id, v_uid) OR NOT public._lg_is_opted_in(v_round.event_id, v_round.starter_id) THEN
      RAISE EXCEPTION 'listening_game: both participants must be opted in' USING ERRCODE = '42501';
    END IF;
  ELSE
    PERFORM public._lg_assert_chat_pair(v_conv_id, v_uid, v_round.starter_id, true);
  END IF;

  -- P1779: a canvas point is checked again; access may have ended since the request.
  SELECT rc.canvas_id INTO v_canvas_id FROM public.call_listening_round_canvases rc WHERE rc.round_id = v_round.id;
  IF FOUND AND NOT public._lg_canvas_pick_ok(v_canvas_id, v_round.point_id, v_round.starter_id, v_uid) THEN
    RAISE EXCEPTION 'listening_game: point is no longer available' USING ERRCODE = '42501';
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
$function$;
