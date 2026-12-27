-- P1908: a person whose Join did not get into a room falls back to the main call. That pass names the main room, as a press
-- of Return to main call does, so the host's assignment was dropped with it: no invitation, no Join. The page now says that it
-- is a fall back, and the assignment stays and is asked again.
-- A wrapper, so chat_call_issue_pass is not copied once more. The lock is the one every pass, host action and sweep takes, so
-- no assignment changes between the read and the write.
-- Not for the host: they are never invited, and join from the panel.
-- Rollback: DROP FUNCTION public.chat_call_issue_pass_missed(uuid, uuid, uuid, uuid); (call-pass of the commit before first).
-- client-safe: a new function, service_role only.

CREATE FUNCTION public.chat_call_issue_pass_missed(p_uid uuid, p_conversation uuid, p_session uuid, p_room uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_session uuid;
  v_given   uuid;
  v_out     jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('p1711:chat_call_pass', 0));
  -- p_room is the running call's own id here (its main room); for anything else nothing is found and nothing is kept.
  SELECT p.session_id, p.assigned_room INTO v_session, v_given
    FROM public._chat_breakout_open_session(p_room) s
    JOIN public.chat_breakout_people p ON p.session_id = s.id AND p.user_id = p_uid
   WHERE public._chat_call_host_of(p_room) IS DISTINCT FROM p_uid;
  v_out := public.chat_call_issue_pass(p_uid, p_conversation, p_session, p_room);
  IF v_given IS NOT NULL THEN
    UPDATE public.chat_breakout_people p SET assigned_room = v_given, prompt = true
     WHERE p.session_id = v_session AND p.user_id = p_uid AND p.current_room IS NULL;
    PERFORM public._chat_breakout_publish(p_room);
  END IF;
  RETURN v_out;
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_issue_pass_missed(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_issue_pass_missed(uuid, uuid, uuid, uuid) TO service_role;
