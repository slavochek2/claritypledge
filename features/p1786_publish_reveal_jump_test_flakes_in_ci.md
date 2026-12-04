---
status: in-progress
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
delivery_stage: reproduce
pipeline_ran: [create-bug, reproduce]
reproduce_artifact:
  test_file: src/tests/p1786-reproduce.test.tsx
  root_cause: "MessageList jumpTo looks for the paged-in row once, one frame after ensureLoaded resolves, and gives up silently if the row has not rendered yet"
  confidence: high
  surfaces_in_scope: [message-list-jumpTo, p1631-control-test]
  surfaces_deferred: []
  reproduced_at: 2026-12-04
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

Reproduce with the forced delay first. If it is the test's ordering, make the mocked `ensureLoaded` put the row on screen before it resolves, as the real hook does. Do not weaken the assertion.

## Acceptance Criteria

- [ ] The failure is reproduced deterministically before the fix
- [ ] The test passes 20 of 20 runs, including with the forced delay's condition
- [ ] The test still fails when the jump is broken on purpose
