-- diffed against: 20261204081100_p1762_demo_guards_tighten.sql
-- client-safe: only server-side triggers and a cron function change; no client calls these.
-- P1762 review round 2.
SET LOCAL lock_timeout = '2s';
--  * The daily wipe removes only what the demo accounts did between themselves. A demo message is removed
--    only in a direct chat whose two members are both demo accounts; a demo story only when nobody else has
--    verified it, added it to a canvas or linked it to a chat. Deleting more would cascade into real people's rows.
--  * A demo account cannot add a second sign-in step (MFA): that would lock the next reviewer out.

CREATE OR REPLACE FUNCTION public._demo_daily_wipe() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM public.chat_messages m
   USING public.chat_conversations c
   WHERE m.conversation_id = c.id AND c.kind = 'dm'
     AND public._is_demo_account(c.dm_user_a) AND public._is_demo_account(c.dm_user_b);
  DELETE FROM public.stories s
   WHERE s.author_id IN (SELECT d.user_id FROM public.demo_accounts d)
     AND NOT EXISTS (SELECT 1 FROM public.story_verifications v WHERE v.story_id = s.id)
     AND NOT EXISTS (SELECT 1 FROM public.canvas_added_stories a WHERE a.story_id = s.id)
     AND NOT EXISTS (SELECT 1 FROM public.point_chat_stories p WHERE p.story_id = s.id);
  DELETE FROM public.point_positions pp WHERE pp.user_id IN (SELECT d.user_id FROM public.demo_accounts d);
  DELETE FROM public.points p
   WHERE p.first_validator_id IN (SELECT d.user_id FROM public.demo_accounts d)
     AND NOT EXISTS (SELECT 1 FROM public.point_positions pp WHERE pp.point_id = p.id);
END $$;
REVOKE ALL ON FUNCTION public._demo_daily_wipe() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._demo_mfa_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF public._is_demo_account(NEW.user_id) THEN
    RAISE EXCEPTION 'p1762: a demo account cannot add a second sign-in step' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public._demo_mfa_guard() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS demo_mfa_guard ON auth.mfa_factors;
CREATE TRIGGER demo_mfa_guard BEFORE INSERT ON auth.mfa_factors
  FOR EACH ROW EXECUTE FUNCTION public._demo_mfa_guard();
