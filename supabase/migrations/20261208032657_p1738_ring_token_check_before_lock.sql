-- client-safe: chat_call_push_ring was already service_role only (20261208022100); no client ever calls it, so re-revoking anon/authenticated changes nothing they can reach
-- diffed against: 20261208022100_p1738_ring_push.sql (both functions; applied on TEST, not edited)
-- P1738 Part B, review round 1: chat_call_ring_token_act checks the ring token before it takes P1711's site-wide
-- pass lock. Anyone may call this function (a lock-screen Decline has no session), so a flood of made-up tokens must
-- not hold that lock and slow every call on the site. Behaviour for a real token is unchanged.
-- Review round 3: chat_call_push_ring also re-checks that the person called may be called before it returns any
-- caller name or photo.

CREATE OR REPLACE FUNCTION public.chat_call_ring_token_act(p_call uuid, p_token text, p_action text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  c record;
  t record;
BEGIN
  IF p_call IS NULL OR p_action IS NULL OR p_action NOT IN ('ringing', 'decline')
     OR p_token IS NULL OR p_token !~ '^[A-Za-z0-9_-]{43}$' THEN
    RAISE EXCEPTION 'calls: not allowed' USING ERRCODE = 'CC020';
  END IF;
  -- Review round 1 (Opus): the token is checked BEFORE the site-wide pass lock, without locking anything, so requests
  -- with made-up calls or tokens never queue behind (or hold up) real calls. It is checked again under the lock below.
  IF NOT EXISTS (SELECT 1 FROM public.chat_call_ring_tokens k
                 WHERE k.call_id = p_call AND k.token_hash = sha256(convert_to(p_token, 'UTF8'))) THEN
    RAISE EXCEPTION 'calls: not allowed' USING ERRCODE = 'CC020';
  END IF;
  -- The same order as chat_call_respond: the pass lock, then the call row, so an Accept and a Decline are serialised.
  PERFORM pg_advisory_xact_lock(hashtextextended('p1711:chat_call_pass', 0));
  SELECT x.* INTO c FROM public.chat_calls x WHERE x.id = p_call FOR UPDATE;
  SELECT k.* INTO t FROM public.chat_call_ring_tokens k WHERE k.call_id = p_call FOR UPDATE;
  IF c.id IS NULL OR t.call_id IS NULL OR t.token_hash <> sha256(convert_to(p_token, 'UTF8')) THEN
    RAISE EXCEPTION 'calls: not allowed' USING ERRCODE = 'CC020';
  END IF;
  -- The token dies when the ring ends: answered, ended, or past its deadline changes nothing.
  IF c.ended_at IS NOT NULL OR c.answered_at IS NOT NULL OR now() >= c.ring_until THEN
    RETURN jsonb_build_object('status', 'over');
  END IF;
  IF p_action = 'ringing' THEN
    IF NOT t.ringing_used AND public._chat_call_may(t.user_id, c.conversation_id) THEN
      UPDATE public.chat_calls x SET rang_at = now() WHERE x.id = c.id AND x.rang_at IS NULL;
    END IF;
    UPDATE public.chat_call_ring_tokens k SET ringing_used = true WHERE k.call_id = c.id;
    RETURN jsonb_build_object('status', 'ringing');
  END IF;
  IF t.decline_used THEN
    RETURN jsonb_build_object('status', 'used');
  END IF;
  UPDATE public.chat_call_ring_tokens k SET decline_used = true WHERE k.call_id = c.id;
  PERFORM public._chat_call_end(c.id, 'declined');
  RETURN jsonb_build_object('status', 'declined');
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_ring_token_act(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.chat_call_ring_token_act(uuid, text, text) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.chat_call_push_ring(p_call uuid, p_token_hash bytea)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  c        record;
  cv       record;
  v_callee uuid;
  v_name   text;
  v_photo  text;
BEGIN
  IF p_token_hash IS NULL OR length(p_token_hash) <> 32 THEN
    RAISE EXCEPTION 'push: bad token hash' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('p1711:chat_call_pass', 0));
  SELECT x.* INTO c FROM public.chat_calls x WHERE x.id = p_call FOR UPDATE;
  IF c.id IS NULL OR c.ring_until IS NULL OR c.ended_at IS NOT NULL OR c.answered_at IS NOT NULL OR now() >= c.ring_until THEN
    RETURN NULL;
  END IF;
  SELECT y.kind, y.dm_user_a, y.dm_user_b INTO cv FROM public.chat_conversations y WHERE y.id = c.conversation_id;
  IF cv.kind IS DISTINCT FROM 'dm' THEN
    RETURN NULL;
  END IF;
  v_callee := CASE WHEN cv.dm_user_a = c.started_by THEN cv.dm_user_b ELSE cv.dm_user_a END;
  IF v_callee IS NULL OR v_callee = c.started_by THEN
    RETURN NULL;
  END IF;
  -- Review round 3 (GLM): the person called must still be allowed to be called here (P1711's own check, again at push
  -- time), so no caller name or photo reaches a lock screen it should not.
  IF NOT public._chat_call_may(v_callee, c.conversation_id) THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.chat_call_ring_tokens (call_id, user_id, token_hash)
  VALUES (c.id, v_callee, p_token_hash)
  ON CONFLICT (call_id) DO NOTHING;
  IF NOT FOUND THEN
    RETURN NULL; -- a second ring post for the same call (pg_net retry): the first one already rang
  END IF;
  SELECT p.name, p.avatar_url INTO v_name, v_photo FROM public.profiles p WHERE p.id = c.started_by;
  RETURN jsonb_build_object(
    'call_id', c.id,
    'conversation_id', c.conversation_id,
    'callee', v_callee,
    'caller_name', v_name,
    'caller_photo', v_photo,
    'video', c.video,
    'ring_until', c.ring_until,
    'server_now', now(),
    'tokens', to_jsonb(public._chat_call_push_tokens(v_callee)));
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_push_ring(uuid, bytea) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_push_ring(uuid, bytea) TO service_role;
