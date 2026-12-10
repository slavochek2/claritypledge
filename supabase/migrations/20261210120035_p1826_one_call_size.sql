-- diffed against: 20261209160914_p1787_call_limits.sql (_chat_call_limits: only the first value, 8 -> 90)
-- client-safe: P1826 raises the chat-call size from 8 to 90, the same as event meetings and the account total.
-- One size for every call until pricing splits limits by paid and free accounts. The monthly minute and data
-- budgets stay the brake on cost. Only the first value of _chat_call_limits() changes.

CREATE OR REPLACE FUNCTION public._chat_call_limits()
RETURNS TABLE (
  people_per_call integer,
  people_account integer,
  month_minutes integer,
  month_mb numeric,
  person_minutes integer,
  passes_per_5min integer,
  call_minutes integer,
  sweep_stale interval,
  person_mb numeric,
  idle_stale interval,
  event_people_per_call integer,
  event_open_before interval,
  event_grace_after interval,
  event_max_duration interval
)
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT 90, 90, 4500, 45000::numeric, 450, 6, 180, interval '3 minutes', 4500::numeric, interval '20 minutes',
         90, interval '45 minutes', interval '15 minutes', interval '180 minutes';
$$;
REVOKE ALL ON FUNCTION public._chat_call_limits() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE l record;
BEGIN
  SELECT * INTO l FROM public._chat_call_limits();
  IF l.people_per_call <> 90 OR l.event_people_per_call <> l.people_per_call THEN
    RAISE EXCEPTION 'P1826: chat and event call sizes must both be 90 (got %, %)', l.people_per_call, l.event_people_per_call;
  END IF;
END $$;
