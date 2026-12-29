---
status: all-done
type: change-request
drafted_by: fable
exec_model: opus
exec_effort: high
rank: 452
workstream: calls
changes: p1793
tags:
  - redesign
  - p1793
  - calls
  - direct-call
created_date: '2026-12-25'
disclosure: public
pipeline_ran: [change-request, dev, ship]
driver: anomaly
spec_review_hash: 10e0b0d55757ecfb3a43246a2cdf148b84b298bfc0c538efdec63a6a26c471d6
spec_review_vendors: [codex, gemini, openrouter]
completed_at: 2026-12-26
superseded_by: p1958
---

# P1920: The red button ends a one-to-one call for both people

> **Redesign of:** [P1793: The red call button means "leave" in every call](p1793_red_button_leaves_every_call.md)
> **What was wrong:** P1793 made the red button mean "leave" in a one-to-one call, as in a meeting. When one
> person presses it, only that person goes. The other stays in the call alone, reads "{name} left the call.
> You're the only one here.", and the server ends the call 5 to 6 minutes later. A one-to-one call with one
> person in it is not a call, and the person who stays has nothing to wait for.

## Operating Mode

> This spec is an **incremental correction** to P1793, not a greenfield design.
> The predecessor spec is **read-only shipped history** — do not recommend edits to it.
> Your job at every pipeline stage is to **implement the delta** described below.
> Settled decisions from P1793 are not up for re-examination, except the ones this spec names.

## Problem Statement

The founder, 2026-12-25 (voice note):

> "if there is a one-on-one call it's a bit different than a meeting and in the meeting room when I guess
> when the host is leaving the others can stay for a while but in the one-on-one call like in WhatsApp you
> know if somebody hangs up the call ends for the other person too otherwise it doesn't make sense to just
> stay there, right?"

P1793's own problem is still real for one case only: a connection that drops by itself. The founder's
evidence of 2026-12-10 was a Wi-Fi switch that ended the call. That case keeps P1793's answer: a dropped
connection is not a hang-up, and the person can rejoin.

This spec reverses the founder's decision of 2026-12-04
([decisions.md](../../../docs/decisions.md), "The red button leaves every call, one-on-one included") for a
deliberate press of the red button. Before P1793 a one-to-one call ended for both (P1711 D23).

## Jobs To Be Done

- **Preserved from P1793:** when my connection drops, the call is still there when I am back, and I can
  rejoin it. When the other person's connection drops, I am told and I can wait.
- **Corrected:** when either of us hangs up, the call is over for both of us at once, as a phone call is.
  P1793 kept the call alive for the person who did not hang up.
- **New:** none.

## Current State

In an answered one-to-one call with both people connected, the red button (call screen, call bar, floating
call window) reads **Leave**.

- The person who presses it leaves without a hang-up (`use-direct-leave.ts`, `leaveDirect`: the branch after
  `leavesOnly()` returns true sends nothing to the server). From the call screen they see "You left the
  call" with **Rejoin** and a way back to the chat (`use-after-leave.ts`).
- The person who stays sees the other person's name, the timer still running and "{name} left the call.
  You're the only one here." The server sweep ends the call after 5 minutes alone (5 to 6 in practice).
- Alone in the call, or before this tab's first join into the call has finished, the same button already ends
  the call for both (`leaveDirect`: `hangUpDirect()` when `leavesOnly()` is false). A join back into a call
  already answered (a Rejoin, or Call in the chat joining a call answered on another device of mine, D8) is the
  exception: `leaveDirect` checks `rejoined` first and drops that join with no hang-up (spec review, 2026-12-25).
- Only the call screen shows the leave screen: the call bar and the floating window call `ctx.leave()` without
  `afterLeave`, so a press there closes the call with no message and no Rejoin (spec review, GLM 3).

