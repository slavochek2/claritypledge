---
status: week
type: change-request
drafted_by: opus
exec_model: opus
exec_effort: high
rank: 1000108
workstream: calls
changes: p1920
chain_root: p1793
tags:
  - redesign
  - p1920
  - calls
  - direct-call
created_date: '2026-12-29'
disclosure: public
delivery_stage: change-request
pipeline_ran: [change-request]
driver: anomaly
---

# P1958: A dropped one-to-one call comes back by itself

> **Redesign of:** [P1920: The red button ends a one-to-one call for both people](done/2026-06-10/p1920_red_button_ends_a_one_to_one_call_for_both.md), one row only: "A connection lost by itself", which it kept unchanged from [P1793](done/2026-06-10/p1793_red_button_leaves_every_call.md) (Solution 6).
> **What was wrong:** after about 30 seconds without a network the call engine gives up, and the app treats that like a person who left: it shows "The call connection was lost." and waits for a press on **Rejoin**. The server is still holding the person's place, and the other person is reading "Waiting for them to reconnect…", but nothing on the dropped side is trying to reconnect.

## Operating Mode

> This spec is an **incremental correction** to P1920 and P1793, not a greenfield design.
> The predecessor specs are **read-only shipped history**: do not recommend edits to them.
> Your job at every pipeline stage is to **implement the delta** described below.
> Settled decisions are not up for re-examination. P1920's main decision (the red button ends a one-to-one for both) stays in force.

## Problem Statement

The founder, after a real test call on 2026-12-29 (Android app; the hotspot Wi-Fi dropped):

> "I thought when the connection is back they should join back, but now it seems they need to press."

People expect a call to come back by itself, as WhatsApp's does. On a phone the person may be holding it to their ear or have it locked in a pocket. They do not see a button, so the call is lost although both people are still there.

P1793's own problem statement stays valid: a dropped connection must not cost the call.

## Jobs To Be Done

- **Preserved from P1793 and P1920:** when my connection drops, the call is still there when I am back. When the other person's drops, I am told and can wait.
- **Corrected:** when my network is back, I am back in the call without doing anything. P1793 made that my job.
- **New:** none.

## Current State

1. The network drops. The engine retries at most 5 times or for 30 seconds (`RECONNECT_MAX_ATTEMPTS`, `RECONNECT_MAX_TOTAL_MS`, `src/lib/calls/call-config.ts:62`). The screen reads "Reconnecting…".
2. The engine gives up: the call fails with `connection_lost`. `use-direct-leave.ts` lets go of the call without a hang-up, and `useLostDirect` (`use-after-leave.ts`) opens the leave screen. If the call was minimised, the call bar shows the message instead.
3. Nothing more happens until the person presses **Rejoin**. When the chat's live channel comes back, the screen only re-reads whether the call is still on.
4. The other person stays in the call and reads "{name}'s connection dropped. Waiting for them to reconnect…".
5. The server ends the call when one person has been alone for 5 minutes. The check runs once a minute, so 5 to 6 in practice. If **both** people are gone it ends after **2 minutes** (`chat_call_sweep_call`, latest definition in `20261226162135_p1908_breakout_actions.sql`).

**Before (dropped side, about 30 seconds after the drop, for good):**
```
+--------------------------------+
|             Maria              |
|  The call connection was lost. |
|                                |
|   [ Rejoin ]  [ Back to chat ] |
+--------------------------------+
```

## Root Cause

P1793 modelled a lost connection as a kind of Leave ("A lost connection is a Leave, not a hang-up", Solution 6). The half that matters to the server is right: no hang-up. The other half gave the dropped person P1777's leave screen, which by design "stays until the person acts" (`use-after-leave.ts`, file header). A person who left has chosen to go, so waiting for them is right. A person who dropped has chosen nothing.

No rule forbids the automatic return. `isFinalEnd` (`call-config.ts:170`, P1711 D8) already names a lost connection as the one end that is **not** final on the device.

## Redesign

**One rule: a one-to-one call that dropped by itself keeps trying to come back until it is back, the person stops it, or the server says the call is over.**

