---
status: week
type: change-request
drafted_by: opus
exec_model: opus
exec_effort: high
rank: 484
changes: p1862
tags: [redesign, p1862, p1857, p1909, calls, phone, full-screen]
created_date: 2026-12-29
disclosure: public
driver: anomaly
delivery_stage: change-request
pipeline_ran: [change-request]
---

# P1957: A weak connection no longer moves the call screen, and the transcription mark is as small as the check mark

> **Redesign of:** [P1862: Show whose connection is weak in a call](done/2026-06-10/p1862_call_connection_bars_and_quality_record.md), its message (Solution 3), and one mark from [P1857](done/2026-06-10/p1857_calm_call_screen_phone_and_desktop.md) (D103) as [P1909](done/2026-06-10/p1909_tap_the_picture_to_hide_call_controls_on_a_phone.md) shows it with the controls hidden.
> **What was wrong:** The line "{name}'s connection is weak" takes a row of its own, so the pictures shrink when it appears and grow when it goes. It also brings hidden controls back, and on Android full screen lasts only while they are hidden, so another person's flickering connection ended the founder's full screen. The bars on the picture already said the same. Apart from that, the transcription mark is 44 px tall in a row where the check mark is 20 px, and its warning is amber, which our design system bans.

## Operating Mode

> This spec is an **incremental correction** to P1862, P1857 (D103) and P1909, not a greenfield design.
> The predecessor specs are read-only shipped history. Implement the delta below; their other decisions stand.

## Problem Statement

In a one-to-one call on an Android phone (production, 2026-12-29, two calls), the other person's connection went weak and recovered several times. Each time the whole screen moved up by one line, the hidden controls came back and full screen ended, though the founder had touched nothing. P1862's question, "How does a person see during the call whose connection is weak", is still valid; its bars answer it, its line does harm.

> Founder, 2026-12-29, verbatim: "in the call, there was this small line that says [name]'s connection is weak. And when it appears, the whole thing moves up. and then also, you know, when I made it full screen, it kind of automatically came back all the time. So automatically I didn't do anything."

> Founder, same day: "when transcription is running and it's full screen why it has to be so big and why it becomes yellow it's not clear to me". And: "its big compared to on left side opt in check mark .- not sure it should be that huge in terms of height".

The second quote is about more than the colour: the founder did not know what yellow meant. Whatever look is chosen has to say "something is wrong", not only differ.

## Jobs To Be Done

- **Preserved from P1862:** see whose connection is weak; know afterwards how the call was (`call_quality`).
- **Corrected:** keep looking at the other person while their connection is weak, with nothing moving. Know that you are transcribed without a mark that dominates the picture.
- **New:** none.

## Current State

Measured on the call test page, one-to-one, transcription on:

| | 375x667 | 320x568 |
|---|---|---|
| Height of the pictures, controls shown: normal, then with the line | 501 px, 481 px | 406 px, 386 px |
| Controls hidden, then the other person goes weak for 6 s | controls come back | controls come back |
| Transcription mark, controls hidden | 66x44 px | 66x44 px |
| "Opted in" check mark in the same row | 80x20 px | 80x20 px |

```
Controls hidden (full screen)          The other person goes weak
┌───────────────────────────┐          ┌───────────────────────────┐
│              ╭──────────╮ │          │ (v)  ( 2 · 04:12 )  (~ v) │  controls are back,
│ (✓ Opted in) │  ~~~   v │ │          │ (✓ Opted in)              │  full screen has ended
│              ╰──────────╯ │          │ ▂▁▁ Ann                   │
│                           │          ├───────────────────────────┤
│                  ┌──────┐ │          │ Ann's connection is weak  │  the pictures shrank
│ ▂▄▆ Ann          │ you  │ │          │ [Request to listen][Clar.]│
└───────────────────────────┘          └───────────────────────────┘
```

## Root Cause

1. `WeakConnectionNotice` (`src/app/components/calls/ConnectionBars.tsx`) is a paragraph in the flow under the pictures, drawn by `CallNotices.tsx`, so its height is taken from the stage.
2. The same component calls `useBringsControlsBack`, which sets the controls to shown (`room/use-hidden-controls.ts`), and `usePageFullScreen(hidden, …)` leaves full screen whenever `hidden` turns false. P1909 section 3 asked for this for every "line about a problem". A weak connection differs from the others in the list: it comes and goes by itself and there is nothing to press.
3. `ShrunkToggle` (`CallActivityLabels.tsx`) uses `min-h-11` for the finger, and paints its background over all of it. The check mark keeps a 44 px reach and draws only 20 px. No predecessor gives a reason for the mark's drawn height.
4. The mark's amber came with P1857 D103. Nothing records why amber, and it goes against `docs/design-system.md` ("Amber/Orange/Yellow Anywhere").

