-- Migration: P1865 — a host can mute people and remove someone from the call
-- Spec: features/p1865_host_mutes_and_removes_people_in_a_call.md
-- diffed against: chat_call_check_join   20261208152121_p1762_demo_ring_only_each_other.sql
--                 _chat_call_may         20261125112703_p1711_call_ringing.sql
--                 chat_call_offered      20261124060810_p1711_room_calls_round4.sql
--                 circle_remove          20261216050100_p1809_sign_up_keeps_the_meeting.sql
--
-- WHAT CHANGES
--   1. chat_call_removals: who is out of which call by the host (D4). Browsers neither read nor write it.
--   2. _chat_call_host_of / _chat_call_host_check: the host of a RUNNING call (D3): a meeting made by people (circle) has
--      _circle_host, an online event meeting has the event's host, every other call none. The person asking must be that
--      host, not restricted, and still able to use the chat.
--   3. chat_call_host_act (service role only, called by call-pass with the person from their sign-in): authorises mute
--      and mute all, writes a removal or takes it back. A guest (P1809) is taken out of the meeting by the same steps as
--      circle_remove (D5), so circle_remove now calls _circle_remove_member instead of holding its own copy.
--   4. chat_call_check_join, the one access rule that chat_call_issue_pass and chat_call_sweep_call both call, also
--      refuses a person removed from the chat's RUNNING call: 42501 with HINT 'p1865_removed', which call-pass answers as
--      'removed' and the sweep (which removes on any 42501) as a removal. The pass and sweep functions are not re-created:
--      an unshipped branch (P1892) re-defines both on TEST, and one copy of the rule is what they already call.
--      The old rule is kept as _chat_call_check_access, and chat_call_offered and _chat_call_may call it, so a removed
--      member still sees Join (pressing it is refused with the reason) and call alerts are unchanged.
--   5. chat_call_host_view (the host's People list) and chat_call_removed_me (the removed person's screen): reads for
--      browsers, each answering only about the caller.
-- client-safe: every re-created function keeps its signature, grants and results. The removal refusal is a 42501, which
--   an older call-pass answers as 'refused' (no hint read). An old browser never calls the new functions.
-- Rollback: re-apply the four files above, then DROP FUNCTION chat_call_host_act, chat_call_host_view,
--   chat_call_removed_me, _chat_call_host_check, _chat_call_host_of, _circle_remove_member, _chat_call_check_access;
--   DROP TABLE chat_call_removals.

