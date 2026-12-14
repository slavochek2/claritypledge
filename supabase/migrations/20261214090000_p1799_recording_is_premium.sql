-- Migration: P1799 — starting a video recording needs the host's Premium plan
-- Spec: features/p1799_per_person_studio_recording_of_calls.md (founder test 2026-12-14, item 3)
-- diffed against: 20261209093802_p1799_recording_finish_combine_expiry.sql (call_recording_start)
--
-- WHAT CHANGES
--   A new recording is refused while the call's host is on a limited plan (P1822 _plan_limited: plans enforced, not
--   Premium, not exempt): 'plan_host' to the host, 'plan_other' to anyone else. A recording already running goes on and
--   can be joined. Nothing else changes.
-- client-safe: same signature and grants; an older client shows its "couldn't start" line for the new reasons.

CREATE OR REPLACE FUNCTION public.call_recording_start(p_conversation uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid  uuid := auth.uid();
  v_call uuid;
  v_id   uuid;
  v_new  boolean := false;
  v_host uuid;
BEGIN
  v_call := public._call_recording_my_call(p_conversation, v_uid);
  IF v_call IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_in_call');
  END IF;
  -- Held to the end of the transaction: the call's end waits for this start, so its trigger stops what we insert.
  PERFORM 1 FROM public.chat_calls c
   WHERE c.id = v_call AND c.ended_at IS NULL
     FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'not_in_call'); END IF;
  -- The running recording we join, held until we commit: a stop waits for us, and one that won finds it stopped here.
  SELECT r.id INTO v_id FROM public.call_recordings r WHERE r.call_id = v_call AND r.stopped_at IS NULL FOR SHARE;
  IF v_id IS NULL THEN
    -- P1822 plans: video recording is part of Premium, by the host's plan. Joining a running recording is not a new one.
    v_host := public._plan_call_host(v_call);
    IF public._plan_limited(v_host) THEN
      RETURN jsonb_build_object('ok', false, 'reason', CASE WHEN v_host = v_uid THEN 'plan_host' ELSE 'plan_other' END);
    END IF;
    BEGIN
      INSERT INTO public.call_recordings (conversation_id, call_id, started_by)
      VALUES (p_conversation, v_call, v_uid) RETURNING id INTO v_id;
      v_new := true;
    EXCEPTION WHEN unique_violation THEN
      SELECT r.id INTO v_id FROM public.call_recordings r WHERE r.call_id = v_call AND r.stopped_at IS NULL FOR SHARE;
      IF v_id IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'not_running');
      END IF;
    END;
  END IF;
  INSERT INTO public.call_recording_people (recording_id, user_id) VALUES (v_id, v_uid) ON CONFLICT DO NOTHING;
  RETURN jsonb_build_object('ok', true, 'recording_id', v_id, 'created', v_new);
END;
$$;
REVOKE ALL ON FUNCTION public.call_recording_start(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.call_recording_start(uuid) TO authenticated;
