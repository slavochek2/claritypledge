---
status: week
type: change-request
drafted_by: opus
exec_model: opus
exec_effort: high
rank: 489
changes: p1949
tags:
  - redesign
  - p1949
  - calls
  - android
created_date: 2026-12-29
disclosure: public
delivery_stage: change-request
pipeline_ran: [change-request]
---

# P1963: When Android or a headset ends a one-to-one call, only that person leaves it

> **Redesign of:** [P1949: After a headset hangs up a call, the call buttons do nothing and the other person stays in the call](done/2026-06-10/p1949_headset_hang_up_leaves_call_buttons_dead.md)
> **What was wrong:** P1949 treated every call end that Android reports as a person's press, and gave it the red button's leave, which ends a one-to-one for both. Android and headsets also report such an end when nobody pressed anything. The app then hangs up on two people who are still talking.

## Operating Mode

> This spec is an **incremental correction** to P1949, not a greenfield design.
> The predecessor spec is **read-only shipped history**: do not recommend edits to it.
> Your job at every pipeline stage is to **implement the delta** described below.
> Settled decisions from P1949 are not up for re-examination, except the one the founder reversed here.

## Problem Statement

On 2026-12-29, the day after P1949 shipped, two one-to-one calls ended for both people after about 7 minutes with nobody pressing anything ([P1956](p1956_one_to_one_call_ends_after_seven_minutes.md)). The founder:

> "the call, most importantly, ended after seven minutes and then again ended after seven minutes. That's so weird."

A device sent the hang-up. Which device and why is not proven: P1956's leading hypothesis is that Android ended the app's call connection on one phone and P1949 turned that into a hang-up for both. That is the situation P1949's own falsifier names: "One-on-one calls keep ending when a headset connects, with nobody pressing its button."

**Founder decision, 2026-12-29 (P1956, Expected Behavior):** a call end from Android or a headset only takes that person out of a one-to-one. Only the red button and a switch to another call end it for both. This holds whatever P1956's cause turns out to be: an event that may come without a press must not end the call for somebody else.

P1949's own problem statement stays valid in one half: after such an end, Call and Video call did nothing. The other half ("the other person sits alone in it") is now the accepted cost.

## Jobs To Be Done

- **Preserved from P1949:** after my headset or phone ended my call, I can call again from the same chat at once. In a group, event or meeting call only I leave. A phone call I answer only holds the call.
- **Corrected:** when my phone drops me out of a call, the person I was talking to is not hung up on.
- **New:** none.

## Current State

1. `CallConnection.onDisconnect` (Android) sends `callEndedBySystem` to the page.
2. `useStoreAppCall` (`src/app/contexts/use-store-app-call.ts:132`) runs the `leave` it was given: the provider's own, the same one the red button uses (`call-provider.tsx:332`).
3. That `leave` (`use-after-leave.ts:202`) calls `leaveDirect('hang-up')`, which ends an answered one-to-one for both and sends `hang_up`.

**Before (current), one-to-one:**
```
 A's phone: Android ends the call        B
 A leaves, hang_up is sent         →     "The call has ended."
```

## Root Cause

`leaveDirect` takes a named reason (`DirectDeparture`: `hang-up`, `switch`, `decline`). P1949 had no name for "the phone ended it", so it borrowed the red button's. One name now covers two events that need different outcomes: a press, which is somebody's decision, and a report from the phone, which may not be.

P1949's bug needed only half of what `hang-up` does. The buttons were dead because the direct flow still held the call (`directRef`), so `ring` returned without a word. Letting go of the call fixes that. Sending the hang-up does not.

## Redesign

**One rule: an end that comes from the phone or a headset takes only this person out of a one-to-one. It ends the call for both only when nobody else is in it.** This is the rule P1793 wrote for Leave, which `leaveDirect('decline')` still follows.

| Event | Today (P1949) | After this spec |
|---|---|---|
| Android or a headset ends a one-to-one, the other person in the call | ends for both | **only this person leaves; no `hang_up` is sent** |
| The same while this phone is reconnecting, the other person last seen in the call | ends for both | only this person leaves |
| The same, nobody else in the call | ends for both | ends for both, one `hang_up` |
| Call or Video call in the same chat afterwards | rings a new call | **the call is still running, so it puts the person back into it.** If it has ended meanwhile, it rings a new one |
| The red button, a switch to another call | end for both | unchanged |
| Group, event and meeting calls | only this person leaves; the server is told when breakout rooms are open (P1908) | unchanged |
| A phone call answered meanwhile | holds the call | unchanged |

**After, one-to-one:**
```
 A's phone: Android ends the call        B
 A leaves, nothing is sent         →     stays in the call, reads that A left
 A presses Call                    →     A is back in the same call
 A does not come back              →     the server ends it after 5 minutes alone
```

What A sees does not change: the call screen closes and the chat is there, with no Rejoin screen, as with P1949 today.

**How:** a fourth named reason, `system`, for `leaveDirect`. It follows the `decline` rule. A name of its own, rather than reusing `decline`, because the hang-up it sends when nobody else is there must be told apart from a declined recording notice in the call record P1956 asks for.