## Redesign

1. **No line.** The line, its words and the 6-second rule that served only it are removed. A connection that goes weak draws amber bars on that person's picture, as today, and nothing else happens.
2. **The mark, controls hidden, on a phone:** drawn 20 px tall, its top and bottom level with the check mark's. The area that can be pressed stays at least 44x44 px. With the controls shown it stands between 44 px buttons and keeps its height.
3. **Warning look.** `[FOUNDER DECISION: the warning look of the transcription mark, and whether the bars' amber changes with it]`. Until it is answered the amber stays. What limits it: red means Leave (P1857 D8), blue means "press me" (D106), amber, orange, yellow and purple are banned. The options are shown as before and after screenshots. Whatever is chosen also applies to the same mark in the Android app's floating window (`AppCallWindow.tsx`), which must look the same (P1910).

```
Controls hidden, the other person weak or not
┌───────────────────────────┐
│ (✓ Opted in)      (~~~ v) │  same height, same line
│                           │
│                  ┌──────┐ │
│ ▂▁▁ Ann          │ you  │ │  only the bars change
└───────────────────────────┘
```

## Predecessor Sections Superseded

| Section | It said | Status | Replaced by |
|---------|-----------|--------|-------------|
| P1862 Solution 3 | "When a rating stays poor or lost for 6 seconds, one line appears with the call's other notices" | Superseded | Redesign 1 |
| P1862 Solution 2, Place | "so no bars either; the message below still speaks up" | Superseded | Known costs below |
| P1862 acceptance 3 | "With my connection poor for 6 seconds I read "Your connection is weak"; with another person's poor I read their name." | Superseded | Acceptance 1 to 3 |
| P1909 section 3 | "a line about a problem appears: weak connection, microphone lost, …" | Superseded for "weak connection" only | Redesign 1 |
| P1857 D103 build note | "a warning ("Live text stalled", "Mic lost") colours it amber and is read out" | "amber" superseded once the founder has chosen; the rest stands | Redesign 3 |

`superseded_by` is not set on P1857 and P1909: one row of each changes.

## Requirements

- Both the text line and its call to bring the controls back go. Every other line of P1909 section 3 still brings them back.
- Copy, helper code and tests that served only the line go with it.

**Known costs of removing the line** (the founder's decision, 2026-12-29):
- In a one-on-one without the listening game and with your camera off, nothing of you is drawn, so nothing says that your own connection is weak.
- In a group, a weak person on another page shows nowhere on yours.
- A screen reader is no longer told by itself; it reads "Connection: weak" on the bars when it gets there.

## Invariants

Carried from P1862:
- Reading or showing the connection never changes, delays or ends a call. Any failure in it is swallowed and the call goes on.
- The picture sent to others is never mirrored.
- `call_quality` carries no name, no other person's id, no chat id and no call id. (Two people's events can still be matched by time, as any two events can.)
- A notice during a call is drawn inside the call screen (decisions.md 2026-12-14, P1845).
- The call engine stays out of the app shell: new modules the shell imports take only types from it (P1749).

Carried from P1909:
- This feature never takes away the last sign that you are muted, transcribed or recorded.
- This feature never hides anything that needs an answer.

New:
- **The connection rating alone never moves the layout, shows the controls or ends full screen.**

## What Stays the Same

The bars, their place and when they show; `call_quality`; every other notice; tapping to hide and show; full screen itself; the mark's place, its list and what a press does; a desktop.

## Surfaces in Scope

**In scope:** `ConnectionBars.tsx`, `CallNotices.tsx`, `CallActivityLabels.tsx`, `room/RoomTopBar.tsx`, `AppCallWindow.tsx` (warning look only), `src/lib/calls/connection-rating.ts`, `call-room-copy.ts`, the tests of P1862 and P1909.

**Out of scope:** the reconnecting state (its only words are in the top bar, so it still brings the controls back), why calls end after seven minutes (P1956), other amber in the app.

## Acceptance Criteria

- [ ] With the controls hidden, a connection that goes weak and recovers several times, each for longer than 6 seconds, leaves the controls hidden and every picture in its place (375 and 320 px).
- [ ] With the controls shown, the same moves nothing.
- [ ] While it is weak the bars on that person's picture show it.
- [ ] On a real Android phone in full screen, the same does not end full screen.
- [ ] Controls hidden: the transcription mark is as tall as the check mark and level with it, at 375 and 320 px and on a real Android phone; a press 20 px above or below its middle still works.
- [ ] The other lines of P1909 section 3 still bring the controls back.
- [ ] The founder has chosen the warning look from before and after screenshots, and it is built on the mark and in the floating window.
- [ ] Surfaces not in scope are unchanged; P1862's and P1909's other tests pass.

## Next Steps

The scope is clear and the changes are targeted: `/dev` directly.
