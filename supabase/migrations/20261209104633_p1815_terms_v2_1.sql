-- Terms version v2.0 -> v2.1 (P1815: the terms name a third kind of email, notifications, which a person can turn off).
--
-- new function body: consume_pending_terms_acceptance(text) records only v2.1 from now on.
-- client-safe: same signature, same grants, same return type; only the pinned literal changes.
-- A pending intent minted for v2.0 is refused (NULL, consumed); the notice banner then asks for v2.1.
-- v2.1 is a NOTICE version (terms-changes.ts requiresConsent: false).
-- diffed against: 20261203062918_event_names_terms_v2_0.sql - that body with the single literal changed.
CREATE OR REPLACE FUNCTION public.consume_pending_terms_acceptance(p_nonce text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  c_current_version CONSTANT text := 'v2.1';
  v_uid     uuid := auth.uid();
  v_pending jsonb;
  v_version text;
  v_issued  timestamptz;
  v_headers json;
BEGIN
  IF v_uid IS NULL OR p_nonce IS NULL OR length(p_nonce) < 32 THEN
    RETURN NULL;
  END IF;

  SELECT u.raw_app_meta_data -> 'pending_terms'
    INTO v_pending
    FROM auth.users u
   WHERE u.id = v_uid
     AND u.email_confirmed_at IS NOT NULL
   FOR UPDATE;

  IF v_pending IS NULL OR jsonb_typeof(v_pending) <> 'object' THEN
    RETURN NULL;
  END IF;

  -- Not this link's intent: leave it alone (it expires on its own).
  IF (v_pending ->> 'nonce') IS DISTINCT FROM p_nonce THEN
    RETURN NULL;
  END IF;

  -- Consume: whatever happens below, this intent is never read again.
  UPDATE auth.users
     SET raw_app_meta_data = raw_app_meta_data - 'pending_terms'
   WHERE id = v_uid;

  v_version := v_pending ->> 'version';
  IF v_version IS DISTINCT FROM c_current_version THEN
    RETURN NULL;
  END IF;
  BEGIN
    v_issued := (v_pending ->> 'issued_at')::timestamptz;
  EXCEPTION WHEN others THEN
    RETURN NULL;
  END;
  IF v_issued IS NULL OR v_issued < now() - interval '1 hour' OR v_issued > now() + interval '5 minutes' THEN
    RETURN NULL;
  END IF;

  BEGIN
    v_headers := current_setting('request.headers', true)::json;
  EXCEPTION WHEN others THEN
    v_headers := NULL;
  END;

  INSERT INTO public.terms_acceptances (user_id, terms_version, user_agent, acceptance_mode)
  VALUES (v_uid, v_version, left(v_headers ->> 'user-agent', 500), 'explicit')
  ON CONFLICT (user_id, terms_version) DO NOTHING;

  RETURN v_version;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_pending_terms_acceptance(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.consume_pending_terms_acceptance(text) FROM anon;
GRANT EXECUTE ON FUNCTION public.consume_pending_terms_acceptance(text) TO authenticated, service_role;
