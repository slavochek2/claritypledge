-- P1892: Free is 5 hours of meetings a month, not 7.5 (founder, 2026-12-22). Premium stays at 30.
-- diffed against: 20261222073413_p1892_meeting_hours.sql (_plan_limits: one number, 450 -> 300)
-- client-safe: P1892 — same signature and return type, no client reads it directly; a running call is never ended for
--   the monthly limit, so nobody is cut off by the lower number.
CREATE OR REPLACE FUNCTION public._plan_limits()
RETURNS TABLE (
  free_call_minutes       integer,
  free_people_per_call    integer,
  grace_minutes           integer,
  free_meeting_minutes    integer,
  premium_meeting_minutes integer,
  free_mirror_replies     integer,
  premium_mirror_replies  integer
)
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  -- The pricing page's numbers (P1794, P1892): 45 minutes, 2 people, 5 and 30 hours, 50 and 500 messages.
  SELECT 45, 2, 5, 300, 1800, 50, 500;
$$;
REVOKE ALL ON FUNCTION public._plan_limits() FROM PUBLIC, anon, authenticated;
