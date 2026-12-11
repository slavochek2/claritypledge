-- Migration: P1799 — finishing, signing checks, the combine run, expiry, and the minute check
-- Spec: features/p1799_per_person_studio_recording_of_calls.md (§1, §7, §8, §10, §11, §12; Invariants)
-- Guaranteed by: src/tests/p1799-recording-migration.test.ts (static shape),
--   e2e/integration/p1799-db-schema.spec.ts (every function below, called as its real caller).
--
-- diffed against: 20261208162235_p1799_call_recordings.sql, 20261208164038_p1799_recording_device_key_and_visibility.sql,
-- 20261209075822_p1799_recording_review_fixes.sql and 20261209082412_p1799_recording_start_and_present_locks.sql (same
-- signatures, grants and search_path for every redefined function). What this adds or changes:
--   1. Start holds the running recording it found (FOR SHARE) until it commits, and a start whose unique_violation
--      handler finds no running recording answers 'not_running' instead of adding the caller to nothing (INBOX-481 1).
--   2. Join of an existing device row clears its finish report, so a device that finished and rejoined is waited for
--      again (its new span would otherwise be missing from a combine that read it as finished).
--   3. A device's one finish report (§8): segment counts per span, stored with the time it arrived. The tick lists the
--      device's objects and marks it finished only when every reported segment is there; nothing is reported per
--      segment. A device the tick found incomplete is looked at again at most every 10 minutes.
--   4. Upload check (§8): may this caller upload this segment, and in what container. Answers 'gone' for a deleted,
--      expired, discarded or purged recording, so the device deletes its local copy.
--   5. The chat's recordings for the call line (§11): parts in order, "n of m" devices, the downloadable files, and
--      whether the caller may delete it.
--   6. The combine run (§10): claim (with the manifest the job needs) and done. Done requires the run it claimed and a
--      recording not deleted meanwhile (INBOX-481 2). Running combines past their 6 h timeout and failed ones are
--      retried, at most 4 tries. Devices that never began a span are ignored everywhere (INBOX-481 2). The job records
--      the server time of the combined video's first frame on the recording (P1807 reads it).
--   7. Expiry (§12) in two steps, so a purge cannot race an in-flight combine or a resumable upload already signed: the
--      tick deletes the objects and marks the row purged (nothing is listed or signed from then on), waits 8 days (a
--      resumable upload session lives at most a week), deletes the objects again and only then the rows. A recording
--      whose combine is running waits for it (or its timeout).
--   8. The minute check (pg_cron -> SQL gate -> pg_net -> edge function `call-recording`, mode `tick`), the call
--      sweep's pattern: an idle system makes no request. Expiry is checked by the same gate, so it is due within the
--      minute rather than at a daily run (§12's daily job, made finer at no cost: the gate is local SQL).
--
-- ENV-SPECIFIC PREREQUISITES (the tick is inert without them, as P1576's are):
--   select vault.create_secret('https://<host>/functions/v1/call-recording', 'call_recording_url', 'P1799 tick target');
--   select vault.create_secret('<CALL_RECORDING_CRON_SECRET on the function>', 'call_recording_cron_secret', 'P1799 tick auth');
--   select vault.create_secret('<the project anon key>', 'call_recording_anon_key', 'P1799 gateway JWT');
--
-- client-safe: no shipped client reads these tables or calls these functions yet.
-- new function: call_recording_report_finish, call_recording_devices_to_verify, call_recording_device_checked,
--   call_recording_upload_check, get_call_recordings, call_recording_combine_claim, call_recording_combine_done,
--   call_recording_mark_purged, _call_recording_has_work, _call_recording_call_tick, call_recording_tick.

-- ============================================================================
-- 1. Columns
-- ============================================================================
ALTER TABLE public.call_recordings ADD COLUMN IF NOT EXISTS combine_run uuid;
ALTER TABLE public.call_recordings ADD COLUMN IF NOT EXISTS combine_attempts integer NOT NULL DEFAULT 0;
-- The files the last good combine wrote: [{kind: 'combined'|'track', user_id, device_id, label, object, bytes}].
ALTER TABLE public.call_recordings ADD COLUMN IF NOT EXISTS outputs jsonb;
-- Server time of the combined video's first frame (P1807 lines its replay up against it).
ALTER TABLE public.call_recordings ADD COLUMN IF NOT EXISTS combined_first_frame_at timestamptz;
-- Objects deleted once; the rows go 8 days later, after the objects are deleted again (§12, step 7 above).
ALTER TABLE public.call_recordings ADD COLUMN IF NOT EXISTS purged_at timestamptz;
ALTER TABLE public.call_recording_devices ADD COLUMN IF NOT EXISTS verify_checked_at timestamptz;

CREATE INDEX IF NOT EXISTS call_recording_devices_to_verify ON public.call_recording_devices (reported_at)
  WHERE reported_at IS NOT NULL AND finished_at IS NULL;

-- A device that began a span: only these record, are waited for and become tiles (INBOX-481 2).
CREATE OR REPLACE FUNCTION public._call_recording_device_recorded(p_recording uuid, p_user uuid, p_device text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.call_recording_spans s
                  WHERE s.recording_id = p_recording AND s.user_id = p_user AND s.device_id = p_device);
$$;
REVOKE ALL ON FUNCTION public._call_recording_device_recorded(uuid, uuid, text) FROM PUBLIC, anon, authenticated;

-- Readable recordings exclude purged ones too.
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
       AND r.purged_at IS NULL
       AND (r.expires_at IS NULL OR r.expires_at > now())
       AND r.combine_state <> 'discarded'
  );
$$;
REVOKE ALL ON FUNCTION public._call_recording_visible(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._call_recording_visible(uuid) TO authenticated;

-- ============================================================================
-- 2. Start and join
-- ============================================================================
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
  -- The running recording we join, held until we commit: a stop waits for us, and one that won finds it stopped here.
  SELECT r.id INTO v_id FROM public.call_recordings r WHERE r.call_id = v_call AND r.stopped_at IS NULL FOR SHARE;
  IF v_id IS NULL THEN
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
  ON CONFLICT (recording_id, user_id, device_id) DO UPDATE
    -- A rejoin records new spans: its earlier finish no longer covers everything it will upload.
    SET reported = NULL, reported_at = NULL, finished_at = NULL, verify_checked_at = NULL;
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

-- ============================================================================
-- 3. Finishing (§8)
-- ============================================================================
-- p_spans: [{"track": "av"|"audio", "span": 0.., "segments": 0.., "started_server_ms": epoch ms or null}, ...], one entry
-- per span the device recorded. A span whose start never reached the server (offline at the time) is added here.
CREATE OR REPLACE FUNCTION public.call_recording_report_finish(p_recording uuid, p_device text, p_spans jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_e   jsonb;
  v_track text;
  v_span integer;
  v_segs integer;
  v_ms   bigint;
BEGIN
  IF v_uid IS NULL OR jsonb_typeof(p_spans) IS DISTINCT FROM 'array' OR jsonb_array_length(p_spans) > 2000 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'invalid');
  END IF;
  -- The recording row first, as the stop does, so a delete or purge cannot interleave.
  PERFORM 1 FROM public.call_recordings r
   WHERE r.id = p_recording AND r.deleted_at IS NULL AND r.purged_at IS NULL
     AND (r.expires_at IS NULL OR r.expires_at > now()) AND r.combine_state <> 'discarded'
     FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'gone'); END IF;
  PERFORM 1 FROM public.call_recording_devices d
   WHERE d.recording_id = p_recording AND d.user_id = v_uid AND d.device_id = p_device
     FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'no_device'); END IF;

  FOR v_e IN SELECT value FROM jsonb_array_elements(p_spans) LOOP
    IF jsonb_typeof(v_e) IS DISTINCT FROM 'object'
       OR (v_e->>'track') IS NULL OR (v_e->>'track') NOT IN ('av', 'audio')
       OR jsonb_typeof(v_e->'span') IS DISTINCT FROM 'number' OR jsonb_typeof(v_e->'segments') IS DISTINCT FROM 'number'
       OR (v_e->'started_server_ms' IS NOT NULL AND jsonb_typeof(v_e->'started_server_ms') NOT IN ('number', 'null')) THEN
      RAISE EXCEPTION 'invalid span entry' USING ERRCODE = '22023';
    END IF;
    v_track := v_e->>'track';
    v_span  := (v_e->>'span')::numeric::integer;
    v_segs  := (v_e->>'segments')::numeric::integer;
    v_ms    := CASE WHEN jsonb_typeof(v_e->'started_server_ms') = 'number' THEN (v_e->>'started_server_ms')::numeric::bigint END;
    IF v_span < 0 OR v_span >= 10000 OR v_segs < 0 OR v_segs > 100000 THEN
      RAISE EXCEPTION 'invalid span entry' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.call_recording_spans (recording_id, user_id, device_id, track, span, started_server, segments)
    VALUES (p_recording, v_uid, p_device, v_track, v_span,
            COALESCE(to_timestamp(v_ms / 1000.0), now()), v_segs)
    ON CONFLICT (recording_id, user_id, device_id, track, span) DO UPDATE SET segments = EXCLUDED.segments;
  END LOOP;
  -- A span that began but is not in the report produced no segments.
  UPDATE public.call_recording_spans s SET segments = 0
   WHERE s.recording_id = p_recording AND s.user_id = v_uid AND s.device_id = p_device AND s.segments IS NULL;

  UPDATE public.call_recording_devices d
     SET reported = p_spans, reported_at = clock_timestamp(), finished_at = NULL, verify_checked_at = NULL
   WHERE d.recording_id = p_recording AND d.user_id = v_uid AND d.device_id = p_device;
  RETURN jsonb_build_object('ok', true);
