---
status: week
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
delivery_stage: change-request
pipeline_ran: [change-request]
driver: anomaly
---

# P1920: The red button ends a one-to-one call for both people

> **Redesign of:** [P1793: The red call button means "leave" in every call](done/2026-06-10/p1793_red_button_leaves_every_call.md)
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
([decisions.md](../docs/decisions.md), "The red button leaves every call, one-on-one included") for a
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
- Alone in the call, or before this tab's join has finished, the same button already ends the call for both
  (`leaveDirect`: `hangUpDirect()` when `leavesOnly()` is false).

Seen in a two-person browser test on TEST on 2026-12-25: one person pressed Leave and saw "You left the
call" with Rejoin; the other stayed in the call alone; a new Call from the chat then went from ringing to
"Connecting…" within a second, back into the call left running.

## Root Cause

P1793 unified the red button's meaning across call kinds ("one red button that means leave, everywhere").
The rule fits a meeting, where the people who stay still have each other. In a one-to-one call the person
who stays has nobody, so "leave" there produces a call with one person in it. The mechanism is the
`leavesOnly()` test in `use-direct-leave.ts`: it answers "is the other person here?", and when they are, a
press only takes this tab out.

`leaveDirect` and `leavesOnly` are shared. The same functions serve starting or joining a group or event
call from inside a one-to-one (`use-start-room.ts`), declining a join notice (`call-provider.tsx`) and a
page close or reload (`use-call-unload.ts`). Changing them changes those paths too, so each path is decided
below and not left to follow the red button by accident.

## Redesign

**One rule: in a one-to-one call, a deliberate press of the red button ends the call for both people.**

| Path | Today (P1793) | After this spec |
|---|---|---|
| Red button on the call screen, the call bar or the floating call window, any time in an answered one-to-one | leaves when the other person is there; ends for both when alone or still connecting | **ends for both, always** |
| What the person who pressed sees | "You left the call" with Rejoin | what a hang-up shows today when the last one out ends the call: back to the chat, no Rejoin |
| What the other person sees | "{name} left the call. You're the only one here." and a 5-minute wait | "The call has ended." with the end sound, at once (P1711 D23, unchanged wording) |
| A connection lost by itself (the engine gave up reconnecting) | a Leave: "The call connection was lost." with Rejoin; the other waits up to 5 minutes | **unchanged** |
| The same person joins from another tab or device | the old tab lets go | **unchanged** |
| Page close or reload while in the call with the other person | leaves | `[FOUNDER DECISION: page close]` below |
| Starting or joining a group or event call from inside a one-to-one | leaves | `[FOUNDER DECISION: another call]` below |
| Red button while a Rejoin after a lost connection is still connecting | leaves, the other keeps the call | ends for both (it is the red button) |
| Sign-out, switching account, "End and accept", a join that never connected | ends for both | unchanged |
| Ringing (Cancel, Decline, timeouts) | as today | unchanged |
| Group chat calls, meeting links, events | Leave with Rejoin | unchanged |

`[FOUNDER DECISION: the word on the button]` The button reads "Leave" today in every call. In a one-to-one
it will end the call for both. Options: (A) keep "Leave" everywhere, one word, and the behaviour differs by
call kind; (B) a one-to-one reads "End call", P1711 D23's word, which no longer exists in the app's copy
and would be added back. A phone shows no word under the button after P1918, so there this is the name a
screen reader and the tooltip give. Not chosen here.

