---
status: all-done
type: task
rank: 450
workstream: infrastructure
created_date: '2026-12-25'
tags: [tests, typecheck, analytics, hygiene]
disclosure: public
intent: cold-start
pipeline_ran: [create-spec, dev]
exec_model: opus
exec_effort: high
driver: anomaly
spec_review_hash: 79d3019f35a491819f9b6fc95ce12b24195622a86aec0552194256f8cfaa04ca
spec_review_vendors: [codex, gemini, openrouter]
completed_at: 2026-12-25
---

# P1916: Test and gate hygiene batch: NaN in an analytics event, one flaky test, long-skipped tests

Filed unattended from a read-only gate-health audit run on 2026-12-25. There was no founder conversation to quote. The claims below about the code were re-checked by command on `main` the same day; where a test's outcome is stated, it was run in a throwaway copy outside the repository.

## Problem

Six small defects in the tests and quality gates, none of which any gate reports today. One of them is a product defect.

**A. The "session abandoned" analytics event sends `NaN`.** When a host cancels a /live waiting room, `live_session_abandoned` is tracked with `waited_seconds` computed from `session.created_at` (`src/app/pages/clarity-live-page.tsx:3402`). The session object has no such field: its type and its mappers use `createdAt` (`src/app/types/index.ts:163`). So the value is `NaN`, and the line has been there since commit `2e3e3b478` (2026-01-26). The compiler reports it (`TS2551: Property 'created_at' does not exist on type 'ClaritySession'`). The typecheck gate fails only on the three "cannot find name" codes and one check for a single named prop, and TS2551 is neither, so nothing stopped it.

**B. One unit test starts a real network read and can fail a whole commit.** `src/tests/p1809-kept-chat.test.tsx` renders the call screen without replacing the meeting read, so the real `getMeetingInfo` runs. Run alone on 2026-12-25 the file passes 2 of 2 and prints `[db-error] meeting-service.circle_info: ... fetch failed` twice. On a busy machine that read can answer after the test's page is gone ("window is not defined"); the task inbox records a full unit run marked failed that way on 2026-12-24 with every test passing.

**C. Four `useAuth` reference-stability tests have been skipped since the day their implementation landed.** `src/tests/p537-useauth-reference-stability.test.tsx` is one `describe.skip` (4 tests). The skip came in `8a944cb6d` on 2026-03-16 with the reason "test written before implementation", the same day `eb5c30331` landed the implementation. P537 is closed and the skip was never removed. Enabled today, all 4 pass. Two of them (`refreshProfile`, `signOut`) fail when those functions are made fresh on every render, so they bind. The other two (`user`, `session`) run signed out and compare `null` with `null`; they pass whatever the code does. None of the four notices the context value's own `useMemo` being removed.

**D. `src/tests/viewer-story-count.test.ts` has been wholly skipped for ten months.** Three `describe.skip` blocks (7 + 4 + 3 = 14 tests) sit under "TODO P465: remove .skip when implementation lands", and the file header says P465 adds two methods. P465 is closed. Those two methods, `getViewerStoryCountsForPoints` and `getViewerStoryIdsForPoints` (11 tests), exist nowhere in `src` outside this file, and `git log -S` finds them in no commit other than the one that added the test. The third subject, `getStoryByUserAndPoint`, exists (`src/app/data/stories-service-real.ts:679`), but this file's 3 tests for it cannot be enabled as written: their fake query ends in `.single()` while the real method awaits `.limit(1)`, so enabled they give 1 failed and 2 passed, and the 2 pass only because the method returns `null` for a query shape it does not recognise. The same three cases (a story is found, none is found, the database errors) are covered by `src/tests/getStoryByUserAndPoint.test.ts`, which passes.

