---
status: all-done
type: bug
rank: 412
severity: high
date_reported: '2026-12-14'
created_date: '2026-12-14'
drafted_by: opus
exec_model: opus
exec_effort: high
tags: [calls, clarify, mirror, silent-failure]
disclosure: public
pipeline_ran: [create-bug, reproduce, fix, ship]
root_cause: a repeated press was counted only on wide windows, the call's own chat did not count after New meeting's opening move, and a busy answer or a moved page ended without the Mirror
reproduce_artifact:
  test_file: src/tests/p1846-clarify-in-call.test.tsx
  confidence: high
  surfaces_in_scope: [recording Clarify, chat Clarify and New point, message Clarify]
  surfaces_deferred: []
  reproduced_at: '2026-12-14'
completed_at: 2026-12-14
---

# P1846: In a call, Clarify often shows nothing although the draft is made

## Summary

Pressing Clarify in a call often opens nothing and says nothing, while the server makes (and finishes) the draft.

Reported by the founder: "I saw nothing happen." On TEST, 2026-12-14, call `c02fb005`: presses at 07:18:33, 07:18:38 and 07:18:59 UTC each created a draft that finished.

Related: P1711 (Clarify keeps the call up) added the count of repeated presses, for wide windows only. P1820 (instant meetings) added the opening move that keeps the call screen open, which the Mirror wiring did not know about.

## Root Cause

Three separate causes, all in the client; the server behaves as designed.

1. **Second press under 1024 px.** A repeated press on one recording asks for the same thread, so the address does not change; only the press counter (`askCallMirror`) can tell the call screen about it. `use-clarify-recording.ts` passes the counter only when the press keeps the call up, so narrow one-to-one and group calls never count it.
2. **Any width, after New meeting.** `useCallMirror` acts only on the page the call screen opened over (`openedOn`). A new meeting opens the call screen, then moves to the meeting's own chat within `OPENING_MOVE_MS`; the screen stays open but `openedOn` keeps the old page, so every Clarify in that call is ignored.
3. **A press while a draft is being made.** The server answers `busy` without naming the thread, and the client only shows `CLARIFY_BUSY_TOAST`.

Also silent: `clarify-press.ts` says nothing when the page moved or the pressed button unmounted before the answer came.

## Invariants

- Every Clarify press either shows the Mirror or shows a message.
- A Clarify over another chat's page is never shown as this call's (P1711).
- A call screen opened over an address that already names a Clarify does not minimise itself or open its panel (P1711).

## Reproduction Steps

Signed in, in a connected call with transcription on and something said.

1. Case 1: in a window under 1024 px press Clarify (the call shrinks, the Mirror shows). Return to the call with `?clarify=` still in the address. Press Clarify again. Nothing opens, no message.
2. Case 2: from `/chats` press New meeting, let it connect, press Clarify. Nothing opens, at any width.
3. Case 3: press Clarify while a draft is queued or running. Only a message shows; the draft does not open.

**Reproduction rate:** 100% for each case.

## Expected Behavior

Each press shows the Mirror: in the call's side panel on a wide window, or on the chat's page with the call shrunk to its strip on a narrow one. A press while a draft is being made opens that draft (founder decision, 2026-12-14). When the Mirror cannot be shown, an existing message is shown.

## Actual Behavior

Nothing opens. Cases 1 and 2 also show no message.

## Affected Files

- `src/app/pages/chat/use-clarify-recording.ts`: `onOpened` passed only when the call is kept up
- `src/app/pages/chat/use-clarify-chat.ts`, `src/app/pages/chat/use-message-actions.tsx`: the other two ways to press Clarify, same shared code
- `src/app/components/calls/use-call-mirror.ts`: `openedOn`
- `src/app/pages/chat/clarify-press.ts`: `busy`, and the silent exits
- `src/app/data/clarify-service.ts`: `busy` carries no thread

## Severity

**High**: the main action of a call looks broken for most phone users and after every New meeting.

## Fix Approach

- Count every press that opened a thread, at any width.
- Let the Mirror wiring accept the call's own chat as well as the page the screen opened over.
- On `busy`, read the owner's own queued or running draft (the owner may already read these rows under the existing read policy, so no migration) and open its thread. If there is none to read, keep the existing busy message.
- Replace the silent exits with existing messages. No new copy, no layout change.

## Acceptance Criteria

- [x] Under 1024 px, pressing Clarify again after returning to the call shows the Mirror again. Evidence: unit tests (recording, chat and message Clarify) and the live run at 375 and 750 px.
- [x] After New meeting, pressing Clarify shows the Mirror, wide and narrow. Evidence: unit tests and the live New meeting run at 375, 750 and 1280 px.
- [x] Pressing Clarify while a draft is being made opens that draft. Evidence: unit tests, and in the live run the server answered `busy` and the same thread opened with "Drafting…".
- [x] A press whose answer arrives after the page moved or the button went away shows a message. Evidence: unit tests for page moved, button gone, and New point.
- [x] All of the above have tests that failed before the fix. Evidence: 11 of the first 17 tests failed on the old code; the live spec failed 3 of 3 on it (375 px both call types, New meeting at 1280 px). Message Clarify on a phone over another page was found in review, with its own failing test first.
- [x] Seen working in a real two-person call on TEST at 375 px, about 750 px and desktop: first press, close, return to the call, press again, press during a draft, and the same from New meeting. Evidence: `P1846_LIVE=1 npx playwright test --project=chromium e2e/p1846-clarify-in-call.spec.ts`, 6 of 6, twice on the final design. The transcript lines were written by the test (fake audio has no words) and the start of the last draft was held back. TEST ran another branch's call functions during the run; this change touches none.
- [x] Existing call and Clarify tests still pass. Evidence: 132 related test files, 2373 tests, and the pre-commit run on the fix commit.
- [x] Browser check owed: a call on a real phone in its browser, transcribing, signed in: press Clarify, see the Mirror, return to the call, press again, see it again; the call's bottom buttons are fully visible (P1830). Seen 2026-12-14 on a Samsung phone in Chrome (360 x 643 px visible) with real taps, in a New meeting call on TEST: the Mirror showed on the first press, on the press after returning, and during a draft; no call button was outside the visible area. The microphone was a silent track.

## Written down, not fixed

- On a slow connection the recording Clarify button is usable again while a `busy` press is still finding the draft. A fast second press repeats the request and opens the same draft.
- Pressing Clarify in the moment New meeting moves to its own chat shows the busy message; the next press opens the draft.
