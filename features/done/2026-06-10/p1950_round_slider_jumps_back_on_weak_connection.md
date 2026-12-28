---
status: all-done
type: bug
rank: 471
severity: high
date_reported: 2026-12-28
date_resolved: 2026-12-29
root_cause: "A 4 s timer, not the server's answer, decided when the slider went back to the stored number; saves ran side by side and a failed one was never sent again"
resolution: "One saver holds the unsaved number, sends one save at a time and retries; the slider shows it and says when it is not saved yet"
created_date: 2026-12-28
drafted_by: opus
exec_model: opus
exec_effort: high
tags: [calls, listening-round, slider, network]
disclosure: public
pipeline_ran: [create-bug, reproduce, fix, ship]
reproduce_artifact:
  test_file: src/tests/p1950-slider-keeps-unsaved-value.test.tsx
  root_cause: "useLocalSlider guesses whether a save landed from a 4 s timer; saves are sent in parallel and a failed one is never retried"
  confidence: high
  surfaces_in_scope: [listening-round-own-slider]
  surfaces_deferred: []
  reproduced_at: 2026-12-28
  fix_shape: decided
completed_at: 2026-12-28
---

# P1950: The slider in a listening round jumps back by itself on a weak connection

## Summary

In a listening round, the "how well do you understand" slider can move back to an older number by itself after the person lets go, and in one case the older number is what gets stored.

> "he was putting his slider down, but it was not going down, it was jumping" (the founder, about the other person in a call)

## Root Cause

`useLocalSlider` (`src/app/pages/chat/call/ListeningRoundSections.tsx`) shows the person's number for 4 seconds after the last move, then shows whatever the server last said. It never learns whether the save landed. Behind it, `commitSliderValue` (`src/app/hooks/use-listening-actions.ts`):

- sends each save at once, so two can be in flight and the older one can be stored last;
- never sends a failed save again;
- drops `listening_game: call ending` without a message. The server also raises that when the call's row is briefly locked (`FOR SHARE NOWAIT` in `lg_update_slider`), so a save can be lost on a good connection.

The 4-second fallback was deliberate (P1725 review 27): a lost save must not leave a number on screen that was never stored.

What the call of 2026-12-28 shows (round `02da3fd8-fc50-4190-b66c-e9ac239f8de8`): the speaker's slider went from 8 to a stored 2, and 5 slider saves landed in about a minute, counting both people. The server's own time for these saves is 111 ms on average and 307 ms at most. Which of the cases below happened in that call is **UNVERIFIED**: failed slider saves were reported nowhere.

## Invariants

- A number that is not stored is never shown as if it were: it is on its way, or the screen says it is not saved yet.
- The newest number the person chose is the one stored last.
- At most one save of a person's slider is in flight, unless one passed its time limit.
- A refusal the server means (the round or the call is over) is not retried.

## Reproduction Steps

1. Two people in a call, a listening round with both first answers given; own slider at 8.
2. Make the network slow or failing for `lg_update_slider`.
3. Move the slider to 2 and let go.
4. Observe the slider without touching it.

| Network | On screen | Stored |
|---|---|---|
| good (control) | 2, stays | 2 |
| the save fails once | 2, then 8 after 4 s | 8 |
| the save takes 6 s | 2, then 8, then 2 | 2 |
| moved to 5 then 2, the first save arrives last | 2, then 5 | 5 |

**Reproduction rate:** 100% with the network above (real slider and save code, simulated server).

## Expected Behavior

The slider stays where the person put it. A save that fails is sent again until it lands. While it keeps failing, a small "Not saved yet" is shown by the slider ("Not saved" on a screen 700 px high or less, where there is no room for more).

## Actual Behavior

See the table. A failed save shows a generic error message, and the number then goes back.

## Affected Files

- `src/app/pages/chat/call/ListeningRoundSections.tsx`: `useLocalSlider`, `OwnSlider`
- `src/app/hooks/use-listening-actions.ts`: `queueSliderValue`, `commitSliderValue`, the end of a round
- `src/app/hooks/use-listening-sync.ts`: the save when the tab is hidden
- `src/app/pages/chat/call/ListeningRoundThreadView.tsx`: the same save outside the live call

## Severity

**High**: the number is the point of the round, and it can be stored wrong.

## Fix Approach

One saver per call holds the number that is not stored yet, sends one save at a time (always the newest), sends a failed one again, and clears the number only when the server confirms it. The slider shows that number while there is one, else the server's. No timer decides what is on screen.

## Cost Budget

Sentry: at most one event per page load, sent when a save that had failed is settled. No new paid service. Retries call our own database: after 1, 2, 4, then every 8 s, only while the round runs.

## Acceptance Criteria

- [x] A save that fails: the slider stays, the save is sent again, and the number is stored (`p1950-slider-keeps-unsaved-value`, "a save that fails")
- [x] A save that takes 6 s: the slider never moves by itself (`p1950-slider-keeps-unsaved-value`, "a save that takes 6 s")
- [x] Two quick moves on a slow network: the last number is the one on screen and stored (`p1950-slider-keeps-unsaved-value`, "two moves on a slow network")
- [x] A save that passes its time limit and lands late does not replace the newer number (`p1950-slider-saver`, "a save without an answer" (3 tests))
- [x] `call ending` from a briefly locked call is tried again; a round or call that is over is not (`p1950-slider-keeps-unsaved-value`, "call ending"; `p1950-slider-saver`, "round is not active" and "call has ended")
- [x] "Not saved yet" shows while saves fail and goes when one lands, without moving the slider (`p1950-slider-keeps-unsaved-value`, "says Not saved yet"; measured in Chrome at 5 sizes: slider and End round do not move, note fully visible)
- [x] Ending the round while a number is unsaved stores that number (`p1950-slider-keeps-unsaved-value`, "ending the round" and "outside the call")
- [x] A change made on the person's other device still shows once nothing is unsaved (`p1950-slider-keeps-unsaved-value`, "a change made on your other device")
- [x] Failed saves are reported once per page load (`p1950-slider-saver`, "what Sentry hears")

## Known limitations

- Outside the call, closing the round's thread while a save is failing forgets that number. Before this fix the number was lost in that case too.
- A connection that comes back in the middle of a drag sends the number under the finger; the final number follows when the drag pauses.
- The bottom of the round's screen was not measured on a real phone: the ClarityPledge app was open on it. The note is out of the page's flow, so "End round" stays where it was.
