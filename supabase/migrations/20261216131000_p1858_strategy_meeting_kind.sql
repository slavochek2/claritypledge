-- diffed against: 20261210120000_p1819_more_meeting_kinds.sql (only the array changes: 'strategy' added)
-- client-safe: the allowlist only grows; every key a deployed client can send is still accepted
-- P1858 round 2 (founder, 2026-12-16): the registration form offers "Strategy or priorities". Same keys as MEETING_KIND_KEYS in
-- src/app/data/meeting-question-model.ts; src/tests/p1819-meeting-questions.test.tsx fails when the two lists differ.
CREATE OR REPLACE FUNCTION public._meeting_kind_keys()
RETURNS text[]
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT ARRAY[
    'kickoff', 'pre_mortem', 'sprint_planning', 'retrospective', 'hiring', 'onboarding', 'rollout', 'post_mortem', 'review',
    'firing', 'all_hands', 'feedback', 'conflict', 'major_contract', 'new_shares', 'articles', 'sale_or_merger', 'major_debt',
    'budget', 'director', 'dividends', 'related_party', 'winding_up', 'strategy']::text[];
$$;
REVOKE ALL ON FUNCTION public._meeting_kind_keys() FROM PUBLIC, anon, authenticated;