| Moment | Today | After this spec |
|---|---|---|
| First ~30 s without a network | "Reconnecting…", the engine retries | unchanged |
| The engine gave up, network still away | "The call connection was lost." + Rejoin | **"Reconnecting…"** + Back to chat |
| The network is back, call still on | waits for a press | **rejoins by itself**, still reading "Reconnecting…", muted or not as before the drop |
| The network is back, call over | "This call has ended." once the chat is re-read | unchanged; the microphone is never opened |
| The automatic tries ran out, or 7 minutes passed with no network | n/a | today's screen: "The call connection was lost." + **Rejoin** |
| Call minimised | the bar: message, Rejoin, OK | the bar: "Reconnecting…"; the rejoin does not open the call screen |
| The person who stays | "{name}'s connection dropped. Waiting for them to reconnect…" | unchanged, and now true |

**After (dropped side, from the moment the engine gives up):**
```
 waiting or rejoining              could not get back
+-----------------------------+   +--------------------------------+
|            Maria            |   |             Maria              |
|        Reconnecting…        |   |  The call connection was lost. |
|                             |   |                                |
|       [ Back to chat ]      |   |   [ Rejoin ]  [ Back to chat ] |
+-----------------------------+   +--------------------------------+
```

### When it tries

- **Once straight after the loss**, if the browser reports a network. The network may have come back between the engine's last try and its giving up; no "back online" change would follow.
- **On every return of the connection:** `reconnectTick` from `useConnectivity()` (`offline-status-context.tsx`). `navigator.onLine` alone is not enough. A phone on a hotspot whose own link died still reports online, which is close to the founder's case. `reconnectTick` also counts Supabase requests that fail and then succeed.
- **After a failed try**, again with growing waits and jitter.
- **At most 6 tries per drop.** The server allows 12 passes per person in 5 minutes, rejoins included (`_chat_call_rate_limits()`), and the manual Rejoin needs some left. Each pass also holds off the alone rule for 2 minutes, so unbounded tries would keep the other person's call open for ever.

### What one try does

It is P1793's Rejoin, without the press: check the call is still on **by id**, then `rejoinDirect`. Two differences:

1. **A failed check is not a yes.** The manual Rejoin joins when the read fails. An automatic try waits for the next one, so nothing opens a microphone without knowing the call is on.
2. **A failed join returns to waiting**, where today it lands on an end message. Only a final answer stops the tries: the call is over, removed, taken over by another device, signed out, or the microphone refused. Those show today's messages.

### What stops it

Back to chat; starting, answering or ringing any other call; the same person joining from another tab or device; sign-out or another account; closing the page. Stopping only leaves: **no hang-up is ever sent by the wait, by a try or by its failure.**

### In the Android app

Today the app's ongoing-call service stops when the call fails (`use-store-app-call.ts`, `connected`). `OngoingCallService.java` notes that Android refuses a microphone service started from the background, so a locked phone could not get its sound back. The service must therefore stay up while the app is waiting to come back, and stop when the wait stops. A headset or Android hang-up during the wait stops the wait and sends nothing.

### Founder decisions

- [ ] **D1, the rule itself.** [FOUNDER DECISION: confirm the Redesign table. Recommended as written.]
- [ ] **D2, a locked phone or hidden tab.** [FOUNDER DECISION: may the automatic rejoin run while the page is hidden? Recommended: **yes**, for a call this page was in when it dropped. Without it a locked phone stays out until someone unlocks it, which is the common phone case. It needs a ninth exception to rule 3 in `docs/technical/metered-services.md`, because today a Rejoin waits until the tab is shown.]
- [ ] **D3, the camera.** [FOUNDER DECISION: after an automatic return, does a camera that was on come back on by itself? Recommended: **yes, once the page is shown**, as the manual Rejoin does. The alternative is camera off until pressed: up to 5 minutes may have passed and nobody pressed anything.]
- [ ] **D4, a recorded call.** [FOUNDER DECISION: a rejoin into a call being recorded asks "Join / Leave" first (P1799), so there the return stops at that question. Recommended: **keep the question**. The alternative is to skip it for someone who already accepted that same recording before the drop.]
- [ ] **D5, the words.** [FOUNDER DECISION: "Reconnecting…" is the word the call already uses for the first 30 seconds. Keep it for the whole wait?]

### Alternatives rejected

