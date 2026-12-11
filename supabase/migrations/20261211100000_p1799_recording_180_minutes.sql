-- P1799 founder decision 2026-12-11: a recording runs for the whole call. P1787 (on main) lets calls run 180 minutes;
-- the finish report's bounds were sized for the old 60-minute call (400 segments a span, 1000 a track), so a recording
-- past about 66 minutes would be refused. Applied to TEST; it reaches prod with the rest of P1799, after the founder's OK.
-- diffed against: 20261209140339_p1799_recording_review_round3.sql (call_recording_report_finish only: same signature,
--   same REVOKE and GRANT, and only the two bounds and their comment change)
-- client-safe: no shipped client calls this function yet (P1799 has not reached prod); the bounds only widen.
--
-- A 180-minute call is 1080 segments of 10 s. A span may hold 1200 (200 minutes); a device 2400 per track, which leaves
-- room for the partial segments of many short spans (Safari cuts a span every 10 minutes, a reconnect starts a new one).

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
       OR (v_e->>'span')::numeric NOT BETWEEN 0 AND 9999 OR (v_e->>'segments')::numeric NOT BETWEEN 0 AND 1200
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
  -- A device records at most 180 minutes per track (P1787): 2400 segments leaves room for short spans' partial segments.
  IF EXISTS (SELECT 1 FROM public.call_recording_spans s
              WHERE s.recording_id = p_recording AND s.user_id = v_uid AND s.device_id = p_device
              GROUP BY s.track HAVING sum(COALESCE(s.segments, 0)) > 2400) THEN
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
