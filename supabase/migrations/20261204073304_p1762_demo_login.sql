-- new function
-- P1762: the demo login Google's reviewers use. Ordinary accounts with fake names (founder, 2026-12-04, design A).
-- client-safe: two new service-only tables and service-only functions; triggers refuse changes to listed accounts only.
-- new tables, new functions, new triggers, one cron job.
--
-- What this file does, in order:
--   1. demo_accounts: the one list. Each row is an account id and the keyed hash of its own password.
--   2. demo_login_switch: one row, on or off. Off by default, so a fresh database refuses every demo sign-in.
--   3. Guards: for a listed account the database refuses becoming an admin, a new email or password,
--      a linked Google (or other) identity, and deleting the account. Listing an admin is refused too.
--   4. demo_login_lookup / demo_login_set: the only two ways in, both for the service role only.
--   5. A daily wipe of what the demo accounts wrote, so the next reviewer starts clean.
--
-- Auth-table triggers RAISE on purpose: the refusal IS the product here, and it fires only for listed ids.
SET LOCAL lock_timeout = '2s';

-- 1. The list.
CREATE TABLE IF NOT EXISTS public.demo_accounts (
  user_id  uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE RESTRICT,
  pw_hash  text NOT NULL CHECK (pw_hash ~ '^[0-9a-f]{64}$'),
  added_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.demo_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.demo_accounts FROM PUBLIC, anon, authenticated;

-- 2. The switch.
CREATE TABLE IF NOT EXISTS public.demo_login_switch (
  id         boolean PRIMARY KEY DEFAULT true CHECK (id),
  enabled    boolean NOT NULL DEFAULT false,
  changed_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.demo_login_switch (id) VALUES (true) ON CONFLICT DO NOTHING;
ALTER TABLE public.demo_login_switch ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.demo_login_switch FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._is_demo_account(p_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.demo_accounts d WHERE d.user_id = p_id);
$$;
REVOKE ALL ON FUNCTION public._is_demo_account(uuid) FROM PUBLIC, anon, authenticated;

-- 3. Guards.
-- Listing an admin is refused.
CREATE OR REPLACE FUNCTION public._demo_list_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = NEW.user_id AND COALESCE(p.is_admin, false)) THEN
    RAISE EXCEPTION 'p1762: an admin cannot be a demo account' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public._demo_list_guard() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS demo_list_guard ON public.demo_accounts;
CREATE TRIGGER demo_list_guard BEFORE INSERT OR UPDATE ON public.demo_accounts
  FOR EACH ROW EXECUTE FUNCTION public._demo_list_guard();

-- A listed account never becomes an admin, whoever writes it (the P878 guard covers client writes only).
CREATE OR REPLACE FUNCTION public._demo_profile_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF COALESCE(NEW.is_admin, false) AND public._is_demo_account(NEW.id) THEN
    RAISE EXCEPTION 'p1762: a demo account cannot be an admin' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public._demo_profile_guard() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS demo_profile_guard ON public.profiles;
CREATE TRIGGER demo_profile_guard BEFORE INSERT OR UPDATE OF is_admin ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public._demo_profile_guard();

-- No new email or password, and no deleting the account. To retire one, take it off the list first.
CREATE OR REPLACE FUNCTION public._demo_auth_user_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public._is_demo_account(OLD.id) THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'p1762: a demo account cannot be deleted' USING ERRCODE = '42501';
  END IF;
  IF NEW.email IS DISTINCT FROM OLD.email OR NEW.email_change IS DISTINCT FROM OLD.email_change
     OR COALESCE(NEW.encrypted_password, '') IS DISTINCT FROM COALESCE(OLD.encrypted_password, '')
     OR NEW.phone IS DISTINCT FROM OLD.phone THEN
    RAISE EXCEPTION 'p1762: a demo account cannot change its email, password or phone' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public._demo_auth_user_guard() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS demo_auth_user_guard ON auth.users;
CREATE TRIGGER demo_auth_user_guard BEFORE UPDATE OR DELETE ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public._demo_auth_user_guard();

-- No Google or other identity can be linked: only the email identity it was made with.
CREATE OR REPLACE FUNCTION public._demo_identity_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.provider <> 'email' AND public._is_demo_account(NEW.user_id) THEN
    RAISE EXCEPTION 'p1762: a demo account cannot link another sign-in' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public._demo_identity_guard() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS demo_identity_guard ON auth.identities;
CREATE TRIGGER demo_identity_guard BEFORE INSERT OR UPDATE ON auth.identities
  FOR EACH ROW EXECUTE FUNCTION public._demo_identity_guard();

-- 4. The only ways in, for the sign-in function.
-- Finds a listed account by its current email. Returns nothing for anything else, so the caller cannot
-- tell an unknown email from an unlisted one.
CREATE OR REPLACE FUNCTION public.demo_login_lookup(p_email text)
RETURNS TABLE (user_id uuid, email text, pw_hash text, enabled boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT d.user_id, u.email::text, d.pw_hash, s.enabled
    FROM public.demo_accounts d
    JOIN auth.users u ON u.id = d.user_id
    CROSS JOIN public.demo_login_switch s
   WHERE lower(u.email) = lower(trim(p_email))
     AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = d.user_id AND COALESCE(p.is_admin, false));
$$;
REVOKE ALL ON FUNCTION public.demo_login_lookup(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.demo_login_lookup(text) TO service_role;

CREATE OR REPLACE FUNCTION public.demo_login_enabled() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE((SELECT s.enabled FROM public.demo_login_switch s), false);
$$;
REVOKE ALL ON FUNCTION public.demo_login_enabled() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.demo_login_enabled() TO service_role;

-- Turning it off sets the switch first, then signs every demo account out. The sign-in function reads the
-- switch again after it has a session, and signs that one out if the switch is off by then.
CREATE OR REPLACE FUNCTION public.demo_login_set(p_enabled boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_enabled IS NULL THEN RAISE EXCEPTION 'p1762: on or off' USING ERRCODE = '22023'; END IF;
  UPDATE public.demo_login_switch SET enabled = p_enabled, changed_at = now() WHERE id;
  IF NOT p_enabled THEN
    DELETE FROM auth.sessions s WHERE s.user_id IN (SELECT d.user_id FROM public.demo_accounts d);
    DELETE FROM auth.refresh_tokens r WHERE r.user_id::uuid IN (SELECT d.user_id FROM public.demo_accounts d);
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.demo_login_set(boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.demo_login_set(boolean) TO service_role;

-- 5. The daily wipe: what the demo accounts wrote goes, so the next reviewer starts clean.
-- Their profiles (fake names) stay.
CREATE OR REPLACE FUNCTION public._demo_daily_wipe() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM public.chat_messages m WHERE m.author_id IN (SELECT d.user_id FROM public.demo_accounts d);
  DELETE FROM public.stories s WHERE s.author_id IN (SELECT d.user_id FROM public.demo_accounts d);
  DELETE FROM public.points p WHERE p.first_validator_id IN (SELECT d.user_id FROM public.demo_accounts d);
END $$;
REVOKE ALL ON FUNCTION public._demo_daily_wipe() FROM PUBLIC, anon, authenticated;

DO $$ BEGIN
  PERFORM cron.unschedule('p1762_demo_daily_wipe') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'p1762_demo_daily_wipe');
  PERFORM cron.schedule('p1762_demo_daily_wipe', '17 3 * * *', $job$ SELECT public._demo_daily_wipe(); $job$);
END $$;