EXCEPTION WHEN invalid_parameter_value THEN
  RETURN jsonb_build_object('ok', false, 'reason', 'invalid');
END;
$$;
REVOKE ALL ON FUNCTION public.call_recording_report_finish(uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.call_recording_report_finish(uuid, text, jsonb) TO authenticated;

-- Devices whose report the tick should check against the bucket (service role).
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
     AND (d.verify_checked_at IS NULL OR d.verify_checked_at <= p_now - interval '10 minutes')
     AND r.deleted_at IS NULL AND r.purged_at IS NULL
   ORDER BY d.reported_at
   LIMIT GREATEST(1, LEAST(p_limit, 200));
$$;
REVOKE ALL ON FUNCTION public.call_recording_devices_to_verify(timestamptz, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.call_recording_devices_to_verify(timestamptz, integer) TO service_role;

-- The tick looked at a device's objects: finished when all were there, otherwise looked at again in 10 minutes. The
-- report it looked at must still be the device's latest (a newer report is checked on its own).
CREATE OR REPLACE FUNCTION public.call_recording_device_checked(p_recording uuid, p_user uuid, p_device text,
                                                                p_reported_at timestamptz, p_complete boolean)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.call_recording_devices d
     SET finished_at = CASE WHEN p_complete THEN clock_timestamp() ELSE NULL END,
         verify_checked_at = clock_timestamp()
   WHERE d.recording_id = p_recording AND d.user_id = p_user AND d.device_id = p_device
     AND d.reported_at = p_reported_at AND d.finished_at IS NULL;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.call_recording_device_checked(uuid, uuid, text, timestamptz, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.call_recording_device_checked(uuid, uuid, text, timestamptz, boolean) TO service_role;

-- ============================================================================
-- 4. Upload check (§8): the signer asks this with the caller's own token
-- ============================================================================
CREATE OR REPLACE FUNCTION public.call_recording_upload_check(p_recording uuid, p_device text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_r   public.call_recordings%ROWTYPE;
  v_container text;
BEGIN
  IF v_uid IS NULL THEN RETURN jsonb_build_object('ok', false, 'reason', 'no_device'); END IF;
  SELECT * INTO v_r FROM public.call_recordings r WHERE r.id = p_recording;
  -- Gone: tell the device to delete its local copy (§8). Not found reads the same, so ids cannot be probed for state.
  IF NOT FOUND OR v_r.deleted_at IS NOT NULL OR v_r.purged_at IS NOT NULL OR v_r.combine_state = 'discarded'
     OR (v_r.expires_at IS NOT NULL AND v_r.expires_at <= now()) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'gone');
  END IF;
  SELECT d.container INTO v_container FROM public.call_recording_devices d
   WHERE d.recording_id = p_recording AND d.user_id = v_uid AND d.device_id = p_device;
  IF v_container IS NULL THEN RETURN jsonb_build_object('ok', false, 'reason', 'no_device'); END IF;
  RETURN jsonb_build_object('ok', true, 'container', v_container);
END;
$$;
REVOKE ALL ON FUNCTION public.call_recording_upload_check(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.call_recording_upload_check(uuid, text) TO authenticated;

-- ============================================================================
-- 5. The chat's recordings, for the call line (§11)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_call_recordings(p_conversation uuid)
RETURNS TABLE (recording_id uuid, call_id uuid, started_at timestamptz, stopped_at timestamptz, combine_state text,
               devices_total integer, devices_finished integer, outputs jsonb, can_delete boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT r.id, r.call_id, r.started_at, r.stopped_at, r.combine_state,
         (SELECT count(*)::integer FROM public.call_recording_devices d
           WHERE d.recording_id = r.id AND public._call_recording_device_recorded(r.id, d.user_id, d.device_id)),
         (SELECT count(*)::integer FROM public.call_recording_devices d
           WHERE d.recording_id = r.id AND d.finished_at IS NOT NULL
             AND public._call_recording_device_recorded(r.id, d.user_id, d.device_id)),
         -- Object paths stay on the server: the download signer resolves an index into this list.
         COALESCE((SELECT jsonb_agg((o - 'object') || jsonb_build_object('index', o_idx - 1) ORDER BY o_idx)
                     FROM jsonb_array_elements(COALESCE(r.outputs, '[]'::jsonb)) WITH ORDINALITY AS x(o, o_idx)),
                  '[]'::jsonb),
         r.started_by = auth.uid()
    FROM public.call_recordings r
   WHERE r.conversation_id = p_conversation
     AND auth.uid() IS NOT NULL
     AND public._chat_access_since(p_conversation, auth.uid()) IS NOT NULL
     AND public._call_recording_visible(r.id)
   ORDER BY r.started_at;
$$;
REVOKE ALL ON FUNCTION public.get_call_recordings(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_call_recordings(uuid) TO authenticated;

-- ============================================================================
-- 6. The combine run (§10)
-- ============================================================================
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
       OR (r.combine_state = 'done' AND r.combined_at <= p_now - interval '1 hour'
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

-- Claims a due recording for one run and returns what the job needs, or NULL when it is no longer due.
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

-- The job's result. Only the run that claimed it, and never for a recording deleted meanwhile (its objects are being
-- removed; INBOX-481 2). p_outputs is the list of files written (see the column); p_first_frame_ms is epoch ms.
CREATE OR REPLACE FUNCTION public.call_recording_combine_done(p_recording uuid, p_run uuid, p_ok boolean,
                                                              p_outputs jsonb, p_first_frame_ms bigint)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_ok AND (jsonb_typeof(p_outputs) IS DISTINCT FROM 'array' OR jsonb_array_length(p_outputs) > 100) THEN
    RETURN false;
  END IF;
  UPDATE public.call_recordings r
     SET combine_state = CASE WHEN p_ok THEN 'done' ELSE 'failed' END,
         outputs = CASE WHEN p_ok THEN p_outputs ELSE r.outputs END,
         combined_first_frame_at = CASE WHEN p_ok AND p_first_frame_ms IS NOT NULL
                                        THEN to_timestamp(p_first_frame_ms / 1000.0) ELSE r.combined_first_frame_at END,
         combine_attempts = CASE WHEN p_ok THEN 0 ELSE r.combine_attempts END
   WHERE r.id = p_recording AND r.combine_run = p_run AND r.combine_state = 'running'
     AND r.deleted_at IS NULL AND r.purged_at IS NULL;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.call_recording_combine_done(uuid, uuid, boolean, jsonb, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.call_recording_combine_done(uuid, uuid, boolean, jsonb, bigint) TO service_role;

-- ============================================================================
-- 7. Expiry (§12), in two steps
-- ============================================================================
-- Recordings whose objects the tick deletes at p_now: past expiry, deleted, discarded a day ago, never stopped 90 days
-- after starting, or their chat gone. Not while a combine runs (until its timeout). purged_at NULL: first deletion;
-- purged_at 8+ days ago: delete again, then the rows. Rows purged more recently wait.
DROP FUNCTION IF EXISTS public.call_recordings_expired(timestamptz);
CREATE OR REPLACE FUNCTION public.call_recordings_expired(p_now timestamptz)
RETURNS TABLE (recording_id uuid, purged_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT r.id, r.purged_at FROM public.call_recordings r
   WHERE ((r.expires_at IS NOT NULL AND r.expires_at <= p_now)
          OR (r.combine_state = 'discarded' AND r.stopped_at <= p_now - interval '1 day')
          OR (r.deleted_at IS NOT NULL)
          OR (r.stopped_at IS NULL AND r.started_at <= p_now - interval '90 days')
          OR (r.conversation_id IS NULL))
     AND (r.purged_at IS NULL OR r.purged_at <= p_now - interval '8 days')
     AND NOT (r.combine_state = 'running' AND r.combined_at > p_now - interval '7 hours');
$$;
REVOKE ALL ON FUNCTION public.call_recordings_expired(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.call_recordings_expired(timestamptz) TO service_role;

-- The objects were deleted once: from now on nothing is listed, signed or combined for it.
CREATE OR REPLACE FUNCTION public.call_recording_mark_purged(p_recording uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.call_recordings r
     SET purged_at = clock_timestamp(),
         deleted_at = COALESCE(r.deleted_at, clock_timestamp()),
         stopped_at = COALESCE(r.stopped_at, clock_timestamp()),
         expires_at = COALESCE(r.expires_at, clock_timestamp()),
         combine_state = CASE WHEN r.combine_state IN ('recording', 'running') THEN 'discarded' ELSE r.combine_state END
   WHERE r.id = p_recording AND r.purged_at IS NULL;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.call_recording_mark_purged(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.call_recording_mark_purged(uuid) TO service_role;

-- The rows go only after the second deletion (purged 8+ days before p_now).
CREATE OR REPLACE FUNCTION public.call_recording_purge(p_recording uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.call_recordings r WHERE r.id = p_recording AND r.purged_at IS NOT NULL;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.call_recording_purge(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.call_recording_purge(uuid) TO service_role;

GRANT EXECUTE ON FUNCTION public.call_recording_stop_for_call(uuid) TO service_role;

-- ============================================================================
-- 8. The minute check
-- ============================================================================
CREATE OR REPLACE FUNCTION public._call_recording_has_work(p_now timestamptz)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.call_recordings_due_combine(p_now))
      OR EXISTS (SELECT 1 FROM public.call_recording_devices_to_verify(p_now, 1))
      OR EXISTS (SELECT 1 FROM public.call_recordings_expired(p_now));
$$;
REVOKE ALL ON FUNCTION public._call_recording_has_work(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._call_recording_has_work(timestamptz) TO service_role;

-- pg_net call into call-recording mode `tick`. Vault lookup at run time: the anon key satisfies the gateway's JWT check
-- and is not the boundary; x-cron-secret is.
CREATE OR REPLACE FUNCTION public._call_recording_call_tick()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_url    text;
  v_secret text;
  v_jwt    text;
BEGIN
  SELECT decrypted_secret INTO v_url    FROM vault.decrypted_secrets WHERE name = 'call_recording_url';
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'call_recording_cron_secret';
  SELECT decrypted_secret INTO v_jwt    FROM vault.decrypted_secrets WHERE name = 'call_recording_anon_key';
  IF v_url IS NULL OR v_secret IS NULL OR v_jwt IS NULL THEN
    RAISE WARNING '_call_recording_call_tick: vault config missing (url: %, secret: %, jwt: %), skipping tick',
      (v_url IS NOT NULL), (v_secret IS NOT NULL), (v_jwt IS NOT NULL);
    RETURN;
  END IF;
  PERFORM net.http_post(
    url     := v_url,
    headers := jsonb_build_object(
                 'Content-Type',  'application/json',
                 'Authorization', 'Bearer ' || v_jwt,
                 'x-cron-secret', v_secret),
    body    := '{"mode":"tick"}'::jsonb,
    timeout_milliseconds := 60000);
END;
$$;
REVOKE ALL ON FUNCTION public._call_recording_call_tick() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.call_recording_tick()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF public._call_recording_has_work(now()) THEN
    PERFORM public._call_recording_call_tick();
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.call_recording_tick() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    -- Idempotent: unschedule first so re-running the migration does not stack jobs.
    PERFORM cron.unschedule('call_recording_tick')
      WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'call_recording_tick');
    PERFORM cron.schedule('call_recording_tick', '* * * * *', $job$ SELECT public.call_recording_tick(); $job$);
  END IF;
END $$;
