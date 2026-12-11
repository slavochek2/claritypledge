-- P1799 review round 3 (/finish round 1 of the whole branch): tightening found by the reviewers. Applied to TEST; it
-- reaches prod with the rest of P1799, after the founder's OK.
-- diffed against: 20261209093802_p1799_recording_finish_combine_expiry.sql (call_recording_report_finish,
--   call_recording_devices_to_verify, call_recordings_due_combine, call_recording_combine_claim; each keeps its signature,
--   its REVOKE and its GRANT, and changes only what items 3 to 5 below say)
-- client-safe: no shipped client reads these tables or calls these functions yet (P1799 has not reached prod). The only
--   client this narrows is this branch's own: it never selects combine_run, and its finish report stays inside the bounds.
--
-- 1. combine_run is the combine job's credential for call_recording_combine_done; the table-level SELECT let every present
--    person read it while a run was going. Columns are now granted one by one, without combine_run.
-- 2. call_id keeps the call's id after the ended call row is swept (35 days): the call line finds its recordings by that
--    id, and the recording is kept 90 days. The stop-on-delete trigger (20261209075822) still stops a running recording.
-- 3. call_recording_report_finish: a span holds at most 400 segments (a 60-minute call is 360 of 10 s) and a device at most
--    1000 per track, so the minute check never builds an unbounded list; numbers out of range answer 'invalid'; a span
--    first reported after the stop is refused; a span start is held inside the recording (a span with no start takes
--    the recording's own start, never the report's time).
-- 4. A device whose objects never all arrive is checked again for 24 hours after its report, not until expiry.
-- 5. Re-runs of a finished combine for late devices: at most 3 per recording.

-- 1 ---------------------------------------------------------------------------------------------------------------------
REVOKE SELECT ON public.call_recordings FROM authenticated;
GRANT SELECT (id, conversation_id, call_id, started_by, started_at, stopped_at, stopped_by, expires_at, deleted_at,
              combine_state, combined_at, combined_upto, combine_attempts, outputs, combined_first_frame_at, purged_at)
  ON public.call_recordings TO authenticated;

-- 2 ---------------------------------------------------------------------------------------------------------------------
ALTER TABLE public.call_recordings DROP CONSTRAINT IF EXISTS call_recordings_call_id_fkey;
CREATE INDEX IF NOT EXISTS call_recordings_call ON public.call_recordings (call_id);

-- 5 (column) ------------------------------------------------------------------------------------------------------------
ALTER TABLE public.call_recordings ADD COLUMN IF NOT EXISTS combine_reruns integer NOT NULL DEFAULT 0;

