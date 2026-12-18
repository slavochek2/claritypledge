-- P1857 D76: a round can be about any public point the Speaker has taken a position on, not only one shared in the chat
-- or on a canvas both can open. A private point still has to be shared first (chat or canvas): asking about it shows it
-- to the other person.
--
-- diffed against: 20261216055408_p1857_one_tap_rounds.sql (lg_start_round). Body extracted verbatim, one condition changed,
--   marked P1857 D76.
-- client-safe: signature, defaults and return shape stay; requests accepted before are accepted now.
-- Rollback: re-apply lg_start_round from the file named above. Rounds already started keep working.

CREATE OR REPLACE FUNCTION public.lg_start_round(p_conversation_id uuid, p_partner_id uuid, p_speaker_rating smallint, p_point_id uuid DEFAULT NULL::uuid, p_story_id uuid DEFAULT NULL::uuid, p_canvas_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_link_canvas   uuid := p_canvas_id;
  v_uid           uuid := auth.uid();
  v_conv          public.chat_conversations;
  v_call          public.chat_calls;
  v_access_since  timestamptz;
  v_partner_since timestamptz;
  v_topic_since   timestamptz;
  v_is_event      boolean;
  v_where         text;
  v_round_id      uuid := gen_random_uuid();
  v_root_id       uuid;
  v_round         public.call_listening_rounds;
  v_check         public.call_listening_checks;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_partner_id IS NULL OR p_partner_id = v_uid THEN
    RAISE EXCEPTION 'listening_game: invalid partner' USING ERRCODE = '22023';
  END IF;
  -- P1857: NULL is a one-tap request: the Speaker answers after the yes, like the Listener.
  IF p_speaker_rating IS NOT NULL AND (p_speaker_rating < 0 OR p_speaker_rating > 10) THEN
    RAISE EXCEPTION 'listening_game: rating must be between 0 and 10' USING ERRCODE = '22023';
  END IF;
  IF p_point_id IS NOT NULL AND p_story_id IS NOT NULL THEN
    RAISE EXCEPTION 'listening_game: choose at most one point or story' USING ERRCODE = '22023';
  END IF;
  IF p_canvas_id IS NOT NULL AND p_point_id IS NULL THEN
    RAISE EXCEPTION 'listening_game: choose at most one point or story' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_conv FROM public.chat_conversations c WHERE c.id = p_conversation_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: only available in event calls' USING ERRCODE = '42501';
  END IF;
  v_is_event := (v_conv.kind = 'event');
  IF v_is_event THEN
    IF v_conv.event_id IS NULL THEN
      RAISE EXCEPTION 'listening_game: only available in event calls' USING ERRCODE = '42501';
    END IF;
  ELSIF v_conv.kind NOT IN ('dm', 'group', 'circle') -- P1748
     OR NOT public._lg_chat_game_on() THEN
    RAISE EXCEPTION 'listening_game: not available in this chat' USING ERRCODE = '42501';
  END IF;
  v_where := CASE WHEN v_is_event THEN 'this event chat' ELSE 'this chat' END;

  v_access_since := public._chat_access_since(p_conversation_id, v_uid);
  IF v_access_since IS NULL THEN
    IF v_is_event THEN
      RAISE EXCEPTION 'listening_game: not an event member' USING ERRCODE = '42501';
    END IF;
    RAISE EXCEPTION 'listening_game: not a member of this chat' USING ERRCODE = '42501';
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

  -- P1857 (D6): someone who has not opted in can now be asked, so a block counts in every kind of call, not only dm.
  IF public._chat_blocked_either(v_uid, p_partner_id) THEN
    RAISE EXCEPTION 'listening_game: cannot play with this person' USING ERRCODE = '42501';
  END IF;

  IF v_is_event THEN
    -- P1857 (D6): only the asker must have opted in to ask; lg_accept_round still requires both.
    IF NOT public._lg_is_opted_in(v_conv.event_id, v_uid) THEN
      RAISE EXCEPTION 'listening_game: you must be opted in to ask' USING ERRCODE = '42501';
    END IF;
    v_topic_since := v_access_since;
  ELSE
    -- P1857 (D6): membership, a block and the switch as before; the opt-in is asked of the asker only.
    PERFORM public._lg_assert_chat_pair_may_meet(p_conversation_id, v_uid, p_partner_id, true);
    IF NOT public._lg_conv_opted_in(p_conversation_id, v_uid) THEN
      RAISE EXCEPTION 'listening_game: you must be opted in to ask' USING ERRCODE = '42501';
    END IF;
    v_partner_since := public._chat_access_since(p_conversation_id, p_partner_id);
    -- A topic must be one both players may see: shared after both of them joined.
    v_topic_since := GREATEST(v_access_since, v_partner_since);
  END IF;

  -- P1779: access before position, so a refusal never tells a stranger that a point exists. A canvas point needs
  -- both players to open the canvas (owner or an audience entry; the link alone never counts); one answer for
  -- "no such point", "no such canvas" and "not for you".
  -- Review fix: a canvas point that the chat rule also admits is recorded as a chat round (no canvas link), so it
  -- keeps the chat's access even if the canvas is later closed to one of them.
  IF p_point_id IS NOT NULL AND p_canvas_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.points pt
       WHERE pt.id = p_point_id
         AND pt.superseded_by IS NULL
    ) AND EXISTS (
      SELECT 1 FROM public.chat_messages m
       WHERE m.conversation_id = p_conversation_id
         AND m.attachment_kind = 'point'
         AND m.attachment_id = p_point_id
         AND m.deleted_at IS NULL
         AND m.created_at >= v_topic_since
    ) THEN
    v_link_canvas := NULL;
  ELSIF p_point_id IS NOT NULL AND p_canvas_id IS NOT NULL THEN
    IF NOT public._lg_canvas_pick_ok(p_canvas_id, p_point_id, v_uid, p_partner_id) THEN
      RAISE EXCEPTION 'listening_game: point is not shared in %', v_where USING ERRCODE = '42501';
    END IF;
  ELSIF p_point_id IS NOT NULL THEN
    -- P1857 D76: a public point needs no sharing first, as a public story of yours does not; the position below still counts.
    IF NOT EXISTS (
      SELECT 1 FROM public.points pt
       WHERE pt.id = p_point_id
         AND pt.superseded_by IS NULL
    ) OR NOT EXISTS (
      SELECT 1 FROM public.points pt
       WHERE pt.id = p_point_id
         AND pt.visibility = 'public'
    ) AND NOT EXISTS (
      SELECT 1 FROM public.chat_messages m
       WHERE m.conversation_id = p_conversation_id
         AND m.attachment_kind = 'point'
         AND m.attachment_id = p_point_id
         AND m.deleted_at IS NULL
         AND m.created_at >= v_topic_since
    ) THEN
      RAISE EXCEPTION 'listening_game: point is not shared in %', v_where USING ERRCODE = '42501';
    END IF;
  END IF;
  IF p_point_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.point_positions pp
     WHERE pp.point_id = p_point_id AND pp.user_id = v_uid
  ) THEN
    RAISE EXCEPTION 'listening_game: set your position on this point first' USING ERRCODE = '42501';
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
                AND m.created_at >= v_topic_since
           )
         )
    ) THEN
      RAISE EXCEPTION 'listening_game: story is not available in %', v_where USING ERRCODE = '42501';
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
    v_round_id, v_call.id, p_conversation_id, CASE WHEN v_is_event THEN v_conv.event_id END, v_root_id, p_point_id, p_story_id,
    v_uid, p_partner_id, v_uid, p_partner_id,
    'speaker', 'listener', 'pending', 1, now()
  )
  RETURNING * INTO v_round;

  IF v_link_canvas IS NOT NULL THEN
    INSERT INTO public.call_listening_round_canvases (round_id, canvas_id) VALUES (v_round_id, v_link_canvas);
  END IF;

  INSERT INTO public.call_listening_checks (
    round_id, conversation_id, check_index, asked_by,
    speaker_id, listener_id, speaker_answered, listener_answered, created_at
  ) VALUES (
    v_round_id, p_conversation_id, 1, v_uid,
    v_uid, p_partner_id, p_speaker_rating IS NOT NULL, false, now() -- P1857
  )
  RETURNING * INTO v_check;

  IF p_speaker_rating IS NOT NULL THEN -- P1857
    INSERT INTO public.call_listening_sealed_ratings (check_id, round_id, user_id, role, rating)
    VALUES (v_check.id, v_round_id, v_uid, 'speaker', p_speaker_rating);
  END IF;

  RETURN jsonb_build_object('round', to_jsonb(v_round), 'check', to_jsonb(v_check));
END;
$function$;

REVOKE ALL ON FUNCTION public.lg_start_round(uuid, uuid, smallint, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_start_round(uuid, uuid, smallint, uuid, uuid, uuid) TO authenticated;
