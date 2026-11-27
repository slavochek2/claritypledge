-- P1733 fix round 7: a "Show 5 more" failure counts toward the 3 only when it was charged (p_usd > 0), not whenever a cost was passed.
-- client-safe: signature, return value, security, search_path and grants unchanged; only the more_runs condition changes.
--
-- diffed against: _clarify_more_fail: 20261127060504_p1733_fix_round_4.sql (that body, the line marked P1733 r7 changed).
--
-- The finding (Opus re-review of rounds 4 and 5). The edge function passes p_usd = 0 for every failure refused before generating, the provider's cap
-- (429/403) included, and NULL only when the model was never reached. Round 4 counted any non-NULL p_usd, so three provider caps used up a set's
-- "Show 5 more" with nothing added and nothing charged, although a capped set is meant to offer "Show 5 more" again once the cap lifts.
-- The same review's MEDIUM (a lock cycle between a press's sweep and _clarify_more_begin through the global spend lock) is closed by round 6: the sweep
-- no longer waits for any set.

CREATE OR REPLACE FUNCTION public._clarify_more_fail(p_set uuid, p_run uuid, p_code text, p_usd numeric)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_s public.clarify_topic_sets;
BEGIN
  SELECT s.* INTO v_s FROM public.clarify_topic_sets s WHERE s.id = p_set FOR UPDATE;
  IF NOT FOUND OR v_s.more_state <> 'running' OR v_s.more_spend_id IS DISTINCT FROM p_run THEN
    IF p_run IS NOT NULL THEN
      PERFORM public._mirror_settle(p_run, p_usd);
    END IF;
    RETURN false;
  END IF;
  UPDATE public.clarify_topic_sets s
     SET more_state = CASE WHEN p_code = 'cap' THEN 'capped' ELSE 'failed' END,
         more_error = left(COALESCE(NULLIF(btrim(p_code), ''), 'error'), 40),
         more_runs = CASE WHEN p_usd > 0 THEN LEAST(s.more_runs + 1, 3) ELSE s.more_runs END, -- P1733 r7: only a charged failure counts toward the 3
         updated_at = now()
   WHERE s.id = p_set;
  PERFORM public._mirror_settle(p_run, p_usd);
  RETURN true;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_more_fail(uuid, uuid, text, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._clarify_more_fail(uuid, uuid, text, numeric) TO service_role;
