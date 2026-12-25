-- Migration: P1865 review fixes (round 1) — the host is never removed from their own call; Remove only targets someone
--            in the call
-- Spec: features/p1865_host_mutes_and_removes_people_in_a_call.md
-- diffed against: chat_call_check_join, chat_call_host_act, chat_call_host_view, chat_call_removed_me
--                     20261223162415_p1865_host_call_controls.sql
--                 _call_recording_my_call  20261223163639_p1865_removed_out_of_recording.sql
--
-- WHAT CHANGES
--   1. _chat_call_removed(call, person): one answer to "is this person out of this call by the host": a removal row AND
--      not the call's host now. When the host leaves the meeting, the host role passes on (_circle_host); if it passes to
--      someone the old host had removed, that removal no longer holds, so the new host can join their own call, sees the
--      others still removed, and can let them back in (review round 1: Codex, migration review). check_join,
--      removed_me, the recording gate and the host's list all read it, so they cannot disagree.
--   2. chat_call_host_act: Remove takes only someone in the call (_chat_call_people: connected, or a pass in the last five
--      minutes, so a person still joining counts) or already removed; anyone else is 22023. Before, any id was accepted,
--      which wrote a removal and ended that member's listening rounds in the chat (review round 1: Codex, Gemini, Opus).
-- client-safe: same signatures, grants and result shapes. A Remove of someone not in the call answered ok before and now
--   answers 22023, which call-pass maps to 400 and the browser shows as "Couldn't remove {name}. Please try again.";
--   the browser only offers Remove on people in the call.
--
-- Rollback (supersedes the notes in 20261223162415 and 20261223163639, which said to re-apply whole files: one of them
--   also defines functions replaced since, so re-applying it would regress those). In this order:
--   a. Restore only these function blocks, each from its file: chat_call_check_join, chat_call_host_act,
--      chat_call_host_view, chat_call_removed_me from 20261223162415 (to undo this file), or to undo all of P1865:
--      chat_call_check_join from 20261208152121, _chat_call_may from 20261125112703, chat_call_offered from
--      20261124060810, circle_remove from 20261216050100, _call_recording_my_call from 20261208162235.
--   b. DROP FUNCTION public._chat_call_removed(uuid, uuid), public.chat_call_host_act(uuid, uuid, text, uuid),
--      public.chat_call_host_view(uuid), public.chat_call_removed_me(uuid), public._chat_call_host_check(uuid, uuid),
--      public._chat_call_host_of(uuid), public._circle_remove_member(uuid, uuid, uuid),
--      public._chat_call_check_access(uuid, uuid).
--   c. DROP TABLE public.chat_call_removals.

-- ============================================================================
-- 1. Removed from this call, and not its host now
-- ============================================================================
CREATE OR REPLACE FUNCTION public._chat_call_removed(p_call uuid, p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p_uid IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.chat_call_removals r WHERE r.call_id = p_call AND r.user_id = p_uid)
     AND public._chat_call_host_of(p_call) IS DISTINCT FROM p_uid;
$$;
REVOKE ALL ON FUNCTION public._chat_call_removed(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.chat_call_check_join(p_uid uuid, p_conversation uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public._chat_call_check_access(p_uid, p_conversation);
  -- P1865 D4: removed by the host from the chat's running call, until let back in. The next call has its own id.
  IF EXISTS (SELECT 1 FROM public.chat_calls c
              WHERE c.conversation_id = p_conversation AND c.ended_at IS NULL
                AND public._chat_call_removed(c.id, p_uid)) THEN
    RAISE EXCEPTION 'calls: removed by the host' USING ERRCODE = '42501', HINT = 'p1865_removed';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_check_join(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_check_join(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.chat_call_removed_me(p_call uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public._chat_call_removed(p_call, (SELECT auth.uid()));
$$;
REVOKE ALL ON FUNCTION public.chat_call_removed_me(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.chat_call_removed_me(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public._call_recording_my_call(p_conversation uuid, p_uid uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT c.id FROM public.chat_calls c
   WHERE c.conversation_id = p_conversation AND c.ended_at IS NULL
     AND p_uid IS NOT NULL
     AND public._chat_access_since(p_conversation, p_uid) IS NOT NULL
     AND p_uid IN (SELECT pp.user_id FROM public._chat_call_people(c.id) pp)
     -- P1865: removed by the host from this call
     AND NOT public._chat_call_removed(c.id, p_uid)
   LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public._call_recording_my_call(uuid, uuid) FROM PUBLIC, anon, authenticated;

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
       WHERE r.call_id = p_call AND r.user_id <> v_uid), '[]'::jsonb));  -- the host's own old removal no longer holds
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_host_view(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.chat_call_host_view(uuid) TO authenticated, service_role;

-- ============================================================================
-- 2. Remove takes only someone in the call (or already removed)
-- ============================================================================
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
  -- remove: only someone in this call (connected, or a pass in the last five minutes: still joining), or already removed.
  IF NOT (p_target IN (SELECT pp.user_id FROM public._chat_call_people(p_call) pp)
          OR EXISTS (SELECT 1 FROM public.chat_call_removals r WHERE r.call_id = p_call AND r.user_id = p_target)) THEN
    RAISE EXCEPTION 'calls: not in this call' USING ERRCODE = '22023';
  END IF;
  -- D5: for a guest the call is the meeting, so the meeting's own removal (they may ask again by the link).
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
