-- Migration: P1799 — two cases of account deletion the first version got wrong (review round 2)
-- Guaranteed by: src/tests/p1799-recording-migration.test.ts (static shape), e2e/integration/p1799-db-schema.spec.ts (13).
--
--   1. Another person's device that joined but has not reported yet may have recorded with no span known here (its span
--      starts never reached the server; they arrive with its report). Such a recording is not "only theirs": deleting it
--      also made the other person's browser drop its copy.
--   2. A combine running on its last allowed attempt when the account goes, and dying unreported, was never tried again:
--      the count of attempts now restarts with every deletion.
--
-- diffed against: 20261212155622 (_trg_p1799_erase_recordings_of: one added condition, one changed column). Same
--   signature, grants and search_path; the trigger on profiles is unchanged.
-- client-safe: trigger only; no shipped client calls it (P1799 has not reached prod).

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
         SELECT 1 FROM public.call_recording_spans s WHERE s.recording_id = v_r.id AND s.user_id <> OLD.id)
       -- Nor may another person's device still owe its report: a span that never reached us arrives with it.
       AND NOT EXISTS (
         SELECT 1 FROM public.call_recording_devices d
          WHERE d.recording_id = v_r.id AND d.user_id <> OLD.id AND d.reported_at IS NULL) THEN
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
           -- Always from 0: a run on its last attempt that dies unreported must not be the end of the rebuild.
           combine_attempts = 0
     WHERE r.id = v_r.id;
  END LOOP;
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION public._trg_p1799_erase_recordings_of() FROM PUBLIC, anon, authenticated;
