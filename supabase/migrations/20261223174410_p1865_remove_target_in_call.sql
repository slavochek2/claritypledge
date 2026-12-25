-- Migration: P1865 review round 2 — Remove takes anyone who has been in this call, so a reconnect the sweep has not seen
--            yet is not refused
-- Spec: features/p1865_host_mutes_and_removes_people_in_a_call.md
-- diffed against: chat_call_host_act  20261223172845_p1865_review_fixes.sql
--
-- WHAT CHANGES
--   chat_call_host_act's Remove guard read _chat_call_people (connected now, or a pass in the last five minutes). On TEST
--   that function drops a pass issued before the person's last "gone" mark, so someone who drops and reconnects on the
--   same pass is in the call but not in that list until the next one-minute sweep: Remove answered 22023 and the host saw
--   "Couldn't remove" (review round 2, Gemini). The guard now asks whether the person was ever in THIS call: a pass for it
--   (every connection needs one) or a presence row, or already removed. A person who never joined the call is still 22023.
--   A person who left a moment ago is removed and stays out until let back in: that is what the host asked for (spec §4,
--   "already left counts as done").
-- client-safe: same signature, grant and result shape; fewer 22023 answers.
--
-- Rollback (supersedes the notes in 20261223162415, 20261223163639 and 20261223172845). Pick ONE:
--   Undo this file only: restore chat_call_host_act from 20261223172845.
--   Undo all of P1865, in this order:
--     a. Restore each function block from the file named (that block only, never the whole file):
--        chat_call_check_join 20261208152121, _chat_call_may 20261125112703, chat_call_offered 20261124060810,
--        circle_remove 20261216050100, _call_recording_my_call 20261208162235.
--     b. DROP FUNCTION public.chat_call_host_act(uuid, uuid, text, uuid), public.chat_call_host_view(uuid),
--        public.chat_call_removed_me(uuid), public._chat_call_removed(uuid, uuid), public._chat_call_host_check(uuid, uuid),
--        public._chat_call_host_of(uuid), public._circle_remove_member(uuid, uuid, uuid),
--        public._chat_call_check_access(uuid, uuid).
--     c. DROP TABLE public.chat_call_removals.
--   Nothing restored in (a) calls anything dropped in (b) or (c): they are the definitions from before P1865.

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
  -- remove: only someone who has been in this call (a pass for it, or a presence row), or is already removed.
  IF NOT (EXISTS (SELECT 1 FROM public.chat_call_passes p WHERE p.call_id = p_call AND p.user_id = p_target)
          OR EXISTS (SELECT 1 FROM public.chat_call_seen s WHERE s.call_id = p_call AND s.user_id = p_target)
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
