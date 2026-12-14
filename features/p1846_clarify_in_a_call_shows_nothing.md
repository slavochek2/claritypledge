---
status: week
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
delivery_stage: create-bug
pipeline_ran: [create-bug]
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

- [ ] Under 1024 px, pressing Clarify again after returning to the call shows the Mirror again
- [ ] After New meeting, pressing Clarify shows the Mirror, wide and narrow
- [ ] Pressing Clarify while a draft is being made opens that draft
- [ ] A press whose answer arrives after the page moved or the button went away shows a message
- [ ] All of the above have tests that failed before the fix
- [ ] Seen working in a real two-person call on TEST at 375 px, about 750 px and desktop: first press, close, return to the call, press again, press during a draft, and the same from New meeting
- [ ] Existing call and Clarify tests still pass
