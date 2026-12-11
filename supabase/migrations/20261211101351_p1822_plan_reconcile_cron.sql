-- Migration: P1822 — the daily plan reconcile: pg_cron -> pg_net -> stripe-webhook (x-plan-reconcile)
-- Spec: features/p1822_plan_record_limits_and_upgrade_prompts.md (Solution item 3, "daily reconcile")
-- Pattern: 20261124031404_p1711_room_calls.sql section 5 (vault lookup at run time).
-- Vault secrets (set by hand per environment): plan_reconcile_url, plan_reconcile_secret; the gateway JWT reuses
--   chat_call_anon_key (stripe-webhook is deployed without JWT verification, so it is not the boundary; the secret is).
-- -- new function: _plan_call_reconcile (no earlier definition).
-- client-safe: adds a scheduled job only.

CREATE OR REPLACE FUNCTION public._plan_call_reconcile()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_url    text;
  v_secret text;
  v_jwt    text;
BEGIN
  SELECT decrypted_secret INTO v_url    FROM vault.decrypted_secrets WHERE name = 'plan_reconcile_url';
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'plan_reconcile_secret';
  SELECT decrypted_secret INTO v_jwt    FROM vault.decrypted_secrets WHERE name = 'chat_call_anon_key';
  IF v_url IS NULL OR v_secret IS NULL THEN
    RAISE WARNING '_plan_call_reconcile: vault config missing (url: %, secret: %), skipping',
      (v_url IS NOT NULL), (v_secret IS NOT NULL);
    RETURN;
  END IF;
  PERFORM net.http_post(
    url     := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'Authorization', 'Bearer ' || COALESCE(v_jwt, ''),
                                  'x-plan-reconcile', v_secret),
    body    := '{}'::jsonb,
    timeout_milliseconds := 50000);
END;
$$;
REVOKE ALL ON FUNCTION public._plan_call_reconcile() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule('plan_reconcile')
      WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'plan_reconcile');
    PERFORM cron.schedule('plan_reconcile', '17 3 * * *', $job$ SELECT public._plan_call_reconcile(); $job$);
  END IF;
END $$;
