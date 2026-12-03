---
status: qa
type: change-request
drafted_by: opus
exec_model: opus
exec_effort: medium
rank: 370
changes: p1711
tags: [redesign, p1711, calls]
disclosure: public
created_date: '2026-12-03'
delivery_stage: ship
pipeline_ran: [change-request, dev, ship]
driver: founder
---

# P1770: Ask about call notifications on a card after a call, not on a strip in Chats

> **Redesign of:** [P1711: In-app calls in rooms](done/2026-06-10/p1711_in_app_calls_in_rooms_step_two.md)
> **What was wrong:** the offer took a full row at the top of Chats. It stayed there on every visit until closed, away from the call that explains it.

## Operating Mode

An incremental correction to P1711. P1711 is read-only history; its other decisions stand.

## Problem Statement

> Founder framing, verbatim (2026-11-30): *"this one is a bit ugly ? the butotn? but also whats the vleue in it at all?"* and *"Like it's some kind of micro setting, but it takes a lot of place in the chat."*

The founder agreed to option A the same day (one question after the first call ends). P1711 shipped without it (INBOX-433). On 2026-12-03 the founder was shown the card and wording below and said "Do it".

## Jobs To Be Done

- **Preserved from P1711:** notice an incoming call while the Clarity tab is hidden.
- **Corrected:** be asked about it right after a call, when the reason is clear.

## Current State

`CallNotifyBanner`, mounted in `ChatList.tsx`, shows a strip at the top of Chats once a call has connected in this browser:

```
[bell] Ring me when this tab is in the background  [Turn on] [x]
```

## Root Cause

`call-notify-banner-state.ts` keeps "been in a call" for good, so the strip returns on every visit to Chats until it is closed.

## Redesign

A small card near the top of any page. It is not a dialog: it takes no focus and the rest of the page keeps working. On a phone it covers the first chat row until answered (the bottom holds the message box and navigation).

```
+--------------------------------------+
| Get a notification when someone      |
| calls and this tab is hidden?        |
|               Not now    [ Turn on ] |
+--------------------------------------+
```

On phones the two actions are stacked, Turn on first (design-system rules 3 and 7).

- **When:** a call connected in this tab and has ended. Both people get it, whoever pressed End. A call that never connects brings nothing. It hides during another call or ring.
- **Turn on:** opens the browser's permission question. Allowed, or closed without an answer: the card goes for good. Refused: the card says "Calls ring only while Clarity is open in a browser tab." with Close.
- **Not now:** the card goes for good in this browser.
- **No answer:** it stays while this page is open. After a reload it returns only after another call.
- **Nothing shows** when permission is granted, already refused or unsupported, or on an iPhone or iPad.
- **No settings row.** The browser's site settings hold the choice (agent's call, delegated 2026-12-03).
- An earlier "Not now" on the strip still counts.

## Predecessor Sections Superseded

| Section | P1711 said | Status | Replaced by |
|---|---|---|---|
| Founder decision 5 | "becomes one slim line at the top of the chats list, shown only once this person has been in a call in this browser" | Superseded (place and moment) | Redesign |
| D21 Notification permission | "from a "Turn on" line on the call screen ... and from the incoming card's own line" | Superseded (place); press-only and no re-ask stand | Redesign |
| UI Contract, Notifications offer | "Ring me when this tab is in the background" | Superseded | Redesign |

## Invariants

Carried from P1711:

- One microphone opening per tab: the call never opens its own microphone; it and capture each get a copy from the one owner (decisions.md 2026-11-17 [technical], P1688). The composer's microphone is settled before the room surface ships.
- No one's media reaches the engine except the founder's own test accounts until requirement 9 (privacy) is done (P1688 Invariant).
- No call is offered on an iPhone in this delivery. Offering it later needs the iPhone cells of P1688's Decision Criteria 1 run and passed (P1688 Open Questions, answered 2026-11-16).

New:

- The browser is asked only from a press.

## What Stays the Same

Ringing, the notification itself, end-of-call messages, the call screen, the incoming card, the database. INBOX-433's four conditions for opening calls stay open.

## Surfaces in Scope

**In:** the offer component and its state, `ChatList.tsx`, `chat-layer.tsx`, the `markCallsUsed` call in `use-call-end-notices.ts`, the offer's copy, its privacy sentences, its tests.
**Out:** settings, everything else in calls.

## Acceptance Criteria

- [x] Chats shows no notification strip. Evidence: `src/tests/p1711-chat-list-offer.test.tsx`
- [x] After a connected call ends, the card shows for both people, on any page. Evidence: `src/tests/p1770-call-notify-card.test.tsx` (each person's own tab notes its own call's end; mounted for every page in `chat-layer.tsx`; not tried on a real two-person call)
- [x] A call that never connects, or a page load, brings no card. Evidence: `src/tests/p1770-call-notify-card.test.tsx`
- [x] Not now closes it for good; an earlier Not now on the strip counts. Evidence: `src/tests/p1770-call-notify-card.test.tsx` and `e2e/p1770-call-notify-card.spec.ts`
- [x] Turn on asks the browser once per press; every answer behaves as in Redesign. Evidence: `src/tests/p1770-call-notify-card.test.tsx`
- [x] Nothing shows when granted, already refused, unsupported, or on iPhone and iPad. Evidence: `src/tests/p1770-call-notify-card.test.tsx`
- [x] The card takes no focus, and hides during a call or ring. Evidence: `src/tests/p1770-call-notify-card.test.tsx` and `e2e/p1770-call-notify-card.spec.ts`
- [x] It fits at 320, 375 and desktop width without covering the phone's bottom navigation. Evidence: `e2e/p1770-call-notify-card.spec.ts`, 3 passed at 320, 375, 1280; screenshots reviewed twice
- [x] The privacy page describes what the browser stores now. Evidence: `src/app/content/privacy.md`; the old flag is cleared
- [x] Existing P1711 tests pass, apart from the strip's own tests, rewritten for the card. Evidence: 1139 of 1139 in the p1770, p1711 and p955 files; pre-commit full suite passed on 83e3b4ee0

## Cost Budget

The app adds no request, log line or timer: the card reads the browser only. Tests: `e2e/p1770-call-notify-card.spec.ts` runs three widths in series with one user: 1 user x (1 auth creation + 1 profile insert + 1 sign-in + 1 deletion) = 4 fixture requests, plus 3 widths x 2 loads of `/chats` = 6 page loads per run. No call engine minutes.

## Next Steps

Scope is clear: `/dev`.
