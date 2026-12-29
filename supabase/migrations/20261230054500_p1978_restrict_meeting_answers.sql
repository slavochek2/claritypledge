-- P1978: a restricted account cannot write its own words into an event's meeting answers.
-- P1763's guard was put on a list of tables; event_meeting_answers (P1819) came later and got its free text
-- (own_meetings) in P1858. The waiting list's copy of the same answer is guarded already (P1927).
--
-- WHEN: own_meetings is NOT NULL DEFAULT '{}', and an empty list is not an empty value to the guard. Without the
-- condition a restricted person could not register at all; with it they still can, choosing from the listed meetings.
-- The promotion's copy of somebody else's answers passes: the guard itself lets _waitlist_seat through (P1927).
-- linkedin_url is not guarded: it is always filled, so guarding it would refuse every registration, and its form is fixed
-- (linkedin.com/in/<handle>).
--
-- client-safe: no name, argument or return value changes. Only a restricted account's own words are refused, with the
-- same error every other guarded table gives (42501, p1763_restricted).
-- Rollback: remove the trigger a_restrict from public.event_meeting_answers.

SET LOCAL lock_timeout = '2s'; -- as P1763: give up rather than hold registrations up
CREATE OR REPLACE TRIGGER a_restrict BEFORE INSERT OR UPDATE ON public.event_meeting_answers FOR EACH ROW
  WHEN (cardinality(NEW.own_meetings) > 0)
  EXECUTE FUNCTION public._restrict_guard('profile_id', 'own_meetings', 'words');
