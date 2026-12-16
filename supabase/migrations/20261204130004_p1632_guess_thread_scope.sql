-- client-safe: no column, name, argument or grant changes; only server bodies change.
-- depends on 20261204130002_p1632_guesses.sql.
-- diffed against: 20261204130002_p1632_guesses.sql (_clarify_drafts_guess, _clarify_guess_end).
-- existing function redefined: _clarify_drafts_guess, _clarify_guess_end (gains a 4th argument with a default; every existing call keeps working)
-- Migration: P1632 round 17. A guess run is ended only by an action in its own thread. A draft queued in ANOTHER thread (a press elsewhere) used to end
--   every waiting or running guess run the owner had; it now ends only the runs of the thread the new draft is in. A changed line carries "P1632 r17".
-- Spec: features/p1632_mirror_drafts_linked_owner_stories.md

DROP FUNCTION IF EXISTS public._clarify_guess_end(uuid, uuid, uuid);
CREATE OR REPLACE FUNCTION public._clarify_guess_end(p_root uuid, p_owner uuid, p_except uuid DEFAULT NULL, p_runs_only boolean DEFAULT false)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_g public.clarify_drafts;
BEGIN
  FOR v_g IN SELECT d.* FROM public.clarify_drafts d
              WHERE d.owner_id = p_owner AND d.run_kind = 'guess' AND d.id IS DISTINCT FROM p_except
                AND ((d.thread_root_id = p_root AND (NOT p_runs_only OR d.guess_state IS NOT NULL)) -- P1632 r17: p_runs_only keeps shown guesses
                     OR (p_root IS NULL AND d.guess_state IS NOT NULL))
              FOR UPDATE LOOP
    IF v_g.guess_state = 'running' AND v_g.spend_id IS NOT NULL THEN
      UPDATE public.mirror_ai_spend s SET actual_usd = s.reserved_usd, state = 'settled', settled_at = now() WHERE s.id = v_g.spend_id AND s.state = 'reserved';
    END IF;
    IF v_g.guess_place IN ('B', 'C', 'D') THEN
      DELETE FROM public.clarify_drafts d WHERE d.id = v_g.id;
    ELSE
      UPDATE public.clarify_drafts d SET state = 'ask', run_kind = NULL, guess_state = NULL, guesses = NULL, spend_id = NULL,
             offer_kind = CASE WHEN d.kind = 'story' THEN 'reason' ELSE 'takeaway' END, updated_at = now()
       WHERE d.id = v_g.id;
    END IF;
  END LOOP;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_guess_end(uuid, uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._clarify_drafts_guess()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF NEW.run_kind = 'guess' THEN
    NEW.is_press := false; -- a guess run is never a press (clarify_drafts_mark_press runs first)
  END IF;
  IF NEW.state = 'ask' AND NEW.guess_place IS NULL AND NEW.run_kind IS NULL AND NOT NEW.waiting
     AND (TG_OP = 'INSERT' OR OLD.state IS DISTINCT FROM 'ask' OR OLD.waiting)
     AND public._clarify_verified(NEW.owner_id) THEN
    NEW.guess_place := CASE WHEN NEW.kind = 'story' THEN 'A' ELSE 'E' END;
    IF (public._clarify_guess_context(NEW) ->> 'usable')::boolean THEN
      NEW.run_kind := 'guess';
      NEW.guess_state := 'queued';
      NEW.guess_for := NEW.kind;
      NEW.spend_id := NULL;
      NEW.is_press := false;
    ELSE
      NEW.guess_place := NULL; -- no context: asked as before
    END IF;
  END IF;
  IF NEW.state = 'queued' AND NEW.run_kind IS NULL AND (TG_OP = 'INSERT' OR OLD.state IS DISTINCT FROM 'queued') AND NEW.thread_root_id IS NOT NULL THEN
    PERFORM public._clarify_guess_end(NEW.thread_root_id, NEW.owner_id, NEW.id, true); -- P1632 r17: the owner moved on in THIS thread: only its waiting or running guess runs end
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_drafts_guess() FROM PUBLIC, anon, authenticated;
