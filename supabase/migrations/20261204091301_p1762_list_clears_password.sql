-- diffed against: 20261204081100_p1762_demo_guards_tighten.sql
-- client-safe: only a server-side trigger changes; no client calls it.
-- P1762 review round 2 follow-up. The sign-in system gives every new account a random password hash,
-- so "has no password" can never be true and refused every demo account. Instead, listing an account
-- wipes its password, so no password works for it; only the demo function can sign it in. Accounts with
-- another sign-in method (Google and others) are still refused.
SET LOCAL lock_timeout = '2s';

CREATE OR REPLACE FUNCTION public._demo_list_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(1762);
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
