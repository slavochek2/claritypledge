-- diffed against: 20261210120035_p1826_one_call_size.sql (_chat_call_limits: people_per_call and event_people_per_call 90 -> 30)
-- client-safe: P1827 sets every call (chat call and event meeting) to at most 30 people. The account total stays 90,
-- so one full call leaves room for two more. Founder 2026-12-10: realistic groups are up to 20.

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
  SELECT 30, 90, 4500, 45000::numeric, 450, 6, 180, interval '3 minutes', 4500::numeric, interval '20 minutes',
         30, interval '45 minutes', interval '15 minutes', interval '180 minutes';
$$;
REVOKE ALL ON FUNCTION public._chat_call_limits() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE l record;
BEGIN
  SELECT * INTO l FROM public._chat_call_limits();
  IF l.people_per_call <> 30 OR l.event_people_per_call <> 30 OR l.people_account <> 90 THEN
    RAISE EXCEPTION 'P1827: call sizes must both be 30 and the account total 90 (got %, %, %)',
      l.people_per_call, l.event_people_per_call, l.people_account;
  END IF;
END $$;
