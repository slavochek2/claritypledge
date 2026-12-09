-- diffed against: 20261204082119_p1762_wipe_only_demo_and_no_mfa.sql
-- client-safe: only server-side triggers change; no client calls them.
-- P1762 review round 3: linking Google (or another sign-in) and adding a second sign-in step take the same
-- lock as listing an account, so the two can no longer pass each other. Only those rare writes wait.
SET LOCAL lock_timeout = '2s';

CREATE OR REPLACE FUNCTION public._demo_identity_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.provider <> 'email' THEN
    PERFORM pg_advisory_xact_lock(1762);
    IF public._is_demo_account(NEW.user_id) THEN
      RAISE EXCEPTION 'p1762: a demo account cannot link another sign-in' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public._demo_identity_guard() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._demo_mfa_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(1762);
  IF public._is_demo_account(NEW.user_id) THEN
    RAISE EXCEPTION 'p1762: a demo account cannot add a second sign-in step' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public._demo_mfa_guard() FROM PUBLIC, anon, authenticated;
