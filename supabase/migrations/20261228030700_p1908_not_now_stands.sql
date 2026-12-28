-- P1908: "Not now" stands until the host gives another room. Since people may choose a room, a person who said Not now to one
-- room can be refused at another (the host turned choosing off that moment). The fall back to the main call turned the first
-- invitation on again. It is now asked again only if it was open, or if the person was already let into a room and is out of
-- it again.
-- diffed against: 20261227061500 (the only definition).
-- Rollback: re-create the function from the file named above.
-- client-safe: same signature and answer; service_role only.

CREATE OR REPLACE FUNCTION public.chat_call_issue_pass_missed(p_uid uuid, p_conversation uuid, p_session uuid, p_room uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_session uuid;
  v_given   uuid;
  v_ask     boolean;
  v_out     jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('p1711:chat_call_pass', 0));
  -- p_room is the running call's own id here (its main room); for anything else nothing is found and nothing is kept.
  SELECT p.session_id, p.assigned_room, p.prompt OR p.current_room IS NOT NULL INTO v_session, v_given, v_ask
    FROM public._chat_breakout_open_session(p_room) s
    JOIN public.chat_breakout_people p ON p.session_id = s.id AND p.user_id = p_uid
   WHERE public._chat_call_host_of(p_room) IS DISTINCT FROM p_uid;
  v_out := public.chat_call_issue_pass(p_uid, p_conversation, p_session, p_room);
  IF v_given IS NOT NULL THEN
    UPDATE public.chat_breakout_people p SET assigned_room = v_given, prompt = v_ask
     WHERE p.session_id = v_session AND p.user_id = p_uid AND p.current_room IS NULL;
    PERFORM public._chat_breakout_publish(p_room);
  END IF;
  RETURN v_out;
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_issue_pass_missed(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_issue_pass_missed(uuid, uuid, uuid, uuid) TO service_role;