Seen in a two-person browser test on TEST on 2026-12-25: one person pressed Leave and saw "You left the
call" with Rejoin; the other stayed in the call alone; a new Call from the chat then went from ringing to
"Connecting…" within a second, back into the call left running.

## Root Cause

P1793 unified the red button's meaning across call kinds ("one red button that means leave, everywhere").
The rule fits a meeting, where the people who stay still have each other. In a one-to-one call the person
who stays has nobody, so "leave" there produces a call with one person in it. The mechanism is the
`leavesOnly()` test in `use-direct-leave.ts`: it answers whether this departure is only a Leave (chiefly: the
other person is in the call; also a connection already lost or taken over), and when it is, a press only takes
this tab out.

`leaveDirect` and `leavesOnly` are shared. Their callers, each decided below (spec review, 2026-12-25):

| Caller | Reaches | Kind of departure |
|---|---|---|
| Call screen red button (`use-call-screen-actions.ts`, `ctx.leave({ afterLeave: true })`) | `leaveDirect` | red-button press |
| Call bar red button (`CallBar.tsx`, `ctx.leave()`) | `leaveDirect` | red-button press |
| Floating window red button (`CallFloatingWindowHost.tsx`, the screen's End or `ctx.leave()`) | `leaveDirect` | red-button press |
| Alone check (`AloneCheckDialog`, `onLeave={leave}`) | `leaveDirect` | runs only in event meetings and meeting chats (`alone-check-model.ts:21`), never in a one-to-one: unaffected |
| Starting or joining a group, event or meeting call (`use-start-room.ts`) | `leaveDirect` | another call (D3) |
| Leave in a direct call's recording join notice, and a connect overtaken while it asks (`call-provider.tsx` `declineJoin`, `use-direct-connect.ts`) | `leaveDirect` | declined join: unchanged |
| Page close or reload (`use-call-unload.ts`) | `leavesOnly` | unchanged (D2) |
| Android store app: a headset button or the system call screen (`use-store-app-call.ts`) | the engine's own `leave`, not `leaveDirect` | unchanged here, follow-up filed |

A DM chat's Call and "Switch to this call" go through `ring` (`CallControl.tsx`), never `use-start-room.ts`:
switching into another one-to-one already ends the old one for both (P1711 D21).

## Redesign

**One rule: in a one-to-one call, a deliberate press of the red button ends the call for both people.**

| Path | Today (P1793) | After this spec |
|---|---|---|
| Red button on the call screen, the call bar or the floating call window, any time in an answered one-to-one | leaves when the other person is there; ends for both when alone or still connecting | **ends for both, always** |
| What the person who pressed sees | from the call screen, "You left the call" with Rejoin; from the bar or the window, the call closes | what a hang-up shows today when the last one out ends the call: the call screen closes with the end sound, no message, no Rejoin |
| What the other person sees | "{name} left the call. You're the only one here." and a 5-minute wait | "The call has ended." with the end sound, as soon as the server's end reaches them (P1711 D23, unchanged wording) |
| A connection lost by itself (the engine gave up reconnecting) | a Leave: "The call connection was lost." with Rejoin; no hang-up is sent and the server's sweep rules decide the end | **unchanged** |
| The same person joins from another tab or device | the old tab lets go | **unchanged** |
| Page close or reload | leaves while this tab is in the call with the other person; ends for both when it is alone or its first join is still connecting | **unchanged** (D2) |
| Starting or joining a group, event or meeting call from inside a one-to-one, once its recording notice (if any) is passed and the press is still current | leaves | **ends the one-to-one for both** (D3) |
| The same, after this tab's connection was lost or taken over (the call already let go) | nothing to end | unchanged: no hang-up, even in the render before the let-go effect |
| Declining the other call's recording notice | the one-to-one goes on | unchanged |
| Red button while this tab's own Rejoin (from the leave screen or the call bar) is still connecting | drops that join and leaves, the other keeps the call | **ends for both** (it is the red button) |
| Red button while a join into a call already answered on another device of mine (D8), or Call in the chat after leaving, is still connecting | drops that join and leaves | **unchanged**: that call belongs to the other device, as page close and sign-out already treat it |
| Leave in a direct call's recording join notice, and a connect overtaken while it asks | ends for both on an Accept or Call; leaves on a Rejoin or takeover | **unchanged** |
| Android store app: a hang-up from a headset button or the system call screen | the engine leaves, no hang-up | **unchanged in this spec**; follow-up filed (Risks) |
| Sign-out, switching account | ends for both, except a takeover still connecting, which is left alone | unchanged |
| "End and accept", a first join that never connected | ends for both | unchanged |
| Ringing (Cancel, Decline, timeouts) | as today | unchanged |
| Group chat calls, meeting links, events | Leave with Rejoin | unchanged |

**Founder decisions, 2026-12-25** (the founder accepted all three recommendations):

- **D1, the word on the button:** a one-to-one call reads **"End call"** (P1711 D23's word, added back to the
  app's copy). Group calls, meeting links and events keep **"Leave"**. A phone shows no word under the button
  after P1918, so there this is the name a screen reader and the tooltip give. Rejected: "Leave" everywhere.
  Per surface (spec review, 2026-12-25): the call screen's `chat-call-leave` takes "End call" as its accessible
  name and, wherever a caption shows under it, as its caption (every width until P1918 ships, desktop only
  after); the call bar's `call-bar-end` and the floating window's `floating-call-end` take it as their
  accessible name. Ringing keeps "Cancel". A one-to-one is the chat's kind (`model.direct`, a `dm` chat), as
  before P1793.
- **D2, page close:** a closed tab and a reload both stay as today, because a browser cannot tell them
  apart: in the call with the other person, a reload does not end the call (alone, or with the first join
  still connecting, they end it for both as before). After a closed tab the other person reads the "left the call"
  line and presses the red button, or waits 5 minutes. Rejected: ending for both, because an accidental
  reload would cost the call.
- **D3, another call:** starting or joining a group or event call from inside a one-to-one ends the
  one-to-one for both, because it is a deliberate departure. Rejected: a Leave, as today. It ends only once
  the switch goes ahead (after the other call's recording notice, if any, and only while the press is still
  current), as the code already orders it; the one-to-one's end sound plays then.
- **D4, the floating window while the tab is hidden (2026-12-25, after code review round 6, Codex 1):** End call
  pressed in the floating call window sends its one hang-up at once, though the main tab is hidden then. A press is
  a person at the keyboard, not background traffic; the retry after a failed try still waits until the tab is shown.
  Recorded as the sixth exception to metered-services rule 3 and in docs/decisions.md. Rejected: waiting for the
  tab, which leaves the other person alone in the call until the tab comes back. Two older hang-ups that also go out
  from a hidden tab (a failed join, a switch to another one-on-one) are not covered by it and are filed as INBOX-647.
  Extended by the founder on 2026-12-26 (code review round 10, Codex 1): a D3 press that starts a group, event or
  meeting call counts as the person's own press too, so its hang-up goes out even if the tab was hidden before the
  other call's recording check (and, for a recorded call, its question) settled. Rejected: waiting for the tab in that half-second case.

## Predecessor Sections Superseded

| Section | P1793 said | Status | Replaced by |
|---|---|---|---|
| Founder decision in Problem | "one red button that means leave, everywhere. In a one-on-one the other person stays in the call and the person who left gets the same leave screen with Rejoin." | Superseded for a one-to-one | Redesign, first row |
| Solution 1 | "Pressing it takes only you out." | Superseded | Redesign, first row |
| Solution 2 | "The person who left from the call screen gets P1777's leave screen: \"You left the call\" and **Rejoin**" | Superseded after a red-button press; still valid after a lost connection | Redesign, rows 2 and 4 |
| Solution 3 | the "left" line for the person who stays | Partly superseded: no longer shown after a red-button press; still shown after a page close | D2 |
| Solution 5 | "Leave with nobody else in the call, or before this tab's join has finished, ends the call for both" | Extended to every press | Redesign, first row |
| Solution 7, row "Red button" | "leaves (Solution 5 for the last one out)" | Superseded | Redesign, first row |
| Solution 7, rows "Page close or reload" and "Starting or joining a group or event call" | "leaves" | Page close or reload: still valid. Another call: superseded | D2, D3 |
| Solution 7, row "Leave while a Rejoin ... still connects" | "leaves" | Superseded | Redesign |
| Acceptance Criteria 2 and 3 | "Pressing Leave in a one-on-one ... shows \"You left the call\" with Rejoin to the person who left; the other person stays in the call" and "Rejoin within the alone time brings the person back" | Superseded for a press; Rejoin after a lost connection stays | Acceptance Criteria below |
| Acceptance Criterion 1 | "the red button reads **Leave**" | Superseded for a one-to-one | D1 |

Still valid and not touched: Solution 4 (5 minutes alone), Solution 6 (a lost connection is a Leave),
Solution 8, the "dropped" line, and every non-goal except the one this spec is about.

## Requirements

1. In an answered one-to-one call, the red button on the call screen, the call bar and the floating call
   window sends the hang-up for both, whether or not the other person is connected at that moment.
2. The person who pressed is taken out as a hang-up does today: the call screen closes with the end sound
   (`hangUpDirect` already plays it), no leave screen, no Rejoin. The other person gets today's end: "The
   call has ended." and the end sound.
3. A lost connection, a takeover from another tab, and the 5-minute alone rule behave as P1793 built them.
   A press, or a switch to another call, in the render after a lost or taken-over connection and before
   the let-go effect has run sends no hang-up.
4. Page close and reload keep today's decision (D2). Starting or joining a group, event or meeting call ends
   the one-to-one for both (D3). The button in a one-to-one reads "End call" (D1).
5. `leaveDirect` takes the departure's reason as a required argument at every call site (Root Cause's
   table): a red-button press (`ctx.leave`, from all three red buttons), another call (`use-start-room.ts`)
   and a declined join (`declineJoin`). Only the first two end the call for both. Telling this tab's own
   Rejoin apart from a D8 takeover needs a marker that only Rejoin sets: `rejoined` alone cannot. It must not
   change a path this spec lists as unchanged.
6. No server change: the hang-up call exists, and the sweep is not edited.

## Invariants

Carried forward from P1793 in full:

- From P1777 (D3): Rejoin first checks that the call is still on, so it never starts a new call. A
  one-on-one keeps that; the server backs it (a one-on-one pass needs an answered running call,
  CC012, and the client asks for the call it left by id).
- From P1711 D23 (amended 2026-11-26): when a one-on-one really ends, the person still in it is told
  "The call has ended." with the end tone, and a transcript started in it stops. Only who ends it
  changes, not how the end is shown.
- The leave screen holds no connection, microphone or camera (P1777 D3).
- `chat_call_sweep_call` is not touched by this spec (no migration); whoever replaces it next starts from
  its latest definition on main.

Added:

- A connection that drops by itself never sends a hang-up from the client: the call goes on for the other
  person until the server's existing rules end it (the 5-minute alone rule with its pass grace, or the
  call's own expiry), as P1793 built (Solution 6, the founder's evidence of 2026-12-10).