**E. The two expected-fail tests check a copy of a server validator.** `src/tests/p839-parity-positions.test.ts` defines its own `isValidPositionsArrayEdge` (a hand copy whose header still cites lines 214-225) and never touches the real `isValidPositionsArray` in `supabase/functions/request-letter-response-signin/index.ts` (now lines 163-173). If the real one changes, the copy and all four tests stay as they are.

**F. There is no `typecheck` npm script.** `package.json` has none, so each session picks its own command. `npx tsc --noEmit -p .` checks nothing here (the root `tsconfig.json` has `files: []`, decisions.md 2026-10-02 [technical]) and its fifth recorded false "tsc clean" is in decisions.md 2026-10-01 [process]. The canonical gate is `bash scripts/typecheck-gate.sh`, run by CI and the pre-commit hook.

## Appetite

One session, today.

- **Blast radius:** one flow at most. A is one property of one analytics event. B, C, D are test files. F is one line in `package.json`. E moves a predicate inside one edge function (letter-response sign-in); a botched move would break that function at its next deploy, and the next `/push` deploys it automatically because its files changed.
- **Reversibility:** `git revert`. No migration, no data change. Past `NaN` events in Mixpanel stay as they are; there is nothing to backfill from.
- **Decision density:** zero by construction. Anything that needs a product or policy call is not built; it is written under "Needs founder" below.

## Solution

One branch, six independent changes, each with its own proof.

- **A.** Read the session's real creation time so `waited_seconds` is a whole number of seconds. Add a unit test on the cancel-waiting action with the clock held still (an existing harness drives that action and already replaces `analytics.track`: `src/tests/p754-cancel-waiting-room-navigate.test.tsx`). It fails on the current line and passes after.
- **B.** Replace the meeting read in the test with a fake that answers at once, the way `src/tests/p1748-meeting-new.test.tsx` does. An answer that arrives while the page is still mounted cannot arrive after it is gone. No expectation in the file changes.
- **C.** Remove the skip. All four tests run as written. The file gains a short note saying which two bind and that the other two compare `null` with `null` under the signed-out fixture.
- **D.** Nothing in this file is enabled and nothing is deleted. The header and the TODO are corrected so the file says what is true: two subjects were never built, and the third block's fake query does not match the real method and is covered elsewhere. What to do with the file goes to the founder.
- **E.** Move the real predicate, unchanged, into a module of the same function that the unit runner can load, export it, and have both the function and the test import that one export. Other tests already import edge-function modules this way (`src/tests/p1631-clarify-draft-handler.test.ts`). The two `it.fails` stay `it.fails`, now against the real code.
- **F.** Add `"typecheck": "bash scripts/typecheck-gate.sh"` to `package.json`.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| E's move breaks the letter-response sign-in function, and the next `/push` deploys it without anyone choosing to | MITIGATE | The moved body is identical. `deno check` and the function's own Deno test file (it drives the real `index.ts` in memory, including "the checks that already refuse a request still do") must pass before staging. |
| B is "fixed" only because the machine was quiet | MITIGATE | The proof is by construction, not a rerun: the fake is shown to be called, it answers at once, and the real read's log line is gone. |
| The late-answer crash stays possible for other tests that mount the same hook without a fake | ACCEPT | decisions.md 2026-04-18 [technical] names two layers: the fake in the test (the minimum correct fix) and an unmount guard in the hook. This batch does the first only. The guard changes a hook the call screen uses and no browser is available in this session; it is listed under Follow-ups. |
| Two of C's tests pass without checking anything | MITIGATE | Changed after the code review: the `user` and `session` tests now run signed in and fail when the provider hands out a copy on every render (output under Done-When C). |
| `waited_seconds` is the room's age, not the time spent waiting, when a host reopens an old room link | ACCEPT | Known and not changed. The event has always measured from the room's creation. A missing creation time (no `waited_seconds` sent) and a device clock behind the server (0, never negative) are handled. |
| The positions predicate accepts fractions and numbers that are not finite | ACCEPT | Known and not changed. It was so before this batch; P841 proposed a bound and was declined. E moves the predicate and does not tighten it. |
| The microphone-permission Cancel goes through the same handler and no test checks the event on that path | ACCEPT | Known and not changed. The three tests added here click the waiting room's Cancel button; the handler and the event code are shared. |
| A's test renders a very large page component and is slow | ACCEPT | An existing test already renders the same page for the same action. |
| Another branch edits the same edge-function folder at the same time | ACCEPT | E is a few moved lines; a conflict is resolved at ship. |
| `npm run typecheck` reads as "the code has no type errors" | ACCEPT | It runs the same narrow gate CI runs. Widening the gate is a non-goal here. |

