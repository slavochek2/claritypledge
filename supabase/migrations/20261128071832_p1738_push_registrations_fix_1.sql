-- client-safe: register_push_token keeps its signature, grants and result; it accepts a dot in a token, refuses a token over
-- 1024 characters and an anonymous account, keeps at most 10 phones per account and drops the account's phones whose
-- session has ended.
--
-- diffed against: register_push_token: 20261128070425_p1738_push_registrations.sql (its newest definition)
--
-- P1738 review round 1 on the phone-registration table.
--   R1 Token shape: a token may contain a dot (the push provider does not promise its character set), and is at most 1024
--      characters, well under the primary-key index's entry limit (a 4096-byte token could fail at the insert).
--   R2 The server role keeps only SELECT and DELETE: Supabase's default privileges also gave it INSERT and UPDATE, which
--      would let it write a row without the live-session check.
--   R3 At most 10 phones per account: registering an 11th drops that account's least recently registered one (never the phone
--      registering), so one account cannot fill the table or multiply the sends of a single ring.
--   R4 An anonymous account (if anonymous sign-in is ever turned on) may not register a phone.
--   R5 A token that moves to another account gets a fresh created_at, so the row no longer shows the previous account's
--      registration time.
--   R6 Registering also removes this account's phones whose session has ended, so rows of signed-out sessions do not
--      pile up until a send finds them.

ALTER TABLE public.push_registrations DROP CONSTRAINT IF EXISTS push_registrations_token_check;
ALTER TABLE public.push_registrations ADD CONSTRAINT push_registrations_token_check
  CHECK (length(token) BETWEEN 20 AND 1024 AND token ~ '^[A-Za-z0-9_:.-]+$');

REVOKE ALL ON TABLE public.push_registrations FROM service_role;
GRANT SELECT, DELETE ON TABLE public.push_registrations TO service_role;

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