"Call puts the person back" needs no new code: `chat_call_ring` answers `answered` for a chat whose call is running (`20261222073413_p1892_meeting_hours.sql`), and `ring` then joins that call (`use-direct-call-flow.ts`, `connectTo`). A failure of that join only leaves.

**Accepted cost (founder):** a real press on a headset's hang-up button also only leaves. The other person then reads that A left, and the server ends the call after 5 minutes alone (checked once a minute).

## Predecessor Sections Superseded

| Section | P1949 said | Status | Replaced by |
|---|---|---|---|
| Expected Behavior | "A hang-up from a headset or from Android ends the one-to-one call for both people, like the red button (P1920)" | Superseded | Redesign, the one rule |
| Expected Behavior | "and Call works again at once. In a group, event or meeting call it still only leaves." | Still valid | Requirements 2 and 3 |
| Fix Approach | "Give the store-app hook the provider's own `leave` … It already ends a one-to-one for both" | Superseded in part: the same `leave`, told that the phone ended the call | Redesign, How |
| AC 1 | "After a system hang-up in an answered one-to-one, one hang-up is sent to the server and the call ends for both." | Superseded | AC 1, 3 |
| AC 2 | "Call and Video call in the same chat ring again right after." | Still valid as "work again"; while the call runs they rejoin it instead of ringing | AC 2 |
| AC 5, `[post-deploy]` | "hang up from the headset, the other side's call ends" | Superseded | AC 6 |
| decisions.md 2026-12-28 [product] (P1949) | "It runs the red button's leave. A one-on-one ends for both" | Reversed by the founder on 2026-12-29 | a new entry, written by /kdd |

## Requirements

1. An answered one-to-one with the other person in it: a system end sends no `hang_up`, and the other person stays connected.
2. The direct flow lets go of the call at once, also with the page hidden, so Call and Video call in that chat work (P1949's root cause stays fixed).
3. Group, event and meeting calls: unchanged, the P1908 notice included.
4. With nobody else in the call, one `hang_up` is sent, also from a hidden page.
5. A second system event for the same call does nothing more.
6. `docs/technical/metered-services.md` rule 3, sixth exception, says what is now true: a system end sends a `hang_up` only when nobody else is in the call.

## Invariants

Carried forward from P1949 in full:

- Every way this tab ends its one-to-one call by a person's act goes through `leaveDirect` with a named reason, never through the engine's `leave` alone.
- A lost connection and a page close still only leave (P1920 D2).

Added:

- A call end that Android or a headset reports never ends a one-to-one for another person who is in it.

## What Stays the Same

- The red button, the floating window's End call, a switch to another call, sign-out, page close, a declined recording notice.
- The server: no migration, no edge function, the 5-minute alone rule.
- The Android app: no new version is needed. The app loads the live website, so older app versions get the change with the page.
- What the person who left sees.

## Surfaces in Scope

**In scope:**
- `src/app/contexts/use-direct-leave.ts`: the reason `system`
- `src/app/contexts/use-after-leave.ts`: `leave` passes it on
- `src/app/contexts/use-store-app-call.ts`: the system event names it
- `src/tests/p1949-headset-hang-up.test.tsx`: reworked to the new rule
- `docs/technical/metered-services.md`: rule 3, sixth exception

**Out of scope:**
- Why Android ended the call on 2026-12-29 (P1956), and the record of who ended a call by which path (its own spec)
- A dropped call coming back by itself (P1958), and the call screen (P1957)
- Rejoin after a system end, on its own screen
- Ignoring a hang-up that arrives right after a headset connects

## Risks

| Risk | Label | Note |
|---|---|---|
| A person presses the headset button to end the call, and the other person waits up to about 6 minutes for the end | ACCEPT | Founder, 2026-12-29. The other person sees that they left and can press End call |
| The change hides P1956's cause: calls no longer end for both, so nobody reports it | MITIGATE | The path record filed next to this spec names `system` ends; P1956 stays open until its cause is read from it |
| P1958 changes the same `leave` in its own worktree | MITIGATE | Keep the change in that function to one argument; whoever ships second resolves it |

## Acceptance Criteria

- [ ] In an answered one-to-one, a call end from Android or a headset takes only that person out; the other person stays in the call and no hang-up is sent
- [ ] Right after it, Call and Video call in the same chat both work: they put the person back into the running call, or ring if it has ended
- [ ] With nobody else in the call, the same event ends it, with exactly one hang-up, also with the screen locked
- [ ] The red button and a switch to another call still end a one-to-one for both; a group call is still only left, and a phone call still only holds (regression)
- [ ] All existing call tests pass; the only assertions changed are P1949's "ends for both"
- [ ] Proven in the tests by replaying the phone's own event through the real call provider. `[post-deploy]` On the S22 with a Bluetooth headset: hang up from the headset, the other side stays in the call, and Call puts the S22 back into it

## Next Steps

- Scope is clear and the change is targeted: the spec review, then `/dev`.
