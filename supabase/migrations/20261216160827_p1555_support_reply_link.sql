-- P1555: the answer's link to its question is no longer a foreign key.
-- diffed against: 20261216154419_p1555_support_agent.sql
-- client-safe: no column, grant or function changes.
-- Why: a table that cascades onto itself stops the test-user clean-up (e2e purge refuses the cycle). Questions and
-- answers are only ever deleted together with their chat, so the rule protected nothing.
ALTER TABLE public.support_messages DROP CONSTRAINT support_messages_reply_to_id_fkey;

-- P1809 (guests as held accounts) refuses every table `authenticated` can read unless it carries this restrictive
-- policy. Guests get no support chat. Works whichever feature lands first; creates, never replaces.
DO $$ DECLARE t text; BEGIN
  IF to_regprocedure('public._is_held_caller()') IS NOT NULL THEN
    FOREACH t IN ARRAY ARRAY['support_chats','support_messages'] LOOP
      IF NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = t AND p.policyname = 'p1809_no_held_accounts') THEN
        EXECUTE format('CREATE POLICY p1809_no_held_accounts ON public.%I AS RESTRICTIVE FOR ALL TO authenticated '
          'USING (NOT (SELECT public._is_held_caller())) WITH CHECK (NOT (SELECT public._is_held_caller()))', t);
      END IF;
    END LOOP;
  END IF;
END $$;
