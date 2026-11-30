-- P1711 review round 5m (coverage review: Codex 1, Gemini 5). Redefines chat_call_respond, copied from its latest
-- definition (20261125223839_p1711_call_round5k.sql), with one change:
--   The person called hanging up a call that is still ringing ends it, as a decline (or as missed once its ring time is
--   over), where it was refused before. The person called sends a hang-up on a ringing call only for an Accept of theirs
--   that was dropped while out: its deadline, Decline, an Accept of another call, a lost reply, or a sign-out. When that
--   hang-up reached the server before the Accept did, it was refused, and the Accept then answered the call: on a
--   sign-out, the caller was left in a call the other person had already left (the sign-out sends the hang-up while its
--   login still exists and reads no reply). Now whichever comes first, the call ends for both: the hang-up declines it
--   and the Accept is answered "ended", or the Accept answers it and the hang-up ends it.
--   The caller's hang-up on a ringing call is still refused (the caller takes a ring back with cancel).

-- diffed against: 20261125223839_p1711_call_round5k.sql
-- client-safe: the REVOKE is on the function this file re-creates, followed by the same grant it had before; no
-- signature or return type changes. A request refused before now succeeds with the ended state every client handles.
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
    ELSIF p_action = 'hang_up' AND v_callee THEN
      -- Review round 5m (coverage review, Codex 1, Gemini 5): a dropped Accept's hang-up that came before the Accept
      -- itself ends the ringing, so the Accept cannot answer the call after its person has gone.
      PERFORM public._chat_call_end(c.id, CASE WHEN now() >= c.ring_until THEN 'missed' ELSE 'declined' END);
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
    -- Review round 5j (Gemini F5, Opus F1): the caller too, once they have a pass (their hang-up, and their cancel, which
    -- here means hang up): a device they left for a takeover cannot end the call on the device now in it. With no pass,
    -- the caller is not limited, so a page closed before its join still ends the call for both.
    -- Review round 5k (Opus 4): newest means written last (the id, assigned under the pass lock), not the earliest
    -- transaction start.
    IF p_action = 'hang_up' OR (p_action = 'cancel' AND NOT v_callee) THEN
      SELECT pa.session_id INTO v_answer FROM public.chat_call_passes pa
       WHERE pa.call_id = c.id AND pa.user_id = v_uid AND pa.session_id IS NOT NULL
       ORDER BY pa.id DESC LIMIT 1;
      IF v_answer IS NULL AND v_callee THEN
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
