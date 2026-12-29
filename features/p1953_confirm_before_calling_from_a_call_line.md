---
status: qa
type: change-request
drafted_by: opus
exec_model: sonnet
exec_effort: medium
rank: 1000108
changes: p1711
tags: [redesign, p1711, calls]
disclosure: public
created_date: '2026-12-29'
delivery_stage: ship
pipeline_ran: [change-request, dev, ship]
spec_review_hash: c097f0b8f1b11941fbeba54d1dc4caab8224780100c9524ce5bef54921a0784b
spec_review_vendors: [gemini, openrouter]
---

# P1953: Ask before calling when a call line in a chat is pressed

> **Redesign of:** [P1711: In-app calls in the room](done/2026-06-10/p1711_in_app_calls_in_rooms_step_two.md)
> **What was wrong:** pressing a call line in a direct chat ("Cancelled call", "Missed call") rings the other person at once. The line reads as a record of a past call, and nothing visible says that pressing it calls. Hanging up then adds another "Cancelled call" line.

## Operating Mode

An incremental correction to P1711. P1711 is read-only history; its other decisions stand.

## Problem Statement

> Founder framing, verbatim (2026-12-29): *"What I find weird if I'm in the chat with a given person and it says cancelled call and I click on cancelled call and it makes a call and it's again the cancelled call."*

> Same day: *"maybe there should be a dialog to ask if i want to call back? just clicking on missed call and then agian making missed call is weird"*

An accidental press can ring another person's phone and leave them a "Missed call" line.

## Jobs To Be Done

- **Preserved from P1711:** call someone back from the call line, with the same audio or video.
- **Corrected:** press a call line without ringing anyone by accident.

## Current State

```
        [phone] Cancelled call 14:02        <- press: rings at once
```

## Root Cause

P1711 D26 made every direct call line a call-back button, following Telegram. In `src/app/pages/chat/call/CallLineRow.tsx` the button's `onClick` runs `ring(conversationId, line.video)` directly, for every outcome. "Call back" is only in the button's `aria-label`, so a sighted person gets no notice.

## Redesign

Pressing any call line in a direct chat opens a box (not on iPhone and iPad, where lines do nothing). Nothing rings until Call is pressed.

```
  audio line               video line
  +------------------+     +------------------------+
  | Want to call     |     | Want to video call     |
  |   Anna back?     |     |   Anna back?           |
  |  Cancel  [ Call ]|     |  Cancel        [ Call ]|
  +------------------+     +------------------------+
```

- **Words (founder, 2026-12-29):** "Want to call {name} back?", "Want to video call {name} back?", "Call", "Cancel". The first wording, "Call {name}?", was replaced after the founder saw it: *"Call Olga Out?\" - werid wording - better : Want to call Olga back? or simialr?"* `{name}` is the first word of the chat's title, as written; "Deleted user" stays whole.
- **Every direct line behaves the same,** whatever it says: missed, cancelled, no answer, busy, declined, outgoing, incoming (the outcomes `answered`, `declined`, `cancelled`, `missed`, `busy`, as read by either side).
- **Call** closes the box and rings with the line's audio or video. **Cancel**, Escape or a press outside closes it and does nothing.
- Use the shared `ConfirmDialog` (`src/app/components/shared/confirm-dialog.tsx`), with Call in the primary blue (`variant="default"`, which is the blue; no colour classes, P1568), not the default destructive red.

## Predecessor Sections Superseded

| Section | P1711 said | Status | Replaced by |
|---------|-----------|--------|-------------|
| D26, call lines in the chat | "**Pressing a direct line** calls back (the same audio or video), as in Telegram." | Partly superseded: it asks first | Redesign above |

D26's next sentence, "A group line does nothing", stands. P1711's `superseded_by: p1770` is left as it is: P1770 corrected a different part of P1711.

## Invariants

Carried forward from P1711; none is touched here:

- One microphone opening per tab: the call never opens its own microphone; it and capture each get a copy from the one owner. The composer's microphone is settled before the room surface ships.
- No one's media reaches the engine except the founder's own test accounts until requirement 9 (privacy) is done (P1688 Invariant).
- No call is offered on an iPhone in this delivery. Offering it later needs the iPhone cells of P1688's Decision Criteria 1 run and passed.

New: pressing a call line never rings anyone without a second, explicit press.

## What Stays the Same

- The chat header's Call and Video call buttons ring at once.
- "Call again" on the No answer screen rings at once.
- Group call lines, and all call lines on iPhone and iPad, do nothing.
- The words, icons and unread counts of call lines, and the recordings under them.
- Repeated call lines are not merged.

## Surfaces in Scope

**In scope:** `CallLineRow.tsx`, `call-line-copy.ts`, `src/tests/p1711-call-lines.test.ts`, and the title wrapping of `ConfirmDialog` (found in the browser check: a long unbroken name pushed the title and Call off a phone screen).

**Out of scope:** `CallControl.tsx`, `CallControls.tsx`, the call flow in `src/app/contexts/`, the server.

## Acceptance Criteria

- [x] Pressing a direct call line opens the box and does not ring, for all five direct outcomes, read by the caller and by the person called.
- [x] Call rings once, as audio from an audio line and as video from a video line.
- [x] Cancel, Escape and a press outside close the box without ringing.
- [x] The title asks "Want to call {first name} back?", with "video call" for a video line.
- [x] Group lines, and lines on iPhone and iPad, still open nothing and ring no one.
- [x] The header buttons and "Call again" still ring at once.
- [x] The two P1711 tests that expect one press to ring now expect the box first; the other P1711 call-line tests pass unchanged.
- [x] The box is checked in a browser at 320px, 375px and desktop, with a long name.

## Review leftovers (not fixed)

- After Cancel or Escape, keyboard focus goes to the top of the page, not back to the call line (MEDIUM, Codex). The shared `ConfirmDialog` would need an `onCloseAutoFocus` pass-through.
- The iPad case was checked with a throwaway test on the final code; no permanent test covers it.

## Next Steps

Scope is clear and small: run `/dev p1953`.
