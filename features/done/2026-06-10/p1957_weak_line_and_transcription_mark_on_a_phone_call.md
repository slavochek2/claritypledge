---
status: all-done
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
pipeline_ran: [change-request, dev, ship]
completed_at: 2026-12-29
---

# P1957: Nothing ends full screen in a call by itself, and the transcription mark is as small as the check mark

> **Redesign of:** [P1862: Show whose connection is weak in a call](p1862_call_connection_bars_and_quality_record.md), its message (Solution 3), and one mark from [P1857](p1857_calm_call_screen_phone_and_desktop.md) (D103) as [P1909](p1909_tap_the_picture_to_hide_call_controls_on_a_phone.md) shows it with the controls hidden.
> **What was wrong:** The line "{name}'s connection is weak" takes a row of its own, so the pictures shrink when it appears and grow when it goes. It also brings hidden controls back, and on Android full screen lasts only while they are hidden, so another person's flickering connection ended the founder's full screen. The bars on the picture already said the same. Apart from that, the transcription mark is 44 px tall in a row where the check mark is 20 px, and its warning is amber, which our design system bans.

## Founder's decisions, 2026-12-29

The first draft removed only the weak-connection line and asked which other messages may end full screen. The answer widened the redesign:

> "What would happen if we say nothing would end full screen? I mean, I can be notified on full screen. Those things can go through the full screen and show on the full screen. And maybe there is a way for me to end it. But ending forcefully, what's the point? I mean, is there a point? I don't know. Because if there is, then maybe you explain it, and I'm OK with that. If not, maybe let's think critically, what makes more sense."

1. **Messages show over the picture, with their buttons, and never end full screen.** The person ends it with a tap. The point found for ending it: somebody asks for an answer whose buttons are among the hidden controls. Only that brings them back.
2. **Warning look (founder: "rest ok", to the recommendation):** blue with a warning sign, on the mark and in the floating window; the weak bars turn light blue.
3. **Two extras (same answer):** a screen reader is told of a weak connection though nothing is drawn, and your own "muted" mark is as small as the transcription mark.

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

1. **No line.** A connection that goes weak draws light blue bars on that person's picture and nothing else happens. After 6 seconds a screen reader is told, in the line's old words; nothing is drawn for it.
2. **The mark, controls hidden, on a phone:** drawn 20 px tall, its top and bottom level with the check mark's. The area that can be pressed stays at least 44x44 px. With the controls shown it stands between 44 px buttons and keeps its height.
3. **Warning look:** blue with a warning sign, on the mark and in the Android app's floating window (`AppCallWindow.tsx`). The warning's words stay in the list and for a screen reader.
4. **Messages over the picture.** While the controls are hidden, what the call says (microphone lost, sound blocked, camera, sharing, plan ending, the other person left) stands over the picture, under the marks' row, one below the other, with its buttons. The pictures do not move. Notices such as a chat message stand below them.
5. **Reconnecting** keeps the controls hidden; "Reconnecting…" stands beside the marks. So does everybody's camera going off.
6. **What still brings the controls back:** a request to you or a round of your own, the choice before a request, a finished round's result, somebody waiting to be let in, another call ringing, a dialog, an open panel, and the end of the call.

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
| P1909 section 3 | "a line about a problem appears: weak connection, microphone lost, …" | Superseded, the whole list: such a line shows and brings nothing back | Redesign 4 to 6 |
| P1857 D103 build note | "a warning ("Live text stalled", "Mic lost") colours it amber and is read out" | "amber" superseded; the rest stands | Redesign 3 |

`superseded_by` is not set on P1857 and P1909: one row of each changes.

## Requirements

- The visible line goes, and with it the whole means by which a message could bring the controls back.

**Known costs of removing the line** (the founder's decision, 2026-12-29):
- In a one-on-one without the listening game and with your camera off, nothing of you is drawn, so nothing says that your own connection is weak.
- In a group, a weak person on another page shows nowhere on yours.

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
- **Nothing that is only said moves the pictures, shows the controls or ends full screen.**

## What Stays the Same

The bars, their place and when they show; `call_quality`; what every notice says and does; where it stands while the controls are shown; tapping to hide and show; full screen itself; the mark's place, its list and what a press does; a desktop.

## Surfaces in Scope

**In scope:** `ConnectionBars.tsx`, `CallNotices.tsx`, `CallActivityLabels.tsx`, `room/RoomTopBar.tsx`, `AppCallWindow.tsx` (warning look only), `CallPlanBanner.tsx`, `room/RoomColumn.tsx`, `room/room-style.ts`, `room/use-hidden-controls.ts`, `room/hidden-controls-model.ts`, `room/hidden-controls-context.ts`, the tests of P1862 and P1909.

**Out of scope:** why calls end after seven minutes (P1956), other amber in the app.

## Acceptance Criteria

- [x] With the controls hidden, a connection that goes weak and recovers several times, each for longer than 6 seconds, leaves the controls hidden and every picture in its place (375 and 320 px). — browser test at 375 and 320, five changes of 8 s each
- [x] With the controls shown, the same moves nothing. — same test
- [x] While it is weak the bars on that person's picture show it. — same test
- [x] On a real Android phone in full screen, the same does not end full screen. (Held on the phone on the first build of this spec; owed again on the final one.) — founder, 2026-12-29, asked whether to merge without the phone check: "ok ship". Checked afterwards the same day, on the final code on a Samsung S22 Ultra in Chrome, on the call test page: held
- [x] Controls hidden: the transcription mark is as tall as the check mark and level with it, at 375 and 320 px and on a real Android phone; a press 20 px above or below its middle still works. (Browser tests pass; held on the phone on the first build; owed again on the final one.) — founder, 2026-12-29, asked whether to merge without the phone check: "ok ship". Checked afterwards the same day, on the final code on a Samsung S22 Ultra in Chrome, on the call test page: held
- [x] Each message of P1909 section 3, arriving while the controls are hidden, is on the screen over the picture; the controls stay hidden and no picture moves (375 and 320 px). — browser tests "section 3, said over the picture"
- [x] Several messages at once: none covers another or the marks, and their buttons work while the controls stay hidden. — browser test "messages one under the other"
- [x] Reconnecting while hidden: the controls stay hidden and "Reconnecting…" is on the screen. — browser test "reconnecting is said beside the marks", the other person's picture gone as in a real call
- [x] On a real Android phone in full screen, a lost microphone and reconnecting do not end full screen. — founder, 2026-12-29, asked whether to merge without the phone check: "ok ship". Checked afterwards the same day, on the final code on a Samsung S22 Ultra in Chrome, on the call test page: held
- [x] What asks for an answer (Redesign 6) still brings the controls back. — browser tests of P1909 section 4
- [x] A screen reader is told of a weak connection after 6 seconds; your own muted mark is 20 px tall while hidden. — unit test, and 20 px in the browser test
- [x] The founder has chosen the warning look from before and after screenshots, and it is built on the mark and in the floating window. — founder, 2026-12-29: "rest ok", blue with a sign
- [x] Surfaces not in scope are unchanged; P1862's and P1909's other tests pass. — P1909, P1862 and the other call tests: 363 passed; one fails the same way on main without this change (p1857-round8 D109)

## Next Steps

The scope is clear and the changes are targeted: `/dev` directly.
