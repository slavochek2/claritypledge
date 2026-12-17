---
status: in-progress
type: bug
rank: 432
severity: high
workstream: infra
date_reported: 2026-12-17
created_date: 2026-12-17
drafted_by: opus
exec_model: opus
exec_effort: high
tags: [ci, flaky-test, vitest, live-positions]
disclosure: public
delivery_stage: reproduce
pipeline_ran: [create-bug, reproduce]
reproduce_artifact:
  test_file: src/tests/p1875-reproduce.test.ts
  root_cause: "the live positions store subscribes RESUBSCRIBE_DELAY_MS after a card watches; a test that outlives the delay with a supabase mock lacking channel throws from the timer, and vitest exits 1 with every test passing"
  confidence: high
  surfaces_in_scope: [unit-suite-global-setup]
  surfaces_deferred: []
  reproduced_at: 2026-12-17
---

# P1875: Unit suite goes red on a live-positions timer when a test's supabase mock has no realtime

## Summary

The required CI check `test` fails with every test passing: vitest exits 1 on an unhandled `TypeError: supabase.channel is not a function`, thrown from the P1772 live-positions store's resubscribe timer. It blocks every `/push` to `main` and has turned `main`'s own CI red. Supersedes inbox INBOX-582, INBOX-583 and INBOX-584 (three sightings of the same defect).

## Root Cause

Confirmed by deterministic reproduction (below).

`useLivePoint` (src/app/pages/chat/use-live-point.ts) makes a mounted point card watch its point in the module singleton `livePointPositions` (src/app/data/live-point-positions.ts). Every watch and unwatch calls `scheduleChannel()`, which runs `syncChannel()` after `RESUBSCRIBE_DELAY_MS` (300 ms). While a card is still mounted, `syncChannel()` calls `subscribeToPositions()` (live-point-positions-service.ts), which calls `supabase.channel(...)`.

Many component tests mock `@/lib/supabase` with only `from`/`rpc`/`auth`, without `channel`. If such a test keeps a card mounted for more than 300 ms, the timer fires inside the test and throws. The test's own assertions still pass, but vitest counts the throw as an unhandled error and exits 1.

Whether a test lasts past 300 ms depends on machine load. That is why the failure passes alone and on an idle machine but fails on CI and under the full pre-commit run, and why each sighting named a different test file (p1632-client-buttons, p887-reproduce).

**Census (forced-0 full-suite sweep):** with `RESUBSCRIBE_DELAY_MS = 0`, the whole unit suite (1,536 files, 22,297 tests passed) raised exactly 2 unhandled errors, both from `p1632-client-buttons.test.tsx`. So today one file is exposed. The fix is still global, because any new test that renders a point card with a realtime-less mock joins the class.

**The p887-reproduce sighting (INBOX-584) is unexplained.** That file imports only node modules and renders nothing, so the timer cannot be its own. It must have been scheduled by another file in the same worker. How vitest attributed it to p887 was not reproduced. The fix covers it anyway: the guard is installed in every file's own module graph, so a timer is guarded wherever it fires.

It is not a teardown leak. After `cleanup()` unmounts every card, the watched set is empty, so the pending `syncChannel()` only stops the channel and never subscribes.

## Reproduction Steps

1. In a throwaway worktree, set `RESUBSCRIBE_DELAY_MS = 0` in `src/app/data/live-point-positions.ts`. This makes "the test outlived 300 ms" certain instead of load-dependent.
2. `npx vitest run src/tests/p1632-client-buttons.test.tsx`
3. Observe `Tests 57 passed (57)`, `Errors 2 errors`, `TypeError: supabase.channel is not a function`, exit 1.
4. Control: the same file with the delay at 300 on unmodified `main` reports 57 passed, no errors, exit 0.

**Reproduction rate:** 100% with the delay forced to 0; intermittent (load-dependent) as shipped. CI runs 50016738334 (main, 32910b019), 50024469591 and 50030823855 (staging for 59ec555e6) all failed with the identical signature.

## Expected Behavior

A unit test whose supabase mock has no realtime never fails on the live-positions channel, however slowly it runs. A card in such a test behaves as it does today when the test finishes quickly: the channel never joins, so the store makes no reads.

## Actual Behavior

Under load the run exits 1 with `TypeError: supabase.channel is not a function` at `live-point-positions-service.ts` (`subscribeToPositions`), called from `LivePointPositions.syncChannel` (live-point-positions.ts:295), every test passing.

## Affected Files

- `src/app/data/live-point-positions.ts` — `scheduleChannel` / `syncChannel` (the timer; correct product behavior, not changed)
- `src/app/data/live-point-positions-service.ts` — `subscribeToPositions` (the throwing `supabase.channel` call; not changed)
- `src/tests/setup.tsx` — the fix lands here
- Test files that render a live point card with a `@/lib/supabase` mock lacking `channel`, found by a full-suite sweep with the delay forced to 0 (see Fix Approach)

## Severity

**High** — not user-facing, but it blocks every push to production and keeps `main`'s required check red.

## Fix Approach

Test-only: no product code changes.

Two files have already been sighted (p1632-client-buttons, p887-reproduce), and every test file writes its own supabase mock. Patching files one by one would recur with the next test that renders a point card. Instead, `src/tests/setup.tsx` wraps `@/app/data/live-point-positions-service` for every unit test. When the supabase client the test sees has no `channel` function, `subscribeToPositions` returns an inert unsubscribe: no channel and no join, so the store makes no reads. Every other call goes to the real service.

A test file that mocks the service itself, such as the `liveAdapter` files and the P1772 store tests, keeps its own mock, because a file-level `vi.mock` replaces the setup-file one.

Rejected: catching the TypeError in `subscribeToPositions` and reporting the channel as `failed`. That changes production code for a test artifact. A `failed` state also makes the store read the waiting points, which would add server calls to tests that assert a card asks the server nothing.

## Acceptance Criteria

- [ ] With `RESUBSCRIBE_DELAY_MS` forced to 0, a full unit run shows zero `supabase.channel is not a function` errors (before the fix: at least the p1632 file fails)
- [ ] The same forced-0 run of `src/tests/p1632-client-buttons.test.tsx` exits 0 with 57/57 passed (failing control before the fix: exit 1, 2 errors)
- [ ] Files that mock the live-positions service themselves (`p1772-live-positions`, `p1631-publish-client`, `p1725-review-fixes`, `p1767-uat3`) pass unchanged at the shipped delay
- [ ] Full unit suite at the shipped delay passes (`./scripts/pre-commit-checks.sh`)
- [ ] The staging CI `test` check for the next `/push` is green
