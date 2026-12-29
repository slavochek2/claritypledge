-- P1945 B: tap to translate. Saved translations of PUBLIC stories and points, and the count of characters sent out.
--
-- client-safe: two new tables and new functions. No existing signature, grant, policy or answer changes.
-- Rollback: the next file's first, then DROP the functions and the two tables. Nothing else reads them.
--
-- Two files on purpose. CREATE POLICY locks auth.users for its transaction (Supabase's own hook, seen in pg_locks), and a
-- reference or trigger locks profiles, stories and points: one transaction holding both deadlocked with ordinary traffic on TEST.
--
-- Only the edge function translate-content (service role) reaches any of this. Everything that is not public (letters, chat,
-- private stories, agreements) is never stored here: its translation stays on the reader's device.

SET LOCAL lock_timeout = '3s';

-- ── Saved translations ──────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.content_translations (
  kind            text        NOT NULL CHECK (kind IN ('story', 'point')),
  content_id      uuid        NOT NULL,
  source_hash     text        NOT NULL CHECK (source_hash ~ '^[0-9a-f]{64}$'),
  target          text        NOT NULL CHECK (target ~ '^[a-z]{2,3}(-[A-Z][A-Za-z]{1,3})?$'),
  translator      text        NOT NULL,
  source_language text        NOT NULL,
  body            text,       -- NULL: the text already is in this language, so there is nothing to translate
  made_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, content_id, target, translator, source_hash)
);
CREATE INDEX IF NOT EXISTS content_translations_made_at ON public.content_translations (made_at);
COMMENT ON TABLE public.content_translations IS
  'P1945: machine translations of public stories and points, 30 days. Never outlives its source: triggers on stories and points remove it when the text changes, is no longer public or is deleted.';

