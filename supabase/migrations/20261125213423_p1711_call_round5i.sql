-- P1711 review round 5i (Codex 1, Opus F1). Redefines chat_call_refund_pass, copied from its latest definition
-- (20261125112703_p1711_call_ringing.sql), with one change:
--   A refunded pass of a direct call no longer names the login session that may hang up. Since round 5h the person
--   called hangs up from the session of their newest pass (chat_call_respond); a pass refunded because the call service
--   could not be reached was never used, so a device whose join failed there must not take that right from the device
--   still in the call. The pass row stays (it still counts toward the five-minute pass limit, as before); only its
--   session is cleared, so the rule falls back to the newest pass that was used, then to the session that answered.
--   A group call's refund is unchanged.

-- diffed against: 20261125112703_p1711_call_ringing.sql
-- client-safe: service_role only, same signature, same grants; no client calls it.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.chat_call_refund_pass(p_pass bigint, p_uid uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_call uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('p1711:chat_call_pass', 0));
  SELECT p.call_id INTO v_call FROM public.chat_call_passes p
   WHERE p.id = p_pass AND p.user_id = p_uid AND p.issued_at > now() - interval '5 minutes';
  IF v_call IS NULL THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM public.chat_calls c JOIN public.chat_conversations cv ON cv.id = c.conversation_id
              WHERE c.id = v_call AND cv.kind = 'dm') THEN
    -- Round 5i: the refunded pass gives up its hold on hanging up (chat_call_respond reads the newest pass's session).
    UPDATE public.chat_call_passes p SET session_id = NULL WHERE p.id = p_pass;
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.chat_call_passes p WHERE p.call_id = v_call AND p.id <> p_pass)
     AND NOT EXISTS (SELECT 1 FROM public.chat_call_seen s WHERE s.call_id = v_call)
     AND EXISTS (SELECT 1 FROM public.chat_calls c WHERE c.id = v_call AND c.ended_at IS NULL) THEN
    PERFORM public._chat_call_end(v_call, 'empty');
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_refund_pass(bigint, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_refund_pass(bigint, uuid) TO service_role;

DO $$
BEGIN
  IF has_function_privilege('anon', 'public.chat_call_refund_pass(bigint, uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.chat_call_refund_pass(bigint, uuid)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.chat_call_refund_pass(bigint, uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'P1711 round 5i: chat_call_refund_pass grants are not as written';
  END IF;
END;
$$;
