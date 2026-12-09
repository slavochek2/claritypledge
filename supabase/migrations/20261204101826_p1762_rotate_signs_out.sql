-- diffed against: 20261204100704_p1762_off_sweep_and_retire.sql
-- client-safe: only server-side triggers change; no client calls them.
-- P1762 review round 4.
--  * An account that already has a second sign-in step (MFA) cannot be listed.
--  * Changing a demo password signs that account out, so a leaked password stops working at once.
SET LOCAL lock_timeout = '2s';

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
  IF EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = NEW.user_id) THEN
    RAISE EXCEPTION 'p1762: a demo account has no second sign-in step' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    -- Not listed yet, so the auth.users guard lets this through.
    UPDATE auth.users SET encrypted_password = '' WHERE id = NEW.user_id;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public._demo_list_guard() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._demo_rotate() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.pw_hash IS DISTINCT FROM OLD.pw_hash THEN
    PERFORM public._demo_sign_out(ARRAY[NEW.user_id]);
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public._demo_rotate() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS demo_rotate ON public.demo_accounts;
CREATE TRIGGER demo_rotate AFTER UPDATE OF pw_hash ON public.demo_accounts
  FOR EACH ROW EXECUTE FUNCTION public._demo_rotate();
