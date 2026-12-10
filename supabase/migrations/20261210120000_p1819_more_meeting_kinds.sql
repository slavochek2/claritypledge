-- diffed against: 20261209155145_p1819_event_meeting_questions.sql (only the array changes: three keys added)
-- client-safe: the allowlist only grows; every key a deployed client can send is still accepted
-- P1819: three more kinds of high-stakes meeting (founder): sprint planning or backlog refinement, sprint
-- retrospective, signing a major contract. Same keys as KEY_OF in src/app/data/meeting-question-model.ts;
-- src/tests/p1819-meeting-questions.test.tsx fails when the two lists differ.
CREATE OR REPLACE FUNCTION public._meeting_kind_keys()
RETURNS text[]
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT ARRAY[
    'kickoff', 'pre_mortem', 'sprint_planning', 'retrospective', 'hiring', 'onboarding', 'rollout', 'post_mortem', 'review',
    'firing', 'all_hands', 'feedback', 'conflict', 'major_contract', 'new_shares', 'articles', 'sale_or_merger', 'major_debt',
    'budget', 'director', 'dividends', 'related_party', 'winding_up']::text[];
$$;
REVOKE ALL ON FUNCTION public._meeting_kind_keys() FROM PUBLIC, anon, authenticated;