- **Let the engine retry for 5 minutes** (raise the two limits). One mechanism fewer, but the engine reconnects with the pass it holds, which lives 300 seconds (`PASS_TTL_SECONDS`, `call-pass/token.ts:8`); an expired one is a final failure inside the engine (`RTCEngine.ts`, `NotAllowed`). It also skips the check that the call is still on, which P1793's invariant requires, and keeps the microphone open while there is no call.
- **A longer server wait.** Not needed for this, and P1956 is working near those paths.

## Predecessor Sections Superseded

| Section | It said | Status | Replaced by |
|---|---|---|---|
| P1920 Redesign, "A connection lost by itself" | "a Leave: \"The call connection was lost.\" with Rejoin; no hang-up is sent and the server's sweep rules decide the end" … "**unchanged**" | Partly superseded: the screen. Still valid: no hang-up, the server decides the end | Redesign table |
| P1920 Non-Goals | "Do NOT change what a lost connection does." | Superseded | this spec |
| P1793 Solution 6 | "that person's screen shows \"The call connection was lost.\" with **Rejoin**" | Superseded until the tries run out | Redesign table |
| P1793 Solution 6 | "With the screen minimised, the call bar shows the same message with **Rejoin** beside OK" | Superseded until the tries run out | Redesign table |
| P1793 AC 11 | "A person whose connection drops is shown \"The call connection was lost.\" with Rejoin once the engine gives up" | Superseded | AC 1, 2, 5 |
| P1793 AC 12 | "Rejoin brings you back" after about 2 minutes offline | Superseded: no press | AC 1 |

## Requirements

1. In an answered one-to-one call, `connection_lost` starts a wait that rejoins the same call by id, as the Redesign says.
2. Tries are bounded at 6 per drop, with backoff and jitter, and none is made while the browser reports no network. A new drop after a successful return starts a new count.
3. While waiting, the page holds no media connection, microphone or camera. The microphone opens only after the read says the call is on.
4. A try goes through `rejoinDirect`, which marks the join as a rejoin. A join without that mark that fails **ends the call for both** (`use-direct-call-flow.ts`, `hangUpOwed`).
5. "Reconnecting…" stays on screen through a try; it does not flick to "Connecting…" or to an end message between tries. The call's timer continues after the return.
6. The 7-minute fallback changes only what this screen shows. It never says the call ended: the server stays the only clock (decisions.md 2026-12-10 [technical], P1793).
7. The Android service stays up during the wait, through page code only if possible.
8. No server change and no migration.

## Invariants

Carried forward from P1793 and P1920 in full:

- From P1777 (D3): Rejoin first checks that the call is still on, so it never starts a new call. A one-on-one keeps that; the server backs it (a one-on-one pass needs an answered running call, CC012, and the client asks for the call it left by id).
- From P1711 D23 (amended 2026-11-26): when a one-on-one really ends, the person still in it is told "The call has ended." with the end tone, and a transcript started in it stops. Only who ends it changes, not how the end is shown.
- The leave screen holds no connection, microphone or camera (P1777 D3).
- `chat_call_sweep_call` is not touched by this spec (no migration); whoever replaces it next starts from its latest definition on main.
- A connection that drops by itself never sends a hang-up from the client: the call goes on for the other person until the server's existing rules end it (the 5-minute alone rule with its pass grace, or the call's own expiry).

Added:

- Only `connection_lost` starts an automatic return. A person who left, was removed, or was taken over by their other device is never brought back by itself (two devices would otherwise keep taking the call from each other).

## What Stays the Same

- Every hang-up path, including the red button, the headset and Android hang-up (P1949) and page close. P1956 is working there.
- The server: the 5-minute and 2-minute rules, the pass limits, the sweep.
- What the person who stays sees.
- Group chat calls, meetings and events: a lost connection there behaves as today.
- The engine's own first 30 seconds.
- A page that was reloaded or closed does not return by itself.

## Surfaces in Scope

**In scope:**
- `src/app/contexts/use-after-leave.ts` (the wait and its tries; likely its own hook), and `call-context.ts` for the state it shows
- `src/app/contexts/use-direct-leave.ts` (`rejoinDirect`) and `use-direct-call-flow.ts` (`connectTo`, its `waits` argument, only for D2)
- `src/lib/calls/call-config.ts` (the bounds; `joinsWhileHidden`, only for D2)
- `src/app/contexts/use-store-app-call.ts` (the service stays up)
- `src/app/components/calls/call-screen-model.ts`, `AfterLeaveActions.tsx`, `CallBar.tsx`
- Tests: `src/tests/p1793-after-leave-direct.test.tsx`, `p1793-direct-leave.test.tsx`, `p1711-call-ui.test.tsx`; `e2e/p1711-chat-calls.spec.ts` ("A goes offline while minimised"), rewritten to expect no press
- `docs/support-guide.md` (one sentence); `docs/technical/metered-services.md` (only if D2 is yes)

