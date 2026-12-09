-- diffed against: 20261204073304_p1762_demo_login.sql
-- client-safe: only server-side triggers and a cron function change; no client calls these.
-- P1762 review round 1: tighter guards and a safer daily wipe.
--  * Listing an account and making someone an admin take the same lock, so two writes at once cannot both pass.
--  * Only an account with no password and no other sign-in method may be listed.
--  * The wipe takes positions the demo accounts gave, and deletes a point only when nobody else holds a position on it.

CREATE OR REPLACE FUNCTION public._demo_list_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(1762);
  IF EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = NEW.user_id AND COALESCE(p.is_admin, false)) THEN
    RAISE EXCEPTION 'p1762: an admin cannot be a demo account' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM auth.users u WHERE u.id = NEW.user_id AND COALESCE(u.encrypted_password, '') <> '')
     OR EXISTS (SELECT 1 FROM auth.identities i WHERE i.user_id = NEW.user_id AND i.provider <> 'email') THEN
    RAISE EXCEPTION 'p1762: a demo account has no password and no other sign-in method' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public._demo_list_guard() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._demo_profile_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF COALESCE(NEW.is_admin, false) THEN
    PERFORM pg_advisory_xact_lock(1762);
    IF public._is_demo_account(NEW.id) THEN
      RAISE EXCEPTION 'p1762: a demo account cannot be an admin' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public._demo_profile_guard() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._demo_daily_wipe() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM public.chat_messages m WHERE m.author_id IN (SELECT d.user_id FROM public.demo_accounts d);
  DELETE FROM public.stories s WHERE s.author_id IN (SELECT d.user_id FROM public.demo_accounts d);
  DELETE FROM public.point_positions pp WHERE pp.user_id IN (SELECT d.user_id FROM public.demo_accounts d);
  DELETE FROM public.points p
   WHERE p.first_validator_id IN (SELECT d.user_id FROM public.demo_accounts d)
     AND NOT EXISTS (SELECT 1 FROM public.point_positions pp WHERE pp.point_id = p.id);
END $$;
REVOKE ALL ON FUNCTION public._demo_daily_wipe() FROM PUBLIC, anon, authenticated;
