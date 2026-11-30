-- P1711 review round 5h (Opus F1). Redefines chat_call_respond, copied from its latest definition
-- (20261125201329_p1711_call_round5g.sql), with one change:
--   On an answered call, the person called hangs up from the login session of their NEWEST pass for that call (the
--   device now in it), falling back to chat_call_watch.answered_session while they have no pass yet. Round 5g named
--   answered_session alone, which no takeover (D8) and no new sign-in updates: the device that took the call over was
--   refused its own End call, and the device it took over could still end it. A device whose Accept lost to another
--   device still has no pass (chat_call_issue_pass refuses it), so it still cannot end the call there.
--   The caller, and a call with neither a pass nor answered_session, are unchanged.

-- diffed against: 20261125201329_p1711_call_round5g.sql
-- client-safe: the REVOKE is on the function this file re-creates, followed by the same grant it had before; no
-- signature or return type changes. The rule only moves from the answering session to the newest pass's session.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.chat_call_respond(p_call uuid, p_action text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid    uuid := (SELECT auth.uid());
  v_sess   uuid;
  l        record;
  c        record;
  cv       record;
  v_callee boolean;
  v_answer uuid;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('ringing', 'accept', 'decline', 'cancel', 'expire', 'hang_up') THEN
    RAISE EXCEPTION 'calls: unknown action' USING ERRCODE = '22023';
  END IF;
  v_sess := public._chat_call_my_session();
  SELECT * INTO l FROM public._chat_call_limits();

  -- M3: who may act is decided without the account-wide lock, so a person in no call never waits on it or holds it up.
  -- A call's chat and its two people never change, so the check stays true once the lock is taken.
  SELECT x.id, x.conversation_id INTO c FROM public.chat_calls x WHERE x.id = p_call;
  SELECT y.id, y.kind, y.dm_user_a, y.dm_user_b INTO cv FROM public.chat_conversations y WHERE y.id = c.conversation_id;
  -- Not found, a group or event call, or not one of its two people: one refusal, so nothing is learned.
  -- Review round 3 (Opus 9): NULL-safe membership (see chat_call_ring).
  IF c.id IS NULL OR cv.id IS NULL OR cv.kind <> 'dm'
     OR NOT (COALESCE(v_uid = cv.dm_user_a, false) OR COALESCE(v_uid = cv.dm_user_b, false)) THEN
    RAISE EXCEPTION 'calls: not allowed' USING ERRCODE = 'CC020';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('p1711:chat_call_pass', 0));
  SELECT x.* INTO c FROM public.chat_calls x WHERE x.id = p_call FOR UPDATE;
  IF c.id IS NULL OR c.conversation_id IS DISTINCT FROM cv.id THEN
    RAISE EXCEPTION 'calls: not allowed' USING ERRCODE = 'CC020';
  END IF;
  IF c.ended_at IS NOT NULL THEN
    RETURN public._chat_call_state(c.id) || jsonb_build_object('status', 'ended');
  END IF;
  v_callee := c.started_by IS DISTINCT FROM v_uid;

  IF c.answered_at IS NULL THEN
    IF p_action = 'ringing' AND v_callee AND public._chat_call_may(v_uid, c.conversation_id) THEN
      UPDATE public.chat_calls x SET rang_at = now() WHERE x.id = c.id AND x.rang_at IS NULL;
    ELSIF p_action = 'accept' AND v_callee AND public._chat_call_may(v_uid, c.conversation_id) THEN
      IF now() >= c.ring_until THEN
        PERFORM public._chat_call_end(c.id, 'missed');
      ELSE
        UPDATE public.chat_calls x SET answered_at = now(), ends_at = now() + make_interval(mins => l.call_minutes)
         WHERE x.id = c.id;
        UPDATE public.chat_call_watch w SET answered_session = v_sess WHERE w.call_id = c.id;
      END IF;
    ELSIF p_action = 'decline' AND v_callee THEN
      PERFORM public._chat_call_end(c.id, 'declined');
    ELSIF p_action = 'cancel' AND NOT v_callee THEN
      PERFORM public._chat_call_end(c.id, 'cancelled');
    ELSIF p_action = 'expire' THEN
      IF now() >= c.ring_until THEN
        PERFORM public._chat_call_end(c.id, 'missed');
      END IF;
      -- Before the deadline (a fast client clock), nothing changes and the state says so.
    ELSE
      RAISE EXCEPTION 'calls: not allowed' USING ERRCODE = 'CC020';
    END IF;
  ELSE
    -- Review round 5g (Codex 1): the person called ends an answered call only from the session that holds it, so a
    -- device whose Accept lost (the other device answered first) cannot end the call on the device that won.
    -- Review round 5h (Opus F1): the session that holds it is the one of their newest pass for this call (a takeover, D8,
    -- or a new sign-in moves it); before their first pass, the session that answered.
    IF p_action = 'hang_up' AND v_callee THEN
      SELECT pa.session_id INTO v_answer FROM public.chat_call_passes pa
       WHERE pa.call_id = c.id AND pa.user_id = v_uid AND pa.session_id IS NOT NULL
       ORDER BY pa.issued_at DESC, pa.id DESC LIMIT 1;
      IF v_answer IS NULL THEN
        SELECT w.answered_session INTO v_answer FROM public.chat_call_watch w WHERE w.call_id = c.id;
      END IF;
      IF v_answer IS NOT NULL AND v_answer IS DISTINCT FROM v_sess THEN
        RAISE EXCEPTION 'calls: not allowed' USING ERRCODE = 'CC020';
      END IF;
    END IF;
    -- L2: the caller's cancel that crossed the answer (a closed page sends it and reads no reply) means hang up.
    IF p_action = 'hang_up' OR (p_action = 'cancel' AND NOT v_callee) THEN
      PERFORM public._chat_call_end(c.id, 'hung_up');
    ELSIF p_action IN ('ringing', 'expire') THEN
      NULL; -- a late report on an answered call changes nothing
    ELSE
      RAISE EXCEPTION 'calls: not allowed' USING ERRCODE = 'CC020';
    END IF;
  END IF;

  RETURN public._chat_call_state(c.id) || jsonb_build_object(
    'status', CASE WHEN (SELECT x.ended_at FROM public.chat_calls x WHERE x.id = c.id) IS NOT NULL THEN 'ended'
                   WHEN (SELECT x.answered_at FROM public.chat_calls x WHERE x.id = c.id) IS NOT NULL THEN 'answered'
                   ELSE 'ringing' END);
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_respond(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_respond(uuid, text) TO authenticated;
