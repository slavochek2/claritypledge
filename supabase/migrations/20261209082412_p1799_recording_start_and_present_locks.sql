-- Migration: P1799 — review round 2: a start cannot race the call's end, presence cannot race a stop, deleted means gone
-- Spec: features/p1799_per_person_studio_recording_of_calls.md (§1, §8, §12)
-- Guaranteed by: src/tests/p1799-recording-migration.test.ts
--
-- diffed against: 20261208162235_p1799_call_recordings.sql and 20261209075822_p1799_recording_review_fixes.sql
-- (same signatures, grants and search_path). Changes:
--   1. A start that read the call as running could insert its recording after the call's end had committed: the end
--      trigger had found nothing to stop, so the recording stayed "recording" until the call row was swept. Start now
--      holds the running call row (FOR SHARE) until it commits; an end waits for it, then stops what it inserted, and a
--      start that waited for an end finds the call over ('not_in_call').
--   2. call_recording_present was the one writer still not holding the recording row: it holds it FOR SHARE now, like
--      span start, so nobody is added as present after the stop.
--   3. A deleted recording answers stop as 'not_found' (it said "already stopped"), and delete moves a recording still
--      in the 'recording' state to 'discarded'.
--
-- client-safe: no client reads these tables or calls these functions yet.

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
  SELECT r.id INTO v_id FROM public.call_recordings r WHERE r.call_id = v_call AND r.stopped_at IS NULL;
  IF v_id IS NULL THEN
    BEGIN
      INSERT INTO public.call_recordings (conversation_id, call_id, started_by)
      VALUES (p_conversation, v_call, v_uid) RETURNING id INTO v_id;
      v_new := true;
    EXCEPTION WHEN unique_violation THEN
      SELECT r.id INTO v_id FROM public.call_recordings r WHERE r.call_id = v_call AND r.stopped_at IS NULL;
    END;
  END IF;
  INSERT INTO public.call_recording_people (recording_id, user_id) VALUES (v_id, v_uid) ON CONFLICT DO NOTHING;
  RETURN jsonb_build_object('ok', true, 'recording_id', v_id, 'created', v_new);
END;
$$;
REVOKE ALL ON FUNCTION public.call_recording_start(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.call_recording_start(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.call_recording_present(p_recording uuid, p_on_phone boolean)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_uid uuid := auth.uid();
BEGIN
  IF NOT public._call_recording_running_for(p_recording, v_uid) THEN RETURN false; END IF;
  -- Held to the end of the transaction, as in span start: a stop waits for this, and after a stop this finds nothing.
  PERFORM 1 FROM public.call_recordings r WHERE r.id = p_recording AND r.stopped_at IS NULL AND r.deleted_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO public.call_recording_people (recording_id, user_id, on_phone) VALUES (p_recording, v_uid, COALESCE(p_on_phone, false))
  ON CONFLICT (recording_id, user_id) DO UPDATE SET on_phone = public.call_recording_people.on_phone AND EXCLUDED.on_phone;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.call_recording_present(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.call_recording_present(uuid, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.call_recording_stop(p_recording uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_r   public.call_recordings%ROWTYPE;
  v_any boolean;
BEGIN
  IF v_uid IS NULL
     OR NOT (public._call_recording_running_for(p_recording, v_uid)
             OR EXISTS (SELECT 1 FROM public.call_recording_people p
                          JOIN public.call_recordings r ON r.id = p.recording_id
                         WHERE p.recording_id = p_recording AND p.user_id = v_uid
                           AND public._chat_access_since(r.conversation_id, v_uid) IS NOT NULL)) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_found');
  END IF;
  SELECT * INTO v_r FROM public.call_recordings r WHERE r.id = p_recording FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'not_found'); END IF;
  IF v_r.deleted_at IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'reason', 'not_found'); END IF;
  IF v_r.stopped_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'already', true, 'discarded', v_r.combine_state = 'discarded');
  END IF;
  -- A statement of its own, after the lock: it sees every span whose start committed before the lock was granted.
  v_any := EXISTS (SELECT 1 FROM public.call_recording_spans s WHERE s.recording_id = p_recording);
  UPDATE public.call_recordings
     SET stopped_at = now(), stopped_by = v_uid, expires_at = now() + interval '90 days',
         combine_state = CASE WHEN v_any THEN 'waiting' ELSE 'discarded' END
   WHERE id = p_recording;
  RETURN jsonb_build_object('ok', true, 'already', false, 'discarded', NOT v_any);
END;
$$;
REVOKE ALL ON FUNCTION public.call_recording_stop(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.call_recording_stop(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.call_recording_delete(p_recording uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.call_recordings
     SET deleted_at = now(),
         stopped_at = COALESCE(stopped_at, now()),
         expires_at = COALESCE(expires_at, now() + interval '90 days'),
         combine_state = CASE WHEN combine_state = 'recording' THEN 'discarded' ELSE combine_state END
   WHERE id = p_recording AND started_by = auth.uid() AND deleted_at IS NULL;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.call_recording_delete(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.call_recording_delete(uuid) TO authenticated;
