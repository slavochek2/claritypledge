-- diffed against: 20261204091301_p1762_list_clears_password.sql
-- client-safe: only server-side triggers and a cron job change; no client calls them.
-- P1762 review round 3.
--  * A sign-in that lands at the same moment as switch-off can make a session after the sweep.
--    A sweep every minute signs the demo accounts out again while the switch is off.
--  * A listed row cannot be pointed at another account (that would skip the password wipe).
--  * Taking an account off the list signs it out.
SET LOCAL lock_timeout = '2s';

CREATE OR REPLACE FUNCTION public._demo_sign_out(p_ids uuid[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM auth.refresh_tokens r WHERE r.user_id::uuid = ANY(p_ids);
  DELETE FROM auth.sessions s WHERE s.user_id = ANY(p_ids);
END $$;
REVOKE ALL ON FUNCTION public._demo_sign_out(uuid[]) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._demo_off_sweep() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.demo_login_enabled() THEN
    PERFORM public._demo_sign_out(ARRAY(SELECT d.user_id FROM public.demo_accounts d));
  END IF;
END $$;
REVOKE ALL ON FUNCTION public._demo_off_sweep() FROM PUBLIC, anon, authenticated;

DO $$ BEGIN
  PERFORM cron.unschedule('p1762_demo_off_sweep') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'p1762_demo_off_sweep');
  PERFORM cron.schedule('p1762_demo_off_sweep', '* * * * *', $job$ SELECT public._demo_off_sweep(); $job$);
END $$;

CREATE OR REPLACE FUNCTION public._demo_list_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(1762);
  IF TG_OP = 'UPDATE' AND NEW.user_id <> OLD.user_id THEN
    RAISE EXCEPTION 'p1762: a demo row cannot be moved to another account' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = NEW.user_id AND COALESCE(p.is_admin, false)) THEN
    RAISE EXCEPTION 'p1762: an admin cannot be a demo account' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM auth.identities i WHERE i.user_id = NEW.user_id AND i.provider <> 'email') THEN
    RAISE EXCEPTION 'p1762: a demo account has no other sign-in method' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    -- Not listed yet, so the auth.users guard lets this through.
    UPDATE auth.users SET encrypted_password = '' WHERE id = NEW.user_id;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public._demo_list_guard() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._demo_retire() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public._demo_sign_out(ARRAY[OLD.user_id]);
  RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION public._demo_retire() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS demo_retire ON public.demo_accounts;
CREATE TRIGGER demo_retire AFTER DELETE ON public.demo_accounts
  FOR EACH ROW EXECUTE FUNCTION public._demo_retire();
