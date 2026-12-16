-- client-safe: two new functions granted to service_role only; no table, column or existing function changes. Nothing calls them until the edge function that reads uploaded files is deployed.
-- new function (internal): _clarify_file_reserve, _clarify_file_settle
-- Migration: P1632, the spend of reading an uploaded file (a PDF, image, Word or PowerPoint file costs one extraction call; a text file costs nothing and never comes here).
-- Spec: features/p1632_mirror_drafts_linked_owner_stories.md section 5 and Cost Budget (extraction reserved as extract_max_usd, $0.35).
--
-- Same ledger, bucket and caps as every Clarify run: _mirror_reserve(owner, 'canvas', usd) refuses (NULL) when the person's $6.00 or 60 runs a day, the shared
-- canvas bucket's $45.00 or the $50.00 total would be passed, and counts the row like a run (state <> 'released'). No new table. An extraction whose edge call
-- dies leaves its row 'reserved'; every cap sum reads COALESCE(actual_usd, reserved_usd), so it counts at its full reservation, exactly as _clarify_sweep
-- settles an abandoned run at its reservation: the sums are the same, so no sweep is added.

CREATE OR REPLACE FUNCTION public._clarify_file_reserve(p_owner uuid, p_usd numeric DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_max numeric := (public._mirror_limits() ->> 'extract_max_usd')::numeric;
  v_usd numeric := COALESCE(p_usd, (public._mirror_limits() ->> 'extract_max_usd')::numeric);
BEGIN
  IF p_owner IS NULL OR v_usd <= 0 OR v_usd > v_max THEN
    RAISE EXCEPTION '_clarify_file_reserve: bad arguments' USING ERRCODE = '22023';
  END IF;
  -- the caps, the lock and the row are _mirror_reserve's own; NULL means a cap was hit and nothing was reserved
  RETURN public._mirror_reserve(p_owner, 'canvas', v_usd);
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_file_reserve(uuid, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._clarify_file_reserve(uuid, numeric) TO service_role;

-- p_usd = what the extraction cost; NULL releases the reservation (the call never went out). Returns whether THIS call settled it: false for an unknown id, another
-- owner's, one already settled or released, or a draft run's own reservation (those are settled by the draft's functions only). Settling twice is a no-op.
CREATE OR REPLACE FUNCTION public._clarify_file_settle(p_owner uuid, p_reservation uuid, p_usd numeric)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_id uuid;
BEGIN
  SELECT s.id INTO v_id FROM public.mirror_ai_spend s
   WHERE s.id = p_reservation AND s.owner_id = p_owner AND s.bucket = 'canvas' AND s.state = 'reserved'
     AND NOT EXISTS (SELECT 1 FROM public.clarify_drafts d WHERE d.spend_id = s.id)
   FOR UPDATE OF s;
  IF v_id IS NULL THEN
    RETURN false;
  END IF;
  PERFORM public._mirror_settle(v_id, CASE WHEN p_usd IS NULL THEN NULL ELSE GREATEST(p_usd, 0) END);
  RETURN true;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_file_settle(uuid, uuid, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._clarify_file_settle(uuid, uuid, numeric) TO service_role;
