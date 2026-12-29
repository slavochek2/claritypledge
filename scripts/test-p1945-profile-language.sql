-- P1945 A7: whose language wins when a member signs in, and who may read it.
-- Runs in ONE transaction and ROLLS BACK. TEST DB only.
--   scripts/test-p1945-profile-language.sh [--with-migration]

BEGIN;

DO $t$
DECLARE
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  got text;
  who jsonb;
BEGIN
  INSERT INTO auth.users (id, instance_id, aud, role, email, email_confirmed_at, created_at, updated_at)
  SELECT z, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p1945t-' || left(z::text, 8) || '@example.invalid', now(), now(), now() FROM unnest(ARRAY[a, b]) z;
  INSERT INTO public.profiles (id, name, email, slug)
  VALUES (a, 'P1945 Ana', 'p1945t-' || left(a::text, 8) || '@example.invalid', 'p1945t-' || left(a::text, 8));
  -- auth.users may make a profile by itself: Ben must have none.
  DELETE FROM public.profiles WHERE id = b;

  who := jsonb_build_object('sub', a, 'role', 'authenticated');
  PERFORM set_config('request.jwt.claims', who::text, true);
  SET LOCAL ROLE authenticated;

  got := public.sync_my_language('th', false);
  IF got IS DISTINCT FROM 'th' THEN RAISE EXCEPTION 'FAIL 1: a detected language is kept when there is none: %', got; END IF;
  got := public.sync_my_language('de', false);
  IF got IS DISTINCT FROM 'th' THEN RAISE EXCEPTION 'FAIL 2: a detected language must not replace the profile''s: %', got; END IF;
  got := public.sync_my_language('de', true);
  IF got IS DISTINCT FROM 'de' THEN RAISE EXCEPTION 'FAIL 3: a chosen language replaces it: %', got; END IF;
  got := public.sync_my_language('pt-BR', NULL);
  IF got IS DISTINCT FROM 'de' THEN RAISE EXCEPTION 'FAIL 4: NULL counts as not chosen: %', got; END IF;

  BEGIN
    PERFORM public.sync_my_language('<script>', true);
    RAISE EXCEPTION 'FAIL 5: a text that is no language tag was kept';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  BEGIN
    PERFORM public.sync_my_language(NULL, true);
    RAISE EXCEPTION 'FAIL 5b: no language took the kept one away';
  EXCEPTION WHEN null_value_not_allowed THEN NULL;
  END;
  got := public.sync_my_language('de', true);
  IF got IS DISTINCT FROM 'de' THEN RAISE EXCEPTION 'FAIL 5c: choosing the kept one again keeps it: %', got; END IF;

  -- The column itself is nobody's to read, their own included: the function is the only way in.
  BEGIN
    PERFORM preferred_language FROM public.profiles WHERE id = a;
    RAISE EXCEPTION 'FAIL 6: a member can read the column';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  RESET ROLE;
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', b, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  got := public.sync_my_language('ru', true);
  IF got IS NOT NULL THEN RAISE EXCEPTION 'FAIL 7: no profile, nothing to keep: %', got; END IF;

  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '{}', true);
  SET LOCAL ROLE anon;
  BEGIN
    PERFORM public.sync_my_language('ru', true);
    RAISE EXCEPTION 'FAIL 8: a signed-out caller may call it';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;

  -- Servers read it for push notifications; a member may not ask about others.
  UPDATE public.profiles SET preferred_language = 'de' WHERE id = a;
  IF public.languages_of(ARRAY[a, b]) IS DISTINCT FROM jsonb_build_object(a, 'de') THEN RAISE EXCEPTION 'FAIL 9: %', public.languages_of(ARRAY[a, b]); END IF;
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.languages_of(ARRAY[a]);
    RAISE EXCEPTION 'FAIL 10: a member can read other people''s languages';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;

  -- Every language the app has fits the column (src/i18n/languages.ts; p1945-i18n-language-choice compares the two lists).
  FOREACH got IN ARRAY ARRAY['en', 'id', 'ms', 'de', 'es', 'fil', 'fr', 'it', 'nl', 'pl', 'pt-BR', 'vi', 'tr', 'ru', 'uk', 'hi', 'th', 'my', 'km', 'ko', 'ja', 'zh-Hans'] LOOP
    UPDATE public.profiles SET preferred_language = got WHERE id = a;
  END LOOP;
END
$t$;

SELECT 'P1945 ALL PASS' AS result;

ROLLBACK;
