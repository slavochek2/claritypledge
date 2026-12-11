-- Migration: P1799 — device rows keyed by person; the visibility check reads the caller itself
-- Spec: features/p1799_per_person_studio_recording_of_calls.md (Invariants: stored segments belong to one user;
--   recordings are private)
-- Guaranteed by: src/tests/p1799-recording-migration.test.ts
--
-- diffed against: 20261208162235_p1799_call_recordings.sql (same functions, same grants, same search_path). Changes:
--   1. Device squatting (security review): a device id is readable by everyone present in a recording, so someone could
--      join a NEW recording first with another person's device id and that person's device would be refused
--      ('device_taken'). Device rows and spans are now keyed by (recording, person, device): ids cannot collide across
--      accounts, and call_recording_join no longer has a "taken" refusal. Object names carry the person too
--      (src/lib/recording/segment-store.ts segmentObjectName).
--   2. Presence oracle (security review): _call_recording_visible(recording, uid) was executable by any signed-in caller
--      with any uid, so anyone could test whether another person was present. It is replaced by
--      _call_recording_visible(recording), which reads auth.uid() itself; the policies use the new one.
--   Both tables were empty everywhere this ran before (self-hosted TEST only; never on prod), so the key change moves no rows.
--
-- client-safe: no client reads these tables or calls these functions yet.

-- 1. Keys --------------------------------------------------------------------
ALTER TABLE public.call_recording_spans DROP CONSTRAINT IF EXISTS call_recording_spans_recording_id_device_id_fkey;
-- On a re-run the key added below already exists and depends on the devices key: drop it first (review round 1).
ALTER TABLE public.call_recording_spans DROP CONSTRAINT IF EXISTS call_recording_spans_device_fkey;
ALTER TABLE public.call_recording_spans DROP CONSTRAINT IF EXISTS call_recording_spans_pkey;
ALTER TABLE public.call_recording_devices DROP CONSTRAINT IF EXISTS call_recording_devices_pkey;

ALTER TABLE public.call_recording_devices ADD PRIMARY KEY (recording_id, user_id, device_id);
ALTER TABLE public.call_recording_spans ADD COLUMN IF NOT EXISTS user_id uuid NOT NULL;
ALTER TABLE public.call_recording_spans ADD PRIMARY KEY (recording_id, user_id, device_id, track, span);
ALTER TABLE public.call_recording_spans
  ADD CONSTRAINT call_recording_spans_device_fkey FOREIGN KEY (recording_id, user_id, device_id)
  REFERENCES public.call_recording_devices(recording_id, user_id, device_id) ON DELETE CASCADE;

-- 2. Visibility reads the caller -----------------------------------------------
CREATE OR REPLACE FUNCTION public._call_recording_visible(p_recording uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.call_recordings r
      JOIN public.call_recording_people p ON p.recording_id = r.id AND p.user_id = auth.uid()
     WHERE r.id = p_recording
       AND r.deleted_at IS NULL
       AND (r.expires_at IS NULL OR r.expires_at > now())
       AND r.combine_state <> 'discarded'
  );
$$;
REVOKE ALL ON FUNCTION public._call_recording_visible(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._call_recording_visible(uuid) TO authenticated;

DROP POLICY IF EXISTS call_recordings_select ON public.call_recordings;
CREATE POLICY call_recordings_select ON public.call_recordings FOR SELECT TO authenticated
  USING (public._call_recording_visible(id));
DROP POLICY IF EXISTS call_recording_devices_select ON public.call_recording_devices;
CREATE POLICY call_recording_devices_select ON public.call_recording_devices FOR SELECT TO authenticated
  USING (public._call_recording_visible(recording_id));
DROP POLICY IF EXISTS call_recording_spans_select ON public.call_recording_spans;
CREATE POLICY call_recording_spans_select ON public.call_recording_spans FOR SELECT TO authenticated
  USING (public._call_recording_visible(recording_id));
DROP POLICY IF EXISTS call_recording_people_select ON public.call_recording_people;
CREATE POLICY call_recording_people_select ON public.call_recording_people FOR SELECT TO authenticated
  USING (public._call_recording_visible(recording_id));

DROP FUNCTION IF EXISTS public._call_recording_visible(uuid, uuid);

-- 3. Join and span start, keyed by person --------------------------------------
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
