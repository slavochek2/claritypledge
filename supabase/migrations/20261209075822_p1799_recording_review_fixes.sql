-- Migration: P1799 — review round 1: recordings always end, stop cannot race a span start, device ids are plain tokens
-- Spec: features/p1799_per_person_studio_recording_of_calls.md (§1, §8, §10, §12; Invariants)
-- Guaranteed by: src/tests/p1799-recording-migration.test.ts
--
-- diffed against: 20261208162235_p1799_call_recordings.sql and 20261208164038_p1799_recording_device_key_and_visibility.sql
-- (same grants, same search_path; every redefined function keeps its signature). Changes:
--   1. A recording nobody stopped never expired and stayed readable (expiry needs a stop; nothing called the server stop,
--      and once the call row was swept its call_id was NULL). The call's end (ended_at set) and the call row's deletion
--      now stop its running recording in the database (two triggers on chat_calls). Expiry also takes any recording
--      still unstopped 90 days after it started, and any whose conversation is gone.
--   2. Stop could read "no span" while a first span was being written, and mark a real recording discarded. Span start
--      and join now lock the recording row (span start FOR SHARE, join FOR UPDATE, which also serialises the device
--      cap) and re-check it is running; stop and the server stop lock it FOR UPDATE before counting spans, each in its
--      own statement.
--   3. Deleting a conversation cascaded the recording rows away and orphaned the bucket objects. conversation_id is now
--      ON DELETE SET NULL and such recordings expire on the next daily run, which removes the objects first.
--   4. Device ids name bucket objects: a CHECK allows only [A-Za-z0-9_-]{8,64}. One person may have at most 3 devices
--      in a recording ('too_many_devices'), and devices that never started a span do not hold back the first combine.
--   5. Person columns follow the account (repo convention): device and presence rows go with an erased profile (spans
--      through the devices key), started_by and stopped_by become NULL. A recording whose starter is erased can no
--      longer be deleted early; it expires.
--   6. Stop checks who is asking before it locks or answers, and a person listed as present needs chat access to stop.
--      Every refusal is 'not_found'.
--   The tables were empty everywhere this runs before it (self-hosted TEST only; never on prod).
--
-- client-safe: no client reads these tables or calls these functions yet.
-- new function: _trg_p1799_stop_recording_for_call() (trigger function, server only).

-- 1. Keys and checks ------------------------------------------------------------
ALTER TABLE public.call_recordings ALTER COLUMN conversation_id DROP NOT NULL;
ALTER TABLE public.call_recordings DROP CONSTRAINT IF EXISTS call_recordings_conversation_id_fkey;
ALTER TABLE public.call_recordings
  ADD CONSTRAINT call_recordings_conversation_id_fkey FOREIGN KEY (conversation_id)
  REFERENCES public.chat_conversations(id) ON DELETE SET NULL;

ALTER TABLE public.call_recordings ALTER COLUMN started_by DROP NOT NULL;
ALTER TABLE public.call_recordings DROP CONSTRAINT IF EXISTS call_recordings_started_by_fkey;
ALTER TABLE public.call_recordings
  ADD CONSTRAINT call_recordings_started_by_fkey FOREIGN KEY (started_by) REFERENCES public.profiles(id) ON DELETE SET NULL;
