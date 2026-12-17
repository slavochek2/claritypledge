---
status: all-done
type: bug
rank: 432
severity: high
workstream: infra
date_reported: 2026-12-17
date_resolved: 2026-12-17
root_cause: "the live positions store subscribes 300 ms after a card watches; a test still running then with a realtime-less supabase mock threw from the timer, and vitest exited 1 with all tests passing"
resolution: "src/tests/setup.tsx wraps the live positions service so a realtime-less mock gets an inert channel; real realtime still subscribes; canary p1875-reproduce covers four mock shapes and the control"
created_date: 2026-12-17
drafted_by: opus
exec_model: opus
exec_effort: high
tags: [ci, flaky-test, vitest, live-positions]
disclosure: public
pipeline_ran: [create-bug, reproduce, fix, ship]
reproduce_artifact:
  test_file: src/tests/p1875-reproduce.test.ts
  root_cause: "the live positions store subscribes RESUBSCRIBE_DELAY_MS after a card watches; a test that outlives the delay with a supabase mock lacking channel throws from the timer, and vitest exits 1 with every test passing"
  confidence: high
  surfaces_in_scope: [unit-suite-global-setup]
  surfaces_deferred: []
  reproduced_at: 2026-12-17
spec_review_hash: 4c9ebbc2088506f41a4d65c6837487f4af37f28398df73b6036e41884837d49b
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-17
---

# P1875: Unit suite goes red on a live-positions timer when a test's supabase mock has no realtime

## Summary

The required CI check `test` fails with every test passing: vitest exits 1 on an unhandled `TypeError: supabase.channel is not a function`, thrown from the P1772 live-positions store's resubscribe timer. It failed both `/push` attempts on 2026-12-17 and `main`'s own CI run the same morning, and can fail any run under load. Supersedes inbox INBOX-582, INBOX-583 and INBOX-584.

## Root Cause

Confirmed by deterministic reproduction (below).

`useLivePoint` (src/app/pages/chat/use-live-point.ts) makes a mounted point card watch its point in the module singleton `livePointPositions` (src/app/data/live-point-positions.ts). Every watch and unwatch calls `scheduleChannel()`, which runs `syncChannel()` after `RESUBSCRIBE_DELAY_MS` (300 ms). While a card is still mounted, `syncChannel()` calls `subscribeToPositions()` (live-point-positions-service.ts), which calls `supabase.channel(...)`.

Many component tests mock `@/lib/supabase` with only `from`/`rpc`/`auth`, without `channel`. If such a test keeps a card mounted for more than 300 ms, the timer fires inside the test and throws. The test's own assertions still pass, but vitest counts the throw as an unhandled error and exits 1.

Whether a test lasts past 300 ms depends on machine load. That is why the failure passes alone and on an idle machine but fails on CI and under the full pre-commit run, and why the same commit went green on staging and red on `main` an hour apart.

**Census (forced-0 full-suite sweep):** with `RESUBSCRIBE_DELAY_MS = 0`, the whole unit suite (1,536 files, 22,297 tests passed) raised exactly 2 unhandled errors, both from `p1632-client-buttons.test.tsx`. So today one file is exposed. The fix is still global, because any new test that renders a point card with a realtime-less mock joins the class.

**The p887-reproduce sighting (INBOX-584) is unexplained.** That file imports only node modules and renders nothing, so the timer cannot be its own. Under this config (`pool: 'forks'`, default per-file isolation) each test file runs in its own process, so a timer from another file cannot fire there either. The likeliest reading is a p1632 error misattributed from mixed pre-commit output. That was not reproduced, so the root cause is confirmed for the p1632 sightings only. The guard covers every file anyway.

The forced-0 reproduction throws inside p1632's own tests, not after its teardown. After `cleanup()` unmounts every card, the watched set is empty, so the pending `syncChannel()` only stops the channel and never subscribes.

## Reproduction Steps

1. In a throwaway worktree, set `RESUBSCRIBE_DELAY_MS = 0` in `src/app/data/live-point-positions.ts`. This makes "the test outlived 300 ms" certain instead of load-dependent.
2. `npx vitest run src/tests/p1632-client-buttons.test.tsx`
3. Observe `Tests 57 passed (57)`, `Errors 2 errors`, `TypeError: supabase.channel is not a function`, exit 1.
4. Contrast: the same file at the shipped 300 ms on unmodified `main` usually reports 57 passed, no errors, exit 0. That is the common outcome, not a guaranteed one: under load it is the intermittent failure itself.

**Reproduction rate:** 100% with the delay forced to 0; intermittent (load-dependent) as shipped. CI runs 50016738334 (main, 32910b019), 50024469591 and 50030823855 (staging for 59ec555e6) all failed with the identical signature.

## Expected Behavior