-- ── Characters sent to the translation service ──────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.translation_usage (
  day        date    NOT NULL,
  profile_id uuid,   -- to profiles: the next file
  ip_hash    text,   -- signed-out callers: a salted hash, never the address
  characters integer NOT NULL CHECK (characters >= 0),
  CHECK ((profile_id IS NULL) <> (ip_hash IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS translation_usage_member ON public.translation_usage (day, profile_id) WHERE profile_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS translation_usage_signed_out ON public.translation_usage (day, ip_hash) WHERE ip_hash IS NOT NULL;
COMMENT ON TABLE public.translation_usage IS
  'P1945: characters sent to the translation service per person and UTC day, 35 days. The free allowance is 2,000,000 a month for everyone together.';

DO $closed$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['content_translations', 'translation_usage'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    -- P1809: every table with row security that a meeting's guest does not read carries this rule.
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = 'p1809_no_held_accounts') THEN
      EXECUTE format('CREATE POLICY p1809_no_held_accounts ON public.%I AS RESTRICTIVE FOR ALL TO authenticated '
        'USING (NOT (SELECT public._is_held_caller())) WITH CHECK (NOT (SELECT public._is_held_caller()))', t);
    END IF;
  END LOOP;
END $closed$;

-- new function
-- Keeps a translation, only if the row is public and still says what was translated. The row is locked for the insert, so
-- an edit or a deletion either came first (nothing is kept) or comes after (its trigger removes what was kept).
-- Also drops what is older than 30 days: nothing older is ever read, and no clock job is needed.
CREATE OR REPLACE FUNCTION public.keep_content_translation(
  p_kind text, p_id uuid, p_hash text, p_target text, p_translator text, p_source_language text, p_body text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_text text;
BEGIN
  IF p_kind = 'story' THEN
    SELECT s.content INTO v_text FROM public.stories s WHERE s.id = p_id AND s.visibility::text = 'public' FOR SHARE;
  ELSIF p_kind = 'point' THEN
    SELECT p.statement INTO v_text FROM public.points p WHERE p.id = p_id AND p.visibility::text = 'public' FOR SHARE;
  END IF;
  IF v_text IS NULL OR encode(sha256(convert_to(v_text, 'UTF8')), 'hex') IS DISTINCT FROM p_hash THEN
    RETURN false;
  END IF;
  DELETE FROM public.content_translations WHERE made_at < now() - interval '30 days';
  INSERT INTO public.content_translations (kind, content_id, source_hash, target, translator, source_language, body)
  VALUES (p_kind, p_id, p_hash, p_target, p_translator, p_source_language, p_body)
  ON CONFLICT (kind, content_id, target, translator, source_hash)
    DO UPDATE SET source_language = EXCLUDED.source_language, body = EXCLUDED.body, made_at = now();
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.keep_content_translation(text, uuid, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.keep_content_translation(text, uuid, text, text, text, text, text) TO service_role;

-- new function
-- The caller has already read the source with the reader's own rights; the hash proves the translation is of that text.
CREATE OR REPLACE FUNCTION public.kept_content_translation(p_kind text, p_id uuid, p_hash text, p_target text, p_translator text)
RETURNS TABLE (body text, source_language text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT t.body, t.source_language FROM public.content_translations t
   WHERE t.kind = p_kind AND t.content_id = p_id AND t.source_hash = p_hash AND t.target = p_target
     AND t.translator = p_translator AND t.made_at >= now() - interval '30 days';
$$;
REVOKE ALL ON FUNCTION public.kept_content_translation(text, uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.kept_content_translation(text, uuid, text, text, text) TO service_role;

-- ── The allowance ───────────────────────────────────────────────────────────────────────────────────────────────────────
-- new function
-- Checks and counts in one step, one caller at a time, so two requests can never both take the last characters.
-- 'ok': counted. 'day': this person, or everyone signed out together, has used today's share. 'month': the free allowance is used up.
-- A negative count gives back what was taken for a translation that did not come.
--   20,000 characters a person a day; 20,000 a day for all signed-out callers together, at most 10,000 for one address.
--   1,900,000 a month: the service stops at 2,000,000, and its month and count need not be exactly ours.
CREATE OR REPLACE FUNCTION public.take_translation_allowance(p_profile uuid, p_ip_hash text, p_characters integer)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_day  date := (now() AT TIME ZONE 'UTC')::date;
  v_mine integer;
  v_all  bigint;
BEGIN
  IF (p_profile IS NULL) = (p_ip_hash IS NULL) OR p_characters IS NULL OR p_characters = 0 OR abs(p_characters) > 10000 THEN
    RAISE EXCEPTION 'one caller and 1 to 10,000 characters' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('p1945_translation_allowance', 0));

  IF p_characters < 0 THEN
    UPDATE public.translation_usage u SET characters = greatest(0, u.characters + p_characters)
     WHERE u.day = v_day AND u.profile_id IS NOT DISTINCT FROM p_profile AND u.ip_hash IS NOT DISTINCT FROM p_ip_hash;
    RETURN 'ok';
  END IF;

  DELETE FROM public.translation_usage u WHERE u.day < v_day - 35;

  SELECT coalesce(sum(u.characters), 0) INTO v_all FROM public.translation_usage u WHERE u.day >= date_trunc('month', v_day)::date;
  IF v_all + p_characters > 1900000 THEN RETURN 'month'; END IF;

  SELECT coalesce(sum(u.characters), 0) INTO v_mine FROM public.translation_usage u
   WHERE u.day = v_day AND u.profile_id IS NOT DISTINCT FROM p_profile AND u.ip_hash IS NOT DISTINCT FROM p_ip_hash;
  IF v_mine + p_characters > (CASE WHEN p_profile IS NULL THEN 10000 ELSE 20000 END) THEN RETURN 'day'; END IF;

  IF p_profile IS NULL THEN
    SELECT coalesce(sum(u.characters), 0) INTO v_all FROM public.translation_usage u WHERE u.day = v_day AND u.ip_hash IS NOT NULL;
    IF v_all + p_characters > 20000 THEN RETURN 'day'; END IF;
    INSERT INTO public.translation_usage AS u (day, ip_hash, characters) VALUES (v_day, p_ip_hash, p_characters)
    ON CONFLICT (day, ip_hash) WHERE ip_hash IS NOT NULL DO UPDATE SET characters = u.characters + EXCLUDED.characters;
  ELSE
    INSERT INTO public.translation_usage AS u (day, profile_id, characters) VALUES (v_day, p_profile, p_characters)
    ON CONFLICT (day, profile_id) WHERE profile_id IS NOT NULL DO UPDATE SET characters = u.characters + EXCLUDED.characters;
  END IF;
  RETURN 'ok';
END;
$$;
REVOKE ALL ON FUNCTION public.take_translation_allowance(uuid, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.take_translation_allowance(uuid, text, integer) TO service_role;