-- ============================================================================
-- 1. Who is removed from which call
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.chat_call_removals (
  call_id    uuid NOT NULL REFERENCES public.chat_calls(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL,
  removed_by uuid,
  removed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (call_id, user_id)
);
COMMENT ON TABLE public.chat_call_removals IS
  'P1865 D4: a person the host removed from this call only. Let back in deletes the row. Never read or written by browsers.';
ALTER TABLE public.chat_call_removals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.chat_call_removals FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.chat_call_removals TO service_role;

-- ============================================================================
-- 2. The host of a running call
-- ============================================================================
-- D3: a meeting made by people (circle) has the member the server already treats as host; an online event meeting has
-- the event's host; a one-on-one chat, an organisation group (kind 'group') or an ended call has none.
CREATE OR REPLACE FUNCTION public._chat_call_host_of(p_call uuid)
RETURNS uuid
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
           WHEN cv.kind = 'circle' THEN public._circle_host(cv.id)
           WHEN cv.kind = 'event' THEN (SELECT e.host_id FROM public.events e
                                         WHERE e.id = cv.event_id AND e.meeting_mode = 'online_cp')
         END
    FROM public.chat_calls c
    JOIN public.chat_conversations cv ON cv.id = c.conversation_id
   WHERE c.id = p_call AND c.ended_at IS NULL;
$$;
REVOKE ALL ON FUNCTION public._chat_call_host_of(uuid) FROM PUBLIC, anon, authenticated;

-- True only when p_uid is that host right now, is not a restricted account or a guest, and may still use the chat.
CREATE OR REPLACE FUNCTION public._chat_call_host_check(p_call uuid, p_uid uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_conv uuid;
BEGIN
  IF p_uid IS NULL OR p_call IS NULL THEN
    RETURN false;
  END IF;
  IF public._chat_call_host_of(p_call) IS DISTINCT FROM p_uid
     OR public._circle_barred(p_uid) OR public._is_held_account(p_uid) THEN
    RETURN false;
  END IF;
  SELECT c.conversation_id INTO v_conv FROM public.chat_calls c WHERE c.id = p_call;
  BEGIN
    PERFORM public._chat_call_check_access(p_uid, v_conv);
  EXCEPTION WHEN SQLSTATE '42501' OR SQLSTATE '55000' THEN
    RETURN false;
  END;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_call_host_check(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 3. A meeting's removal, one copy (circle_remove and the call's guest removal)
-- ============================================================================
-- The steps of circle_remove after its host check, unchanged. The caller holds the chat's row lock and has checked the host.
CREATE OR REPLACE FUNCTION public._circle_remove_member(p_conversation uuid, p_by uuid, p_profile uuid)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF p_profile IS NULL OR p_profile = p_by THEN
    RETURN 'self';
  END IF;
  IF NOT public._circle_is_member(p_conversation, p_profile) THEN
    RETURN 'not_member';
  END IF;
  PERFORM public._lg_end_user_rounds_in_conv(p_conversation, p_profile, 'left');
  UPDATE public.chat_listening_optins
     SET opted_in = false, updated_at = now()
   WHERE conversation_id = p_conversation AND user_id = p_profile AND opted_in;
  UPDATE public.chat_circle_members m SET left_at = now(), removed_at = now() -- P1809 D13
   WHERE m.conversation_id = p_conversation AND m.profile_id = p_profile;
  PERFORM public._circle_event(p_conversation, p_by, 'removed', p_profile, NULL);
  RETURN 'ok';
END;
$$;
REVOKE ALL ON FUNCTION public._circle_remove_member(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.circle_remove(p_conversation uuid, p_profile uuid)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  PERFORM 1 FROM public.chat_conversations c WHERE c.id = p_conversation AND c.kind = 'circle' FOR UPDATE;
  IF v_uid IS NULL OR public._circle_host(p_conversation) IS DISTINCT FROM v_uid OR public._circle_barred(v_uid) THEN
    RAISE EXCEPTION 'chat: only the host can do this' USING ERRCODE = '42501';
  END IF;
  RETURN public._circle_remove_member(p_conversation, v_uid, p_profile); -- P1865: one copy of the steps
END;
$$;
REVOKE ALL ON FUNCTION public.circle_remove(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.circle_remove(uuid, uuid) TO authenticated;

-- ============================================================================
-- 4. The host's actions (call-pass only)
-- ============================================================================
-- p_uid comes from the caller's verified sign-in in call-pass, never from the request body. Refusals:
--   42501  not the host of this running call (any reason, one answer: D1)
--   22023  a malformed action or target (the host themself, no target)
-- Answers:
--   mute / mute_all  {"ok": true}                        the database only authorises; call-pass mutes on the engine
--   remove           {"ok": true, "guest": false}         a removal row; the person's open listening rounds end
--                    {"ok": true, "guest": true}          a guest: taken out of the meeting (D5), no removal row
--   let_in           {"ok": true}                         the removal row is gone (already gone counts as done)
CREATE OR REPLACE FUNCTION public.chat_call_host_act(p_uid uuid, p_call uuid, p_action text, p_target uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_conv uuid;
  v_kind text;
  v_res  text;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('mute', 'mute_all', 'remove', 'let_in') THEN
    RAISE EXCEPTION 'calls: bad action' USING ERRCODE = '22023';
  END IF;
  SELECT c.conversation_id, cv.kind INTO v_conv, v_kind
    FROM public.chat_calls c JOIN public.chat_conversations cv ON cv.id = c.conversation_id
   WHERE c.id = p_call AND c.ended_at IS NULL;
  IF v_conv IS NULL THEN
    RAISE EXCEPTION 'calls: not the host' USING ERRCODE = '42501';
  END IF;
  -- The chat's row first, as circle_remove and circle_let_in take it, so a host hand-over cannot pass mid-action.
  PERFORM 1 FROM public.chat_conversations cv WHERE cv.id = v_conv FOR UPDATE;
  IF NOT public._chat_call_host_check(p_call, p_uid) THEN
    RAISE EXCEPTION 'calls: not the host' USING ERRCODE = '42501';
  END IF;
  IF p_action = 'mute_all' THEN
    RETURN jsonb_build_object('ok', true);
  END IF;
  IF p_target IS NULL OR p_target = p_uid THEN
    RAISE EXCEPTION 'calls: bad target' USING ERRCODE = '22023';
  END IF;
  IF p_action = 'mute' THEN
    RETURN jsonb_build_object('ok', true);
  END IF;
  IF p_action = 'let_in' THEN
    DELETE FROM public.chat_call_removals r WHERE r.call_id = p_call AND r.user_id = p_target;
    RETURN jsonb_build_object('ok', true);
  END IF;
  -- remove. D5: for a guest the call is the meeting, so the meeting's own removal (they may ask again by the link).
  IF v_kind = 'circle' AND public._is_held_account(p_target) THEN
    v_res := public._circle_remove_member(v_conv, p_uid, p_target);
    RETURN jsonb_build_object('ok', true, 'guest', true, 'result', v_res);
  END IF;
  -- D4: this call only. Written before call-pass disconnects them; never touches event_rsvps, event_removals or the
  -- chat's membership. Leaving a call does not end a listening round, so the removal does (as circle_remove does).
  INSERT INTO public.chat_call_removals (call_id, user_id, removed_by) VALUES (p_call, p_target, p_uid)
  ON CONFLICT (call_id, user_id) DO NOTHING;
  PERFORM public._lg_end_user_rounds_in_conv(v_conv, p_target, 'left');
  RETURN jsonb_build_object('ok', true, 'guest', false);
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_host_act(uuid, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_host_act(uuid, uuid, text, uuid) TO service_role;

-- ============================================================================
-- 5. Reads for browsers
-- ============================================================================
-- The host's People list: whether the caller hosts this running call and, if so, who is removed from it. Anybody else
-- gets {"is_host": false, "removed": []}, whatever the call.
CREATE OR REPLACE FUNCTION public.chat_call_host_view(p_call uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF NOT public._chat_call_host_check(p_call, v_uid) THEN
    RETURN jsonb_build_object('is_host', false, 'removed', '[]'::jsonb);
  END IF;
  RETURN jsonb_build_object(
    'is_host', true,
    'removed', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', r.user_id, 'name', COALESCE(p.name, '')) ORDER BY r.removed_at, r.user_id)
        FROM public.chat_call_removals r LEFT JOIN public.profiles p ON p.id = r.user_id
       WHERE r.call_id = p_call), '[]'::jsonb));
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_host_view(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.chat_call_host_view(uuid) TO authenticated, service_role;

-- The removed person's own screen: did the host remove ME from this call (and not let me back in)? Only about the caller.
CREATE OR REPLACE FUNCTION public.chat_call_removed_me(p_call uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT (SELECT auth.uid()) IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.chat_call_removals r WHERE r.call_id = p_call AND r.user_id = (SELECT auth.uid()));
$$;
REVOKE ALL ON FUNCTION public.chat_call_removed_me(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.chat_call_removed_me(uuid) TO authenticated, service_role;

-- ============================================================================
-- 6. Entry and the one-minute check refuse a removed person
-- ============================================================================
-- The access rule as it was (chat_call_check_join's body, unchanged), under its own name.
CREATE OR REPLACE FUNCTION public._chat_call_check_access(p_uid uuid, p_conversation uuid)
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
REVOKE ALL ON FUNCTION public._chat_call_check_access(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.chat_call_check_join(p_uid uuid, p_conversation uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public._chat_call_check_access(p_uid, p_conversation);
  -- P1865 D4: removed by the host from the chat's running call, until let back in. The next call has its own id.
  IF EXISTS (SELECT 1 FROM public.chat_call_removals r
               JOIN public.chat_calls c ON c.id = r.call_id
              WHERE c.conversation_id = p_conversation AND c.ended_at IS NULL AND r.user_id = p_uid) THEN
    RAISE EXCEPTION 'calls: removed by the host' USING ERRCODE = '42501', HINT = 'p1865_removed';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_check_join(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_check_join(uuid, uuid) TO service_role;

-- P1865: the access rule without the removal check (a removed member still sees Join; alerts unchanged).
CREATE OR REPLACE FUNCTION public._chat_call_may(p_uid uuid, p_conversation uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_uid IS NULL OR p_conversation IS NULL THEN
    RETURN false;
  END IF;
  BEGIN
    PERFORM public._chat_call_check_access(p_uid, p_conversation);
  EXCEPTION WHEN SQLSTATE '42501' OR SQLSTATE '55000' THEN
    RETURN false;
  END;
  IF (SELECT s.founder_only FROM public.chat_call_settings s WHERE s.id)
     AND NOT EXISTS (SELECT 1 FROM public.chat_call_allow a WHERE a.user_id = p_uid) THEN
    RETURN false;
  END IF;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_call_may(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- P1865: the access rule without the removal check (a removed member still sees Join; alerts unchanged).
CREATE OR REPLACE FUNCTION public.chat_call_offered(p_conversation uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
BEGIN
  IF v_uid IS NULL OR p_conversation IS NULL THEN
    RETURN false;
  END IF;
  BEGIN
    -- Access, blocks and the chat's switch: the one rule, called. Its refusals (42501, 55000) mean no call control;
    -- any other error is a fault and reaches the caller.
    PERFORM public._chat_call_check_access(v_uid, p_conversation);
  EXCEPTION WHEN SQLSTATE '42501' OR SQLSTATE '55000' THEN
    RETURN false;
  END;
  IF (SELECT s.founder_only FROM public.chat_call_settings s WHERE s.id)
     AND NOT EXISTS (SELECT 1 FROM public.chat_call_allow a WHERE a.user_id = v_uid) THEN
    RETURN false;
  END IF;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_offered(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_offered(uuid) TO authenticated;

