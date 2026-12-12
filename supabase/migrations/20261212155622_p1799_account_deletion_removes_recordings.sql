-- Migration: P1799 — deleting an account removes that person's recorded files at once and rebuilds the shared video
-- Founder decision 2026-12-12 ("ok yes" to: delete their files at once and rebuild the shared video without them).
-- Guaranteed by: src/tests/p1799-recording-migration.test.ts (static shape), e2e/integration/p1799-db-schema.spec.ts.
--
-- How it works:
--   1. A BEFORE DELETE trigger on profiles, not a change to erase_my_account: every way an account goes (the person's own
--      deletion, an admin's) ends in that row's deletion, and the shared erase function is redefined by many features.
--      For each recording the person was in it takes the combined video and the person's own tracks off the list in the
--      same transaction (nobody can sign a download of them again), notes whose files must go, and sends the recording back
--      to be combined. A recording only that person recorded is deleted as a whole.
--   2. The minute check deletes the files (call_recording_erasures_due, _done): the person's segments, their tracks, the
--      combined video. A second pass 8 days later catches an upload already signed before the deletion (a session lives
--      at most a week), then the note itself goes.
--   3. No combine starts while a first pass is owed. One already running when the account goes still holds that person:
--      the files wait for it to end, its result is thrown away and the recording is combined again.
--   A name card in the video names people who were only present, so their deletion rebuilds it too.
--
-- diffed against: 20261211095311 (call_recordings_due_combine: one added condition), 20261209140339
--   (call_recording_combine_claim: clears the rebuild mark), 20261209093802 (call_recording_combine_done: the rebuild
--   branch; _call_recording_has_work: one added check). Same signatures, grants and search_path for each.
-- new function: _trg_p1799_erase_recordings_of, call_recording_erasures_due, call_recording_erasure_done.
-- client-safe: service_role and trigger only; no shipped client calls them (P1799 has not reached prod).

ALTER TABLE public.call_recordings ADD COLUMN IF NOT EXISTS combine_rebuild boolean NOT NULL DEFAULT false;

-- Whose files are still owed a deletion. user_id has no foreign key: the person is gone, the id is in the file names.
CREATE TABLE IF NOT EXISTS public.call_recording_erasures (
  recording_id     uuid NOT NULL REFERENCES public.call_recordings(id) ON DELETE CASCADE,
  user_id          uuid NOT NULL,
  erased_at        timestamptz NOT NULL DEFAULT now(),
  files_deleted_at timestamptz,
  PRIMARY KEY (recording_id, user_id)
);
ALTER TABLE public.call_recording_erasures ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.call_recording_erasures FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._trg_p1799_erase_recordings_of()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_r public.call_recordings%ROWTYPE;
BEGIN
  FOR v_r IN
    SELECT r.* FROM public.call_recordings r
     WHERE r.purged_at IS NULL AND r.deleted_at IS NULL
       AND (EXISTS (SELECT 1 FROM public.call_recording_people p WHERE p.recording_id = r.id AND p.user_id = OLD.id)
            OR EXISTS (SELECT 1 FROM public.call_recording_devices d WHERE d.recording_id = r.id AND d.user_id = OLD.id))
     ORDER BY r.id
       FOR UPDATE
  LOOP
    IF v_r.stopped_at IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM public.call_recording_spans s WHERE s.recording_id = v_r.id AND s.user_id <> OLD.id) THEN
      -- Nobody else recorded: nothing is left to keep. The expiry step removes every object.
      UPDATE public.call_recordings r SET deleted_at = clock_timestamp(), outputs = NULL WHERE r.id = v_r.id;
      CONTINUE;
    END IF;
    INSERT INTO public.call_recording_erasures (recording_id, user_id) VALUES (v_r.id, OLD.id)
    ON CONFLICT (recording_id, user_id) DO NOTHING;
    UPDATE public.call_recordings r
       SET outputs = (SELECT jsonb_agg(o ORDER BY i)
                        FROM jsonb_array_elements(COALESCE(r.outputs, '[]'::jsonb)) WITH ORDINALITY AS x(o, i)
                       WHERE o->>'kind' = 'track' AND o->>'user_id' IS DISTINCT FROM OLD.id::text),
           combined_first_frame_at = NULL,
           combine_rebuild = (r.combine_state = 'running'),
           combine_state = CASE WHEN r.combine_state IN ('done', 'failed') THEN 'waiting' ELSE r.combine_state END,
           combined_at = CASE WHEN r.combine_state IN ('done', 'failed') THEN NULL ELSE r.combined_at END,
           combine_attempts = CASE WHEN r.combine_state IN ('done', 'failed') THEN 0 ELSE r.combine_attempts END
     WHERE r.id = v_r.id;
  END LOOP;
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION public._trg_p1799_erase_recordings_of() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_p1799_erase_recordings_of ON public.profiles;
CREATE TRIGGER trg_p1799_erase_recordings_of BEFORE DELETE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public._trg_p1799_erase_recordings_of();