ALTER TABLE public.call_recordings DROP CONSTRAINT IF EXISTS call_recordings_stopped_by_fkey;
ALTER TABLE public.call_recordings
  ADD CONSTRAINT call_recordings_stopped_by_fkey FOREIGN KEY (stopped_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE public.call_recording_devices DROP CONSTRAINT IF EXISTS call_recording_devices_user_id_fkey;
ALTER TABLE public.call_recording_devices
  ADD CONSTRAINT call_recording_devices_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;
ALTER TABLE public.call_recording_people DROP CONSTRAINT IF EXISTS call_recording_people_user_id_fkey;
ALTER TABLE public.call_recording_people
  ADD CONSTRAINT call_recording_people_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

ALTER TABLE public.call_recording_devices DROP CONSTRAINT IF EXISTS call_recording_devices_device_id_format;
ALTER TABLE public.call_recording_devices
  ADD CONSTRAINT call_recording_devices_device_id_format CHECK (device_id ~ '^[A-Za-z0-9_-]{8,64}$');

CREATE INDEX IF NOT EXISTS call_recording_devices_user ON public.call_recording_devices (user_id);
CREATE INDEX IF NOT EXISTS call_recording_people_user ON public.call_recording_people (user_id);

-- 2. Join and span start lock the recording row ------------------------------------------
CREATE OR REPLACE FUNCTION public.call_recording_join(p_recording uuid, p_device text, p_label text, p_container text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF NOT public._call_recording_running_for(p_recording, v_uid) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_running');
  END IF;
  -- Held to the end of the transaction: a stop waits for this join, and two joins of one person take turns at the cap.
  PERFORM 1 FROM public.call_recordings r WHERE r.id = p_recording AND r.stopped_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'not_running'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.call_recording_devices d
                  WHERE d.recording_id = p_recording AND d.user_id = v_uid AND d.device_id = p_device)
     AND (SELECT count(*) FROM public.call_recording_devices d
           WHERE d.recording_id = p_recording AND d.user_id = v_uid) >= 3 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'too_many_devices');
  END IF;
  INSERT INTO public.call_recording_devices (recording_id, device_id, user_id, label, container)
  VALUES (p_recording, p_device, v_uid, NULLIF(btrim(p_label), ''), p_container)
  ON CONFLICT (recording_id, user_id, device_id) DO NOTHING;
  INSERT INTO public.call_recording_people (recording_id, user_id) VALUES (p_recording, v_uid)
  ON CONFLICT (recording_id, user_id) DO UPDATE SET on_phone = false;
  RETURN jsonb_build_object('ok', true,
    'next_av_span',    COALESCE((SELECT max(s.span) + 1 FROM public.call_recording_spans s
                                  WHERE s.recording_id = p_recording AND s.user_id = v_uid AND s.device_id = p_device
                                    AND s.track = 'av'), 0),
    'next_audio_span', COALESCE((SELECT max(s.span) + 1 FROM public.call_recording_spans s
                                  WHERE s.recording_id = p_recording AND s.user_id = v_uid AND s.device_id = p_device
                                    AND s.track = 'audio'), 0));
