-- client-safe: register_push_token keeps its signature, grants and result and now runs one call per account at a time;
-- unregister_push_token keeps its signature and grants and removes a row only for the session that registered it.
--
-- diffed against: register_push_token: 20261128071832_p1738_push_registrations_fix_1.sql (its newest definition)
-- diffed against: unregister_push_token: 20261128070425_p1738_push_registrations.sql (its newest definition)
--
-- P1738 review round 2 on the phone-registration functions.
--   F1 Two registrations of one account at the same moment could each see 9 other phones and keep them all, leaving 11.
--      An advisory lock per account, held to the end of the transaction, runs them one after the other.
--   F2 A late unregister from a session that has since ended (the phone signed out, then signed in again and
--      re-registered the same token) deleted the newer session's row, so the phone stopped ringing. Unregister now
--      matches the caller's session as well as the account.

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
  IF v_uid IS NULL OR v_session IS NULL OR COALESCE(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false) THEN
    RAISE EXCEPTION 'push: not authenticated' USING ERRCODE = '42501';
  END IF;
  -- An access token outlives a sign-out until it expires; a session that is gone may not register.
  IF NOT EXISTS (SELECT 1 FROM auth.sessions s
                  WHERE s.id = v_session AND s.user_id = v_uid AND (s.not_after IS NULL OR s.not_after > now())) THEN
    RAISE EXCEPTION 'push: session ended' USING ERRCODE = '42501';
  END IF;
  -- F1: one registration per account at a time, so two at once cannot both keep 9 others and leave 11.
  PERFORM pg_advisory_xact_lock(hashtextextended('p1738.push_registrations:' || v_uid::text, 0));
  -- Postgres caps a regex repeat count at 255, so the length bound is a separate test.
  IF p_token IS NULL OR length(p_token) NOT BETWEEN 20 AND 1024 OR p_token !~ '^[A-Za-z0-9_:.-]+$' THEN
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
    SET created_at = CASE WHEN r.user_id = EXCLUDED.user_id THEN r.created_at ELSE now() END,
        user_id = EXCLUDED.user_id,
        session_id = EXCLUDED.session_id,
        shell = EXCLUDED.shell,
        app_version = EXCLUDED.app_version,
        updated_at = now();

  -- R6: drop this account's phones whose session has ended.
  DELETE FROM public.push_registrations r
   WHERE r.user_id = v_uid
     AND NOT EXISTS (SELECT 1 FROM auth.sessions s
                      WHERE s.id = r.session_id AND s.user_id = v_uid AND (s.not_after IS NULL OR s.not_after > now()));
  -- R3: keep this phone and the account's 9 other most recently registered phones.
  DELETE FROM public.push_registrations r
   WHERE r.user_id = v_uid
     AND r.token <> p_token
     AND r.token NOT IN (SELECT k.token FROM public.push_registrations k
                          WHERE k.user_id = v_uid AND k.token <> p_token
                          ORDER BY k.updated_at DESC, k.token
                          LIMIT 9);
END;
$$;

REVOKE ALL ON FUNCTION public.register_push_token(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_push_token(text, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.unregister_push_token(p_token text)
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
  DELETE FROM public.push_registrations r
   WHERE r.token = p_token AND r.user_id = v_uid AND r.session_id = v_session;
END;
$$;

REVOKE ALL ON FUNCTION public.unregister_push_token(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unregister_push_token(text) TO authenticated;
