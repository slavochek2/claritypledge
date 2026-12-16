-- diffed against: 20261209164619_p1819_linkedin_on_file_must_be_valid.sql
-- client-safe: register_with_meeting_answers gains a fifth parameter with a default, so a page opened before this change keeps
-- calling it with four and registers under the old rules. The return codes and hints are the same.
-- P1858: the meeting questions ask about high-stakes meetings. The new frequency answers have their own values (hs_*), so an old
-- 'weekly' (all meetings) is never read as a new one. A person can add up to 5 meetings of their own, 60 characters each.
BEGIN;

CREATE OR REPLACE FUNCTION public._own_meetings_valid(p_own text[])
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT p_own IS NOT NULL AND cardinality(p_own) <= 5
     AND (SELECT count(*) = count(DISTINCT lower(m))
             AND COALESCE(bool_and(m IS NOT NULL AND m = btrim(m) AND length(m) BETWEEN 1 AND 60 AND m !~ '[[:cntrl:]]'), true)
            FROM unnest(p_own) m);
$$;
REVOKE ALL ON FUNCTION public._own_meetings_valid(text[]) FROM PUBLIC, anon, authenticated;

-- How many meetings go with each frequency: the old form one to three listed; the new form none on "never", else at least one.
CREATE OR REPLACE FUNCTION public._meeting_answers_fit(p_frequency text, p_kinds text[], p_own text[])
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_frequency IN ('daily', 'several_weekly', 'weekly', 'monthly_or_less')
      THEN cardinality(p_kinds) BETWEEN 1 AND 3 AND cardinality(p_own) = 0
    WHEN p_frequency = 'hs_never' THEN cardinality(p_kinds) + cardinality(p_own) = 0
    WHEN p_frequency IN ('hs_daily', 'hs_weekly', 'hs_monthly', 'hs_few_yearly') THEN cardinality(p_kinds) + cardinality(p_own) >= 1
    ELSE false END;
$$;
REVOKE ALL ON FUNCTION public._meeting_answers_fit(text, text[], text[]) FROM PUBLIC, anon, authenticated;

ALTER TABLE public.event_meeting_answers
  ADD COLUMN IF NOT EXISTS own_meetings text[] NOT NULL DEFAULT '{}'::text[];
COMMENT ON COLUMN public.event_meeting_answers.own_meetings IS
  'P1858: meetings the person added in their own words, at most 5 of 60 characters. Read by the person and the event''s host only (RLS).';
COMMENT ON COLUMN public.event_meeting_answers.hosting_frequency IS
  'P1858: hs_* answers "How often do you lead high-stakes meetings?"; the others answer P1819''s earlier question about all meetings.';

ALTER TABLE public.event_meeting_answers DROP CONSTRAINT IF EXISTS event_meeting_answers_hosting_frequency_check;
ALTER TABLE public.event_meeting_answers DROP CONSTRAINT IF EXISTS event_meeting_answers_meeting_kinds_check;
ALTER TABLE public.event_meeting_answers DROP CONSTRAINT IF EXISTS event_meeting_answers_own_meetings_check;
ALTER TABLE public.event_meeting_answers DROP CONSTRAINT IF EXISTS event_meeting_answers_fit_check;
ALTER TABLE public.event_meeting_answers
  ADD CONSTRAINT event_meeting_answers_meeting_kinds_check CHECK (meeting_kinds <@ public._meeting_kind_keys()),
  ADD CONSTRAINT event_meeting_answers_own_meetings_check CHECK (public._own_meetings_valid(own_meetings)),
  ADD CONSTRAINT event_meeting_answers_fit_check CHECK (public._meeting_answers_fit(hosting_frequency, meeting_kinds, own_meetings));