`[FOUNDER DECISION: page close]` A browser cannot tell a closed tab from a reload. Options: (A) both stay a
Leave as today: a reload does not end the call (P1793's own criterion), and after a closed tab the other
person reads the "left the call" line and presses the red button themselves, or waits 5 minutes;
(B) both end the call for both, as before P1793: a reload by mistake ends the call. Recommend A, because
B makes an accidental reload cost the call and A costs the other person one press.

`[FOUNDER DECISION: another call]` Starting or joining a group or event call while in a one-to-one.
Options: (A) it ends the one-to-one for both, as before P1793 (it is a deliberate departure);
(B) it stays a Leave as today. Recommend A, for the same reason as the red button.

## Predecessor Sections Superseded

| Section | P1793 said | Status | Replaced by |
|---|---|---|---|
| Founder decision in Problem | "one red button that means leave, everywhere. In a one-on-one the other person stays in the call and the person who left gets the same leave screen with Rejoin." | Superseded for a one-to-one | Redesign, first row |
| Solution 1 | "Pressing it takes only you out." | Superseded | Redesign, first row |
| Solution 2 | "The person who left from the call screen gets P1777's leave screen: \"You left the call\" and **Rejoin**" | Superseded after a red-button press; still valid after a lost connection | Redesign, rows 2 and 4 |
| Solution 3 | the "left" line for the person who stays | Partly superseded: no longer shown after a red-button press; still shown after a page close if that stays a Leave | Founder decision "page close" |
| Solution 5 | "Leave with nobody else in the call, or before this tab's join has finished, ends the call for both" | Extended to every press | Redesign, first row |
| Solution 7, row "Red button" | "leaves (Solution 5 for the last one out)" | Superseded | Redesign, first row |
| Solution 7, rows "Page close or reload" and "Starting or joining a group or event call" | "leaves" | Open | The two founder decisions |
| Solution 7, row "Leave while a Rejoin ... still connects" | "leaves" | Superseded | Redesign |
| Acceptance Criteria 2 and 3 | "Pressing Leave in a one-on-one ... shows \"You left the call\" with Rejoin to the person who left; the other person stays in the call" and "Rejoin within the alone time brings the person back" | Superseded for a press; Rejoin after a lost connection stays | Acceptance Criteria below |
| Acceptance Criterion 1 | "the red button reads **Leave**" | Open | Founder decision "the word on the button" |

Still valid and not touched: Solution 4 (5 minutes alone), Solution 6 (a lost connection is a Leave),
Solution 8, the "dropped" line, and every non-goal except the one this spec is about.

## Requirements

1. In an answered one-to-one call, the red button on the call screen, the call bar and the floating call
   window sends the hang-up for both, whether or not the other person is connected at that moment.
2. The person who pressed is taken out as a hang-up does today (no leave screen, no Rejoin). The other
   person gets today's end: "The call has ended." and the end sound.
3. A lost connection, a takeover from another tab, and the 5-minute alone rule behave as P1793 built them.
4. Page close and reload, and starting another call, follow the founder's two decisions. Until they are
   answered, those paths are not changed.
5. The change is made where the red button's press is handled, or by giving the shared functions a named
   reason for the departure. It must not change a path this spec lists as unchanged.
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
- `chat_call_sweep_call` is replaced from its latest definition on main. P1825 replaces it again and
  must start from this spec's migration. (This spec does not replace it.)

Added:

- A connection that drops by itself never ends a one-to-one call for the other person before the alone
  time has passed (P1793 Solution 6, the founder's evidence of 2026-12-10).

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
- `src/app/contexts/use-start-room.ts`, `call-provider.tsx` (the join notice's decline) and
  `use-call-unload.ts`, only as far as the founder's decisions say.
- The button's word in a one-to-one, only if the founder chooses B.
- Tests that describe the one-to-one Leave: `src/tests/p1793-direct-leave.test.tsx`,
  `p1793-after-leave-direct.test.tsx`, `p1711-call-bar-strip.test.tsx`, `p1711-call-screen.test.tsx`,
  `p1711-call-ui.test.tsx`, `p1711-call-provider-room-start.test.tsx`, `p1796-floating-window.test.tsx`,
  and the Leave and Rejoin cases of `e2e/p1711-chat-calls.spec.ts`. Each changed test names this spec.

**Out of scope:**
- The server (`hang_up`, the sweep, the alone time).
- `call-screen-model.ts`'s lines for the person who stays, the leave screen itself, and Rejoin's own path.
- Group and meeting calls, the top bar, the dock's look.
- `docs/support-guide.md` beyond the sentences that describe leaving a one-to-one call.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A press by mistake ends the call for both; the way back is to call again. | ACCEPT | This is the founder's choice of 2026-12-25 and how a phone call works. P1793 was built to avoid it, so the founder has now seen both. |
| `leaveDirect` and `leavesOnly` are shared with three other paths; a change to them silently changes a page reload or a switch to a meeting. | MITIGATE | Requirement 5: the reason for the departure is named at each call site, and each path in the Redesign table has its own test. |
| P1865 (host mutes and removes people, open branch) changes `call-provider.tsx`. | MITIGATE | Read that branch's list of changed files before building; whichever ships second rebases. |
| About a dozen tests and several browser cases assert the Leave this spec removes. | MITIGATE | Each is rewritten to the new rule and names this spec; none is deleted. The lost-connection and reload cases stay as they are until the founder decides. |

**Non-Goals**

- Do NOT change group calls, meetings or events.
- Do NOT change what a lost connection does.
- Do NOT add a second button ("end for everyone" beside "leave").
- Do NOT change the server.
- Do NOT change ringing.

## Acceptance Criteria

- [ ] In an answered one-to-one call with both people connected, one person presses the red button: the
      call ends for both at once. The other person reads "The call has ended." and hears the end sound.
- [ ] The person who pressed is not offered Rejoin, and a new Call from the chat rings the other person
      (it does not join a call left running).
- [ ] The same holds from the call bar and from the floating call window.
- [ ] When one person's connection drops by itself, the call does not end for the other; the person whose
      connection dropped is offered Rejoin and it brings them back, as before.
- [ ] Group chat calls, meeting links and events still leave with Rejoin (their tests stay green).
- [ ] Ringing behaves as before.
- [ ] `[FOUNDER DECISION]` The founder's answers to "the word on the button", "page close" and "another
      call" are recorded in this spec, and each is built and tested as answered.
- [ ] Surfaces not in scope are visually unchanged.
- [ ] The P1793, P1711, P1777 and P1796 call suites pass; each test rewritten for this spec names it.
- [ ] Regression check for the failure being corrected: a two-person browser test on TEST presses the red
      button in a one-to-one and finds no running call in that chat afterwards.

## Next Steps

The founder answers the three decisions above. Then the spec review (it runs on `/dev`'s entry when no
stamp exists), then `/dev`.

## Related

- P1793 (predecessor), P1711 (D23: End call hangs up for both), P1777 (Leave and Rejoin in group calls).
- P1918 (the dock and the call's sounds): the end sound plays for both people once this spec is built.
- [decisions.md](../docs/decisions.md) 2026-12-04 [product], "The red button leaves every call, one-on-one included".