## What Stays the Same

- Group chat calls, meeting links and events: Leave, the leave screen and Rejoin (P1777).
- Ringing: Cancel, Decline, timeouts, "End and accept".
- The 5-minute alone rule and the server sweep. No migration.
- The lines the person who stays reads after the other person's connection drops.
- The end message, the end sound, and a transcript stopping when a one-to-one really ends.
- The red button's place, colour and icon. P1918's dock is not changed by this spec.

## Surfaces in Scope

**In scope:**
- `src/app/contexts/use-direct-leave.ts` (`leaveDirect`, `leavesOnly`) and whatever calls the red button's
  press (`use-after-leave.ts`, the call bar and the floating window through the same end handler).
- `src/app/contexts/use-start-room.ts`, `call-provider.tsx` (the join notice's decline, given its reason) and
  `use-call-unload.ts`, only as far as the founder's decisions say.
- The button's word in a one-to-one: "End call" (D1): `call-screen-copy.ts` (`endCall` back),
  `CallControls.tsx`, `CallBar.tsx`, `CallFloatingWindowHost.tsx` and `CallFloatingWindow.tsx` (the window
  gets `direct` back from its host, as before P1793).
- Tests that describe the one-to-one Leave: `src/tests/p1793-direct-leave.test.tsx`,
  `p1793-after-leave-direct.test.tsx`, `p1711-call-bar-strip.test.tsx`, `p1711-call-screen.test.tsx`,
  `p1711-call-ui.test.tsx`, `p1711-call-provider-room-start.test.tsx`, `p1796-floating-window.test.tsx`;
  `e2e/p1711-chat-calls.spec.ts` (the first call's label check, the P1863 call-bar case, the P1793 Leave and
  Rejoin case and "B leaves last") and `e2e/p1847-hidden-window-call.spec.ts` ("one leaves, then the other").
  The D3 test runs the real `useDirectEnd`, not a mocked `leaveDirect`. Each changed test names this spec.
- Moved into scope at code review round 3 (the first AC failed on TEST without it): the "left the call" line in
  `call-screen-model.ts` waits `LEFT_HOLD_MS` for the call's end after a one-to-one departure the media room
  reports as the person's own; `call-join.ts` and `call-config.ts` stamp when the departure was seen;
  `CallFloatingWindowHost.tsx` keeps its own clock so the window shows the line when the wait is over. Tests:
  `p1793-screen-model.test.ts`, `p1793-floating-notice.test.tsx`.

**Out of scope:**
- The server (`hang_up`, the sweep, the alone time).
- The words of the lines for the person who stays, the dropped-connection line's timing, the leave screen itself,
  and Rejoin's own join (only a press while it connects is in scope, above).
- Group and meeting calls, the top bar, the dock's look.
- `docs/support-guide.md` beyond the sentences that describe leaving a one-to-one call.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A press by mistake ends the call for both; the way back is to call again. | ACCEPT | This is the founder's choice of 2026-12-25 and how a phone call works. P1793 was built to avoid it, so the founder has now seen both. |
| `leaveDirect` and `leavesOnly` are shared with three other paths; a change to them silently changes a page reload or a switch to a meeting. | MITIGATE | Requirement 5: the reason for the departure is named at each call site, and each path in the Redesign table has its own test. |
| P1865 (host mutes and removes people, open branch) changes `call-provider.tsx`. | MITIGATE | Checked 2026-12-25 before building, and again at review (branch tip `59de117a0`): three files overlap. `CallBar.tsx` hunks are apart; `CallFloatingWindow.tsx` both change the `FloatingCallView` signature (P1865 adds a prop, this spec adds `direct`), and `call-provider.tsx` hunks sit about 20 lines apart. A textual conflict is possible in those two; whichever ships second rebases and keeps both props. No P1865 hunk touches `leaveDirect` or `declineJoin`. |
| P1918 (the dock, open branch) changes the same red-button line in `CallControls.tsx` (it adds `showLabel={isDesktop}`) and `p1711-call-screen.test.tsx`. | MITIGATE | Checked 2026-12-25 before building: a one-line overlap; whichever ships second rebases and keeps both changes. |
| About a dozen tests and several browser cases assert the Leave this spec removes. | MITIGATE | Each is rewritten to the new rule and names this spec; none is deleted. The lost-connection and reload cases stay as they are (D2). |
| The person who stays may read "{name} left the call" for a moment before "The call has ended.": the presser's media leave can reach them before the server's end (spec review, Codex 8). | MITIGATE | Confirmed by the two-person browser test on TEST (code review round 3): B's page showed the line before the end. The presser waiting for the hang-up's answer cannot fix it, because B learns of the end by the call row's realtime change and of the leave by the media room, two roads whose order the presser does not control. Built instead: in a one-to-one, a departure the media room reports as the person's own (not a dropped connection) holds the line for `LEFT_HOLD_MS` (5 s) while the call view stays; the end arriving inside that wait closes the call with no line. A dropped connection shows its line at once, as before. Cost: after a page reload (D2) the other person reads "left the call" 5 s later. The browser test watches B's page with a MutationObserver from the press until the end. |
| End then Call at once: a Call that reaches the server before the hang-up joins the old call (spec review, Opus L3). | ACCEPT | The hang-up is sent at the press, before any Call is possible; the browser test presses Call only after the end shows. |
| A press while this tab is offline: the hang-up is retried (`hangUpOwed`); if it never lands, the server's alone rule ends the call. | ACCEPT | As every hang-up today. |
| The Android store app's system or headset hang-up still only leaves (it calls the engine's leave, not `leaveDirect`), and leaves the direct flow holding the call. | DEFER | Not the red button; the system may also end a call for reasons that are not the person's. Filed as a follow-up for the founder to decide. |