-- 3 ---------------------------------------------------------------------------------------------------------------------
-- p_spans: [{"track": "av"|"audio", "span": 0.., "segments": 0..400, "started_server_ms": epoch ms or null}, ...], one entry
-- per span the device recorded. A span whose start never reached the server (offline at the time) is added here.
CREATE OR REPLACE FUNCTION public.call_recording_report_finish(p_recording uuid, p_device text, p_spans jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_r   public.call_recordings%ROWTYPE;
  v_e   jsonb;
  v_track text;
  v_span integer;
  v_segs integer;
  v_ms   bigint;
  v_at   timestamptz;
  v_lo   timestamptz;
  v_hi   timestamptz;
BEGIN
  IF v_uid IS NULL OR jsonb_typeof(p_spans) IS DISTINCT FROM 'array' OR jsonb_array_length(p_spans) > 2000 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'invalid');
  END IF;
  -- The recording row first, as the stop does, so a delete or purge cannot interleave.
  SELECT * INTO v_r FROM public.call_recordings r
   WHERE r.id = p_recording AND r.deleted_at IS NULL AND r.purged_at IS NULL
     AND (r.expires_at IS NULL OR r.expires_at > now()) AND r.combine_state <> 'discarded'
     FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'gone'); END IF;
  PERFORM 1 FROM public.call_recording_devices d
   WHERE d.recording_id = p_recording AND d.user_id = v_uid AND d.device_id = p_device
     FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'no_device'); END IF;

  -- A span starts inside the recording: from its start (less a minute of clock slack) to its stop (plus a minute).
  v_lo := v_r.started_at - interval '1 minute';
  v_hi := COALESCE(v_r.stopped_at, now()) + interval '1 minute';
  FOR v_e IN SELECT value FROM jsonb_array_elements(p_spans) LOOP
    IF jsonb_typeof(v_e) IS DISTINCT FROM 'object'
       OR (v_e->>'track') IS NULL OR (v_e->>'track') NOT IN ('av', 'audio')
       OR jsonb_typeof(v_e->'span') IS DISTINCT FROM 'number' OR jsonb_typeof(v_e->'segments') IS DISTINCT FROM 'number'
       OR (v_e->'started_server_ms' IS NOT NULL AND jsonb_typeof(v_e->'started_server_ms') NOT IN ('number', 'null'))
       OR (v_e->>'span')::numeric NOT BETWEEN 0 AND 9999 OR (v_e->>'segments')::numeric NOT BETWEEN 0 AND 400
       OR (v_e->>'span')::numeric <> trunc((v_e->>'span')::numeric)
       OR (v_e->>'segments')::numeric <> trunc((v_e->>'segments')::numeric) THEN
      RAISE EXCEPTION 'invalid span entry' USING ERRCODE = '22023';
    END IF;
    v_track := v_e->>'track';
    v_span  := (v_e->>'span')::numeric::integer;
    v_segs  := (v_e->>'segments')::numeric::integer;
    v_ms    := CASE WHEN jsonb_typeof(v_e->'started_server_ms') = 'number'
                         AND (v_e->>'started_server_ms')::numeric BETWEEN 0 AND 4000000000000
                    THEN (v_e->>'started_server_ms')::numeric::bigint END;
    v_at    := LEAST(GREATEST(COALESCE(to_timestamp(v_ms / 1000.0), v_r.started_at), v_lo), v_hi);
    -- A span first heard of after the stop, and saying it began after it, was never part of the recording. (One with no
    -- start time is an offline span of the recording itself: placed at the recording's start, the job fits it from its
    -- arrivals.)
    IF v_r.stopped_at IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM public.call_recording_spans s
          WHERE s.recording_id = p_recording AND s.user_id = v_uid AND s.device_id = p_device
            AND s.track = v_track AND s.span = v_span)
       AND v_ms IS NOT NULL AND to_timestamp(v_ms / 1000.0) > v_r.stopped_at + interval '1 minute' THEN
      RAISE EXCEPTION 'span after the stop' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.call_recording_spans (recording_id, user_id, device_id, track, span, started_server, segments)
    VALUES (p_recording, v_uid, p_device, v_track, v_span, v_at, v_segs)
    ON CONFLICT (recording_id, user_id, device_id, track, span) DO UPDATE SET segments = EXCLUDED.segments;
  END LOOP;
  -- A device records at most 60 minutes per track: 1000 segments leaves room for short spans' partial segments.
  IF EXISTS (SELECT 1 FROM public.call_recording_spans s
              WHERE s.recording_id = p_recording AND s.user_id = v_uid AND s.device_id = p_device
              GROUP BY s.track HAVING sum(COALESCE(s.segments, 0)) > 1000) THEN
    RAISE EXCEPTION 'too many segments' USING ERRCODE = '22023';
  END IF;
  -- A span that began but is not in the report produced no segments.
  UPDATE public.call_recording_spans s SET segments = 0
   WHERE s.recording_id = p_recording AND s.user_id = v_uid AND s.device_id = p_device AND s.segments IS NULL;

  UPDATE public.call_recording_devices d
     SET reported = p_spans, reported_at = clock_timestamp(), finished_at = NULL, verify_checked_at = NULL
   WHERE d.recording_id = p_recording AND d.user_id = v_uid AND d.device_id = p_device;
  RETURN jsonb_build_object('ok', true);
EXCEPTION WHEN invalid_parameter_value OR numeric_value_out_of_range OR invalid_text_representation THEN
  RETURN jsonb_build_object('ok', false, 'reason', 'invalid');
