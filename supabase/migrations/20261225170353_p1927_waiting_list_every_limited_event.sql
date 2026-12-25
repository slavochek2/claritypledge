-- P1927: a waiting list for every event with a limited number of places, and automatic promotion.
--
-- Until now only the sales-mastermind flow had a waiting list (P1529) and only it enforced the limit in the database.
-- This migration:
--   1. lets event_waitlist hold any flow's answers (meeting questions, hike questions, none for one tap);
--   2. enforces the limit for every flow in the seat trigger, under the event row lock, with the host excluded
--      from the count and the host's Add exemption carried by a transaction-local flag instead of auth.uid();
--   3. clears a person's waiting-list entry whenever they get a registration, on any path (AFTER INSERT trigger);
--   4. puts the refusal order removed → already → cancelled → past → full in every registration RPC;
--   5. adds join_waiting_list(slug, answers): one join for every flow;
--   6. promotes the first eligible person in line whenever a place frees up (cancellation, removal, limit raised or
--      removed, event reinstated), inside the same transaction, and records an owed "you got a place" email;
--   7. adds the owed-email table, its claim/finish functions for the sender, and a 5-minute tick that calls the sender
--      only when an email is owed;
--   8. adds a host-only read of waiting people's answers and skip reasons, and a count-only places-left read by slug
--      for hidden events.
--
-- Founder decisions 2026-12-25 (features/p1927_*): automatic promotion of the first in line (reverses P1529 D24's
-- "nothing promoted automatically"), waiting people get the event-wide emails, the host sees their answers.
-- Lock order on every path: the event row first, then registration and waiting-list rows.
--
-- diffed against: each redefined function's latest earlier definition, every guard carried over (the answer checks move
-- into _hike_answers_check and _meeting_answers_check; src/tests/p1927-moved-answer-checks.test.ts pins them):
--   _event_rsvps_need_answers      20261209155145_p1819_event_meeting_questions.sql
--   host_add_from_waitlist         20261106150000_p1529_review_fixes_waitlist.sql
--   register_for_event             20261106010100_p1529_registration_where_to_prepare.sql
--   register_for_hike              20261119120000_p1675_hike_when_at_event.sql
--   register_with_meeting_answers  20261216062359_p1858_high_stakes_questions_own_meetings.sql
--   remove_event_attendee          20261117193700_p1703_removal_leaves_room.sql
--   rsvp_to_event_by_slug          20261103040000_p1603_hidden_event_ids_private.sql
-- Every other function here is a new function.
--
-- client-safe: the REVOKEs cover only new internal helpers that no client calls. Every client RPC keeps its name and
-- arguments, so a page opened before the deploy still registers where a place is free and still joins a mastermind list;
-- on a full event it shows its old refusal toast (accepted in the spec's Risks, "Old page, new database").

BEGIN;

-- ============================================================================
-- 1. The waiting list holds any flow's answers
-- ============================================================================
-- Mastermind rows keep their three required columns, now required as a set rather than by NOT NULL.
ALTER TABLE public.event_waitlist ALTER COLUMN participation DROP NOT NULL;
ALTER TABLE public.event_waitlist ALTER COLUMN phone DROP NOT NULL;
ALTER TABLE public.event_waitlist ALTER COLUMN recording_accepted_at DROP NOT NULL;
ALTER TABLE public.event_waitlist DROP CONSTRAINT IF EXISTS event_waitlist_mastermind_set;
ALTER TABLE public.event_waitlist ADD CONSTRAINT event_waitlist_mastermind_set CHECK (
  (participation IS NULL) = (phone IS NULL) AND (phone IS NULL) = (recording_accepted_at IS NULL));

-- Structured answers (meeting: linkedin, frequency, kinds; hike: when, transport, free_seats, help, asked_help).
-- Free text sits in its own columns so the P1763 restricted-account guard can see it.
ALTER TABLE public.event_waitlist ADD COLUMN IF NOT EXISTS answers jsonb;
ALTER TABLE public.event_waitlist ADD COLUMN IF NOT EXISTS own_meetings text[];
ALTER TABLE public.event_waitlist ADD COLUMN IF NOT EXISTS help_other text;
-- Why the last automatic promotion passed this person over (host-only; never shown to attendees).
ALTER TABLE public.event_waitlist ADD COLUMN IF NOT EXISTS skip_reason text;
ALTER TABLE public.event_waitlist ADD COLUMN IF NOT EXISTS skipped_at timestamptz;
ALTER TABLE public.event_waitlist DROP CONSTRAINT IF EXISTS event_waitlist_own_meetings_filled;
ALTER TABLE public.event_waitlist ADD CONSTRAINT event_waitlist_own_meetings_filled
  CHECK (own_meetings IS NULL OR cardinality(own_meetings) > 0);
ALTER TABLE public.event_waitlist DROP CONSTRAINT IF EXISTS event_waitlist_help_other_len;
ALTER TABLE public.event_waitlist ADD CONSTRAINT event_waitlist_help_other_len
  CHECK (help_other IS NULL OR (help_other = btrim(help_other) AND length(help_other) BETWEEN 1 AND 280));

-- P1763: the new free-text columns are covered like hope.
DROP TRIGGER IF EXISTS a_restrict ON public.event_waitlist;
CREATE TRIGGER a_restrict BEFORE INSERT OR UPDATE ON public.event_waitlist FOR EACH ROW
  EXECUTE FUNCTION public._restrict_guard('profile_id', 'hope,own_meetings,help_other', 'words');

-- ============================================================================
-- 2. Shared answer checks (registration and the waiting list use the same ones)
-- ============================================================================
-- Meeting questions (P1819, P1858). Raises with the registration's own hints; returns the answers to store.
CREATE OR REPLACE FUNCTION public._meeting_answers_check(
  p_uid uuid, p_linkedin text, p_frequency text, p_kinds text[], p_own_meetings text[],
  OUT linkedin_url text, OUT hosting_frequency text, OUT meeting_kinds text[], OUT own_meetings text[],
  OUT write_profile_linkedin boolean)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_on_file text;
  v_on_file_raw text;
  v_linkedin text;
  v_kinds text[];
  v_own text[] := COALESCE(p_own_meetings, '{}'::text[]);
  v_old_form boolean;
BEGIN
  SELECT NULLIF(btrim(p.linkedin_url), '') INTO v_on_file FROM public.profiles p WHERE p.id = p_uid;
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
  linkedin_url := COALESCE(v_on_file, v_linkedin);
  hosting_frequency := p_frequency;
  meeting_kinds := v_kinds;
  own_meetings := v_own;
  write_profile_linkedin := v_on_file_raw IS NULL;
END;
$$;
REVOKE ALL ON FUNCTION public._meeting_answers_check(uuid, text, text, text[], text[]) FROM PUBLIC, anon, authenticated;

-- Hike questions (P1675). Raises with the registration's messages; 'later' inside the reminder window is the caller's
-- check (it is a result, not an error). Returns the answers to store.
CREATE OR REPLACE FUNCTION public._hike_answers_check(
  p_registration text, p_when text, p_transport text, p_free_seats integer, p_help text, p_help_other text,
  OUT when_choice text, OUT transport text, OUT free_seats integer, OUT help text, OUT help_other text,
  OUT asked_help boolean)
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_asks_transport boolean := p_registration IN ('when_transport', 'all');
  v_asks_help boolean := p_registration = 'all';
BEGIN
  IF p_when IS NULL OR p_when NOT IN ('now', 'later', 'event') THEN
    RAISE EXCEPTION 'choose when you will do the introduction' USING ERRCODE = '22023';
  END IF;
  IF v_asks_transport THEN
    IF p_transport IS NULL OR p_transport NOT IN ('car', 'motorbike', 'bike_or_foot', 'need_ride') THEN
      RAISE EXCEPTION 'choose how you are coming' USING ERRCODE = '22023';
    END IF;
    transport := p_transport;
    free_seats := CASE WHEN p_transport IN ('car', 'motorbike') THEN p_free_seats END;
    IF p_transport IN ('car', 'motorbike') AND (free_seats IS NULL OR free_seats < 0 OR free_seats > 20) THEN
      RAISE EXCEPTION 'free seats must be a whole number from 0 to 20' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF v_asks_help THEN
    IF p_help IS NOT NULL AND p_help NOT IN ('lead', 'sweep', 'welcomer', 'transport_lead', 'other') THEN
      RAISE EXCEPTION 'unknown way to help' USING ERRCODE = '22023';
    END IF;
    help := p_help;
    IF help = 'transport_lead' AND transport IS DISTINCT FROM 'need_ride' THEN
      RAISE EXCEPTION 'transport lead is for people who need a ride' USING ERRCODE = '22023';
    END IF;
    help_other := CASE WHEN help = 'other' THEN NULLIF(btrim(COALESCE(p_help_other, '')), '') END;
    IF help = 'other' AND (help_other IS NULL OR length(help_other) > 280) THEN
      RAISE EXCEPTION 'say in a few words how you would like to help (up to 280 characters)' USING ERRCODE = '22023';
    END IF;
  END IF;
  when_choice := p_when;
  asked_help := v_asks_help;
END;
$$;
REVOKE ALL ON FUNCTION public._hike_answers_check(text, text, text, integer, text, text) FROM PUBLIC, anon, authenticated;

-- The one "full" rule: registrations other than the host's, against the limit. NULL limit = never full.
CREATE OR REPLACE FUNCTION public._event_is_full(p_event uuid, p_max integer, p_host uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p_max IS NOT NULL
     AND (SELECT count(*) FROM public.event_rsvps r WHERE r.event_id = p_event AND r.profile_id IS DISTINCT FROM p_host) >= p_max;
$$;
REVOKE ALL ON FUNCTION public._event_is_full(uuid, integer, uuid) FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 3. The seat trigger: the limit for every flow, under the event row lock
-- ============================================================================
CREATE OR REPLACE FUNCTION public._event_rsvps_need_answers()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_max integer;
  v_host uuid;
  v_flow text;
BEGIN
  -- One lock mode on every insert, never upgraded: a limit being set, raised or removed cannot race this insert.
  SELECT e.max_attendees, e.host_id INTO v_max, v_host FROM public.events e WHERE e.id = NEW.event_id FOR UPDATE;
  -- Refusal precedence: a removed or already-registered person is refused by the removal trigger or the unique
  -- index, never as "full" or "answers required".
  IF EXISTS (SELECT 1 FROM public.event_removals x WHERE x.event_id = NEW.event_id AND x.user_id = NEW.profile_id)
     OR EXISTS (SELECT 1 FROM public.event_rsvps r WHERE r.event_id = NEW.event_id AND r.profile_id = NEW.profile_id) THEN
    RETURN NEW;
  END IF;
  v_flow := public._event_flow(NEW.event_id);
  IF v_flow = 'clarity-night' THEN
    IF (SELECT e.asks_meeting_questions FROM public.events e WHERE e.id = NEW.event_id)
       AND NEW.profile_id IS DISTINCT FROM v_host
       AND NOT EXISTS (SELECT 1 FROM public.event_meeting_answers m
                        WHERE m.event_id = NEW.event_id AND m.profile_id = NEW.profile_id) THEN
      RAISE EXCEPTION 'this event asks a few questions before registering' USING ERRCODE = 'P0001', HINT = 'answers_required';
    END IF;
  ELSIF v_flow = 'social-hike' THEN
    IF (SELECT e.hike_registration FROM public.events e WHERE e.id = NEW.event_id) <> 'optional'
       AND NEW.profile_id IS DISTINCT FROM v_host
       AND NOT EXISTS (SELECT 1 FROM public.event_hike_answers h
                        WHERE h.event_id = NEW.event_id AND h.profile_id = NEW.profile_id) THEN
      RAISE EXCEPTION 'this hike asks a few questions before registering' USING ERRCODE = 'P0001', HINT = 'answers_required';
    END IF;
  ELSIF v_flow = 'sales-mastermind' THEN
    IF NOT EXISTS (SELECT 1 FROM public.event_registration_answers a
                    WHERE a.event_id = NEW.event_id AND a.profile_id = NEW.profile_id) THEN
      RAISE EXCEPTION 'this event asks a few questions before registering' USING ERRCODE = 'P0001', HINT = 'answers_required';
    END IF;
  END IF;
  -- Exempt: the host's own registration, and the host's Add (the flag is set only by public._waitlist_seat for it).
  IF v_max IS NULL OR NEW.profile_id IS NOT DISTINCT FROM v_host
     OR current_setting('app.p1927_host_add', true) = 'on' THEN
    RETURN NEW;
  END IF;
  IF public._event_is_full(NEW.event_id, v_max, v_host) THEN
    RAISE EXCEPTION 'this event is full' USING ERRCODE = 'P0001', HINT = 'full';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._event_rsvps_need_answers() FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 4. A registration on any path removes the person's waiting-list entry
-- ============================================================================
CREATE OR REPLACE FUNCTION public._event_rsvps_clear_waitlist()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.event_waitlist w WHERE w.event_id = NEW.event_id AND w.profile_id = NEW.profile_id;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public._event_rsvps_clear_waitlist() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS event_rsvps_clear_waitlist ON public.event_rsvps;
CREATE TRIGGER event_rsvps_clear_waitlist AFTER INSERT ON public.event_rsvps
  FOR EACH ROW EXECUTE FUNCTION public._event_rsvps_clear_waitlist();

-- ============================================================================
-- 5. Seating one person from the list (the host's Add and the automatic promotion share it)
-- ============================================================================
-- Returns 'ok', 'already', 'removed', 'missing' or 'invalid:<reason>'. Expected refusals are results; any other error
-- propagates and aborts the caller's transaction. The caller holds the event row lock.
CREATE OR REPLACE FUNCTION public._waitlist_seat(p_event uuid, p_user uuid, p_host_add boolean)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_event public.events%ROWTYPE;
  v_entry public.event_waitlist%ROWTYPE;
  v_flow text;
  v_reason text;
  m record;
  h record;
BEGIN
  SELECT * INTO v_event FROM public.events e WHERE e.id = p_event FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'missing';
  END IF;
  IF EXISTS (SELECT 1 FROM public.event_removals x WHERE x.event_id = p_event AND x.user_id = p_user) THEN
    DELETE FROM public.event_waitlist w WHERE w.event_id = p_event AND w.profile_id = p_user;
    RETURN 'removed';
  END IF;
  IF EXISTS (SELECT 1 FROM public.event_rsvps r WHERE r.event_id = p_event AND r.profile_id = p_user) THEN
    DELETE FROM public.event_waitlist w WHERE w.event_id = p_event AND w.profile_id = p_user;
    RETURN 'already';
  END IF;
  SELECT * INTO v_entry FROM public.event_waitlist w WHERE w.event_id = p_event AND w.profile_id = p_user FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'missing';
  END IF;

  v_flow := public._event_flow(p_event);
  BEGIN
    IF v_flow = 'sales-mastermind' THEN
      IF v_entry.participation IS NULL THEN
        RAISE EXCEPTION 'no answers' USING ERRCODE = '22023', HINT = 'answers_required';
      END IF;
      INSERT INTO public.event_registration_answers AS a
        (event_id, profile_id, participation, observer_prep, phone, hope, recording_accepted_at)
      VALUES (p_event, p_user, v_entry.participation, v_entry.observer_prep, v_entry.phone, v_entry.hope,
              v_entry.recording_accepted_at)
      ON CONFLICT (event_id, profile_id) DO UPDATE
        SET participation = EXCLUDED.participation, observer_prep = EXCLUDED.observer_prep, phone = EXCLUDED.phone,
            hope = EXCLUDED.hope, recording_accepted_at = EXCLUDED.recording_accepted_at, updated_at = now();
    ELSIF v_flow = 'clarity-night' AND v_event.asks_meeting_questions AND p_user IS DISTINCT FROM v_event.host_id THEN
      IF v_entry.answers IS NULL OR v_entry.answers ->> 'frequency' IS NULL THEN
        RAISE EXCEPTION 'no answers' USING ERRCODE = '22023', HINT = 'answers_required';
      END IF;
      SELECT * INTO m FROM public._meeting_answers_check(
        p_user, v_entry.answers ->> 'linkedin', v_entry.answers ->> 'frequency',
        ARRAY(SELECT jsonb_array_elements_text(COALESCE(v_entry.answers -> 'kinds', '[]'::jsonb))),
        COALESCE(v_entry.own_meetings, '{}'::text[]));
      INSERT INTO public.event_meeting_answers AS a (event_id, profile_id, linkedin_url, hosting_frequency, meeting_kinds, own_meetings)
      VALUES (p_event, p_user, m.linkedin_url, m.hosting_frequency, m.meeting_kinds, m.own_meetings)
      ON CONFLICT (event_id, profile_id) DO UPDATE
        SET linkedin_url = EXCLUDED.linkedin_url, hosting_frequency = EXCLUDED.hosting_frequency,
            meeting_kinds = EXCLUDED.meeting_kinds, own_meetings = EXCLUDED.own_meetings, created_at = now();
    ELSIF v_flow = 'social-hike' AND v_event.hike_registration <> 'optional' AND p_user IS DISTINCT FROM v_event.host_id THEN
      IF v_entry.answers IS NULL OR v_entry.answers ->> 'when' IS NULL THEN
        RAISE EXCEPTION 'no answers' USING ERRCODE = '22023', HINT = 'answers_required';
      END IF;
      SELECT * INTO h FROM public._hike_answers_check(
        v_event.hike_registration, v_entry.answers ->> 'when', v_entry.answers ->> 'transport',
        (v_entry.answers ->> 'free_seats')::integer, v_entry.answers ->> 'help', v_entry.help_other);
      IF h.when_choice = 'later' AND NOT (now() < v_event.datetime - interval '24 hours 30 minutes') THEN
        RAISE EXCEPTION 'the introduction can no longer be done later' USING ERRCODE = '22023', HINT = 'now_only';
      END IF;
      INSERT INTO public.event_hike_answers AS a
        (event_id, profile_id, when_choice, transport, free_seats, help, help_other, asked_help)
      VALUES (p_event, p_user, h.when_choice, h.transport, h.free_seats, h.help, h.help_other, h.asked_help)
      ON CONFLICT (event_id, profile_id) DO UPDATE
        SET when_choice = EXCLUDED.when_choice, transport = EXCLUDED.transport, free_seats = EXCLUDED.free_seats,
            help = EXCLUDED.help, help_other = EXCLUDED.help_other, asked_help = EXCLUDED.asked_help, created_at = now();
    END IF;
  EXCEPTION WHEN SQLSTATE '22023' THEN
    GET STACKED DIAGNOSTICS v_reason = PG_EXCEPTION_HINT;
    v_reason := COALESCE(NULLIF(v_reason, ''), 'answers');
    UPDATE public.event_waitlist w SET skip_reason = v_reason, skipped_at = now()
     WHERE w.event_id = p_event AND w.profile_id = p_user;
    RETURN 'invalid:' || v_reason;
  END;

  IF p_host_add THEN
    PERFORM set_config('app.p1927_host_add', 'on', true);
  END IF;
  INSERT INTO public.event_rsvps (event_id, profile_id) VALUES (p_event, p_user);
  PERFORM set_config('app.p1927_host_add', '', true);
  -- event_rsvps_clear_waitlist removed the entry.
  RETURN 'ok';
END;
$$;
REVOKE ALL ON FUNCTION public._waitlist_seat(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 6. Owed "you got a place" emails
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.event_promotion_emails (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  -- pending → sending → sent | void (no longer registered, event cancelled) | failed (3 failed attempts).
  -- A row left in 'sending' had an unknown result: it is never sent again (at most one email per promotion).
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent', 'void', 'failed')),
  attempts smallint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  finished_at timestamptz,
  last_error text
);
CREATE UNIQUE INDEX IF NOT EXISTS event_promotion_emails_one_owed
  ON public.event_promotion_emails (event_id, profile_id) WHERE status IN ('pending', 'sending');
CREATE INDEX IF NOT EXISTS event_promotion_emails_pending ON public.event_promotion_emails (id) WHERE status = 'pending';
ALTER TABLE public.event_promotion_emails ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.event_promotion_emails FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.event_promotion_emails TO service_role;

-- The sender claims owed rows (all events, or one), checking the person is still registered and the event live.
CREATE OR REPLACE FUNCTION public.claim_promotion_emails(p_event uuid DEFAULT NULL, p_limit integer DEFAULT 25)
RETURNS TABLE (id bigint, event_id uuid, profile_id uuid, attempts smallint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.event_promotion_emails o SET status = 'void', finished_at = now(), last_error = 'no longer registered'
   WHERE o.status = 'pending' AND (p_event IS NULL OR o.event_id = p_event)
     AND (NOT EXISTS (SELECT 1 FROM public.event_rsvps r WHERE r.event_id = o.event_id AND r.profile_id = o.profile_id)
          OR EXISTS (SELECT 1 FROM public.events e WHERE e.id = o.event_id AND e.status = 'cancelled'));
  RETURN QUERY
  UPDATE public.event_promotion_emails o
     SET status = 'sending', claimed_at = now(), attempts = o.attempts + 1
   WHERE o.id IN (SELECT q.id FROM public.event_promotion_emails q
                   WHERE q.status = 'pending' AND (p_event IS NULL OR q.event_id = p_event)
                   ORDER BY q.id LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 25), 100))
                   FOR UPDATE SKIP LOCKED)
  RETURNING o.id, o.event_id, o.profile_id, o.attempts;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_promotion_emails(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_promotion_emails(uuid, integer) TO service_role;

-- The sender reports: 'sent', 'void', or 'failed' (retried while attempts < 3).
CREATE OR REPLACE FUNCTION public.finish_promotion_email(p_id bigint, p_outcome text, p_error text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_outcome NOT IN ('sent', 'void', 'failed') THEN
    RAISE EXCEPTION 'unknown outcome' USING ERRCODE = '22023';
  END IF;
  UPDATE public.event_promotion_emails o
     SET status = CASE WHEN p_outcome = 'failed' AND o.attempts < 3 THEN 'pending' ELSE p_outcome END,
         finished_at = CASE WHEN p_outcome = 'failed' AND o.attempts < 3 THEN NULL ELSE now() END,
         last_error = left(p_error, 500)
   WHERE o.id = p_id AND o.status = 'sending';
END;
$$;
REVOKE ALL ON FUNCTION public.finish_promotion_email(bigint, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finish_promotion_email(bigint, text, text) TO service_role;

-- ============================================================================
-- 7. Automatic promotion
-- ============================================================================
-- Seats the first eligible people in line while places are free. Runs inside the transaction that freed the place.
CREATE OR REPLACE FUNCTION public._event_promote(p_event uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_event public.events%ROWTYPE;
  v_person uuid;
  v_seated integer := 0;
BEGIN
  SELECT * INTO v_event FROM public.events e WHERE e.id = p_event FOR UPDATE;
  IF NOT FOUND OR v_event.status = 'cancelled' OR now() >= v_event.datetime + public.event_grace_interval() THEN
    RETURN 0;
  END IF;
  FOR v_person IN SELECT w.profile_id FROM public.event_waitlist w WHERE w.event_id = p_event ORDER BY w.joined_at, w.id LOOP
    -- A fresh count each time (READ COMMITTED, after the lock): sees a concurrent cancellation that committed first.
    EXIT WHEN public._event_is_full(p_event, v_event.max_attendees, v_event.host_id);
    IF public._waitlist_seat(p_event, v_person, false) = 'ok' THEN
      v_seated := v_seated + 1;
      INSERT INTO public.event_promotion_emails (event_id, profile_id) VALUES (p_event, v_person)
      ON CONFLICT (event_id, profile_id) WHERE status IN ('pending', 'sending') DO NOTHING;
    END IF;
  END LOOP;
  RETURN v_seated;
END;
$$;
REVOKE ALL ON FUNCTION public._event_promote(uuid) FROM PUBLIC, anon, authenticated;

-- A place frees up: a registration other than the host's is deleted (cancellation, removal, account deletion).
-- A delete cascading from the event's own deletion finds no event row and does nothing.
CREATE OR REPLACE FUNCTION public._event_rsvps_promote_on_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.events e WHERE e.id = OLD.event_id AND e.max_attendees IS NOT NULL
                AND e.host_id IS DISTINCT FROM OLD.profile_id)
     AND EXISTS (SELECT 1 FROM public.event_waitlist w WHERE w.event_id = OLD.event_id) THEN
    PERFORM public._event_promote(OLD.event_id);
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public._event_rsvps_promote_on_delete() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS event_rsvps_promote_on_delete ON public.event_rsvps;
CREATE TRIGGER event_rsvps_promote_on_delete AFTER DELETE ON public.event_rsvps
  FOR EACH ROW EXECUTE FUNCTION public._event_rsvps_promote_on_delete();

-- A place frees up on the event itself: the limit is raised or removed, or a cancelled event is reinstated.
CREATE OR REPLACE FUNCTION public._events_promote_on_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF ((OLD.max_attendees IS NOT NULL AND (NEW.max_attendees IS NULL OR NEW.max_attendees > OLD.max_attendees))
      OR (OLD.status = 'cancelled' AND NEW.status IS DISTINCT FROM 'cancelled'))
     AND EXISTS (SELECT 1 FROM public.event_waitlist w WHERE w.event_id = NEW.id) THEN
    PERFORM public._event_promote(NEW.id);
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public._events_promote_on_change() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS events_promote_on_change ON public.events;
CREATE TRIGGER events_promote_on_change AFTER UPDATE OF max_attendees, status ON public.events
  FOR EACH ROW EXECUTE FUNCTION public._events_promote_on_change();

-- The tick: calls the sender only when an email is owed (no request when idle). The sender's address is the message
-- alerts' address with the function name swapped (same project, same functions host), so no new vault secret.
CREATE OR REPLACE FUNCTION public.send_promotion_emails_tick()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_url    text;
  v_secret text;
  v_jwt    text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.event_promotion_emails o WHERE o.status = 'pending') THEN
    RETURN;
  END IF;
  SELECT replace(decrypted_secret, 'send-message-alerts', 'send-event-emails') INTO v_url
    FROM vault.decrypted_secrets WHERE name = 'send_message_alerts_url';
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'dispatch_event_emails_cron_secret';
  SELECT decrypted_secret INTO v_jwt    FROM vault.decrypted_secrets WHERE name = 'dispatch_event_emails_anon_key';
  IF v_url IS NULL OR v_secret IS NULL OR v_jwt IS NULL OR v_url NOT LIKE '%send-event-emails%' THEN
    RAISE WARNING 'send_promotion_emails_tick: vault config missing (url: %, secret: %, jwt: %) — skipping tick',
      (v_url IS NOT NULL), (v_secret IS NOT NULL), (v_jwt IS NOT NULL);
    RETURN;
  END IF;
  PERFORM net.http_post(
    url     := v_url,
    headers := jsonb_build_object(
                 'Content-Type',  'application/json',
                 'Authorization', 'Bearer ' || v_jwt,
                 'x-cron-secret', v_secret),
    body    := jsonb_build_object('action', 'promotions'),
    timeout_milliseconds := 60000
  );
END
$function$;
REVOKE ALL ON FUNCTION public.send_promotion_emails_tick() FROM PUBLIC, anon, authenticated;

DO $sched$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'send_promotion_emails';
    PERFORM cron.schedule('send_promotion_emails', '*/5 * * * *', $job$ SELECT public.send_promotion_emails_tick(); $job$);
  END IF;
END;
$sched$;

-- ============================================================================
-- 8. One join for every flow
-- ============================================================================
-- p_answers carries the flow's answers:
--   meeting questions: {linkedin, frequency, kinds[], own_meetings[]}
--   hike questions:    {when, transport, free_seats, help, help_other}
--   sales-mastermind:  {participation, observer_prep, phone, hope, recording_accepted}
--   one tap:           {}
-- Results: ok, already (answers updated, place in line kept), registered, not_full (register instead), closed (removed),
-- cancelled, past, now_only (hike 'later' inside the reminder window), not_found.
CREATE OR REPLACE FUNCTION public.join_waiting_list(p_slug text, p_answers jsonb DEFAULT '{}'::jsonb)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_event public.events%ROWTYPE;
  v_flow text;
  v_a jsonb := COALESCE(p_answers, '{}'::jsonb);
  v_already boolean;
  m record;
  h record;
  v_answers jsonb;
  v_own text[];
  v_help_other text;
  v_participation text;
  v_observer_prep text;
  v_phone text;
  v_hope text;
  v_recording timestamptz;
  -- Copied out of `m` in the meeting branch: a record never assigned (every other flow) cannot be read (55000).
  v_write_linkedin boolean := false;
  v_linkedin text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'sign in to join the waiting list' USING ERRCODE = '42501';
  END IF;
  IF p_slug IS NULL THEN
    RETURN 'not_found';
  END IF;
  SELECT * INTO v_event FROM public.events e WHERE e.slug = p_slug FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;
  IF EXISTS (SELECT 1 FROM public.event_removals x WHERE x.event_id = v_event.id AND x.user_id = v_uid) THEN
    RETURN 'closed';
  END IF;
  IF EXISTS (SELECT 1 FROM public.event_rsvps r WHERE r.event_id = v_event.id AND r.profile_id = v_uid) THEN
    RETURN 'registered';
  END IF;
  IF v_event.status = 'cancelled' THEN
    RETURN 'cancelled';
  END IF;
  IF now() >= v_event.datetime + public.event_grace_interval() THEN
    RETURN 'past';
  END IF;
  IF v_uid = v_event.host_id THEN
    RETURN 'not_full';
  END IF;

  v_flow := public._event_flow(v_event.id);
  IF v_flow = 'sales-mastermind' THEN
    IF (v_a ->> 'recording_accepted')::boolean IS NOT TRUE THEN
      RAISE EXCEPTION 'accepting transcription is a condition of this event' USING ERRCODE = '22023';
    END IF;
    v_participation := v_a ->> 'participation';
    IF v_participation = 'observer' AND v_a ->> 'observer_prep' IS NULL THEN
      RAISE EXCEPTION 'choose where you will prepare' USING ERRCODE = '22023';
    END IF;
    v_observer_prep := CASE WHEN v_participation = 'observer' THEN v_a ->> 'observer_prep' END;
    v_phone := v_a ->> 'phone';
    IF v_participation IS NULL OR v_phone IS NULL THEN
      RAISE EXCEPTION 'answer the questions to join the waiting list' USING ERRCODE = '22023';
    END IF;
    v_hope := NULLIF(btrim(COALESCE(v_a ->> 'hope', '')), '');
    v_recording := now();
  ELSIF v_flow = 'clarity-night' AND v_event.asks_meeting_questions THEN
    SELECT * INTO m FROM public._meeting_answers_check(
      v_uid, v_a ->> 'linkedin', v_a ->> 'frequency',
      ARRAY(SELECT jsonb_array_elements_text(COALESCE(v_a -> 'kinds', '[]'::jsonb))),
      ARRAY(SELECT jsonb_array_elements_text(COALESCE(v_a -> 'own_meetings', '[]'::jsonb))));
    v_answers := jsonb_build_object('linkedin', m.linkedin_url, 'frequency', m.hosting_frequency,
                                    'kinds', to_jsonb(m.meeting_kinds));
    v_own := NULLIF(m.own_meetings, '{}'::text[]);
    v_write_linkedin := m.write_profile_linkedin IS TRUE;
    v_linkedin := m.linkedin_url;
  ELSIF v_flow = 'social-hike' AND v_event.hike_registration <> 'optional' THEN
    SELECT * INTO h FROM public._hike_answers_check(
      v_event.hike_registration, v_a ->> 'when', v_a ->> 'transport', (v_a ->> 'free_seats')::integer,
      v_a ->> 'help', v_a ->> 'help_other');
    IF h.when_choice = 'later' AND NOT (now() < v_event.datetime - interval '24 hours 30 minutes') THEN
      RETURN 'now_only';
    END IF;
    v_answers := jsonb_build_object('when', h.when_choice, 'transport', h.transport, 'free_seats', h.free_seats,
                                    'help', h.help, 'asked_help', h.asked_help);
    v_help_other := h.help_other;
  END IF;

  IF NOT public._event_is_full(v_event.id, v_event.max_attendees, v_event.host_id) THEN
    RETURN 'not_full';
  END IF;

  v_already := EXISTS (SELECT 1 FROM public.event_waitlist w WHERE w.event_id = v_event.id AND w.profile_id = v_uid);
  INSERT INTO public.event_waitlist AS w
    (event_id, profile_id, participation, observer_prep, phone, hope, recording_accepted_at, answers, own_meetings, help_other)
  VALUES (v_event.id, v_uid, v_participation, v_observer_prep, v_phone, v_hope, v_recording, v_answers, v_own, v_help_other)
  ON CONFLICT (event_id, profile_id) DO UPDATE
    SET participation = EXCLUDED.participation, observer_prep = EXCLUDED.observer_prep, phone = EXCLUDED.phone,
        hope = EXCLUDED.hope, recording_accepted_at = EXCLUDED.recording_accepted_at, answers = EXCLUDED.answers,
        own_meetings = EXCLUDED.own_meetings, help_other = EXCLUDED.help_other,
        skip_reason = NULL, skipped_at = NULL;
  -- LinkedIn reaches the profile only on ok/already, and only when the profile has none (P1819).
  IF v_write_linkedin THEN
    UPDATE public.profiles p SET linkedin_url = v_linkedin
     WHERE p.id = v_uid AND NULLIF(btrim(p.linkedin_url), '') IS NULL;
  END IF;
  RETURN CASE WHEN v_already THEN 'already' ELSE 'ok' END;
END;
$$;
REVOKE ALL ON FUNCTION public.join_waiting_list(text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_waiting_list(text, jsonb) TO authenticated;

-- ============================================================================
-- 9. The host's Add: shared seat, typed refusals
-- ============================================================================
CREATE OR REPLACE FUNCTION public.host_add_from_waitlist(p_event uuid, p_user uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_event public.events%ROWTYPE;
  v_result text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'sign in required' USING ERRCODE = '42501';
  END IF;
  IF p_event IS NULL OR p_user IS NULL THEN
    RAISE EXCEPTION 'not authorized for this event' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_event FROM public.events e WHERE e.id = p_event AND e.host_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not authorized for this event' USING ERRCODE = '42501';
  END IF;
  IF v_event.status = 'cancelled' THEN
    RAISE EXCEPTION 'this event is cancelled' USING ERRCODE = '22023', HINT = 'cancelled';
  END IF;
  IF now() >= v_event.datetime + public.event_grace_interval() THEN
    RAISE EXCEPTION 'this event is over' USING ERRCODE = '22023', HINT = 'past';
  END IF;
  v_result := public._waitlist_seat(p_event, p_user, true);
  IF v_result IN ('ok', 'already') THEN
    RETURN v_result;
  ELSIF v_result = 'removed' THEN
    RAISE EXCEPTION 'this person was removed from the event' USING ERRCODE = '22023', HINT = 'removed';
  ELSIF v_result = 'missing' THEN
    RAISE EXCEPTION 'this person is not on the waiting list' USING ERRCODE = '22023', HINT = 'missing';
  END IF;
  RAISE EXCEPTION 'their answers no longer fit this event' USING ERRCODE = '22023', HINT = substr(v_result, 9);
END;
$$;
REVOKE ALL ON FUNCTION public.host_add_from_waitlist(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.host_add_from_waitlist(uuid, uuid) TO authenticated;

-- ============================================================================
-- 10. Reads: the host's view of answers and skip reasons, and places left by slug
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_event_waitlist_answers(p_event uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.events e WHERE e.id = p_event AND e.host_id = (SELECT auth.uid())) THEN
    RAISE EXCEPTION 'host only' USING ERRCODE = '42501';
  END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
             'profile_id', w.profile_id,
             'answers', w.answers,
             'own_meetings', to_jsonb(w.own_meetings),
             'help_other', w.help_other,
             'participation', w.participation,
             'observer_prep', w.observer_prep,
             'phone', w.phone,
             'hope', w.hope,
             'skip_reason', w.skip_reason)
           ORDER BY w.joined_at, w.id)
      FROM public.event_waitlist w WHERE w.event_id = p_event
  ), '[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.get_event_waitlist_answers(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_event_waitlist_answers(uuid) TO authenticated;

-- Places left on a limited event, by its slug (the exact link is the proof for a hidden event, P1603). NULL = no limit
-- or no such event. Nothing else is returned.
CREATE OR REPLACE FUNCTION public.get_event_places_left(p_slug text)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE WHEN e.max_attendees IS NULL THEN NULL
              ELSE GREATEST(0, e.max_attendees - (SELECT count(*) FROM public.event_rsvps r
                                                   WHERE r.event_id = e.id AND r.profile_id IS DISTINCT FROM e.host_id))::integer
         END
    FROM public.events e WHERE e.slug = p_slug;
$$;
REVOKE ALL ON FUNCTION public.get_event_places_left(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_event_places_left(text) TO anon, authenticated;

-- ============================================================================
-- 11. Registration RPCs: the shared checks, the host rule and the refusal order
-- ============================================================================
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
  m record;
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
  IF EXISTS (SELECT 1 FROM public.event_removals x WHERE x.event_id = v_event.id AND x.user_id = v_uid) THEN
    RAISE EXCEPTION 'registration is closed for you on this event' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.event_rsvps r WHERE r.event_id = v_event.id AND r.profile_id = v_uid) THEN
    RETURN 'already';
  END IF;
  IF v_event.status = 'cancelled' THEN
    RETURN 'cancelled';
  END IF;
  SELECT * INTO m FROM public._meeting_answers_check(v_uid, p_linkedin, p_frequency, p_kinds, p_own_meetings);
  IF public._event_is_full(v_event.id, v_event.max_attendees, v_event.host_id) AND v_uid IS DISTINCT FROM v_event.host_id THEN
    RETURN 'full';
  END IF;
  IF m.write_profile_linkedin THEN
    UPDATE public.profiles p SET linkedin_url = m.linkedin_url
     WHERE p.id = v_uid AND NULLIF(btrim(p.linkedin_url), '') IS NULL;
  END IF;
  INSERT INTO public.event_meeting_answers AS a (event_id, profile_id, linkedin_url, hosting_frequency, meeting_kinds, own_meetings)
  VALUES (v_event.id, v_uid, m.linkedin_url, m.hosting_frequency, m.meeting_kinds, m.own_meetings)
  ON CONFLICT (event_id, profile_id) DO UPDATE
    SET linkedin_url = EXCLUDED.linkedin_url, hosting_frequency = EXCLUDED.hosting_frequency,
        meeting_kinds = EXCLUDED.meeting_kinds, own_meetings = EXCLUDED.own_meetings, created_at = now();
  INSERT INTO public.event_rsvps (event_id, profile_id) VALUES (v_event.id, v_uid);
  RETURN 'ok';
END;
$$;
REVOKE ALL ON FUNCTION public.register_with_meeting_answers(text, text, text, text[], text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_with_meeting_answers(text, text, text, text[], text[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.register_for_hike(
  p_slug text, p_when text, p_transport text, p_free_seats integer, p_help text, p_help_other text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_event public.events%ROWTYPE;
  h record;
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
  IF public._event_flow(v_event.id) <> 'social-hike' THEN
    RAISE EXCEPTION 'this event is not a hike' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.event_removals x WHERE x.event_id = v_event.id AND x.user_id = v_uid) THEN
    RAISE EXCEPTION 'registration is closed for you on this event' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.event_rsvps r WHERE r.event_id = v_event.id AND r.profile_id = v_uid) THEN
    RETURN 'already';
  END IF;
  IF v_event.status = 'cancelled' THEN
    RETURN 'cancelled';
  END IF;
  IF v_event.hike_registration = 'optional' THEN
    RETURN 'optional';
  END IF;
  SELECT * INTO h FROM public._hike_answers_check(v_event.hike_registration, p_when, p_transport, p_free_seats, p_help, p_help_other);
  IF h.when_choice = 'later' AND NOT (now() < v_event.datetime - interval '24 hours 30 minutes') THEN
    RETURN 'now_only';
  END IF;
  IF public._event_is_full(v_event.id, v_event.max_attendees, v_event.host_id) AND v_uid IS DISTINCT FROM v_event.host_id THEN
    RETURN 'full';
  END IF;
  INSERT INTO public.event_hike_answers AS a
    (event_id, profile_id, when_choice, transport, free_seats, help, help_other, asked_help)
  VALUES (v_event.id, v_uid, h.when_choice, h.transport, h.free_seats, h.help, h.help_other, h.asked_help)
  ON CONFLICT (event_id, profile_id) DO UPDATE
    SET when_choice = EXCLUDED.when_choice, transport = EXCLUDED.transport, free_seats = EXCLUDED.free_seats,
        help = EXCLUDED.help, help_other = EXCLUDED.help_other, asked_help = EXCLUDED.asked_help, created_at = now();
  INSERT INTO public.event_rsvps (event_id, profile_id) VALUES (v_event.id, v_uid);
  RETURN 'ok';
END;
$$;
REVOKE ALL ON FUNCTION public.register_for_hike(text, text, text, integer, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_for_hike(text, text, text, integer, text, text) TO authenticated;

-- Hidden events (P1603): the host is no longer counted, and the refusal order is the shared one.
CREATE OR REPLACE FUNCTION public.rsvp_to_event_by_slug(p_slug text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_event public.events%ROWTYPE;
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
  IF EXISTS (SELECT 1 FROM public.event_removals x WHERE x.event_id = v_event.id AND x.user_id = v_uid) THEN
    RAISE EXCEPTION 'registration is closed for you on this event' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.event_rsvps r WHERE r.event_id = v_event.id AND r.profile_id = v_uid) THEN
    RETURN 'already';
  END IF;
  IF v_event.status = 'cancelled' THEN
    RETURN 'cancelled';
  END IF;
  IF public._event_is_full(v_event.id, v_event.max_attendees, v_event.host_id) AND v_uid IS DISTINCT FROM v_event.host_id THEN
    RETURN 'full';
  END IF;
  INSERT INTO public.event_rsvps (event_id, profile_id) VALUES (v_event.id, v_uid);
  RETURN 'ok';
END;
$$;
REVOKE ALL ON FUNCTION public.rsvp_to_event_by_slug(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rsvp_to_event_by_slug(text) FROM anon;
GRANT EXECUTE ON FUNCTION public.rsvp_to_event_by_slug(text) TO authenticated, service_role;

-- ============================================================================
-- 12. The host's removal locks the event first; the mastermind registration refuses a removed person before "full"
-- ============================================================================
CREATE OR REPLACE FUNCTION public.remove_event_attendee(p_event uuid, p_user uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_ids jsonb;
  v_deleted boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'sign in required' USING ERRCODE = '42501';
  END IF;
  IF p_event IS NULL OR p_user IS NULL OR p_user = v_uid THEN
    RAISE EXCEPTION 'not authorized for this event' USING ERRCODE = '42501';
  END IF;
  -- P1927: the event row is locked first (lock order), so a removal and a join or a promotion serialize.
  PERFORM 1 FROM public.events e WHERE e.id = p_event AND e.host_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not authorized for this event' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles pr WHERE pr.id = p_user) THEN
    RAISE EXCEPTION 'unknown person' USING ERRCODE = '22023';
  END IF;

  -- The record first: from here on no admission check admits this person, whatever races.
  INSERT INTO public.event_removals (event_id, user_id, removed_by)
  VALUES (p_event, p_user, v_uid)
  ON CONFLICT (event_id, user_id) DO NOTHING;

  -- P1700: what the registration had scheduled, read by the statement that deletes it.
  DELETE FROM public.event_rsvps r WHERE r.event_id = p_event AND r.profile_id = p_user
  RETURNING r.mailgun_message_ids, true INTO v_ids, v_deleted;

  IF v_deleted THEN
    UPDATE public.event_removals x
       SET had_registration = true,
           scheduled_message_ids = v_ids
     WHERE x.event_id = p_event AND x.user_id = p_user;
  END IF;

  -- P1703: they also leave the room, as the host's "Mark out" would record it. No member row (never entered) = no write.
  -- Only while the room is open (the join's own test): removing someone from a past event leaves its attendance record as it was.
  INSERT INTO public.event_round_presence AS p (event_id, room_member_id, left_at)
  SELECT p_event, m.id, now()
    FROM public.event_room_members m
    JOIN public.events e ON e.id = m.event_id
   WHERE m.event_id = p_event AND m.profile_id = p_user
     AND now() < e.datetime + public.event_grace_interval()
  ON CONFLICT (event_id, room_member_id) DO UPDATE
    SET left_at = now(),
        updated_at = now()
    WHERE p.left_at IS NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.remove_event_attendee(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.remove_event_attendee(uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.register_for_event(
  p_slug text, p_participation text, p_phone text, p_hope text, p_recording_accepted boolean, p_observer_prep text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_event public.events%ROWTYPE;
  v_already boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'sign in to register' USING ERRCODE = '42501';
  END IF;
  IF p_recording_accepted IS NOT TRUE THEN
    RAISE EXCEPTION 'accepting transcription is a condition of this event' USING ERRCODE = '22023';
  END IF;
  IF p_participation = 'observer' AND p_observer_prep IS NULL THEN
    RAISE EXCEPTION 'choose where you will prepare' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_event FROM public.events e WHERE e.slug = p_slug FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;
  IF public._event_flow(v_event.id) <> 'sales-mastermind' THEN
    RAISE EXCEPTION 'this event does not ask questions' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.event_removals x WHERE x.event_id = v_event.id AND x.user_id = v_uid) THEN
    RAISE EXCEPTION 'registration is closed for you on this event' USING ERRCODE = '42501';
  END IF;
  IF v_event.status = 'cancelled' THEN
    RETURN 'cancelled';
  END IF;
  v_already := EXISTS (SELECT 1 FROM public.event_rsvps r WHERE r.event_id = v_event.id AND r.profile_id = v_uid);
  IF NOT v_already AND v_event.max_attendees IS NOT NULL
     AND (SELECT count(*) FROM public.event_rsvps r
           WHERE r.event_id = v_event.id AND r.profile_id IS DISTINCT FROM v_event.host_id) >= v_event.max_attendees THEN
    RETURN 'full';
  END IF;

  -- The CHECKs reject an unknown participation, phone or prep value (nothing is saved).
  INSERT INTO public.event_registration_answers AS a
    (event_id, profile_id, participation, observer_prep, phone, hope, recording_accepted_at)
  VALUES (v_event.id, v_uid, p_participation,
          CASE WHEN p_participation = 'observer' THEN p_observer_prep END,
          p_phone, NULLIF(btrim(COALESCE(p_hope, '')), ''), now())
  ON CONFLICT (event_id, profile_id) DO UPDATE
    SET participation = EXCLUDED.participation, observer_prep = EXCLUDED.observer_prep, phone = EXCLUDED.phone,
        hope = EXCLUDED.hope, recording_accepted_at = EXCLUDED.recording_accepted_at, updated_at = now();

  IF v_already THEN
    RETURN 'already';
  END IF;
  INSERT INTO public.event_rsvps (event_id, profile_id) VALUES (v_event.id, v_uid);
  -- A place replaces a waiting-list entry; the person is not on both.
  DELETE FROM public.event_waitlist w WHERE w.event_id = v_event.id AND w.profile_id = v_uid;
  RETURN 'ok';
END;
$$;
REVOKE ALL ON FUNCTION public.register_for_event(text, text, text, text, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_for_event(text, text, text, text, boolean, text) TO authenticated;

COMMIT;
