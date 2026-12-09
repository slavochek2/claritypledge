-- client-safe: one server-side check gets stricter; no client signature changes.
-- P1762: a demo account may call only the other demo account, and nobody else may call a demo account.
-- diffed against: 20261116100000_p1688_call_switch.sql (chat_call_check_join, otherwise unchanged).
-- Every call path (ring, join, the call pass) goes through chat_call_check_join, so the rule lives here once.
CREATE OR REPLACE FUNCTION public.chat_call_check_join(p_uid uuid, p_conversation uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_conv public.chat_conversations;
  v_me_demo boolean;
  v_other uuid;
BEGIN
  v_conv := public._chat_assert_can_post(p_conversation, p_uid);
  IF NOT COALESCE(v_conv.calls_enabled, false) THEN
    RAISE EXCEPTION 'chat: calls are not available' USING ERRCODE = '55000';
  END IF;
  v_me_demo := EXISTS (SELECT 1 FROM public.demo_accounts d WHERE d.user_id = p_uid);
  IF v_conv.kind = 'dm' THEN
    v_other := CASE WHEN v_conv.dm_user_a = p_uid THEN v_conv.dm_user_b ELSE v_conv.dm_user_a END;
    IF v_me_demo <> EXISTS (SELECT 1 FROM public.demo_accounts d WHERE d.user_id = v_other) THEN
      RAISE EXCEPTION 'chat: calls are not available' USING ERRCODE = '55000';
    END IF;
  ELSIF v_me_demo THEN
    RAISE EXCEPTION 'chat: calls are not available' USING ERRCODE = '55000';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_check_join(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_check_join(uuid, uuid) TO service_role;
