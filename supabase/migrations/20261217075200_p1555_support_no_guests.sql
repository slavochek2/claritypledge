-- P1555 review: a meeting guest (anonymous account) never sees Support.
-- diffed against: 20261216154419_p1555_support_agent.sql
-- client-safe: replaces one function body, same signature and grants.
CREATE OR REPLACE FUNCTION public._support_visible(p_uid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p_uid IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_uid)
     AND NOT COALESCE((SELECT u.is_anonymous FROM auth.users u WHERE u.id = p_uid), false) -- P1809: a meeting guest
     AND NOT EXISTS (SELECT 1 FROM public.demo_accounts d WHERE d.user_id = p_uid) -- shared accounts: the next visitor would read it
     AND COALESCE((SELECT s.visibility = 'everyone'
                       OR (s.visibility = 'testers' AND EXISTS (SELECT 1 FROM public.support_testers t WHERE t.profile_id = p_uid))
                     FROM public.support_settings s WHERE s.id), false)
$$;