-- People whose files the tick deletes at p_now. first_pass: the combined video goes too; on the second pass it is already
-- the rebuilt one and stays.
CREATE OR REPLACE FUNCTION public.call_recording_erasures_due(p_now timestamptz)
RETURNS TABLE (recording_id uuid, user_id uuid, first_pass boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT e.recording_id, e.user_id, e.files_deleted_at IS NULL
    FROM public.call_recording_erasures e
    JOIN public.call_recordings r ON r.id = e.recording_id
   WHERE r.purged_at IS NULL AND r.deleted_at IS NULL
     AND (e.files_deleted_at IS NULL OR e.files_deleted_at <= p_now - interval '8 days')
     -- A running combine would write the files again: wait for its end, or for the 13 hours after which it is dead.
     AND NOT (r.combine_state = 'running' AND r.combined_at > p_now - interval '13 hours')
   ORDER BY e.erased_at, e.recording_id, e.user_id;
$$;
REVOKE ALL ON FUNCTION public.call_recording_erasures_due(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.call_recording_erasures_due(timestamptz) TO service_role;

CREATE OR REPLACE FUNCTION public.call_recording_erasure_done(p_recording uuid, p_user uuid, p_first_pass boolean)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_first_pass THEN
    UPDATE public.call_recording_erasures e SET files_deleted_at = clock_timestamp()
     WHERE e.recording_id = p_recording AND e.user_id = p_user AND e.files_deleted_at IS NULL;
  ELSE
    DELETE FROM public.call_recording_erasures e
     WHERE e.recording_id = p_recording AND e.user_id = p_user AND e.files_deleted_at IS NOT NULL;
  END IF;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.call_recording_erasure_done(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.call_recording_erasure_done(uuid, uuid, boolean) TO service_role;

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
     -- A deleted account's files go before the video is rebuilt without them.
     AND NOT EXISTS (SELECT 1 FROM public.call_recording_erasures e WHERE e.recording_id = r.id AND e.files_deleted_at IS NULL)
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
     SET combine_state = 'running', combine_run = v_run, combined_at = p_now, combine_rebuild = false,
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
  -- Someone in this run deleted their account meanwhile: its files still show them, so nothing of it is listed and the
  -- recording waits to be combined again (the tick deletes the files first).
  UPDATE public.call_recordings r
     SET combine_state = 'waiting', combined_at = NULL, combine_attempts = 0, combine_rebuild = false
   WHERE r.id = p_recording AND r.combine_run = p_run AND r.combine_state = 'running' AND r.combine_rebuild
     AND r.deleted_at IS NULL AND r.purged_at IS NULL;
  IF FOUND THEN RETURN true; END IF;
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

CREATE OR REPLACE FUNCTION public._call_recording_has_work(p_now timestamptz)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.call_recordings_due_combine(p_now))
      OR EXISTS (SELECT 1 FROM public.call_recording_devices_to_verify(p_now, 1))
      OR EXISTS (SELECT 1 FROM public.call_recordings_expired(p_now))
      OR EXISTS (SELECT 1 FROM public.call_recording_erasures_due(p_now));
$$;
REVOKE ALL ON FUNCTION public._call_recording_has_work(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._call_recording_has_work(timestamptz) TO service_role;

