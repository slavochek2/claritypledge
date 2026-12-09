-- P1748 /finish round 10 (Gemini, verified): an email invite that falls back to asking (the invitee left before, has a
-- block with a member, or the inviter left) called _circle_request without the 8-member cap, so at 8 members it
-- recorded a wait and answered 'ask'; the invitee then saw "Please wait" for a meeting that is full and the host's
-- Let in could only fail. circle_ask already refused a new wait at 8. The cap now lives in _circle_request, after an
-- existing request is returned (the same exception circle_ask makes).
--
-- diffed against: 20261209131409_p1748_waiter_cap_barred.sql (_circle_request), changed only where marked
-- "P1748 review round 10".
-- client-safe: same signature; 'full' was already a return value.
-- Rollback: re-apply _circle_request from 20261209131409_p1748_waiter_cap_barred.sql.

CREATE OR REPLACE FUNCTION public._circle_request(p_conversation uuid, p_uid uuid)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_status text;
  v_host   uuid := public._circle_host(p_conversation);
BEGIN
  SELECT r.status INTO v_status FROM public.chat_circle_requests r
   WHERE r.conversation_id = p_conversation AND r.profile_id = p_uid;
  IF v_status IS NOT NULL THEN
    RETURN v_status;
  END IF;
  -- P1748 review round 10: a new wait is never recorded for a full meeting (circle_ask already checks; the invite
  -- path's fall-back to asking did not).
  IF public._circle_count(p_conversation) >= public._circle_cap() THEN
    RETURN 'full';
  END IF;
  -- P1748 review: count only waiters the host can see; people with a block either way with the host never show.
  IF (SELECT count(*) FROM public.chat_circle_requests r
       WHERE r.conversation_id = p_conversation AND r.status = 'waiting'
         AND NOT public._chat_blocked_either(v_host, r.profile_id)
         AND NOT public._circle_barred(r.profile_id)) >= 20 THEN -- P1748 review round 9: a waiter the host cannot see holds no place
    RETURN 'full';
  END IF;
  INSERT INTO public.chat_circle_requests (conversation_id, profile_id, status)
  VALUES (p_conversation, p_uid, 'waiting')
  ON CONFLICT (conversation_id, profile_id) DO NOTHING;
  RETURN 'waiting';
END;
$$;

REVOKE ALL ON FUNCTION public._circle_request(uuid, uuid) FROM PUBLIC, anon, authenticated;
