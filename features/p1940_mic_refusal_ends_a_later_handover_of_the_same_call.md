---
status: week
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
delivery_stage: create-bug
pipeline_ran: [create-bug]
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

- [ ] A call whose earlier in-app Accept was refused shows "Connecting…" after a lock-screen Accept and the app answers it.
- [ ] A refusal during the hand-over's own answer still ends it with the microphone help (P1921 AC 4 unchanged).
- [ ] Regression test passes: `src/tests/p1940-stale-mic-refusal-handover.test.tsx`.
