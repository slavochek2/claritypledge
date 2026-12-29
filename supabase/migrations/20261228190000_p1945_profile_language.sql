-- P1945 A7: the language a member uses the app in, for what the server writes to them (push text, AI answers).
--
-- client-safe: additive nullable column and one new function; nothing existing is redefined.
--
-- The column is not granted to anyone (P877: a new profiles column is not readable by anon/authenticated until granted):
-- which language a person reads is not for other members to see. The person's own device reads and writes it through
-- sync_my_language; servers read it with the service role.

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS preferred_language text;

-- The shape of a language tag, not the list of languages: a new language must not need a migration.
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_preferred_language_shape;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_preferred_language_shape
  CHECK (preferred_language IS NULL OR preferred_language ~ '^[a-z]{2,3}(-[A-Z][A-Za-z]{1,3})?$');

COMMENT ON COLUMN public.profiles.preferred_language IS
  'P1945: the app language of the member, as in src/i18n/languages.ts. NULL: never opened since languages exist, read as English.';

-- new function
-- One request settles sign-in: a language chosen on the device wins; else the profile's own; else the detected one is
-- kept. Returns the language the device should show, or NULL when there is no profile yet.
-- The rule sits in the UPDATE itself: a second device's answer that arrives in between is seen, not overwritten.
CREATE OR REPLACE FUNCTION public.sync_my_language(p_language text, p_chosen boolean)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_kept text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'sign in required' USING ERRCODE = '42501';
  END IF;
  IF p_language IS NULL THEN
    RAISE EXCEPTION 'a language is required' USING ERRCODE = '22004';
  END IF;
  UPDATE public.profiles SET preferred_language = p_language
   WHERE id = v_uid
     AND (preferred_language IS NULL OR (coalesce(p_chosen, false) AND preferred_language <> p_language));
  SELECT preferred_language INTO v_kept FROM public.profiles WHERE id = v_uid;
  RETURN v_kept;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_my_language(text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_my_language(text, boolean) TO authenticated;

-- new function
-- The language of each of these people, as {id: tag}; a person without one is left out. For the words of a push notification.
CREATE OR REPLACE FUNCTION public.languages_of(p_ids uuid[])
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce(jsonb_object_agg(p.id, p.preferred_language), '{}'::jsonb)
    FROM public.profiles p
   WHERE p.id = ANY (p_ids) AND p.preferred_language IS NOT NULL;
$$;

REVOKE ALL ON FUNCTION public.languages_of(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.languages_of(uuid[]) TO service_role;
