---
status: all-done
type: bug
rank: 471
severity: medium
workstream: C1
date_reported: '2026-12-30'
created_date: '2026-12-30'
drafted_by: opus
exec_model: opus
exec_effort: medium
tags: [demo]
disclosure: public
pipeline_ran: [create-bug, reproduce, fix]
completed_at: 2026-12-30
---

# P1983: In the two-person demo nobody can type, and a perfect rating stops both people

## Summary

Three faults in the guided demo at `/demo`, found while repairing its result card (P1982). The page works for anyone with the address; no page in the app links to it.

1. **Typing is impossible.** The box says "Tap the mic to speak your idea, or type it...", but it became a text field only after something was recorded. In a browser without speech recognition, which is told "Voice not supported — type your message", the demo could not get past its first step.
2. **A 10 stops both people.** The speaker saw "Perfect understanding achieved!" and no button to go on. The step that should have gone on by itself waited for a rating of 100, and the scale ends at 10.
3. **"Try Again" did nothing.** Below a 10 the speaker had two such buttons; the one inside the card cleared only the card's own state, while both ratings come from the session. "Let them try again" below the card works.

## Root Cause

The scale of the ratings changed from 0-100 to 0-10 in the card, not in the view around it. The same left "Final rating: 9/100" on the finished level. The text field was shown only in the "edit what was recorded" state.

## Fix

- The empty box is a text field. Once there are typed words, recording waits until they are deleted, as it did while a recording was being edited. The field does not take the focus by itself, so a phone's keyboard stays closed. "Done Editing", which gives recording back, shows only where recording exists.
- The speaker's "Accept as Understood" is there at every rating, also at 10. Nothing goes on by itself: both people's pages would do it, and save the round twice. A second press while the first is on its way is ignored.
- The button that did nothing is gone. "Let them try again" shows below a 10 only.
- The finished level says "/10".

All words were in the app before; "Final rating" has a new number, and its 21 translations moved with it.

## Acceptance Criteria

- [x] Words can be typed from the start, with and without speech recognition.
- [x] After a 10 the speaker can go on, and the round is saved once.
- [x] Below a 10 there is one button to go on and one to try again, and both work.
- [x] The listener sees the wait and no button.
- [x] A finished level names the rating out of 10.

## Evidence

- `src/tests/p1983-demo-goes-on-after-the-rating.test.tsx`: 3 of 5 fail on the old code (the other two check the listener's side, which was right), 5 of 5 pass now.
- `src/tests/p1983-demo-can-be-typed.test.tsx`: 5 of 7 fail on the old code (the other two check recording, unchanged), 7 of 7 pass now.
- `e2e/p1983-demo-round.spec.ts`: two browsers walk a round on TEST with typed words, a 9, another try, a 10, and the listener's question. Seen at 375 px.

## Not changed

- Pressing Record again after a recording replaces the words, as before.
- Two writes of the demo's state at the same moment can still lose one (P1426).

## Affected Files

- `src/app/components/partners/transcription-input.tsx`, `demo-level-view.tsx`, `rating-card.tsx`
- `src/locales/*.json` (one entry each)
- The three test files above
