-- P1555: support_daily moves off 03:41 UTC, the minute push_registrations_sweep already runs in.
-- diffed against: 20261216154419_p1555_support_agent.sql
-- client-safe: one cron job's schedule only.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('support_daily', '47 3 * * *', 'SELECT public.support_daily()');
  ELSE
    RAISE WARNING 'support_daily: pg_cron is missing, the job is not scheduled';
  END IF;
END $$;
