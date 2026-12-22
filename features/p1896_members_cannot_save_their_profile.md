---
status: in-progress
type: bug
rank: 443
severity: critical
date_reported: 2026-12-22
created_date: 2026-12-22
drafted_by: opus
exec_model: opus
exec_effort: high
tags: [profiles, rls, prod]
disclosure: public
delivery_stage: fix
pipeline_ran: [create-bug, reproduce, fix]
reproduce_artifact:
  test_file: e2e/integration/20261222061353_p1896_own_profile_update.spec.ts
  root_cause: "The profiles UPDATE rule reads profiles inside its own check; since P1809 added a SELECT rule with a sub-select, Postgres refuses every direct update with 42P17"
  confidence: high
  surfaces_in_scope: [terms-acceptance, settings, profile-photo, profile-banner, pledge-form, agreement-name]
  surfaces_deferred: []
  reproduced_at: 2026-12-22
---

# P1896: Members cannot save changes to their own profile

## Summary

Since 2026-12-17 every direct save of a signed-in member's own profile is refused by the database. Found through P1893: an accepted terms notice comes back because the acceptance never reaches the profile.

## Root Cause

Two access rules on `profiles` that are each fine alone:

- P571: you may update your own row, but not your `is_test_account` flag. It checks that by reading `profiles` inside the rule.
- P1809: a restrictive SELECT rule for meeting guests, which contains a sub-select.

Applying the first now means applying the second to its inner read, and Postgres stops with `42P17 infinite recursion detected in policy for relation "profiles"`.

Evidence, 2026-12-22, production read-only: of the acceptances recorded after the P1809 deploy stamp (2026-12-17 22:33 +07), 0 of 5 reached the profile; every one from the week before did. Error tracking has 9 "Failed to record terms acceptance" events from 2026-12-18 on. On TEST, with the same rules, the same save returns 42P17.

## Invariants

- A member can change only their own row, and never `is_test_account`.
- A rule on a table never reads that same table directly; it asks a SECURITY DEFINER function.
- A guest cannot edit a profile.

## Reproduction Steps

1. Sign in as a member.
2. Save any own profile field (a terms notice, settings, a photo).
3. The request returns 500 with code 42P17; nothing is saved.

**Reproduction rate:** 100%

## Expected Behavior

The save succeeds.

## Actual Behavior

Nothing is saved. The terms notice closes as if it worked and returns on the next load.

## Affected Files

- `supabase/migrations/20260322120000_p571_is_test_account.sql`: the rule that reads its own table
- `supabase/migrations/20261214163515_p1809_guests_held_accounts.sql`: the SELECT rule that made it fail
- Callers: `updateProfile` in `src/app/data/api.ts`, `src/app/data/terms-records.ts`

## Severity

**Critical**: a core write fails for every member, mostly without a visible error.

## Fix Approach

Move the look-up into `_own_is_test_account()`. No client change.

## Acceptance Criteria

- [ ] A member saves their own profile
- [ ] A member cannot change someone else's profile or their own test-account flag
- [ ] A guest still cannot edit a profile
- [ ] In a browser, accepting a terms notice sticks after a reload
- [ ] No other table has a rule that reads its own table [post-deploy] re-run the query on production
- [ ] Integration test passes