-- Dropped, not left beside the new one: with two versions a four-argument call would be ambiguous.
DROP FUNCTION IF EXISTS public.register_with_meeting_answers(text, text, text, text[]);
CREATE OR REPLACE FUNCTION public.register_with_meeting_answers(
  p_slug text, p_linkedin text, p_frequency text, p_kinds text[], p_own_meetings text[] DEFAULT '{}'::text[])
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_event public.events%ROWTYPE;
  v_on_file text;
  v_on_file_raw text;
  v_linkedin text;
  v_kinds text[];
  v_own text[] := COALESCE(p_own_meetings, '{}'::text[]);
  v_old_form boolean;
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
  -- P1819 review: a second submit from someone already registered is 'already', before any answer is judged.
  IF EXISTS (SELECT 1 FROM public.event_rsvps r WHERE r.event_id = v_event.id AND r.profile_id = v_uid) THEN
    RETURN 'already';
  END IF;

  -- LinkedIn: the profile's when it has one (whatever was sent), else the one sent, which must be a profile URL.
  SELECT NULLIF(btrim(p.linkedin_url), '') INTO v_on_file FROM public.profiles p WHERE p.id = v_uid;
  -- P1819 review: an on-file value the answers table would refuse counts as none: the person is asked, the profile keeps it.
  v_on_file_raw := v_on_file;
  IF v_on_file IS NOT NULL AND NOT public._is_linkedin_profile_url(v_on_file) THEN
    v_on_file := NULL;
  END IF;
  IF v_on_file IS NULL THEN
    v_linkedin := NULLIF(btrim(COALESCE(p_linkedin, '')), '');
    IF v_linkedin IS NULL THEN
      RAISE EXCEPTION 'add your LinkedIn profile' USING ERRCODE = '22023', HINT = 'linkedin_required';
    END IF;
    IF NOT public._is_linkedin_profile_url(v_linkedin) THEN
      RAISE EXCEPTION 'enter a LinkedIn profile link (linkedin.com/in/...)' USING ERRCODE = '22023', HINT = 'linkedin_invalid';
    END IF;
  END IF;
  -- The old form's answers (all meetings, one to three kinds) stay accepted: a page opened before this change still registers.
  v_old_form := p_frequency IN ('daily', 'several_weekly', 'weekly', 'monthly_or_less');
  IF p_frequency IS NULL
     OR NOT (v_old_form OR p_frequency IN ('hs_daily', 'hs_weekly', 'hs_monthly', 'hs_few_yearly', 'hs_never')) THEN
    RAISE EXCEPTION 'choose how often you lead high-stakes meetings' USING ERRCODE = '22023', HINT = 'frequency';
  END IF;
  SELECT COALESCE(array_agg(DISTINCT k ORDER BY k), '{}'::text[]) INTO v_kinds FROM unnest(COALESCE(p_kinds, '{}'::text[])) k;
  IF cardinality(v_kinds) <> cardinality(COALESCE(p_kinds, '{}'::text[])) OR NOT (v_kinds <@ public._meeting_kind_keys())
     OR NOT public._own_meetings_valid(v_own)
     OR NOT public._meeting_answers_fit(p_frequency, v_kinds, v_own) THEN
    RAISE EXCEPTION 'choose at least one meeting you lead, or add your own' USING ERRCODE = '22023', HINT = 'kinds';
  END IF;

  -- At the limit the answer is 'full' (no waiting list on a plain event). The host does not count.
  IF v_event.max_attendees IS NOT NULL
     AND (SELECT count(*) FROM public.event_rsvps r
           WHERE r.event_id = v_event.id AND r.profile_id IS DISTINCT FROM v_event.host_id) >= v_event.max_attendees THEN
    RETURN 'full';
  END IF;

  -- The profile gets the LinkedIn URL only when it has none: an existing one is never overwritten from here.
  IF v_on_file_raw IS NULL THEN
    UPDATE public.profiles p SET linkedin_url = v_linkedin
     WHERE p.id = v_uid AND NULLIF(btrim(p.linkedin_url), '') IS NULL;
  END IF;
  INSERT INTO public.event_meeting_answers AS a (event_id, profile_id, linkedin_url, hosting_frequency, meeting_kinds, own_meetings)
  VALUES (v_event.id, v_uid, COALESCE(v_on_file, v_linkedin), p_frequency, v_kinds, v_own)
  ON CONFLICT (event_id, profile_id) DO UPDATE
    SET linkedin_url = EXCLUDED.linkedin_url, hosting_frequency = EXCLUDED.hosting_frequency,
        meeting_kinds = EXCLUDED.meeting_kinds, own_meetings = EXCLUDED.own_meetings, created_at = now();
  -- A removed person is refused here by the removal trigger; the whole call rolls back, answers and profile write included.
  INSERT INTO public.event_rsvps (event_id, profile_id) VALUES (v_event.id, v_uid);
  RETURN 'ok';
END;
$$;
REVOKE ALL ON FUNCTION public.register_with_meeting_answers(text, text, text, text[], text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_with_meeting_answers(text, text, text, text[], text[]) TO authenticated;

COMMIT;
