-- client-safe: register_push_token keeps its signature, grants and result; it now takes the per-account lock before
-- checking that the caller's session is live.
--
-- diffed against: register_push_token: 20261128072752_p1738_push_registrations_fix_2.sql (its newest definition)
--
-- P1738 review round 3 on the phone-registration functions.
--   F3 The session check ran before the per-account lock. A registration from an older session could pass the check,
--      queue behind a newer session's registration of the same phone, and run after that older session had signed
--      out: it re-bound the phone to the ended session and its own clean-up then deleted the row, so the phone lost
--      its registration while the call reported success. With the lock first, the waiting call checks the session
--      after the wait and is refused ('push: session ended').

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
  -- F1: one registration per account at a time, so two at once cannot both keep 9 others and leave 11.
  -- F3: taken before the session check, so a call that waited here sees a sign-out that happened while it waited.
  PERFORM pg_advisory_xact_lock(hashtextextended('p1738.push_registrations:' || v_uid::text, 0));
  -- An access token outlives a sign-out until it expires; a session that is gone may not register.
  IF NOT EXISTS (SELECT 1 FROM auth.sessions s
                  WHERE s.id = v_session AND s.user_id = v_uid AND (s.not_after IS NULL OR s.not_after > now())) THEN
    RAISE EXCEPTION 'push: session ended' USING ERRCODE = '42501';
  END IF;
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