**Out of scope:** hang-up send sites, `supabase/`, Android Java unless Requirement 7 proves impossible in page code, group and meeting calls.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| P1956 (a one-to-one ends after about 7 minutes) is unexplained, and its H2 suspects a hang-up owed from an earlier **drop and rejoin**. This spec makes rejoins more common. | MITIGATE | Build after P1956's record of who sent a hang-up is live, or an early end after a return cannot be explained. Both also touch `use-after-leave.ts` and `use-store-app-call.ts`; whoever ships second rebases. |
| Both people drop at once (the same hotspot): the server ends the call after 2 minutes, not 5. | ACCEPT | They read "This call has ended." when back. Changing it is a server change. |
| Chrome on a locked phone may freeze the page, so nothing runs until it is shown. | ACCEPT | It tries as soon as the page runs again. The app keeps its service. |
| The network flaps, and the tries run out. | ACCEPT | Rejoin is there. |
| The person walked away and the microphone opens when the network returns. | ACCEPT | Within the server's 5 to 6 minutes, in a call they never left, muted if they were muted. |
| A phone reports "online" but nothing answers. | MITIGATE | The try's first step is a read; if it fails, no pass and no microphone. |

**Non-Goals:** no change to group calls, no change to how long the server waits, no new sound, no countdown.

## Cost Budget

Per [metered-services.md](../docs/technical/metered-services.md). One try: 1 running-call read, up to 2 recording and transcription reads, and 1 `call-pass` request (at most 3 when it answers with a network error or 5xx).

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | typical drop: 1 try x (1 + 2 + 1) = 4, as a pressed Rejoin today. Worst: 6 tries x (1 + 2 + 3) = 36 | at 2 drops an hour: 8 typical, 72 worst | the existing offline case, 1 drop: about 4 |
| Egress | 36 small JSON answers x ~2 KB (estimate) = ~72 KB worst | ~144 KB worst | ~8 KB |
| Log lines | failed tries only: 6 x 3 = 18 worst; requests that never reach the server log nothing there | 36 worst | 0 expected |
| Call engine minutes | none while waiting; the returned minutes are the call's own | as today | about 1 minute |

A unit test asserts the volume: one drop with every try failing makes at most 6 passes' worth of joins and then none.

## Acceptance Criteria

- [ ] 1. **Two real Android phones, one in the store app and one in Chrome:** the app phone's Wi-Fi is off for 60 seconds (no mobile data), then on. It returns to the same call with nobody pressing anything, and both hear each other. The time from Wi-Fi on to sound is recorded here.
- [ ] 2. The same with the Chrome phone dropped.
- [ ] 3. The same with the app phone **locked** during the drop (if D2 is yes).
- [ ] 4. A hotspot whose own link dies while the phone stays connected to it, for 60 seconds: the phone returns by itself.
- [ ] 5. From the engine giving up until the return, the dropped side reads "Reconnecting…" with no Rejoin, on the call screen and in the call bar. Rejoin appears when the tries run out, and works.
- [ ] 6. Muted before the drop: muted after the return.
- [ ] 7. The call ended while the person was away: they read "This call has ended." and the microphone never opens.
- [ ] 8. Pressing Back to chat during the wait: no return, and no hang-up is sent.
- [ ] 9. No `hang_up` request leaves the dropped side in cases 1 to 8 (asserted in the browser test).
- [ ] 10. The same person joins from another device during the wait: this one stops trying.
- [ ] 11. A group call that loses its connection behaves as before.
- [ ] 12. The request-volume test (Cost Budget) passes, and fails with the bound removed.
- [ ] 13. All other P1793 and P1920 tests still pass; each changed one names this spec.

## Next Steps

1. Founder answers D1 to D5.
2. Spec review, then `/dev p1958`, after P1956's hang-up record is live.
3. AC 1 to 4 need two phones on the desk. Emulation does not count.
