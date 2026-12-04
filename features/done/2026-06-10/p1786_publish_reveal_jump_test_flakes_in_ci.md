---
status: all-done
type: bug
rank: 387
severity: medium
date_reported: '2026-12-04'
created_date: '2026-12-04'
drafted_by: sonnet
exec_model: sonnet
exec_effort: medium
tags: [chat, tests, flaky, ci]
disclosure: public
pipeline_ran: [create-bug, reproduce, fix]
reproduce_artifact:
  test_file: src/tests/p1786-reproduce.test.tsx
  root_cause: "MessageList jumpTo looks for the paged-in row once, one frame after ensureLoaded resolves, and gives up silently if the row has not rendered yet"
  confidence: high
  surfaces_in_scope: [message-list-jumpTo, p1631-control-test]
  surfaces_deferred: []
  reproduced_at: 2026-12-04
date_resolved: '2026-12-04'
resolution: "jumpTo waits up to 30 frames for a paged-in row, and stops if a newer jump starts or the list unmounts"
completed_at: 2026-12-04
---

# P1786: The publish-reveal search-jump test fails at random and blocks pushes

## Summary

`src/tests/p1631-uat-publish-reveal.test.tsx`, "CONTROL: a search jump to an older message still pages back and lands on it", fails at random, so the required `test` check refuses unrelated pushes (P1631).

## Root Cause

Confirmed 2026-12-04. `jumpTo` in `src/app/pages/chat/MessageList.tsx` awaits `ensureLoaded`, waits one animation frame, looks for the row once, and returns silently if it is not there. The CONTROL test re-renders with the older row only after it sees the `ensureLoaded` call, so on a loaded machine the frame fires first.

Evidence: with a 50 ms delay before the test's re-render, the test failed 5 of 5 runs with the CI message (`expected "vi.fn()" to be called with arguments: [ 'old-1' ]`). Without the delay it passed 3 of 3.

The app can reach the same order. `ensureLoaded` calls `setServer` inside a fetch continuation. Under React 19 `createRoot`, that update renders in a later Scheduler task, while `jumpTo`'s `requestAnimationFrame` is registered in the current task. When a frame is due, the rAF runs before the render. This follows from the event-loop order; it was not reproduced in a real browser. The fix therefore goes in `jumpTo`: keep looking for the row for a bounded number of frames. The test's assertion is unchanged.

## Reproduction Steps

1. Run the full unit suite repeatedly, or push through CI.
2. The test sometimes fails at the `expect(scrolled).toHaveBeenCalledWith('old-1')` wait.

**Reproduction rate:** intermittent. Failed in two CI runs on 2026-12-04 (main at 316b96a2f, staging at c83d91656); earlier notes in `docs/process-learnings.md` since 2026-11-23, including 2 of 6 on a clean export of main. Passed 3 of 3 alone on 2026-12-04.

## Expected Behavior

The test passes on every run, and still fails if a search jump stops paging back or landing.

## Actual Behavior

`AssertionError: expected "vi.fn()" to be called with arguments: [ 'old-1' ]`.

## Affected Files

- `src/tests/p1631-uat-publish-reveal.test.tsx`, the CONTROL test
- `src/app/pages/chat/MessageList.tsx`, `jumpTo` (suspected, only if the app can hit the same ordering)

## Severity

**Medium.** No known user-facing effect; it blocks pushes at random.

## Fix Approach

Decided 2026-12-04: fix `jumpTo`, not the test's mock. The app can reach the same order, so changing only the mock would hide a real failure. `jumpTo` now looks for the paged-in row on each frame, up to `JUMP_WAIT_FRAMES` (30, about half a second). A jump stops once a newer jump starts, the reader goes to the newest message, or the list unmounts (`jumpSeq`, plus a mounted flag that survives StrictMode), so an older jump cannot take the scroll back. If the row never renders, the jump still ends silently, as it did before. That behaviour is pre-existing and is tracked as P1789. The P1631 test's assertion is unchanged.

## Acceptance Criteria

- [x] The failure is reproduced deterministically before the fix (forced 50 ms delay: 5 of 5 failed; canary `src/tests/p1786-reproduce.test.tsx` red before the fix)
- [x] The test passes 20 of 20 runs, including with the forced delay's condition (P1631 suite plus canary, 20 of 20 green after each fix round)
- [x] The test still fails when the jump is broken on purpose (with `scrollIntoView` removed, the CONTROL test, the P1631 publish test and the canary fail; with the `jumpSeq` check disabled, the supersede test fails)
- [x] Browser check owed: /chat opened on a message far older than the first page. Seen 2026-12-04 in Chromium against TEST via `e2e/p1786-search-jump.spec.ts`: 120 messages, opened on message 1 with `?m=`. The list paged back, message 1 was in view and highlighted, and no "not loaded" note appeared. Tapping the jump-down button during the load was not staged in a browser, because the window is too short to time by hand; only the unit test covers it (`src/tests/p1786-reproduce.test.tsx`).
