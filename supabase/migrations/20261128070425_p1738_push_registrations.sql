-- client-safe: new table and two new functions; nothing existing changes.
-- new function: register_push_token, unregister_push_token
--
-- P1738 Solution 3: the phone registers itself.
--   A signed-in store app stores its push token here. The token is the key, so registering re-points it to the account
--   signed in now: on a shared phone only the current account rings. Each row is bound to the auth session that wrote it
--   (the `session_id` claim of the caller's access token); the push step (Part B) sends only to rows whose session still
--   exists and has not passed its not_after, which covers sign-out here, a global sign-out elsewhere, an expired session
--   and an offline sign-out, none of which runs a client hook.
--   Rows go with the account (foreign key, cascade). Nobody reads or writes the table directly: the two functions below
--   write it as the caller, and only the server role that sends reads it.

CREATE TABLE IF NOT EXISTS public.push_registrations (
  token       text PRIMARY KEY CHECK (length(token) BETWEEN 20 AND 4096 AND token ~ '^[A-Za-z0-9_:-]+$'),
  user_id     uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  session_id  uuid NOT NULL,
  shell       text NOT NULL CHECK (shell IN ('twa', 'capacitor')),
  app_version text CHECK (app_version IS NULL OR app_version ~ '^[0-9]+(\.[0-9]+){0,3}$'),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS push_registrations_user_id_idx ON public.push_registrations (user_id);

ALTER TABLE public.push_registrations ENABLE ROW LEVEL SECURITY;
-- No policies: anon and authenticated have no row access, and no grants either.
REVOKE ALL ON TABLE public.push_registrations FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON TABLE public.push_registrations TO service_role;

COMMENT ON TABLE public.push_registrations IS
  'P1738: push tokens of store-app installs, one row per token, bound to the auth session that registered it. Read only by the server role that sends rings.';

-- ---------------------------------------------------------------------------------------------------------------------
-- register_push_token: the caller's live session registers (or re-points) this phone's token.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.register_push_token(p_token text, p_shell text, p_app_version text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_session uuid := NULLIF((SELECT auth.jwt()) ->> 'session_id', '')::uuid;
BEGIN
  IF v_uid IS NULL OR v_session IS NULL THEN
    RAISE EXCEPTION 'push: not authenticated' USING ERRCODE = '42501';
  END IF;
  -- An access token outlives a sign-out until it expires; a session that is gone may not register.
  IF NOT EXISTS (SELECT 1 FROM auth.sessions s
                  WHERE s.id = v_session AND s.user_id = v_uid AND (s.not_after IS NULL OR s.not_after > now())) THEN
    RAISE EXCEPTION 'push: session ended' USING ERRCODE = '42501';
  END IF;
  -- Postgres caps a regex repeat count at 255, so the length bound is a separate test.
  IF p_token IS NULL OR length(p_token) NOT BETWEEN 20 AND 4096 OR p_token !~ '^[A-Za-z0-9_:-]+$' THEN
    RAISE EXCEPTION 'push: bad token' USING ERRCODE = '22023';
  END IF;
  IF p_shell IS NULL OR p_shell NOT IN ('twa', 'capacitor') THEN
    RAISE EXCEPTION 'push: bad shell' USING ERRCODE = '22023';
  END IF;
  IF p_app_version IS NOT NULL AND p_app_version !~ '^[0-9]+(\.[0-9]+){0,3}$' THEN
    RAISE EXCEPTION 'push: bad app version' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.push_registrations AS r (token, user_id, session_id, shell, app_version)
  VALUES (p_token, v_uid, v_session, p_shell, p_app_version)
  ON CONFLICT (token) DO UPDATE
    SET user_id = EXCLUDED.user_id,
        session_id = EXCLUDED.session_id,
        shell = EXCLUDED.shell,
        app_version = EXCLUDED.app_version,
        updated_at = now();
END;
$$;

REVOKE ALL ON FUNCTION public.register_push_token(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_push_token(text, text, text) TO authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- unregister_push_token: the caller removes this phone's token, only if it is registered to them.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.unregister_push_token(p_token text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'push: not authenticated' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.push_registrations r WHERE r.token = p_token AND r.user_id = v_uid;
END;
$$;

REVOKE ALL ON FUNCTION public.unregister_push_token(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unregister_push_token(text) TO authenticated;