END;
$$;
REVOKE ALL ON FUNCTION public.call_recording_report_finish(uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.call_recording_report_finish(uuid, text, jsonb) TO authenticated;

-- 4 ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.call_recording_devices_to_verify(p_now timestamptz, p_limit integer)
RETURNS TABLE (recording_id uuid, user_id uuid, device_id text, container text, reported_at timestamptz,
               spans jsonb)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT d.recording_id, d.user_id, d.device_id, d.container, d.reported_at,
         COALESCE((SELECT jsonb_agg(jsonb_build_object('track', s.track, 'span', s.span, 'segments', COALESCE(s.segments, 0))
                                    ORDER BY s.track, s.span)
                     FROM public.call_recording_spans s
                    WHERE s.recording_id = d.recording_id AND s.user_id = d.user_id AND s.device_id = d.device_id),
                  '[]'::jsonb)
    FROM public.call_recording_devices d
    JOIN public.call_recordings r ON r.id = d.recording_id
   WHERE d.reported_at IS NOT NULL AND d.finished_at IS NULL
     -- Objects still missing a day after the report are not coming (the device reports only once its queue is empty).
     AND d.reported_at > p_now - interval '24 hours'
     AND (d.verify_checked_at IS NULL OR d.verify_checked_at <= p_now - interval '10 minutes')
     AND r.deleted_at IS NULL AND r.purged_at IS NULL
   ORDER BY d.reported_at
   LIMIT GREATEST(1, LEAST(p_limit, 200));
$$;
REVOKE ALL ON FUNCTION public.call_recording_devices_to_verify(timestamptz, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.call_recording_devices_to_verify(timestamptz, integer) TO service_role;

-- 5 ---------------------------------------------------------------------------------------------------------------------
-- As 20261209093802, with re-runs of a finished combine capped at 3 (a late device's finish is one re-run).
CREATE OR REPLACE FUNCTION public.call_recordings_due_combine(p_now timestamptz)
RETURNS TABLE (recording_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT r.id FROM public.call_recordings r
   WHERE r.stopped_at IS NOT NULL AND r.deleted_at IS NULL AND r.purged_at IS NULL
     AND r.expires_at > p_now
     AND r.combine_attempts < 4
     AND EXISTS (SELECT 1 FROM public.call_recording_spans s WHERE s.recording_id = r.id)
     AND (
       -- first run: every device that began a span has finished, or 24 h have passed since the stop
       (r.combine_state = 'waiting' AND r.combined_at IS NULL AND (
          NOT EXISTS (SELECT 1 FROM public.call_recording_devices d
                       WHERE d.recording_id = r.id AND d.finished_at IS NULL
                         AND public._call_recording_device_recorded(r.id, d.user_id, d.device_id))
          OR r.stopped_at <= p_now - interval '24 hours'))
       -- a late device finished after the last good run; late finishes within the hour share one re-run
       OR (r.combine_state = 'done' AND r.combined_at <= p_now - interval '1 hour' AND r.combine_reruns < 3
           AND EXISTS (SELECT 1 FROM public.call_recording_devices d
                        WHERE d.recording_id = r.id AND d.finished_at > COALESCE(r.combined_upto, r.combined_at)
                          AND public._call_recording_device_recorded(r.id, d.user_id, d.device_id)))
       -- a failed run, tried again after 30 minutes per earlier try
       OR (r.combine_state = 'failed' AND r.combined_at <= p_now - (interval '30 minutes' * r.combine_attempts))
       -- a run past its 6 h timeout never reported: tried again
       OR (r.combine_state = 'running' AND r.combined_at <= p_now - interval '7 hours')
     );
$$;
REVOKE ALL ON FUNCTION public.call_recordings_due_combine(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.call_recordings_due_combine(timestamptz) TO service_role;

CREATE OR REPLACE FUNCTION public.call_recording_combine_claim(p_recording uuid, p_now timestamptz)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_run uuid := gen_random_uuid();
  v_r   public.call_recordings%ROWTYPE;
BEGIN
  PERFORM 1 FROM public.call_recordings r WHERE r.id = p_recording FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM public.call_recordings_due_combine(p_now) d WHERE d.recording_id = p_recording) THEN
    RETURN NULL;
  END IF;
  UPDATE public.call_recordings r
     SET combine_state = 'running', combine_run = v_run, combined_at = p_now,
         combine_attempts = r.combine_attempts + 1,
         combine_reruns = r.combine_reruns + CASE WHEN r.combine_state = 'done' THEN 1 ELSE 0 END,
         combined_upto = (SELECT max(d.finished_at) FROM public.call_recording_devices d WHERE d.recording_id = r.id)
   WHERE r.id = p_recording
  RETURNING * INTO v_r;
  RETURN jsonb_build_object(
    'recording_id', v_r.id,
    'run_id', v_run,
    'started_at', v_r.started_at,
    'stopped_at', v_r.stopped_at,
    'devices', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'user_id', d.user_id, 'device_id', d.device_id, 'label', d.label, 'container', d.container,
               'name', COALESCE(p.name, ''), 'finished', d.finished_at IS NOT NULL,
               'spans', (SELECT jsonb_agg(jsonb_build_object('track', s.track, 'span', s.span,
                                                             'started_server', s.started_server,
                                                             'segments', s.segments)
                                          ORDER BY s.track, s.span)
                           FROM public.call_recording_spans s
                          WHERE s.recording_id = d.recording_id AND s.user_id = d.user_id AND s.device_id = d.device_id))
             ORDER BY d.joined_at, d.device_id)
        FROM public.call_recording_devices d
        LEFT JOIN public.profiles p ON p.id = d.user_id
       WHERE d.recording_id = v_r.id AND public._call_recording_device_recorded(v_r.id, d.user_id, d.device_id)),
      '[]'::jsonb),
    'people', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('user_id', pp.user_id, 'name', COALESCE(pr.name, ''),
                                          'on_phone', pp.on_phone, 'first_seen_at', pp.first_seen_at)
             ORDER BY pp.first_seen_at)
        FROM public.call_recording_people pp
        LEFT JOIN public.profiles pr ON pr.id = pp.user_id
       WHERE pp.recording_id = v_r.id),
      '[]'::jsonb));
END;
$$;
REVOKE ALL ON FUNCTION public.call_recording_combine_claim(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.call_recording_combine_claim(uuid, timestamptz) TO service_role;
