-- P1857 round 3, D40: each picture in an event call says "Undecided", "Opted in" or "Opted out". lg_get_opted_in_users
-- returns only the yes answers, so the call could not tell an explicit no (the principle screen's Opt out) from no answer.
-- This read returns the explicit no answers, with the same access check and the same precedence (the room member's answer,
-- else the preparation's). A one-on-one or group chat call reads its no answers from chat_listening_optins directly.
--
-- diffed against: 20261201194028_p1725_listening_game_hardening.sql (lg_get_opted_in_users): same body, `= false` for `= true`.
-- client-safe: a new function; nothing existing changes. An old page never calls it.
-- Rollback: DROP FUNCTION public.lg_get_opted_out_users(uuid);

CREATE OR REPLACE FUNCTION public.lg_get_opted_out_users(p_event_id uuid)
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
   WHERE COALESCE(m.opted_in, p.opted_in) = false;
END;
$$;
REVOKE ALL ON FUNCTION public.lg_get_opted_out_users(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_get_opted_out_users(uuid) TO authenticated;
