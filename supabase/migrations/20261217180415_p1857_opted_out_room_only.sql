-- P1857 round 3 review (Opus, HIGH): lg_get_opted_out_users returned every no answer at the event, a preparation's
-- included, to anyone with access to the event chat. P1336 keeps preparation answers private ("none may ever be
-- public"); only the room roster is public (P1114's roster reversal, founder-confirmed 2026-08-21), where a room
-- member's answer is already readable by anyone who sees the event. So this read now returns only room members who
-- said no: the same people and the same answer the roster already shows. A room row is seeded from the preparation
-- when the person enters the room, and a later preparation change reaches it (P1336 triggers), so a person in the room
-- reads the same answer as before. A person who prepared and said no but never entered the room is no longer returned;
-- their picture in a call says "Undecided".
--
-- diffed against: 20261217152924_p1857_opted_out_users.sql (lg_get_opted_out_users): the access check is unchanged;
--   the candidates are room members only and the answer is the room member's.
-- client-safe: same name, arguments and result shape; it returns fewer rows. The client already treats a missing no as
--   "Undecided".
-- Rollback: re-run the function body from 20261217152924_p1857_opted_out_users.sql.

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
  SELECT m.profile_id AS user_id
    FROM public.event_room_members m
   WHERE m.event_id = p_event_id
     AND m.profile_id IS NOT NULL
     AND m.opted_in = false;
END;
$$;
REVOKE ALL ON FUNCTION public.lg_get_opted_out_users(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_get_opted_out_users(uuid) TO authenticated;
