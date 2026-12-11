-- P1799 founder decision 2026-12-11 (a recording runs for the whole call, up to P1787's 180 minutes): the combine job's
-- timeout is now 12 h, so a run still going after 7 h is no longer stuck. A running combine is retried only once it has
-- outlived the job's own timeout: 13 hours. Applied to TEST; it reaches prod with the rest of P1799, after the founder's OK.
-- diffed against: 20261209140339_p1799_recording_review_round3.sql (call_recordings_due_combine only: same signature,
--   REVOKE and GRANT; only the running-run interval changes). call_recording_combine_claim reads this function, so it
--   follows without being redefined.
-- client-safe: service_role only; no shipped client calls it (P1799 has not reached prod).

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
       OR (r.combine_state = 'running' AND r.combined_at <= p_now - interval '13 hours')
     );
$$;
REVOKE ALL ON FUNCTION public.call_recordings_due_combine(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.call_recordings_due_combine(timestamptz) TO service_role;
