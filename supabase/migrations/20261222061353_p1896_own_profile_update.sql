-- P1896: members can save their own profile again.
--
-- "Users can update own profile" (P571) read public.profiles inside its own WITH CHECK. That worked while every SELECT
-- policy on profiles was a plain expression. P1809 added one that contains a sub-select, and Postgres then refuses every
-- direct UPDATE by a signed-in member: 42P17 "infinite recursion detected in policy for relation profiles".
-- The look-up moves into a SECURITY DEFINER function, which the policies do not re-enter. Who may change what is the same:
-- only your own row, and never is_test_account. STABLE, so it reads the row as it was before this UPDATE.
--
-- new function: public._own_is_test_account(), answers only about the caller.
-- client-safe: no signature, column or grant a client uses changes.
-- Give up rather than queue every profile read behind this change.
SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public._own_is_test_account()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT p.is_test_account FROM public.profiles p WHERE p.id = auth.uid() $$;
REVOKE ALL ON FUNCTION public._own_is_test_account() FROM PUBLIC;
-- anon too: the policy applies to every role, and a signed-out UPDATE must still match no rows rather than fail.
GRANT EXECUTE ON FUNCTION public._own_is_test_account() TO anon, authenticated, service_role;

ALTER POLICY "Users can update own profile" ON public.profiles
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id AND is_test_account = public._own_is_test_account());
