-- diffed against: 20261209155145_p1819_event_meeting_questions.sql
-- client-safe: same function signatures and return codes; only which LinkedIn values count as on file, and 'already' is answered earlier.
-- P1819 review fix: a profile LinkedIn value that is not a linkedin.com/in/ profile URL (older free-text entries) made
-- register_with_meeting_answers fail on the answers table's CHECK while the form, told the profile had one, did not ask.
-- Now such a value counts as none: my_profile_has_linkedin() says false, the form asks, the answers row gets the new
-- link, and the profile's own value is never overwritten (only an empty one is filled). Also: 'already' is now
-- answered before the answers are checked, so a double submit is not refused as a bad answer.
BEGIN;

CREATE OR REPLACE FUNCTION public.my_profile_has_linkedin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE((SELECT public._is_linkedin_profile_url(btrim(p.linkedin_url)) FROM public.profiles p
                    WHERE p.id = auth.uid() AND NULLIF(btrim(p.linkedin_url), '') IS NOT NULL), false);
$$;
REVOKE ALL ON FUNCTION public.my_profile_has_linkedin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_profile_has_linkedin() TO authenticated;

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
  v_on_file_raw text;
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
  IF p_frequency IS NULL OR p_frequency NOT IN ('daily', 'several_weekly', 'weekly', 'monthly_or_less') THEN
    RAISE EXCEPTION 'choose how often you host meetings' USING ERRCODE = '22023', HINT = 'frequency';
  END IF;
  SELECT array_agg(DISTINCT k ORDER BY k) INTO v_kinds FROM unnest(COALESCE(p_kinds, '{}'::text[])) k;
  IF v_kinds IS NULL OR cardinality(v_kinds) NOT BETWEEN 1 AND 3
     OR cardinality(v_kinds) <> cardinality(p_kinds) OR NOT (v_kinds <@ public._meeting_kind_keys()) THEN
    RAISE EXCEPTION 'choose one to three meetings you lead' USING ERRCODE = '22023', HINT = 'kinds';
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

COMMIT;
