---
status: all-done
type: bug
rank: 465
severity: medium
date_reported: 2026-12-27
created_date: 2026-12-27
drafted_by: opus
exec_model: opus
exec_effort: medium
tags: [calls, android-app, handover, microphone]
disclosure: public
pipeline_ran: [create-bug, fix]
date_resolved: 2026-12-27
root_cause: the hand-over ended on any micBlocked for its call, including one left from an earlier in-app Accept
resolution: only a refusal from this hand-over's own Accept (started.current === id) ends it, and that clears the mark; an older refusal lets the gone check run
completed_at: 2026-12-27
---

# P1940: An earlier microphone refusal ends a later hand-over of the same call

## Summary

If the person refused the microphone for a ringing call in the app, then accepts that same call on the locked
phone's call screen, the app drops the hand-over at once and shows the ordinary card again, instead of
"Connecting…" and answering. Follow-up to P1921 (review round 2, finding 1, MEDIUM; written down there, not fixed).

## Root Cause

`src/app/contexts/use-call-handover.ts` ends a confirmed hand-over whenever `answering` for that call has
`micBlocked: true` (line 73), and hides the connecting view on the same condition (line 126). A refusal from the
person's earlier in-app Accept of the same call is still in `answering` when the native hand-over is confirmed.
`useCallHandover`'s effect runs before `useStoreAppCall`'s answer, so it sees the stale refusal and ends the
hand-over before the app tries the microphone again. Reproduced in P1921 review round 2 with a temporary unit
test; the test was not kept.

## Reproduction Steps

1. Android app, signed in, app open. A call rings in.
2. Press the page's Accept and refuse the microphone: the ordinary card shows the microphone help.
3. Lock the phone while it still rings; press Accept on the phone's own call screen; unlock.
4. Observe: the ordinary card, not "Connecting…", and the app does not answer.

**Reproduction rate:** 100% in the unit flow (as reproduced in P1921's review).

## Expected Behavior

The native Accept counts as a new answer: "Connecting…" shows, and the app asks for the microphone again. Only a
refusal from this hand-over's own answer ends it with the microphone help.

## Actual Behavior

The hand-over ends at once; the ordinary card with the microphone help shows again.

## Affected Files

- `src/app/contexts/use-call-handover.ts` — line 73 (`if (mine.micBlocked) endHandover(id)`) and line 126 (`!mine?.micBlocked`).

## Severity

**Medium** — needs a refusal then a lock-screen Accept of the same call; the person can still press Accept again.

## Fix Approach

Count a refusal only when it came from this hand-over's own answer (`started.current === id`), in both the
effect and the view.

## Acceptance Criteria

- [x] A call whose earlier in-app Accept was refused shows "Connecting…" after a lock-screen Accept and the app answers it. (Unit flow: the hand-over survives the old refusal, the app's Accept sends `accept`, the hand-over then ends on the join; fails on the old code.)
- [x] A refusal during the hand-over's own answer still ends it with the microphone help (P1921 AC 4 unchanged). (P1921 test "a refused microphone ends the hand-over" still passes.)
- [x] Regression test passes: the P1940 case in `src/tests/p1921-handover-connecting.test.tsx` (27 of 27; call suites 1988 of 1988).

## Review

Two rounds (Gemini both, DeepSeek round 1; Codex skipped on its weekly budget). Round 1 fixed: the mark of the
hand-over's own Accept is cleared on its refusal, so a second hand-over of the same call is not ended by it; and an
older refusal no longer stops the gone check (call ended or answered elsewhere). Written down, not fixed (LOW): the red
button pressed during the microphone question leaves that mark set, which matters only if the decline fails and the app
confirms the same declined call again. Tests: 29 of 29 in the hand-over file, 1990 of 1990 in the call suites.
