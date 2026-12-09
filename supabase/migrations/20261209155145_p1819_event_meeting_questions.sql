-- P1819: an event page can show the demo film and the high-stakes-meetings block, and a plain event can ask three questions
-- before the seat (LinkedIn when the profile has none, how often the person hosts meetings, up to three high-stakes meeting
-- kinds they lead).
--
-- client-safe: additive. Three event columns with defaults that change nothing (no film, no block, no questions), one new
-- answers table (the person and the event's host read; only the RPC writes), three new functions, one new trigger, and one new
-- branch in the seat guard. Hike and sales-mastermind behaviour are unchanged: _event_rsvps_need_answers keeps their lines
-- byte for byte and the new branch runs only for a clarity-night event whose host switched the questions on.
-- diffed against: 20261118200000_p1675_hike_registration_preset.sql (_event_rsvps_need_answers; register_for_hike's limit rule,
--   which this RPC copies: the host does not count), 20261117120000_p1675_hike_registration.sql (the answers table's read
--   policy and the clear-on-cancel trigger).
--
-- PII: profiles.linkedin_url keeps its P877 column grants. The RPC writes it only for the caller and only when it is empty.
-- The answers row keeps a copy of the LinkedIn URL the person registered with, so the event's host can match the registration
-- to a person: the form says the host sees the answers (the same rule as a hike's answers).

BEGIN;

-- ---------------------------------------------------------------------------------------------------------
-- 1. Event settings. Keys only, never a URL: the client maps the film key to our own media, so no other host can render.
-- ---------------------------------------------------------------------------------------------------------
ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS demo_film text CHECK (demo_film IS NULL OR demo_film IN ('short', 'full')),
  ADD COLUMN IF NOT EXISTS shows_meeting_kinds boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS asks_meeting_questions boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.events.demo_film IS
  'P1819: the product demo film shown on the event page. NULL = none; short = the super-short cut with a link to the full film; full = the full film. A key, never a URL.';
COMMENT ON COLUMN public.events.shows_meeting_kinds IS
  'P1819: the event page shows the five dimensions of a high-stakes meeting and the list of meeting kinds.';
COMMENT ON COLUMN public.events.asks_meeting_questions IS
  'P1819: registering asks LinkedIn (when the profile has none), hosting frequency and up to three meeting kinds before the seat. Honoured only for clarity-night events.';

-- ---------------------------------------------------------------------------------------------------------
-- 2. The meeting kinds a person may choose: the /meeting-types catalogue (src/app/data/meeting-question-model.ts holds the
--    same keys; p1819 tests fail when the two lists differ).
-- ---------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._meeting_kind_keys()
RETURNS text[]
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT ARRAY[
    'kickoff', 'pre_mortem', 'hiring', 'onboarding', 'rollout', 'post_mortem', 'review', 'firing', 'all_hands', 'feedback',
    'conflict', 'new_shares', 'articles', 'sale_or_merger', 'major_debt', 'budget', 'director', 'dividends', 'related_party',
    'winding_up']::text[];
$$;
REVOKE ALL ON FUNCTION public._meeting_kind_keys() FROM PUBLIC, anon, authenticated;

-- A LinkedIn profile URL: https://(www.|xx.)linkedin.com/in/<handle>[/], nothing else. The client normalises first.
CREATE OR REPLACE FUNCTION public._is_linkedin_profile_url(p_url text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT p_url IS NOT NULL AND length(p_url) <= 200
     AND p_url ~* '^https://([a-z]{2,3}\.)?linkedin\.com/in/[a-z0-9%_-]{2,100}/?$';
$$;
REVOKE ALL ON FUNCTION public._is_linkedin_profile_url(text) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------
-- 3. The answers. The person and the event's host read; only register_with_meeting_answers writes.
-- ---------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.event_meeting_answers (
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  linkedin_url text NOT NULL CHECK (public._is_linkedin_profile_url(linkedin_url)),
  hosting_frequency text NOT NULL CHECK (hosting_frequency IN ('daily', 'several_weekly', 'weekly', 'monthly_or_less')),
  meeting_kinds text[] NOT NULL CHECK (
    cardinality(meeting_kinds) BETWEEN 1 AND 3 AND meeting_kinds <@ public._meeting_kind_keys()),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, profile_id)
);
ALTER TABLE public.event_meeting_answers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.event_meeting_answers FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.event_meeting_answers TO authenticated;
DROP POLICY IF EXISTS "own or host reads meeting answers" ON public.event_meeting_answers;
CREATE POLICY "own or host reads meeting answers" ON public.event_meeting_answers
  FOR SELECT TO authenticated
  USING (
    profile_id = (SELECT auth.uid())
    OR EXISTS (SELECT 1 FROM public.events e WHERE e.id = event_id AND e.host_id = (SELECT auth.uid()))
  );

-- ---------------------------------------------------------------------------------------------------------
-- 4. Does the caller's own profile have a LinkedIn URL? Own row only, a boolean only: the URL never leaves.
-- ---------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.my_profile_has_linkedin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE((SELECT NULLIF(btrim(p.linkedin_url), '') IS NOT NULL FROM public.profiles p WHERE p.id = auth.uid()), false);
$$;
REVOKE ALL ON FUNCTION public.my_profile_has_linkedin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_profile_has_linkedin() TO authenticated;

-- ---------------------------------------------------------------------------------------------------------
-- 5. Registration with the answers. Returns 'ok', 'already' (answers kept as they were), 'full', 'cancelled' or 'not_found'.
--    A bad answer raises 22023 with HINT naming the question: linkedin_required, linkedin_invalid, frequency, kinds.
--    Any event that does not ask these questions raises 22023 (HINT not_asked).
-- ---------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.register_with_meeting_answers(
  p_slug text, p_linkedin text, p_frequency text, p_kinds text[])
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_event public.events%ROWTYPE;
  v_on_file text;
  v_linkedin text;
  v_kinds text[];
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'sign in to register' USING ERRCODE = '42501';
  END IF;
  IF p_slug IS NULL THEN
    RETURN 'not_found';
  END IF;
  SELECT * INTO v_event FROM public.events e WHERE e.slug = p_slug FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;
  IF NOT v_event.asks_meeting_questions OR public._event_flow(v_event.id) <> 'clarity-night' THEN
    RAISE EXCEPTION 'this event does not ask these questions' USING ERRCODE = '22023', HINT = 'not_asked';
  END IF;
  IF v_event.status = 'cancelled' THEN
    RETURN 'cancelled';
  END IF;

  -- LinkedIn: the profile's when it has one (whatever was sent), else the one sent, which must be a profile URL.
  SELECT NULLIF(btrim(p.linkedin_url), '') INTO v_on_file FROM public.profiles p WHERE p.id = v_uid;
  IF v_on_file IS NULL THEN
    v_linkedin := NULLIF(btrim(COALESCE(p_linkedin, '')), '');
    IF v_linkedin IS NULL THEN
      RAISE EXCEPTION 'add your LinkedIn profile' USING ERRCODE = '22023', HINT = 'linkedin_required';
    END IF;
    IF NOT public._is_linkedin_profile_url(v_linkedin) THEN
      RAISE EXCEPTION 'enter a LinkedIn profile link (linkedin.com/in/...)' USING ERRCODE = '22023', HINT = 'linkedin_invalid';
    END IF;
  END IF;
  IF p_frequency IS NULL OR p_frequency NOT IN ('daily', 'several_weekly', 'weekly', 'monthly_or_less') THEN
    RAISE EXCEPTION 'choose how often you host meetings' USING ERRCODE = '22023', HINT = 'frequency';
  END IF;
  SELECT array_agg(DISTINCT k ORDER BY k) INTO v_kinds FROM unnest(COALESCE(p_kinds, '{}'::text[])) k;
  IF v_kinds IS NULL OR cardinality(v_kinds) NOT BETWEEN 1 AND 3
     OR cardinality(v_kinds) <> cardinality(p_kinds) OR NOT (v_kinds <@ public._meeting_kind_keys()) THEN
    RAISE EXCEPTION 'choose one to three meetings you lead' USING ERRCODE = '22023', HINT = 'kinds';
  END IF;

  IF EXISTS (SELECT 1 FROM public.event_rsvps r WHERE r.event_id = v_event.id AND r.profile_id = v_uid) THEN
    RETURN 'already';
  END IF;
  -- At the limit the answer is 'full' (no waiting list on a plain event). The host does not count.
  IF v_event.max_attendees IS NOT NULL
     AND (SELECT count(*) FROM public.event_rsvps r
           WHERE r.event_id = v_event.id AND r.profile_id IS DISTINCT FROM v_event.host_id) >= v_event.max_attendees THEN
    RETURN 'full';
  END IF;

  -- The profile gets the LinkedIn URL only when it has none: an existing one is never overwritten from here.
  IF v_on_file IS NULL THEN
    UPDATE public.profiles p SET linkedin_url = v_linkedin
     WHERE p.id = v_uid AND NULLIF(btrim(p.linkedin_url), '') IS NULL;
  END IF;
  INSERT INTO public.event_meeting_answers AS a (event_id, profile_id, linkedin_url, hosting_frequency, meeting_kinds)
  VALUES (v_event.id, v_uid, COALESCE(v_on_file, v_linkedin), p_frequency, v_kinds)
  ON CONFLICT (event_id, profile_id) DO UPDATE
    SET linkedin_url = EXCLUDED.linkedin_url, hosting_frequency = EXCLUDED.hosting_frequency,
        meeting_kinds = EXCLUDED.meeting_kinds, created_at = now();
  -- A removed person is refused here by the removal trigger; the whole call rolls back, answers and profile write included.
  INSERT INTO public.event_rsvps (event_id, profile_id) VALUES (v_event.id, v_uid);
  RETURN 'ok';
END;
$$;
REVOKE ALL ON FUNCTION public.register_with_meeting_answers(text, text, text, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_with_meeting_answers(text, text, text, text[]) TO authenticated;

-- ---------------------------------------------------------------------------------------------------------
-- 6. The seat guard. New first branch: a clarity-night event that asks these questions needs an answers row before a seat
--    (the host excepted). Everything after it is copied unchanged from 20261118200000.
-- ---------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._event_rsvps_need_answers()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_max integer;
  v_host uuid;
BEGIN
  IF public._event_flow(NEW.event_id) = 'clarity-night' THEN
    IF (SELECT e.asks_meeting_questions FROM public.events e WHERE e.id = NEW.event_id)
       AND NEW.profile_id IS DISTINCT FROM (SELECT e.host_id FROM public.events e WHERE e.id = NEW.event_id)
       AND NOT EXISTS (SELECT 1 FROM public.event_meeting_answers m
                        WHERE m.event_id = NEW.event_id AND m.profile_id = NEW.profile_id) THEN
      RAISE EXCEPTION 'this event asks a few questions before registering' USING ERRCODE = 'P0001', HINT = 'answers_required';
    END IF;
    RETURN NEW;
  END IF;
  IF public._event_flow(NEW.event_id) = 'social-hike' THEN
    IF (SELECT e.hike_registration FROM public.events e WHERE e.id = NEW.event_id) <> 'optional'
       AND NEW.profile_id IS DISTINCT FROM (SELECT e.host_id FROM public.events e WHERE e.id = NEW.event_id)
       AND NOT EXISTS (SELECT 1 FROM public.event_hike_answers h
                        WHERE h.event_id = NEW.event_id AND h.profile_id = NEW.profile_id) THEN
      RAISE EXCEPTION 'this hike asks a few questions before registering' USING ERRCODE = 'P0001', HINT = 'answers_required';
    END IF;
    RETURN NEW;
  END IF;
  IF public._event_flow(NEW.event_id) <> 'sales-mastermind' THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.event_registration_answers a
                  WHERE a.event_id = NEW.event_id AND a.profile_id = NEW.profile_id) THEN
    RAISE EXCEPTION 'this event asks a few questions before registering' USING ERRCODE = 'P0001', HINT = 'answers_required';
  END IF;
  SELECT e.max_attendees, e.host_id INTO v_max, v_host FROM public.events e WHERE e.id = NEW.event_id FOR UPDATE;
  -- The host may take the event past its limit (founder, UAT round 1: adding someone from the waiting list "may take the event
  -- past its limit: the host decides"). Only host_add_from_waitlist inserts another person's row as the host: the insert policy
  -- on event_rsvps allows only a person's own row, so a host's own direct insert is exempt already as the host.
  IF v_max IS NOT NULL AND NEW.profile_id IS DISTINCT FROM v_host
     AND (SELECT auth.uid()) IS DISTINCT FROM v_host
     AND (SELECT count(*) FROM public.event_rsvps r
           WHERE r.event_id = NEW.event_id AND r.profile_id IS DISTINCT FROM v_host) >= v_max THEN
    RAISE EXCEPTION 'this event is full' USING ERRCODE = 'P0001', HINT = 'full';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._event_rsvps_need_answers() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------
-- 7. Cancelling a registration deletes the person's meeting answers, so registering again asks again.
-- ---------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._event_rsvps_clear_meeting_answers()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.event_meeting_answers m WHERE m.event_id = OLD.event_id AND m.profile_id = OLD.profile_id;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public._event_rsvps_clear_meeting_answers() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS event_rsvps_clear_meeting_answers ON public.event_rsvps;
CREATE TRIGGER event_rsvps_clear_meeting_answers AFTER DELETE ON public.event_rsvps
  FOR EACH ROW EXECUTE FUNCTION public._event_rsvps_clear_meeting_answers();

COMMIT;