A unit test whose supabase mock has no working realtime never fails on the live-positions channel, however slowly it runs. "No working realtime" covers no `channel`, a `channel` that returns no chainable object (such as a bare `vi.fn()`), no `removeChannel`, and no `supabase` export. A card in such a test behaves as it does today when the test finishes quickly: the channel never joins, so the store makes no reads.

## Actual Behavior

Under load the run exits 1 with `TypeError: supabase.channel is not a function` at `live-point-positions-service.ts` (`subscribeToPositions`), called from `LivePointPositions.syncChannel` (live-point-positions.ts:295), every test passing.

## Affected Files

- `src/app/data/live-point-positions.ts` — `scheduleChannel` / `syncChannel` (the timer; correct product behavior, not changed)
- `src/app/data/live-point-positions-service.ts` — `subscribeToPositions` (the throwing `supabase.channel` call; not changed)
- `src/tests/setup.tsx` — the fix lands here
- `src/tests/p1875-reproduce.test.ts` — the canary (new)
- `src/tests/p1632-client-buttons.test.tsx` — the only file exposed today, per the forced-0 census; not edited

## Severity

**High** — not user-facing, but it fails pushes to production and `main`'s own CI whenever the runner is loaded.

## Fix Approach

Test-only: no product code changes.

Two files have already been sighted (p1632-client-buttons, p887-reproduce), and every test file writes its own supabase mock. Patching files one by one would recur with the next test that renders a point card. Instead, `src/tests/setup.tsx` wraps `@/app/data/live-point-positions-service` for every unit test. First it checks the client the test sees. If reading the `supabase` export throws, or `channel` or `removeChannel` is not a function, it returns an inert unsubscribe without calling the real service: no channel and no join, so the store makes no reads. Otherwise it calls the real `subscribeToPositions`. A `channel` mock that returns nothing chainable (a bare `vi.fn()`, which 9 test files use today) fails on `.on`/`.subscribe` of the chain; only that `TypeError` is absorbed. Anything else is rethrown. That includes any error thrown by the store's own handlers, which a mock may call inside the subscribe call: those are the code under test.

The check happens on every call, not once when the module loads, because a test may change its mock after import (the canary does). Code review rejected a first version that absorbed every `TypeError`, because it hid real errors from the store's handlers. A reproduced case is now in the canary. The unsubscribe it returns is skipped when the test has taken its realtime away since subscribing. The real one only calls `removeChannel`.

A test file that mocks the service itself, such as the `liveAdapter` files and the P1772 store tests, keeps its own mock, because a file-level `vi.mock` replaces the setup-file one.

Rejected: catching the error in production `subscribeToPositions`, whether it reports `failed` (which also makes the store read the waiting points) or returns an inert unsubscribe. Either way production code changes to absorb a test artifact. The real client always has realtime, and a production failure to open a channel should stay loud.

## Acceptance Criteria

- [x] The committed canary `src/tests/p1875-reproduce.test.ts` passes with the guard. With the guard removed, every realtime-less case fails and the real-subscription case still passes. This is the lasting check. *Evidence: 9 cases: 5 mock shapes, a mock swapped while the channel is open, the real-subscription control, a handler error passed through, and another client error rethrown. Without the guard, 6 failed and 3 passed, the 6 failures being every realtime-less case. Mutation runs fail only their own cases: without the handler pass-through the handler case fails, and with an unguarded unsubscribe the swap case fails. Final guard: 9 of 9 pass.*
- [x] One-off, on a throwaway edit with `RESUBSCRIBE_DELAY_MS` forced to 0: the full unit run reports zero unhandled errors of any kind (before the fix: 2 errors, both from p1632). *Evidence: before the fix, 1,536 files, 22,297 passed, `Errors 2 errors`, exit 1. With the final guard (after review round 2), 1,535 passed + 2 skipped, 22,306 passed, no errors line, exit 0.*
- [x] The same forced-0 throwaway: `src/tests/p1632-client-buttons.test.tsx` exits 0 with 57/57 passed (before the fix: exit 1, 2 errors). *Evidence: `Tests 57 passed (57)`, exit 0.*
- [x] The same forced-0 throwaway: every file that mocks the service itself (`p1772-live-positions`, `p1772-cards`, `p1631-publish-client`, `p1725-review-fixes`, `p1767-uat3`) passes. These files assert on their own fake channels, so a setup mock overriding theirs would fail them. *Evidence: the 7-file forced-0 run (these 5, p1632 and the canary) gave 7 files and 141 tests passed, exit 0.*
- [x] The full unit suite at the shipped delay passes (`./scripts/pre-commit-checks.sh`). *Evidence: the pre-commit hooks of commits 7599b0117 and 8e3b8b7fa (the final guard) each ran the FULL suite, 1,537 test files, and printed `>>> Tests... ✓`, as did 6d043f108, the guard after review round 2.*
