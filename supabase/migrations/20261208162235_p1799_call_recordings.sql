-- Migration: P1799 — studio recording of calls, recorded in each person's own browser (Part 1: the server's data model)
-- Spec: features/p1799_per_person_studio_recording_of_calls.md (Solution §1, §8, §9, §10, §12; Invariants)
-- Guaranteed by: src/tests/p1799-recording-migration.test.ts (static shape), and the integration canary that follows with
--   the edge functions.
--
-- What this adds:
--   1. Tables: a recording per start, a device row per device that recorded (with its spans), a row per person present
--      while it recorded (phones included). No direct writes from clients: every write is a function below.
--   2. RLS: people read the recordings they were present for, until deleted or expired.
--   3. Functions: the server's clock (§9), start / join / present / span start / stop / delete (§1, §8), the call's read
--      (§1's 15 s fallback), and the server-only selections the combine trigger and the daily expiry job use (§10, §12).
--      The expiry selection takes the current time as an argument so tests run it as of a later date (§12).
--
-- The existing transcribe-room tables are not touched: a recording without transcription has its own rows (§8).
-- The minute check and the daily job (pg_cron -> SQL gate -> pg_net -> edge function) come with those edge functions.
--
-- client-safe: new tables and functions only; nothing existing changes.
-- new function: every function below is new (none existed before this migration); the existing call and transcription
--   functions it calls (_chat_call_people, _chat_access_since) are read, not redefined.

-- ============================================================================
-- 1. Tables
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.call_recordings (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.chat_conversations(id) ON DELETE CASCADE,
  -- Ended calls are purged after a while; the recording outlives its call row (expiry is its own, §12).
  call_id         uuid REFERENCES public.chat_calls(id) ON DELETE SET NULL,
  started_by      uuid NOT NULL,
  started_at      timestamptz NOT NULL DEFAULT now(),
  stopped_at      timestamptz,
  stopped_by      uuid,
  -- Stop time plus 90 days (§12), set at stop, so it never depends on the call's end being recorded.
  expires_at      timestamptz,
  deleted_at      timestamptz,
  combine_state   text NOT NULL DEFAULT 'recording'
                  CHECK (combine_state IN ('recording', 'waiting', 'running', 'done', 'failed', 'discarded')),
  -- When the combine job last started, and the newest device finish it has seen (a later finish means a re-run, §10).
  combined_at     timestamptz,
  combined_upto   timestamptz,
  CHECK ((stopped_at IS NULL) = (expires_at IS NULL))
);
-- At most one running recording per call (a new start after a stop makes a new recording, founder 2026-12-08).
CREATE UNIQUE INDEX IF NOT EXISTS call_recordings_one_running ON public.call_recordings (call_id)
  WHERE stopped_at IS NULL AND call_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS call_recordings_conversation ON public.call_recordings (conversation_id, started_at);
CREATE INDEX IF NOT EXISTS call_recordings_expires ON public.call_recordings (expires_at) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.call_recording_devices (
  recording_id uuid NOT NULL REFERENCES public.call_recordings(id) ON DELETE CASCADE,
  -- One id per browser profile (§1): a reload rejoins the same row as a new span.
  device_id    text NOT NULL CHECK (length(device_id) BETWEEN 8 AND 64),
  user_id      uuid NOT NULL,
  -- "laptop" and the like, when one person records from two devices (§10).
  label        text CHECK (label IS NULL OR length(label) <= 40),
  container    text NOT NULL CHECK (container IN ('webm', 'mp4')),
  joined_at    timestamptz NOT NULL DEFAULT now(),
  -- The device's one finish report (§8): segment counts per span, and when every reported segment was found.
  reported     jsonb,
  reported_at  timestamptz,
  finished_at  timestamptz,
  PRIMARY KEY (recording_id, device_id)
);
CREATE INDEX IF NOT EXISTS call_recording_devices_user ON public.call_recording_devices (user_id);

CREATE TABLE IF NOT EXISTS public.call_recording_spans (
  recording_id    uuid NOT NULL,
  device_id       text NOT NULL,
  track           text NOT NULL CHECK (track IN ('av', 'audio')),
  span            integer NOT NULL CHECK (span >= 0 AND span < 10000),
  -- Server time of the span's start as the device measured it (§9); the combine job refines it from segment arrivals.
  started_server  timestamptz NOT NULL,
  segments        integer CHECK (segments IS NULL OR segments >= 0),
  PRIMARY KEY (recording_id, device_id, track, span),
  FOREIGN KEY (recording_id, device_id) REFERENCES public.call_recording_devices(recording_id, device_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public.call_recording_people (
  recording_id  uuid NOT NULL REFERENCES public.call_recordings(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  -- A phone or tablet: present, told, never recorded (Part 1).
  on_phone      boolean NOT NULL DEFAULT false,
  PRIMARY KEY (recording_id, user_id)
);
CREATE INDEX IF NOT EXISTS call_recording_people_user ON public.call_recording_people (user_id);

ALTER TABLE public.call_recordings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.call_recording_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.call_recording_spans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.call_recording_people ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.call_recordings, public.call_recording_devices, public.call_recording_spans, public.call_recording_people
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.call_recordings, public.call_recording_devices, public.call_recording_spans, public.call_recording_people
  TO authenticated;

-- ============================================================================
-- 2. Who may read (present while it recorded, not deleted, not expired)
-- ============================================================================
CREATE OR REPLACE FUNCTION public._call_recording_visible(p_recording uuid, p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.call_recordings r
      JOIN public.call_recording_people p ON p.recording_id = r.id AND p.user_id = p_uid
     WHERE r.id = p_recording
       AND r.deleted_at IS NULL
       AND (r.expires_at IS NULL OR r.expires_at > now())
       AND r.combine_state <> 'discarded'
  );
$$;
REVOKE ALL ON FUNCTION public._call_recording_visible(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._call_recording_visible(uuid, uuid) TO authenticated;

DROP POLICY IF EXISTS call_recordings_select ON public.call_recordings;
CREATE POLICY call_recordings_select ON public.call_recordings FOR SELECT TO authenticated
  USING (public._call_recording_visible(id, (SELECT auth.uid())));
DROP POLICY IF EXISTS call_recording_devices_select ON public.call_recording_devices;
CREATE POLICY call_recording_devices_select ON public.call_recording_devices FOR SELECT TO authenticated
  USING (public._call_recording_visible(recording_id, (SELECT auth.uid())));
DROP POLICY IF EXISTS call_recording_spans_select ON public.call_recording_spans;
CREATE POLICY call_recording_spans_select ON public.call_recording_spans FOR SELECT TO authenticated
  USING (public._call_recording_visible(recording_id, (SELECT auth.uid())));
DROP POLICY IF EXISTS call_recording_people_select ON public.call_recording_people;
CREATE POLICY call_recording_people_select ON public.call_recording_people FOR SELECT TO authenticated
  USING (public._call_recording_visible(recording_id, (SELECT auth.uid())));

-- ============================================================================
-- 3. The server's clock (§9)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.recording_server_now()
RETURNS bigint
LANGUAGE sql
VOLATILE
SET search_path = ''
AS $$ SELECT (extract(epoch FROM clock_timestamp()) * 1000)::bigint; $$;
REVOKE ALL ON FUNCTION public.recording_server_now() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.recording_server_now() TO authenticated;

-- ============================================================================
-- 4. Starting, joining, stopping (§1, §8)
-- ============================================================================
-- The running call of a chat the caller is in right now (seen by the sweep or holding a fresh pass), or NULL.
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
   LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public._call_recording_my_call(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Starts a recording for the chat's running call, or returns the one already running (two people pressing Record at once
-- share one). Only someone in the call may start it.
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

-- A running recording the caller may take part in: its call is still running and the caller is in it.
CREATE OR REPLACE FUNCTION public._call_recording_running_for(p_recording uuid, p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.call_recordings r
     WHERE r.id = p_recording AND r.stopped_at IS NULL AND r.deleted_at IS NULL AND r.call_id IS NOT NULL
       AND public._call_recording_my_call(r.conversation_id, p_uid) = r.call_id
  );
$$;
REVOKE ALL ON FUNCTION public._call_recording_running_for(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Marks the caller present in a running recording. A phone calls this with p_on_phone (present, never recorded).
CREATE OR REPLACE FUNCTION public.call_recording_present(p_recording uuid, p_on_phone boolean)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_uid uuid := auth.uid();
BEGIN
  IF NOT public._call_recording_running_for(p_recording, v_uid) THEN RETURN false; END IF;
  INSERT INTO public.call_recording_people (recording_id, user_id, on_phone) VALUES (p_recording, v_uid, COALESCE(p_on_phone, false))
  ON CONFLICT (recording_id, user_id) DO UPDATE SET on_phone = public.call_recording_people.on_phone AND EXCLUDED.on_phone;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.call_recording_present(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.call_recording_present(uuid, boolean) TO authenticated;

-- Joins a running recording as a recording device (§1): the same device id rejoins the same row. A device row belongs to
-- the person who first joined with it; another account on the same browser profile is refused.
CREATE OR REPLACE FUNCTION public.call_recording_join(p_recording uuid, p_device text, p_label text, p_container text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_owner uuid;
BEGIN
  IF NOT public._call_recording_running_for(p_recording, v_uid) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_running');
  END IF;
  SELECT d.user_id INTO v_owner FROM public.call_recording_devices d WHERE d.recording_id = p_recording AND d.device_id = p_device;
  IF v_owner IS NOT NULL AND v_owner <> v_uid THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'device_taken');
  END IF;
  INSERT INTO public.call_recording_devices (recording_id, device_id, user_id, label, container)
  VALUES (p_recording, p_device, v_uid, NULLIF(btrim(p_label), ''), p_container)
  ON CONFLICT (recording_id, device_id) DO NOTHING;
  INSERT INTO public.call_recording_people (recording_id, user_id) VALUES (p_recording, v_uid)
  ON CONFLICT (recording_id, user_id) DO UPDATE SET on_phone = false;
  RETURN jsonb_build_object('ok', true,
    'next_av_span',    COALESCE((SELECT max(s.span) + 1 FROM public.call_recording_spans s
                                  WHERE s.recording_id = p_recording AND s.device_id = p_device AND s.track = 'av'), 0),
    'next_audio_span', COALESCE((SELECT max(s.span) + 1 FROM public.call_recording_spans s
                                  WHERE s.recording_id = p_recording AND s.device_id = p_device AND s.track = 'audio'), 0));
END;
$$;
REVOKE ALL ON FUNCTION public.call_recording_join(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.call_recording_join(uuid, text, text, text) TO authenticated;

-- A span began on the caller's own device (§8): the combine job and the empty-recording rule read these.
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
  IF NOT EXISTS (SELECT 1 FROM public.call_recording_devices d
                  WHERE d.recording_id = p_recording AND d.device_id = p_device AND d.user_id = v_uid) THEN
    RETURN false;
  END IF;
  INSERT INTO public.call_recording_spans (recording_id, device_id, track, span, started_server)
  VALUES (p_recording, p_device, p_track, p_span, to_timestamp(p_started_server_ms / 1000.0))
  ON CONFLICT DO NOTHING;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.call_recording_span_start(uuid, text, text, integer, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.call_recording_span_start(uuid, text, text, integer, bigint) TO authenticated;

-- Stops a recording for everyone (§1, founder: anyone in the call). Anyone present in the call or listed as present may
-- stop it. A recording in which no device began a span (Stop during the countdown) is discarded and never listed.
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
  SELECT * INTO v_r FROM public.call_recordings r WHERE r.id = p_recording FOR UPDATE;
  IF NOT FOUND OR v_uid IS NULL THEN RETURN jsonb_build_object('ok', false, 'reason', 'not_found'); END IF;
  IF v_r.stopped_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'already', true, 'discarded', v_r.combine_state = 'discarded');
  END IF;
  IF NOT (public._call_recording_running_for(p_recording, v_uid)
          OR EXISTS (SELECT 1 FROM public.call_recording_people p WHERE p.recording_id = p_recording AND p.user_id = v_uid)) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_present');
  END IF;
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

-- The server stops a call's running recording when the call ends (any end). Service role only: the call sweep calls it.
CREATE OR REPLACE FUNCTION public.call_recording_stop_for_call(p_call uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE public.call_recordings r
     SET stopped_at = now(), expires_at = now() + interval '90 days',
         combine_state = CASE WHEN EXISTS (SELECT 1 FROM public.call_recording_spans s WHERE s.recording_id = r.id)
                              THEN 'waiting' ELSE 'discarded' END
   WHERE r.call_id = p_call AND r.stopped_at IS NULL;
$$;
REVOKE ALL ON FUNCTION public.call_recording_stop_for_call(uuid) FROM PUBLIC, anon, authenticated;

-- Delete is allowed to the starter only (founder 2026-12-08). The rows stay (marked) until the expiry job removes the
-- objects and the rows; from now on nothing is listed or signed, and leftover segments are refused (§8).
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
         expires_at = COALESCE(expires_at, now() + interval '90 days')
   WHERE id = p_recording AND started_by = auth.uid() AND deleted_at IS NULL;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.call_recording_delete(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.call_recording_delete(uuid) TO authenticated;

-- The call's read (the 15 s fallback behind the data-channel notice, §1): the running recording of this chat's running
-- call, who started it, and when. Nothing for a chat the caller cannot read.
CREATE OR REPLACE FUNCTION public.get_call_recording_live(p_conversation uuid)
RETURNS TABLE (recording_id uuid, started_by uuid, starter_name text, started_at timestamptz, i_record boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT r.id, r.started_by, p.name, r.started_at,
         EXISTS (SELECT 1 FROM public.call_recording_devices d WHERE d.recording_id = r.id AND d.user_id = auth.uid())
    FROM public.call_recordings r
    JOIN public.chat_calls c ON c.id = r.call_id AND c.ended_at IS NULL
    LEFT JOIN public.profiles p ON p.id = r.started_by
   WHERE r.conversation_id = p_conversation
     AND r.stopped_at IS NULL AND r.deleted_at IS NULL
     AND auth.uid() IS NOT NULL
     AND public._chat_access_since(p_conversation, auth.uid()) IS NOT NULL
   LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.get_call_recording_live(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_call_recording_live(uuid) TO authenticated;

-- ============================================================================
-- 5. Server-only selections (combine trigger §10, expiry §12)
-- ============================================================================
-- Recordings due a combine run at p_now: stopped, not deleted, not discarded, and either every recording device has
-- finished or 24 h have passed since the stop; again when a device finished after the last run, at most once an hour.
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
       -- first run
       (r.combined_at IS NULL AND (
          NOT EXISTS (SELECT 1 FROM public.call_recording_devices d WHERE d.recording_id = r.id AND d.finished_at IS NULL)
          OR r.stopped_at <= p_now - interval '24 hours'))
       -- a late device finished after the last run; late finishes within the hour share one re-run
       OR (r.combined_at IS NOT NULL AND r.combined_at <= p_now - interval '1 hour'
           AND EXISTS (SELECT 1 FROM public.call_recording_devices d
                        WHERE d.recording_id = r.id AND d.finished_at > COALESCE(r.combined_upto, r.combined_at)))
     );
$$;
REVOKE ALL ON FUNCTION public.call_recordings_due_combine(timestamptz) FROM PUBLIC, anon, authenticated;

-- Recordings past expiry at p_now (deleted ones included): the daily job deletes their objects, then their rows.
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
      OR (r.deleted_at IS NOT NULL);
$$;
REVOKE ALL ON FUNCTION public.call_recordings_expired(timestamptz) FROM PUBLIC, anon, authenticated;

-- Removes a recording's rows once its objects are gone (service role, after the bucket delete succeeded).
CREATE OR REPLACE FUNCTION public.call_recording_purge(p_recording uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.call_recordings WHERE id = p_recording;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.call_recording_purge(uuid) FROM PUBLIC, anon, authenticated;
