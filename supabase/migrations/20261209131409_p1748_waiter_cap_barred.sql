-- P1748 /finish round 9 (Gemini, verified): 20261209114918 hid restricted (or agent) waiters from the host and made
-- Let in refuse them, but the 20-waiter cap in _circle_request still counted them, so restricted waiters the host
-- cannot see or clear could keep a meeting "full" for everyone else. The cap now counts only waiters the host sees.
--
-- diffed against: 20261209070940_p1748_meeting_review_fixes.sql (_circle_request), changed only where marked
-- "P1748 review round 9".
-- client-safe: same signature and return values.
-- Rollback: re-apply _circle_request from 20261209070940_p1748_meeting_review_fixes.sql.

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
