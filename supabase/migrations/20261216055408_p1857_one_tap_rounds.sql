-- P1857: one-tap listening rounds. The request carries no number; after the yes either person answers first, hidden
-- until both have; either person can end the round at any time; only the asker must have opted in to ask.
--
-- diffed against: 20261208164147_p1748_lg_start_round_overload.sql (lg_start_round),
--   20261204060808_p1776_listening_game_in_chat_calls.sql (lg_submit_rating),
--   20261208135956_p1748_meeting_chats.sql (_lg_assert_chat_pair),
--   20261202080849_p1725_r8_polish.sql (lg_end_round). Bodies extracted verbatim, changed only where marked P1857.
-- client-safe: every signature, default and return shape stays. A page loaded before this deploy sends the Speaker's
--   number with the request and gets today's behaviour; a Listener's answer to such a request reveals both at once.
-- Order: needs no other migration. lg_accept_round, lg_update_slider keep _lg_assert_chat_pair (both opted in).
-- Rollback: re-apply each function from the file named above, after cancelling open rounds that have no Speaker number
--   (first the hidden numbers of those rounds, then the rounds):
--   DELETE FROM public.call_listening_sealed_ratings s USING public.call_listening_checks c, public.call_listening_rounds r
--     WHERE s.round_id = r.id AND c.round_id = r.id AND r.status IN ('pending', 'active')
--       AND c.revealed_at IS NULL AND NOT c.speaker_answered;
--   UPDATE public.call_listening_rounds r SET status = 'cancelled', end_reason = 'cancelled', ended_at = now()
--     WHERE r.status IN ('pending', 'active') AND EXISTS (SELECT 1 FROM public.call_listening_checks c
--       WHERE c.round_id = r.id AND c.revealed_at IS NULL AND NOT c.speaker_answered);

