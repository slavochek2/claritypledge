-- P1927 /finish review round 1, follow-up: claim_promotion_emails claims exactly the rows it returns, at most p_limit.
--
-- Diffed against: claim_promotion_emails in 20261225191138_p1927_review_fixes.sql. Only the final claim statement
-- changes (IN-subquery -> MATERIALIZED CTE); the expiry and void steps, signature and grants are unchanged.
-- Found by the integration suite: with p_limit 1 a claim set two rows to 'sending' and returned both; the sender used
-- the first, so the second sat in 'sending' until the one-hour expiry closed it as sent without an email.
-- client-safe: claim_promotion_emails is service_role only and called only by the send-event-emails function; its
--   signature, grants and returned columns are unchanged.
BEGIN;

CREATE OR REPLACE FUNCTION public.claim_promotion_emails(p_event uuid DEFAULT NULL, p_limit integer DEFAULT 1, p_after bigint DEFAULT 0)
RETURNS TABLE (id bigint, event_id uuid, profile_id uuid, attempts smallint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- A row claimed over an hour ago and never finished had an unknown result: closed as sent, never sent again.
  UPDATE public.event_promotion_emails o SET status = 'sent', finished_at = now(), last_error = 'result unknown (claim expired)'
   WHERE o.status = 'sending' AND o.claimed_at < now() - interval '1 hour' AND (p_event IS NULL OR o.event_id = p_event);
  UPDATE public.event_promotion_emails o SET status = 'void', finished_at = now(), last_error = 'no longer registered'
   WHERE o.status = 'pending' AND (p_event IS NULL OR o.event_id = p_event)
     AND (NOT EXISTS (SELECT 1 FROM public.event_rsvps r WHERE r.event_id = o.event_id AND r.profile_id = o.profile_id)
          OR EXISTS (SELECT 1 FROM public.events e WHERE e.id = o.event_id AND e.status = 'cancelled'));
  -- The confirmation is sent only before the start, so an owed email after it is void, not 'sent'.
  UPDATE public.event_promotion_emails o SET status = 'void', finished_at = now(), last_error = 'event already started'
   WHERE o.status = 'pending' AND (p_event IS NULL OR o.event_id = p_event)
     AND EXISTS (SELECT 1 FROM public.events e WHERE e.id = o.event_id AND e.datetime <= now());
  -- The pick is a MATERIALIZED CTE, run exactly once. As `WHERE o.id IN (SELECT ... LIMIT n FOR UPDATE SKIP LOCKED)` the
  -- planner may re-run the subquery, and with SKIP LOCKED each run yields the next row: more rows than p_limit were set to
  -- 'sending' while the caller handled only the ones it expected (seen on TEST with p_limit 1: two rows claimed).
  RETURN QUERY
  WITH picked AS MATERIALIZED (
    SELECT q.id FROM public.event_promotion_emails q
     WHERE q.status = 'pending' AND (p_event IS NULL OR q.event_id = p_event) AND q.id > COALESCE(p_after, 0)
     ORDER BY q.id LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 1), 100))
     FOR UPDATE SKIP LOCKED)
  UPDATE public.event_promotion_emails o
     SET status = 'sending', claimed_at = now(), attempts = o.attempts + 1
    FROM picked
   WHERE o.id = picked.id
  RETURNING o.id, o.event_id, o.profile_id, o.attempts;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_promotion_emails(uuid, integer, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_promotion_emails(uuid, integer, bigint) TO service_role;

COMMIT;