**Non-Goals**

- Do NOT make the typecheck gate fail on the existing type errors, and do NOT change `scripts/typecheck-gate.sh`.
- Do NOT ship any change to what `isValidPositionsArray` accepts. An integer or range bound was filed as P841 and rejected on 2026-05-15 (see Invariants). The temporary bound used as proof in Done-When E is removed before anything is staged.
- Do NOT delete any skipped test or test file, and do NOT edit any `expect` in an existing test.
- Do NOT add an unmount guard to `use-meeting-info.ts` or change any other product hook.
- Do NOT convert the other parity canaries (email, terms version, ratings) to imports.
- Do NOT add a hook that blocks `tsc --noEmit -p .`; hooks need founder approval.
- Do NOT edit `CLAUDE.md`, `.claude/rules/` or the task inbox (`docs/process-learnings.md`) on this branch.
- Do NOT touch e2e/Playwright specs, the shell tests no gate runs, the kanban tests, or anything that needs the shared test database.
- Do NOT rename the event or its properties. `docs/technical/analytics.md` listed `session_code` for this event while the code sends `session_id`; the doc's two rows for this event were corrected to match the code when the code review changed what `waited_seconds` can be.

## Invariants

- **No existing expectation is edited in this batch.** `.claude/rules/tests.md` allows an assertion to change with proof (decisions.md 2026-12-04 [process]); this batch does not use that allowance. Only test setup, comments and skip markers change; the code review added new assertions and changed none.
- **The positions validator keeps accepting exactly what it accepts today.** decisions.md 2026-05-15 [process] ("N=1 incidents do not justify permanent process rules") rejected P841's bound and kept the canaries. E may move the predicate; it may not tighten it.
- **The function and the test use one predicate.** After E there is exactly one definition of `isValidPositionsArray` and of the id pattern it uses, and `index.ts` calls the imported one.
- **A test that renders a page replaces the reads that can answer after it ends** (decisions.md 2026-04-16 [process] and 2026-04-18 [technical]).
- **The `useAuth` memoization shape stays** (decisions.md 2026-03-16 [technical], P537: `useCallback` on the functions, `useMemo` on the context value). C enables its tests; C does not change `AuthContext.tsx`.

## Done-When

- [x] **A.** With the clock held at a fixed instant, cancelling a waiting room whose session was created exactly 90 seconds earlier tracks `live_session_abandoned` with `waited_seconds: 90`. A session with no creation time gives an event without `waited_seconds`, and a creation time 5 seconds in the future gives 0 (added after the code review). Evidence: the new unit test's output pasted twice, failing on the old line (received `NaN`) and passing after the fix; and the canonical compile (`npx tsc -p tsconfig.app.json --noEmit`) no longer lists `TS2551` for `clarity-live-page.tsx`. `[post-deploy]` the next real event in Mixpanel carries a whole number of seconds.
  - Before, `src/tests/p754-cancel-waiting-room-navigate.test.tsx`: `-  "waited_seconds": 90,` / `+  "waited_seconds": NaN,` and `Tests  1 failed | 2 passed (3)`. After: `Tests  3 passed (3)`.
  - Review cases, before: `+   "waited_seconds": 1772366400,` (no creation time) and `+   "waited_seconds": -5,` (created 5 seconds ahead), `Tests  2 failed | 3 passed (5)`. After: `Tests  5 passed (5)`.
  - Canonical compile: 2204 error lines before, 2203 after; the one that left is `clarity-live-page.tsx: error TS2551: Property 'created_at' does not exist on type 'ClaritySession'`.
  - The row's `created_at` arriving as `createdAt` was already checked on the mapper: `src/tests/api-coverage.test.ts`, "mapSessionFromDb via getClaritySession".