**Known limitation** (code review round 4, Codex 1): the hold is a bound, not a guarantee. If the call's end reaches the
other person more than `LEFT_HOLD_MS` (5 s) after the media room reports the leave (a realtime channel reconnecting,
a very slow network), they read "{name} left the call" before "The call has ended.", which is what every one-to-one
showed under P1793. Not fixed: a read of the call row when the hold runs out would add a request per departure and a
failure mode of its own, for a case the browser test has not produced. The test records how long the end took
(`p1920-end-ms`); raise `LEFT_HOLD_MS` if real calls come close to it.

**Non-Goals**

- Do NOT change group calls, meetings or events.
- Do NOT change what a lost connection does.
- Do NOT add a second button ("end for everyone" beside "leave").
- Do NOT change the server.
- Do NOT change ringing.

## Cost Budget

Per `docs/technical/metered-services.md`: this changes what a press sends and adds e2e test-helper reads (rule 6).
Added at code review round 3 (Codex 1).

| Path | Requests per occurrence | Note |
|---|---|---|
| End call in a one-to-one (screen, bar, window) | 1 `hang_up` RPC + 1 engine disconnect; when that try fails, 1 retry (after 0.5 to 1.5 s, and only once the tab is shown); while it is owed (until the retry settles), a page close or sign-out sends it once more (P1793's owed-request takeover). At most 3 `hang_up` per press and the failed try's server log line (rules 4 and 5, code review round 6, Codex 3) | Replaces P1793's leave (1 engine disconnect + 1 chat read). The other person no longer sits alone for up to 5 participant-minutes (P1793's alone tail), and a running transcript stops with the call: a saving. |
| Starting or joining a group, event or meeting call from a one-to-one (D3) | +1 `hang_up` RPC, sent at once even if the tab was hidden between the press and the moment the recording check (and, for a recorded call, its question) settled (rule 3's sixth exception); retry and takeover as above, at most 3 `hang_up` per press | Before, the one-to-one was left with an alone tail. |
| The held "left the call" line | 0 | A local wait; the screen already ticks once a second. |
| The floating window's clock | 0 | A 1 s local re-render while a one-to-one departure is held (at most 5 s); no request. |
| e2e: `expectNoRunningCall` (4 sites) | 1 REST read each when the call has ended; at most 34 over its 30 s poll (Playwright's 100, 250, 500, 1000 ms steps, then 1 s) | Per run: 4 typical, 136 at worst. |
| e2e: `expectNoLiveTranscript` (1 site) | 1 or 2 REST reads per poll, at most 49 polls over 45 s | Per run: 2 typical, 98 at worst. |
| e2e: `callAgainFromChat` (3 sites) | 1 ring + 1 accept + 2 call passes, and about 1 minute of two people in the media room | Per run: 12 requests and about 6 participant-minutes. |
| e2e: End call presses (4 sites) | 1 `hang_up` each, 2 when the first fails | Per run: 4 typical, 8 at worst. |
| e2e: test users | 0 new | The suite's existing two users. |

Verdict: fits; no new recurring request. Per e2e run: about 22 requests typical, about 254 at worst, for the e2e rows above (the window site added 6 and 40), and about
6 participant-minutes.

## Acceptance Criteria

- [x] In an answered one-to-one call with both people connected, one person presses the red button: the
      call ends for both, the other person reading "The call has ended." within 10 seconds, and the end sound
      plays on both sides. The other person never reads "{name} left the call" on the way (the browser test
      watches their page for it from the press until the end), and a transcript running in the call stops.
      Evidence: e2e on TEST at 86c19cc88, rebased onto P1918 (29 of 30; the one failure is p1847:156, INBOX-589, not this change): "P1920: A presses End call" passed, B read the end 1080 ms after the press and never read the left line; the P1863 bar case checked no transcript is still capturing (server view). End tone: `p1920-end-call-for-both` hang-up test (presser) and `p1711-founder-1126:574` (the other person).
- [x] The person who pressed is not offered Rejoin, and a new Call from the chat rings the other person
      (it does not join a call left running).
      Evidence: e2e on TEST at 86c19cc88, rebased onto P1918 (29 of 30; the one failure is p1847:156, INBOX-589, not this change): the same test asserts no leave screen and no Rejoin on A, and `callAgainFromChat` shows B's incoming card.
- [x] The same holds from the call bar and from the floating call window: the call ends for both, the presser
      is offered no Rejoin, and the other person reads "The call has ended." within 10 seconds.
      Evidence: e2e/p1711-chat-calls.spec.ts on TEST at 44cfc4802's content, 19 of 19: the bar 643 ms; the window, a
      pointer click on End call in the floating window, 499 ms, with no Rejoin and no running call after. Its press
      sending the hang-up at once from a hidden tab (D4), and a failed try retried only once shown:
      p1920-end-call-for-both.test.tsx, each failing on its mutant (exit 1).
- [x] A press while this tab's own Rejoin is still connecting drops that join and sends one hang-up for the
      old call, with no leave screen. A press while a D8 takeover join is still connecting drops that join
      and sends none.
      Evidence: `p1793-direct-leave.test.tsx` (own Rejoin, D8 takeover, own Rejoin forgotten at idle); mutants dropping `&& own` (3 failed) and the idle clear (1 failed).
- [x] Declining a direct call's recording join notice does what it did before (unit-tested: a decline on a
      Rejoin sends no hang-up).
      Evidence: `p1920-end-call-for-both` 'decline' test and `p1711-call-provider-room-start` (no `leaveDirect`, no hang-up).
- [x] When one person's connection drops by itself, the call does not end for the other; the person whose
      connection dropped is offered Rejoin and it brings them back, as before.
      Evidence: e2e on TEST at 86c19cc88, rebased onto P1918 (29 of 30; the one failure is p1847:156, INBOX-589, not this change): "P1793: A's tab drops" (B stays past a minute, Call brings A back) and "A goes offline while minimised" (Rejoin brings A back) passed.
- [x] Group chat calls, meeting links and events still leave with Rejoin (their tests stay green).
      Evidence: unit suites p1793/p1711/p1777/p1796/p1799/p1847/p1920: 87 files, all pass; `p1711-call-screen` group Leave test.
- [x] Ringing behaves as before.
      Evidence: e2e on TEST at 86c19cc88, rebased onto P1918 (29 of 30; the one failure is p1847:156, INBOX-589, not this change): the ring, decline, cancel and no-answer tests in p1711 and p1847 passed.
- [x] D1: a one-to-one's red button is named "End call" on the call screen, the call bar and the floating
      window, and every other call's "Leave" (unit-tested per surface, both branches).
      Evidence: `p1711-call-screen`, `p1711-call-bar-strip`, `p1796-floating-window` (both branches each).
- [x] D1: the caption under the call screen's red button reads "End call" in a one-to-one and "Leave" in a group
      call (unit-tested). Since P1918 (rebased onto it) the words show on a desktop only; a phone's dock has none, and
      there the button's name carries it.
      Evidence: `p1711-call-screen` ("connected group call: the red button is Leave" and the one-to-one case).
- [x] D2: a reload in the call with the other person still there does not end it (the page-close tests stay
      green untouched).
      Evidence: e2e on TEST at 86c19cc88, rebased onto P1918 (29 of 30; the one failure is p1847:156, INBOX-589, not this change): "P1793: A reloads the page" passed (it failed once in four branch runs, B leaving with no notice; unexplained, filed as INBOX-643); `p1920` page-close test.
- [x] D3: starting or joining a group or event call from inside a one-to-one ends the one-to-one for both.
      Evidence: `p1920-end-call-for-both` (a confirmed start sends one hang-up, then starts; a recording notice's Join sends it after the answer).
- [x] D3: a switch after a lost connection sends no hang-up, and declining the other call's recording notice
      keeps the one-to-one.
      Evidence: `p1920-end-call-for-both` (lost connection; declined confirm).
- [x] Surfaces not in scope are unchanged: the group-call and ringing label tests pass untouched, and the
      call screen at 320 px has no horizontal overflow, with the red button named "End call" (P1918's dock: no word
      under it on a phone; on a desktop the word reads "End call" and is not cut off).
      Evidence: e2e on TEST at 86c19cc88, rebased onto P1918 (29 of 30; the one failure is p1847:156, INBOX-589, not this change): the screenshot test checks End call as the button's name at 1280, 375 and 320 px, measures its word at 1280 and finds none in the phone dock (P1918); visual QA subagent PASS on the rebased screenshots at 1280, 375 and 320 px.
- [x] The P1793, P1711, P1777 and P1796 call suites pass; each test rewritten for this spec names it.
      Evidence: 87 files, 1637+ tests pass (exit 0); each changed test carries a P1920 comment.
- [x] Regression check for the failure being corrected: a two-person browser test on TEST presses the red
      button in a one-to-one and finds no running call in that chat afterwards.
      Evidence: e2e on TEST at 86c19cc88, rebased onto P1918 (29 of 30; the one failure is p1847:156, INBOX-589, not this change): `expectNoRunningCall` after End call on the screen and on the bar.

## Done-When

- [x] Every Acceptance Criterion above is ticked with its evidence.
- [x] The two-person browser test passes on TEST.
      Evidence: e2e on TEST at 86c19cc88, rebased onto P1918 (29 of 30; the one failure is p1847:156, INBOX-589, not this change).
      Latest: e2e/p1711-chat-calls.spec.ts at 44cfc4802's content, 19 of 19 (the window site added), and P1918's
      e2e/p1918-call-dock.spec.ts 6 of 6. One earlier run of the same suite failed on B's LiveKit console errors as the
      call ended (1 in about 10 runs), filed as INBOX-646.
- [x] The Android store app follow-up (system or headset hang-up only leaves) is filed in the task inbox.
      Evidence: INBOX-633 (local main 6fae58f7a).

## Related

- P1793 (predecessor), P1711 (D23: End call hangs up for both), P1777 (Leave and Rejoin in group calls).
- P1918 (the dock and the call's sounds): the end sound plays for both people once this spec is built.
- [decisions.md](../../../docs/decisions.md) 2026-12-04 [product], "The red button leaves every call, one-on-one included".
