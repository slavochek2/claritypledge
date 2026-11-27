-- P1733 fix round 6: the "Show 5 more" sweep never waits for a set another transaction holds; it skips it, and a later press or "Show 5 more" settles it.
-- client-safe: signature, return value, security, search_path and grants unchanged; only how the sweep picks its rows changes.
--
-- diffed against: _clarify_topics_sweep: 20261127060504_p1733_fix_round_4.sql (that body, the lines marked P1733 r6 changed).
--
-- The finding (Gemini re-review of rounds 4 and 5). Round 5 runs the sweep after the begin, while the begin holds the draft. Erasure locks the drafts whose
-- refs name the erased person, then that person's sets, and later deletes their Mirror conversation, which cascades to drafts it never locked first:
-- a queued pick of their own carries no refs yet. So erase(U) can hold U's stale set and wait for U's pick draft, while the pick's begin holds that draft
-- and waits in the sweep for the set. PostgreSQL would abort one of the two, possibly the erasure. With FOR UPDATE SKIP LOCKED the sweep takes only the
-- stale sets nobody holds, so a begin never waits for a set at all and no lock order with erasure can close a cycle through the sweep.
-- The other caller, _clarify_more_begin, locks its own set itself after the sweep, so a skipped set there is still waited for in the normal way.

CREATE OR REPLACE FUNCTION public._clarify_topics_sweep(p_owner uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_ids uuid[];
BEGIN
  -- P1733 r6: only the stale sets nobody else holds; the UPDATEs below touch exactly those, so they never wait on a set lock either
  v_ids := ARRAY(SELECT ts.id FROM public.clarify_topic_sets ts -- P1733 r6
                  WHERE ts.owner_id = p_owner AND ts.more_state = 'running' AND ts.more_started_at < now() - interval '5 minutes'
                  ORDER BY ts.id FOR UPDATE SKIP LOCKED); -- P1733 r6
  IF cardinality(v_ids) = 0 THEN -- P1733 r6
    RETURN;
  END IF;
  UPDATE public.mirror_ai_spend s
     SET actual_usd = s.reserved_usd, state = 'settled', settled_at = now()
   WHERE s.state = 'reserved'
     AND s.id IN (SELECT ts.more_spend_id FROM public.clarify_topic_sets ts WHERE ts.id = ANY (v_ids)); -- P1733 r6
  UPDATE public.clarify_topic_sets ts
     SET more_state = 'failed', more_error = 'abandoned', more_runs = LEAST(ts.more_runs + 1, 3), updated_at = now() -- P1733 r4: charged in full, so it counts toward the 3
   WHERE ts.id = ANY (v_ids); -- P1733 r6
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_topics_sweep(uuid) FROM PUBLIC, anon, authenticated;