-- Who may play together in this chat: membership, a block, the switch. No opt-in: that is _lg_assert_chat_pair's.
CREATE OR REPLACE FUNCTION public._lg_assert_chat_pair_may_meet(p_conversation_id uuid, p_a uuid, p_b uuid, p_starting boolean)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_conv public.chat_conversations;
BEGIN
  SELECT * INTO v_conv FROM public.chat_conversations c WHERE c.id = p_conversation_id;
  IF NOT FOUND OR v_conv.kind NOT IN ('dm', 'group', 'circle') -- P1748
     THEN
    RAISE EXCEPTION 'listening_game: not available in this chat' USING ERRCODE = '42501';
  END IF;
  IF p_starting AND NOT public._lg_chat_game_on() THEN
    RAISE EXCEPTION 'listening_game: not available in this chat' USING ERRCODE = '42501';
  END IF;
  IF public._chat_access_since(p_conversation_id, p_a) IS NULL
     OR public._chat_access_since(p_conversation_id, p_b) IS NULL THEN
    RAISE EXCEPTION 'listening_game: both people must be members of this chat' USING ERRCODE = '42501';
  END IF;
  IF v_conv.kind = 'dm' AND public._chat_blocked_either(p_a, p_b) THEN
    RAISE EXCEPTION 'listening_game: cannot play with this person' USING ERRCODE = '42501';
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public._lg_assert_chat_pair_may_meet(uuid, uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._lg_assert_chat_pair(p_conversation_id uuid, p_a uuid, p_b uuid, p_starting boolean)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  PERFORM public._lg_assert_chat_pair_may_meet(p_conversation_id, p_a, p_b, p_starting); -- P1857
  IF NOT public._lg_conv_opted_in(p_conversation_id, p_a) OR NOT public._lg_conv_opted_in(p_conversation_id, p_b) THEN
    RAISE EXCEPTION 'listening_game: both participants must be opted in' USING ERRCODE = '42501';
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public._lg_assert_chat_pair(uuid, uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;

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
    IF NOT EXISTS (
      SELECT 1 FROM public.points pt
       WHERE pt.id = p_point_id
         AND pt.superseded_by IS NULL
    ) OR NOT EXISTS (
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

CREATE OR REPLACE FUNCTION public.lg_submit_rating(p_round_id uuid, p_check_index integer, p_rating integer)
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
  v_sp_rating    smallint;
  v_li_rating    smallint;
  v_is_speaker   boolean;
  v_other_rating smallint;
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
  -- P1857: either person may answer first, once.
  v_is_speaker := (v_uid = v_check.speaker_id);
  IF (v_is_speaker AND v_check.speaker_answered) OR (NOT v_is_speaker AND v_check.listener_answered) THEN
    RAISE EXCEPTION 'listening_game: already answered' USING ERRCODE = '23505';
  END IF;
  IF v_kind <> 'event' THEN
    PERFORM public._lg_assert_chat_pair(v_conv_id, v_round.speaker_id, v_round.listener_id, false);
  END IF;

  -- P1857: the first answer is sealed. The row and this reply say only who has answered, never a number.
  IF NOT (CASE WHEN v_is_speaker THEN v_check.listener_answered ELSE v_check.speaker_answered END) THEN
    INSERT INTO public.call_listening_sealed_ratings (check_id, round_id, user_id, role, rating)
    VALUES (v_check.id, v_round.id, v_uid, CASE WHEN v_is_speaker THEN 'speaker' ELSE 'listener' END, p_rating::smallint);
    UPDATE public.call_listening_checks
       SET speaker_answered = speaker_answered OR v_is_speaker,
           listener_answered = listener_answered OR NOT v_is_speaker
     WHERE id = v_check.id
    RETURNING * INTO v_check;
    RETURN jsonb_build_object('round', to_jsonb(v_round), 'check', to_jsonb(v_check));
  END IF;

  SELECT sr.rating INTO v_other_rating
    FROM public.call_listening_sealed_ratings sr
   WHERE sr.check_id = v_check.id
     AND sr.user_id = CASE WHEN v_is_speaker THEN v_check.listener_id ELSE v_check.speaker_id END;

  IF v_other_rating IS NULL AND v_is_speaker THEN
    RAISE EXCEPTION 'listening_game: listener rating missing' USING ERRCODE = '55000';
  END IF;
  IF v_other_rating IS NULL THEN
    RAISE EXCEPTION 'listening_game: speaker rating missing' USING ERRCODE = '55000';
  END IF;
  v_sp_rating := CASE WHEN v_is_speaker THEN p_rating::smallint ELSE v_other_rating END;
  v_li_rating := CASE WHEN v_is_speaker THEN v_other_rating ELSE p_rating::smallint END;

  UPDATE public.call_listening_checks
     SET speaker_answered = true,
         listener_answered = true,
         speaker_rating = v_sp_rating,
         listener_rating = v_li_rating,
         verified_understanding = LEAST(v_sp_rating, v_li_rating),
         rating_gap = ABS(v_sp_rating - v_li_rating),
         revealed_at = now()
   WHERE id = v_check.id
  RETURNING * INTO v_check;

  DELETE FROM public.call_listening_sealed_ratings WHERE round_id = v_round.id;

  UPDATE public.call_listening_rounds
     SET speaker_slider = v_sp_rating,
         listener_slider = v_li_rating,
         verified_10_at = CASE
           WHEN v_sp_rating = 10 AND v_li_rating = 10 THEN COALESCE(v_round.verified_10_at, now())
           ELSE NULL
         END
   WHERE id = v_round.id
  RETURNING * INTO v_round;

  RETURN jsonb_build_object('round', to_jsonb(v_round), 'check', to_jsonb(v_check));
END;
$function$;

REVOKE ALL ON FUNCTION public.lg_submit_rating(uuid, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_submit_rating(uuid, integer, integer) TO authenticated;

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

  -- P1857 (D8): either person may end a pending or active round at any time. Before the numbers are shown that
  -- still cancels the round and deletes the hidden numbers (below).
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
