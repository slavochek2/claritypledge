-- diffed against: 20261216131000_p1858_strategy_meeting_kind.sql (only the array changes: 'partnership' added)
-- client-safe: the allowlist only grows; every key a deployed client can send is still accepted
-- P1858 round 3 (founder, 2026-12-16): the registration form offers "Partnership". Same keys as MEETING_KIND_KEYS in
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
    'budget', 'director', 'dividends', 'related_party', 'winding_up', 'strategy', 'partnership']::text[];
$$;
REVOKE ALL ON FUNCTION public._meeting_kind_keys() FROM PUBLIC, anon, authenticated;