END;
$$;
REVOKE ALL ON FUNCTION public.call_recording_join(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.call_recording_join(uuid, text, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.call_recording_span_start(p_recording uuid, p_device text, p_track text, p_span integer,
                                                            p_started_server_ms bigint)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_uid uuid := auth.uid();
BEGIN
  IF NOT public._call_recording_running_for(p_recording, v_uid) THEN RETURN false; END IF;
  -- Held to the end of the transaction: a stop that has not yet counted spans waits for this one, and one that has
  -- already stopped the recording makes this find nothing.
  PERFORM 1 FROM public.call_recordings r WHERE r.id = p_recording AND r.stopped_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.call_recording_devices d
                  WHERE d.recording_id = p_recording AND d.user_id = v_uid AND d.device_id = p_device) THEN
    RETURN false;
  END IF;
  INSERT INTO public.call_recording_spans (recording_id, user_id, device_id, track, span, started_server)
  VALUES (p_recording, v_uid, p_device, p_track, p_span, to_timestamp(p_started_server_ms / 1000.0))
  ON CONFLICT DO NOTHING;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.call_recording_span_start(uuid, text, text, integer, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.call_recording_span_start(uuid, text, text, integer, bigint) TO authenticated;

-- 3. Stop: who is asking first, then the lock, then the count ---------------------------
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

CREATE OR REPLACE FUNCTION public.call_recording_stop_for_call(p_call uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id uuid;
BEGIN
  FOR v_id IN
    SELECT r.id FROM public.call_recordings r
     WHERE r.call_id = p_call AND r.stopped_at IS NULL
       FOR UPDATE
  LOOP
    UPDATE public.call_recordings r
       SET stopped_at = now(), expires_at = now() + interval '90 days',
           combine_state = CASE WHEN EXISTS (SELECT 1 FROM public.call_recording_spans s WHERE s.recording_id = r.id)
                                THEN 'waiting' ELSE 'discarded' END
     WHERE r.id = v_id AND r.stopped_at IS NULL;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.call_recording_stop_for_call(uuid) FROM PUBLIC, anon, authenticated;

-- 4. The call's end stops its recording -----------------------------------------------
CREATE OR REPLACE FUNCTION public._trg_p1799_stop_recording_for_call()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.call_recording_stop_for_call(OLD.id);
    RETURN OLD;
  END IF;
  PERFORM public.call_recording_stop_for_call(NEW.id);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._trg_p1799_stop_recording_for_call() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_p1799_stop_recording_on_call_end ON public.chat_calls;
CREATE TRIGGER trg_p1799_stop_recording_on_call_end
  AFTER UPDATE OF ended_at ON public.chat_calls
  FOR EACH ROW
  WHEN (OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL)
  EXECUTE FUNCTION public._trg_p1799_stop_recording_for_call();

-- Before the row goes, while the recording still names it (call_id is set NULL after the delete).
DROP TRIGGER IF EXISTS trg_p1799_stop_recording_on_call_delete ON public.chat_calls;
CREATE TRIGGER trg_p1799_stop_recording_on_call_delete
  BEFORE DELETE ON public.chat_calls
  FOR EACH ROW
  EXECUTE FUNCTION public._trg_p1799_stop_recording_for_call();

-- 5. Server-only selections ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.call_recordings_due_combine(p_now timestamptz)
RETURNS TABLE (recording_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT r.id FROM public.call_recordings r
   WHERE r.stopped_at IS NOT NULL AND r.deleted_at IS NULL
     AND r.expires_at > p_now
     AND r.combine_state IN ('waiting', 'done', 'failed')
     AND EXISTS (SELECT 1 FROM public.call_recording_devices d WHERE d.recording_id = r.id)
     AND (
       -- first run: every device that started a span has finished, or 24 h have passed since the stop
       (r.combined_at IS NULL AND (
          NOT EXISTS (SELECT 1 FROM public.call_recording_devices d
                       WHERE d.recording_id = r.id AND d.finished_at IS NULL
                         AND EXISTS (SELECT 1 FROM public.call_recording_spans s
                                      WHERE s.recording_id = d.recording_id AND s.user_id = d.user_id
                                        AND s.device_id = d.device_id))
          OR r.stopped_at <= p_now - interval '24 hours'))
       -- a late device finished after the last run; late finishes within the hour share one re-run
       OR (r.combined_at IS NOT NULL AND r.combined_at <= p_now - interval '1 hour'
           AND EXISTS (SELECT 1 FROM public.call_recording_devices d
                        WHERE d.recording_id = r.id AND d.finished_at > COALESCE(r.combined_upto, r.combined_at)))
     );
$$;
REVOKE ALL ON FUNCTION public.call_recordings_due_combine(timestamptz) FROM PUBLIC, anon, authenticated;

-- Past expiry at p_now (deleted ones included), never stopped 90 days after it started, or its conversation deleted:
-- the daily job deletes their objects, then their rows.
CREATE OR REPLACE FUNCTION public.call_recordings_expired(p_now timestamptz)
RETURNS TABLE (recording_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT r.id FROM public.call_recordings r
   WHERE (r.expires_at IS NOT NULL AND r.expires_at <= p_now)
      OR (r.combine_state = 'discarded' AND r.stopped_at <= p_now - interval '1 day')
      OR (r.deleted_at IS NOT NULL)
      OR (r.stopped_at IS NULL AND r.started_at <= p_now - interval '90 days')
      OR (r.conversation_id IS NULL);
$$;
REVOKE ALL ON FUNCTION public.call_recordings_expired(timestamptz) FROM PUBLIC, anon, authenticated;