- [x] **B.** `npx vitest run src/tests/p1809-kept-chat.test.tsx` passes 2 of 2 and prints no `meeting-service.circle_info` line (before: two, pasted). Evidence that the fake is what answered: its call count is at least 1 in each test (pasted from a temporary check or a kept assertion). `git diff` for the file shows no changed or removed `expect`, `findByRole`, `getByRole` or `queryByText` line.
  - Before: two `[db-error] meeting-service.circle_info:` blocks ending in `fetch failed`, `Tests  2 passed (2)`. After: no such line, `Tests  2 passed (2)`.
  - Kept assertion (added after the code review): each test ends with `expect(meetingRead.fn).toHaveBeenCalled()`, and the fake is cleared before each test. With the fake taken out of the mock, both tests fail on that line: `Tests  2 failed (2)`.
- [x] **C.** `grep -c "\.skip" src/tests/p537-useauth-reference-stability.test.tsx` prints 0 and the file passes 4 of 4 (output pasted). Evidence that it binds: with `refreshProfile` and `signOut` made fresh on every render in `AuthContext.tsx`, the run shows exactly those two tests failing; restored, 4 of 4 again; `git diff` shows `AuthContext.tsx` unchanged. The `user` and `session` tests run signed in, so they compare real objects (changed after the code review; signed out they compared `null` with `null` and could not fail). No existing `expect` line is changed or removed; two were added (`not.toBeNull()` on the signed-in fixture).
  - `Tests  4 passed (4)`. With `refreshProfile` and `signOut` made fresh on every render: `× refreshProfile should be the same reference across re-renders`, `× signOut should be the same reference across re-renders`, `Tests  2 failed | 2 passed (4)`.
  - With `user` and `session` copied on every render: `× user should remain the same reference when value unchanged`, `× session should remain the same reference when value unchanged`, `AssertionError: expected { id: 'user-id-1234', …(2) } to be { id: 'user-id-1234', …(2) } // Object.is equality`, `Tests  2 failed | 2 passed (4)`. Restored: `Tests  4 passed (4)`.
- [x] **D.** `src/tests/viewer-story-count.test.ts` no longer contains "remove .skip when implementation lands" and its header no longer says P465 adds the two methods. Each of the three blocks carries a true one-line reason for its skip: two name a method that does not exist; the third says its fake query ends in `.single()` while the method awaits `.limit(1)`, and names `src/tests/getStoryByUserAndPoint.test.ts` as the cover. `npx vitest run src/tests/viewer-story-count.test.ts` still reports 14 skipped. No `it(` or `expect` line differs. The file is listed under "Needs founder".
  - Run together with its cover file: `Test Files  1 passed | 1 skipped (2)`, `Tests  5 passed | 14 skipped (19)`.
- [x] **E.** `grep -c "function isValidPositionsArray" supabase/functions/request-letter-response-signin/index.ts` prints 0, `index.ts` imports and calls the exported predicate, and `src/tests/p839-parity-positions.test.ts` imports the same export and defines no predicate of its own (no `function isValid` in the file). The removed and the added function bodies are identical in the diff. Evidence pasted: the test file's result is the same as before (2 passed, 2 expected fail); with a temporary `Number.isInteger` and -3 to 3 bound added to the exported predicate both `it.fails` report as failures, and with it removed the result returns; `deno check` on the function exits 0; and `deno test --config supabase/functions/deno.json --allow-env supabase/functions/request-letter-response-signin/index.test.ts` passes. `[post-deploy]` after the next `/push` deploys this function, that push's own smoke of the function passes.
  - The predicate and the id pattern live in a new file with no imports, `positions-shape.ts`, in the function's folder.
  - Before and after the move: `Tests  2 passed | 2 expected fail (4)`. With the temporary bound: `× server should reject position=999 (out of any reasonable range)` and `× server should reject non-integer position (e.g. 1.5)`, each `→ Expect test to fail`, `Tests  2 failed | 2 passed (4)`.
  - `deno check --frozen` on the function: exit 0. Its Deno test: `ok | 15 passed | 0 failed`.
