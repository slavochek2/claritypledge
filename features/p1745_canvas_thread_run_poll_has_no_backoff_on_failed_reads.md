---
status: week
type: bug
rank: 366
severity: medium
workstream: canvas
date_reported: 2026-11-30
created_date: 2026-11-30
drafted_by: opus
exec_model: opus
exec_effort: high
tags: [canvas, polling, metered-services, retry]
disclosure: public
delivery_stage: create-bug
pipeline_ran: [create-bug]
---

# P1745: The canvas thread's run poll has no backoff or bound when reads fail

## Summary

P1744's surface audit found the same bug in the canvas thread. While a canvas draft run is queued or running, `useRunPoll` calls `load` every 3 s. A failed read keeps the previous state, so the poll never stops, never slows down and never waits for the previous read. This breaks rule 4 of `docs/technical/metered-services.md`. It is the same shape as P1744, which fixes the Clarify thread poll.

## Root Cause

UNVERIFIED by a failing test. The cause below comes from reading the code on main at `72253b12f`.

- `src/app/pages/chat/use-run-poll.ts:4-10`: a plain `setInterval(() => void load(), intervalMs)` with no failure count and no in-flight guard.
- `src/app/pages/chat/use-canvas-thread.ts:197-205`: `load()` catches every error and keeps what is shown, so it always resolves. The poll cannot tell a failed read from a good one.
- `settling = isActiveState(run) && !startRefusal` (line ~226) comes from the last good read. A backend that keeps failing leaves it true, and `useRunPoll(settling, visible, load, RUN_POLL_MS)` (line 267, `RUN_POLL_MS = 3_000`) keeps reading every 3 s.
- `readDraft` has no deadline. The only deadline is `FIRST_READ_MAX_MS`, which covers the first read's status and not the poll.

## Invariants

- A hidden tab makes no poll request. The current code already does this.
- The visibility-return read (`wasRunning`) and the draft event reads (`subscribeCanvasDraftEvents`) still happen.
- The refused-start and restart-stranded behaviour stays unchanged (P1529, P1536 suites).

## Reproduction Steps

1. Render `useCanvasThread('root-1', 0)` with a first read that shows a run as `queued` or `running`.
2. Make every later `readDraft` call reject, or never resolve.
3. Keep the tab visible and advance fake timers by 10 minutes.
4. Observe: about 200 reads, one every 3 s, with no growing gap and no stop.

**Reproduction rate:** expected 100%, since the timer behaviour is deterministic. `/reproduce` confirms it with a canary.

## Expected Behavior

The same shape P1744 settles on for the Clarify thread:
- the wait between poll reads grows with jitter after each failure;
- the poll stops after a bounded number of failed reads in a row;
- a later working read (an event, or the tab shown) brings it back;
- only one poll read is in flight at a time, and each has a deadline.

## Actual Behavior

About 1,200 reads an hour per open tab while reads fail, and hung reads pile up.

## Affected Files

- `src/app/pages/chat/use-run-poll.ts`: the interval.
- `src/app/pages/chat/use-canvas-thread.ts`: `load` swallows failures, so it needs to report them to the poll.

## Severity

**Medium.** It costs requests only while the backend is already failing, and nothing breaks for the person.

## Fix Approach

Reuse P1744's poll scheduler once it has shipped, if its shape fits. For that, `load` must report whether the read worked (return a boolean, or rethrow for the poll's call only). Keep the existing error display for the first read.

## Acceptance Criteria

- [ ] With reads failing, a visible tab makes a bounded number of poll reads and then stops. A request-volume test pins the count over a 10-minute fake-timer window.
- [ ] With reads hanging, at most one poll read is in flight at a time.
- [ ] A working read after failures brings back the 3 s poll while the run is active.
- [ ] A hidden tab makes no poll read, and the existing P1529 and P1536 canvas thread tests still pass.