- [x] **F.** `npm run typecheck` exists and runs `scripts/typecheck-gate.sh`: it exits 0 on the branch, and exits 1 when a use of an undeclared identifier is added to an app file under `src/app/` that is not a test (then removed). Both exit codes pasted.
  - Clean branch: `> bash scripts/typecheck-gate.sh`, `exit=0`. With the temporary line: `src/app/utils/format-time.ts(114,31): error TS2304: Cannot find name 'undeclaredP1916Identifier'.`, `exit=1`.
- [x] `bash scripts/typecheck-gate.sh` exits 0 and `npx eslint --max-warnings 0` on the changed `.ts`/`.tsx` files exits 0. The full unit suite is not part of this box; the touched test files are run by name.

## Needs founder

- **`src/tests/viewer-story-count.test.ts`: delete it, or build what it describes?** 11 of its 14 tests are for two methods that were never built; the other 3 repeat `getStoryByUserAndPoint.test.ts` with a fake that no longer matches the method. Recommendation: delete the file. Building the two methods is a product call (they were meant to show the viewer's own story count on someone else's profile).
- **The validator bound (not built, by ruling).** The audit re-raised that the real `isValidPositionsArray` accepts any number. P841 proposed the bound and was rejected on 2026-05-15 as speculative. Nothing new has happened since; listed only so the re-raise is visible.
- **A hook or baseline count that stops the empty `tsc --noEmit -p .`** is the other half of the inbox note behind F. The npm script does not block that command.

## Follow-ups (engineering, no founder decision)

- An unmount guard in `use-meeting-info.ts`, the second layer of decisions.md 2026-04-18, with a browser check of the call screen. Until then any other test that mounts that hook without a fake can fail the same way B did.
- A test that notices the context value's `useMemo` being removed in `AuthContext.tsx` (none of C's four does).

## Related

- P841 (archived, rejected 2026-05-15): the bound on `isValidPositionsArray`. Out of scope here.
- P537 (done): memoize `useAuth()` return values.
- P465 (done): point card footer redesign, the origin of the skipped story-count tests.
- P861: the typecheck gate and why it is narrow (decisions.md 2026-05-31, cited in `scripts/typecheck-gate.sh`).
- Promoted in part from two task-inbox notes (the flaky test, the missing npm script), 2026-12-25. Those notes are closed by whoever ships this, not on this branch.

## Review note

Spec review, round 1, 2026-12-25, run unattended: Gemini, GLM slot, Codex and one Opus reviewer, 4 of 4 received. Findings were checked by command before folding. Folded: C's two hollow tests and the limits of its break proof; B's late-answer proof dropped (it cannot pass without a hook guard, which is out of scope); D's outcome stated instead of left open; E's proof tightened and the automatic deploy named; A's clock fixed; three wrong counts or citations corrected. No finding needed a founder answer.

Code review, round 1, 2026-12-25: four reviewers. Fixed: the kept-chat test now asserts its stand-in was called; C's `user` and `session` tests run signed in; the abandoned-session event leaves `waited_seconds` out when the room has no creation time and never sends a negative number (the arithmetic moved to `src/app/pages/live/session-abandoned.ts`, since the page file may not grow); before and after output added under each Done-When item. Written down and not changed: the three "Known and not changed" rows under Risks.
