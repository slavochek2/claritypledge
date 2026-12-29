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
spec_review_hash: b9e4210ff09f7f29e4467c2ae1f35ebb4bb0c5bd43d1c66c6346ebd9910fec5e
spec_review_vendors: [gemini, openrouter]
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

1. The network drops. The engine retries at most 5 times or for 30 seconds (`RECONNECT_MAX_ATTEMPTS`, `RECONNECT_MAX_TOTAL_MS`, `src/lib/calls/call-config.ts:62`). The screen reads "Reconnecting…", or "Connecting…" once the engine has unwound the other person (`call-screen-model.ts`, `inCallModel`).
2. The engine gives up: the call fails with `connection_lost`. `use-direct-leave.ts` lets go of the call without a hang-up, and `useLostDirect` (`use-after-leave.ts`) opens the leave screen. If the call was minimised, the call bar shows the message instead.
3. Nothing more happens until the person presses **Rejoin**. When the chat's live channel comes back, the screen only re-reads whether the call is still on.
4. The other person stays in the call and reads "{name}'s connection dropped. Waiting for them to reconnect…".
5. The server ends the call when one person has been alone for 5 minutes. The check runs once a minute, so 5 to 6 in practice. If **both** people are gone it ends once it has been seen empty for **2 minutes** and no pass was given out in the last 2 (`chat_call_sweep_call`, latest definition in `20261226162135_p1908_breakout_actions.sql`).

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

**One rule: a one-to-one call that dropped by itself tries to come back for up to 7 minutes. It stops earlier when it is back, when the person stops it, or when the server says the call is over. After that, Rejoin is there as today.**

This is a new state, called **coming back** here. It is not P1777's leave screen with a timer: that state is cleared by minimising and by its own join (`use-after-leave.ts`), which is right for someone who left and wrong here.

| Moment | Today | After this spec |
|---|---|---|
| First ~30 s without a network | "Reconnecting…", or "Connecting…" when the engine has unwound the other person | always "Reconnecting…"; the engine's retries are unchanged |
| The engine gave up | "The call connection was lost." + Rejoin | **"Reconnecting…"** + Back to chat |
| The network is back, call still on | waits for a press | **rejoins by itself**, still reading "Reconnecting…", muted or not as the person had it |
| The network is back, call over | "This call has ended." on the screen; the minimised bar keeps "The call connection was lost." | "This call has ended." in both |
| 7 minutes since the engine gave up, or 6 failed joins | n/a | today's screen: "The call connection was lost." + **Rejoin** |
| Call minimised | the bar: message, Rejoin, OK | the bar: the way back and "Reconnecting…", with no Mute and no red button; the return does not open the call screen. Minimising or changing page does not stop it |
| Back in the call, but the other person is not there (both dropped) | "Connecting…" with no end | "{name}'s connection dropped. Waiting for them to reconnect…" |
| The person who stays | "{name}'s connection dropped. Waiting for them to reconnect…" | unchanged, and now true |

**After (dropped side, from the moment the engine gives up):**
```
 coming back                       could not get back
+-----------------------------+   +--------------------------------+
|            Maria            |   |             Maria              |
|        Reconnecting…        |   |  The call connection was lost. |
|                             |   |                                |
|       [ Back to chat ]      |   |   [ Rejoin ]  [ Back to chat ] |
+-----------------------------+   +--------------------------------+
```

### Two steps: ask, then join

A phone on a hotspot whose own internet died still reports "online". If every failure counted against one small limit, the tries would be gone before the hotspot recovered. So asking is cheap and frequent, and joining is limited.

**1. Ask.** One read: is this call still on, is my place still mine, and is the call being recorded or transcribed? It gives up after 8 seconds.

- When: at once when the engine gives up; at once on the browser's `online` event, on `reconnectTick`, and when the page is shown; otherwise 5, 10 and 20 seconds after the last answer or failure, then every 20 seconds, with jitter. One ask at a time: a trigger during an ask or a join is dropped.
- None while the browser reports no network. **At most 24 per drop**, every kind of trigger counted; after the 24th, coming back is over.
- It has its own schedule because `offline-status-context.tsx` checks only while the page is visible, so a locked phone on a dead hotspot would get no signal.
- **No answer means "not yet", never "yes".** (The manual Rejoin joins after a failed read; this does not.)

**2. Join,** straight after the answer "still on, still yours" (and, for a recorded call, after the person pressed Join: D4). It goes through the direct flow as a rejoin of that call by id. One pass request per join (`attempts: 1`, as P1908's room moves do), **at most 6 joins per drop**. The server allows 12 passes per person in 5 minutes, and each pass can also hold off the end of the call for 2 minutes.

What a failed join means:

| Answer | Then |
|---|---|
| no network, `unavailable`, `failed`, `connection_lost`, `sweep_down` | coming back goes on |
| `call_over`, `ended`, `not_answered`, or a different call | "This call has ended." |
| `taken_over`, `removed`, `signed_out`, `refused`, `not_open`, `answered_elsewhere` | stops, with today's message |
| `mic_refused`, `too_many`, any other refusal | stops, with "The call connection was lost." + Rejoin |

**The 7 minutes** are measured by the clock from the moment the engine gave up. A join already under way finishes first. A page that was frozen asks once more when it wakes, if any of the 24 are left, before it falls back. Any answer that arrives after a stop is ignored.

Only a call this page was **in** starts coming back. A Rejoin the person pressed that fails before it is in the call shows today's screen again; it does not start a new round.

### Another device took the call

A page with no connection cannot see that the same person joined from another device, and the server would let it take the call back (`CC013` applies only to someone with no earlier pass). So the ask is **one new read-only database function**: whether the call is running, and whether the caller's newest pass for it (`chat_call_passes`) belongs to **another login session**. If it does, coming back stops with today's "taken over" message. Clients cannot read that table today; the function answers about the caller's own passes only. A pass or a caller without a known login session counts as mine, so a missing value never stops a return. The recording part of the answer comes from the two read functions the app already uses (`get_call_recording_live`, `get_chat_live_transcription`), with their access rules.

### Stopping it

Back to chat; starting, ringing out to, or accepting another call; sign-out or another account; a headset or Android hang-up; closing the page. An **incoming** ring does not stop it: no join starts while the ring is on screen, and declining lets it go on.

**Stopping never sends a hang-up, also in the middle of a join.** Two existing paths would send one, so neither may be reused as it is:

- `rejoinDirect` marks the join as the person's own, and `leaveDirect('hang-up')` then ends the call for both. That rule stays for a Rejoin the person **pressed** (P1920). An automatic join is not marked as the person's own, and stopping it takes the path that only drops the join. It keeps the existing `rejoined` mark: that is what makes sign-out, an account switch and a page close leave the call alone (`directToEnd` in `use-call-unload.ts`).
- `connectTo` hangs up whatever other call holds the direct slot. An automatic join first checks that nothing does, and accepting or placing another call stops the automatic join before `connectTo` runs for the new one.

Stopping also closes an open recording question and cancels the join itself: today, closing the leave screen during a join does not, and the person would be put back into the call.

### In the Android app

- **The call service stays up from the drop to the end of coming back.** Today it is told "ended" as soon as the engine starts letting go (`leaving`, before `failed`), and Android refuses to start it again from a locked phone (`OngoingCallService.java`). "Ended" must wait until the page knows whether this was a lost connection, without a single render in between where neither state holds, and the chat's id must be kept too, because it is cleared with the call.
- **A phone call during coming back:** Android puts the Clarity call on hold. No join starts while held, and a join already under way is dropped (without a hang-up), so the microphone never opens into a phone call. The page only hears of a hold during a call today, so it must also listen while coming back. It goes on after, within the 7 minutes; after a longer phone call, Rejoin is there. The mute carried over is the person's own, not the one the hold made.
- **A headset or Android hang-up** stops coming back and sends nothing.

### Founder decisions

The founder accepted all five recommendations on 2026-12-29.

- **D1, the rule itself:** try by itself, "Reconnecting…" meanwhile, Rejoin as the fallback, never a hang-up.
- **D2, a locked phone or hidden tab:** coming back also runs while the page is hidden, for a call this page was in when it dropped. This is a ninth exception to rule 3 in `docs/technical/metered-services.md`, written there with its bound (at most 24 asks and 6 joins in 7 minutes) in the same change. A Rejoin the person presses keeps waiting for the tab.
- **D3, the camera:** a camera that was on comes back on by itself, once the page is shown. Rejected: off until pressed. The wish is kept until then, also through a second drop, belongs to this call only, ends when the person presses the camera button, and counts a camera the app itself switched off because the phone was locked (`use-camera-off-while-away.ts`) as on.
- **D4, a recorded call:** the return still asks "Join / Leave" first (P1799). It is shown at once when the page is visible, also over a minimised call, and otherwise as soon as the page is shown. Asking goes on while it is open, and no join starts. Join asks once more, then joins; Leave stops coming back. The question closes with coming back, however that ends. Whether the call is recorded comes with each ask, so there is no separate recording check to fail: no answer means no join. (A pressed join goes ahead when its recording check fails, and stays so.)
- **D5, the words:** "Reconnecting…" for the whole wait, the first 30 seconds included.

### Alternatives rejected

- **Let the engine retry for 5 minutes** (raise the two limits). One mechanism fewer, but it skips the check that the call is still on and still this device's, which the invariants require. It also depends on the pass the engine holds: ours lives 300 seconds (`PASS_TTL_SECONDS`), and a refused one is a final failure inside the engine. The media server can renew it during a call; how often was not checked.
- **`reconnectTick` as the only signal.** It does not run on a hidden page, and after a flapping network it waits up to 60 seconds.
- **A longer server wait.** Not needed for this.

## Predecessor Sections Superseded

| Section | It said | Status | Replaced by |
|---|---|---|---|
| P1920 Redesign, "A connection lost by itself" | "a Leave: \"The call connection was lost.\" with Rejoin; no hang-up is sent and the server's sweep rules decide the end" … "**unchanged**" | Partly superseded: the screen. Still valid: no hang-up, the server decides the end | Redesign table |
| P1920 Non-Goals | "Do NOT change what a lost connection does." | Superseded | this spec |
| P1793 Solution 6 | "that person's screen shows \"The call connection was lost.\" with **Rejoin**" | Superseded until coming back gives up | Redesign table |
| P1793 Solution 6 | "With the screen minimised, the call bar shows the same message with **Rejoin** beside OK" | Superseded until coming back gives up | Redesign table |
| P1793 AC 11 | "A person whose connection drops is shown \"The call connection was lost.\" with Rejoin once the engine gives up" | Superseded | AC 1, 2, 7, 8 |
| P1793 AC 12 | "Rejoin brings you back" after about 2 minutes offline | Superseded: no press | AC 1 |

## Requirements

1. In an answered one-to-one call, `connection_lost` starts coming back, as the Redesign says. Its state survives minimising, page changes and its own joins.
2. Asks and joins keep the schedule, the time limits and the bounds above. A new drop after a successful return starts a new count.
3. While coming back, the page holds no media connection, microphone or camera. The microphone opens only for a join, after the answer "still on, still yours".
4. No stop, failure or late answer of an automatic join sends a hang-up. A Rejoin the person pressed keeps P1920's rule.
5. "Reconnecting…" stays on the screen and in the bar until the person is in the call. It takes precedence over the call's own state, so a failed automatic join shows no error of its own. No "Connecting…", end message or opened call screen in between, except the recording question (D4). Back in the call, the timer counts from the original start.
6. Back in the call with nobody there, the waiting line shows although this join saw nobody leave (a new join clears `remoteGone`, `call-join.ts`). Only for a call that had both people in it; the first connection of a new call still reads "Connecting…".
7. The 7-minute fallback never says the call ended: the server stays the only clock for that (decisions.md 2026-12-10 [technical], P1793).
8. The Android service runs without a gap from the drop to the return, through page code only.
9. One new read-only database function. The sweep, the pass function, `chat_call_respond` and the edge functions are not changed.

## Invariants

Carried forward from P1793 and P1920 in full:

- From P1777 (D3): Rejoin first checks that the call is still on, so it never starts a new call. A one-on-one keeps that; the server backs it (a one-on-one pass needs an answered running call, CC012, and the client asks for the call it left by id).
- From P1711 D23 (amended 2026-11-26): when a one-on-one really ends, the person still in it is told "The call has ended." with the end tone, and a transcript started in it stops. Only who ends it changes, not how the end is shown.
- The leave screen holds no connection, microphone or camera (P1777 D3).
- `chat_call_sweep_call` is not touched by this spec; whoever replaces it next starts from its latest definition on main.
- A connection that drops by itself never sends a hang-up from the client: the call goes on for the other person until the server's existing rules end it (the 5-minute alone rule with its pass grace, or the call's own expiry).

Added:

- Only `connection_lost` starts coming back. A person who left, was removed, or was taken over by their other device is never brought back by itself.

## What Stays the Same

- Every hang-up path **in a call**: the red button, the headset and Android hang-up (P1949), page close; and P1920's rule for a Rejoin the person pressed (red button and headset end the call for both, page close sends nothing). P1956 is working there.
- The server's 5-minute and 2-minute rules, the pass limits, the sweep.
- Group chat calls, meetings and events: a lost connection there behaves as today.
- The engine's own first 30 seconds, except the word on screen.
- A page that was reloaded or closed does not return by itself.

## Surfaces in Scope

**In scope:**
- a new hook in `src/app/contexts/` for coming back, wired in `use-after-leave.ts`, `call-provider.tsx` and `call-context.ts`
- `src/app/contexts/use-direct-leave.ts` and `use-direct-call-flow.ts` (the automatic join's own mark, cancelling it; "wait for the tab" separated from "is a rejoin")
- `src/app/contexts/use-direct-connect.ts`, `use-recording-join-notice.ts` and `call-provider.tsx` `start` (join without opening the screen or clearing the shown state; D4)
- `src/app/contexts/use-store-app-call.ts` (service, hold, hang-up while coming back)
- `src/lib/calls/call-config.ts`, `call-pass.ts`, `use-call.ts` (bounds, a hidden automatic join)
- `src/app/data/chat-calls.ts` and one migration (the read), `docs/technical/database.md`
- `src/app/components/calls/call-screen-model.ts`, `AfterLeaveActions.tsx`, `CallBar.tsx`, `use-camera-off-while-away.ts`
- Tests: `src/tests/p1793-after-leave-direct.test.tsx`, `p1793-direct-leave.test.tsx`, `p1711-call-ui.test.tsx`; `e2e/p1711-chat-calls.spec.ts` ("A goes offline while minimised"), rewritten to expect no press
- `docs/support-guide.md` (one sentence); `docs/technical/metered-services.md` (rule 3, ninth exception)

**Out of scope:** the hang-up send sites, Android Java, group and meeting calls.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| P1956 (a one-to-one ends by itself after about 7 minutes) is unexplained. Its leading hypothesis is Android ending the call on one phone, which P1949 turns into a hang-up for both. A returned call goes back under that same rule. | MITIGATE | Build after P1956's record of who sent a hang-up is live. Both touch `use-after-leave.ts` and `use-store-app-call.ts`; whoever ships second rebases. |
| Both people drop at once (one shared hotspot): the server ends the call once it has seen it empty for 2 minutes with no pass given out in the last 2. | ACCEPT | Later than that, they read "This call has ended." |
| Both dropped, one is back alone and closes the page: today's page-close rule then ends the call for both, while the other phone is still trying. | DEFER | It is a hang-up path. File it to the task inbox at build. |
| The call ends in the seconds between the ask and the connection: the microphone opens for a moment, then is released. | ACCEPT | As for every join today. |
| The same person has the call in two tabs of one browser: both share a login session, so a dropped tab can take the call back from the other. | ACCEPT | Rare; the other tab then stops for good, so they do not fight over it. |
| Another login of the same person joins in the moment between the ask and the pass: it is then thrown out, as with a pressed Rejoin today. | ACCEPT | The two follow each other directly. Closing it needs a change to the pass function. |
| Chrome on a locked phone may slow or freeze the page. | ACCEPT | It asks again when the page runs. The app keeps its service. |
| The person walked away and the microphone opens when the network returns. | ACCEPT | Within the server's wait, in a call they never left, muted if they were muted. |
| A voice note being recorded stops when the call comes back. | ACCEPT | Only once the ask says yes, as for any call that starts. |

**Non-Goals:** no change to group calls, no change to how long the server waits, no new sound, no countdown.

## Cost Budget

Per [metered-services.md](../docs/technical/metered-services.md). Reads each drop already makes today (the chat's call on the loss and on each resync) are not counted.

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | typical drop: about 3 asks + 1 pass = 4. Worst: 24 asks + 6 passes = 30 | at 2 drops an hour: 8 typical, 60 worst | 2 browser drops: about 8 |
| Egress | 30 small answers x ~2 KB (estimate) = ~60 KB worst | ~120 KB worst | ~16 KB |
| Log lines | asks that never reach the server log nothing there; failed joins: 6 worst | 12 worst | 0 expected |
| Call engine minutes | none while coming back; the returned minutes are the call's own | as today | about 2 minutes |

Why a timer and not only an event (rule 2): on a dead hotspot the browser sends no event when the internet returns.

## Acceptance Criteria

**On two real Android phones, one in the store app and one in Chrome.** "Returns" means: the same call, nobody pressed anything, both hear each other. Each time is recorded here.

- [ ] 1. App phone, Wi-Fi off for 60 seconds with no mobile data, then on: it returns within 15 seconds of having internet.
- [ ] 2. The same with the Chrome phone dropped.
- [ ] 3. The app phone **locked** the whole time, dropped for 60 seconds: it returns within 30 seconds, and its log shows the call service never stopped.
- [ ] 4. A hotspot that loses its own internet for **4 minutes** while the app phone stays connected to it, **locked**: it returns within 30 seconds of the internet being back.
- [ ] 5. A phone call answered on the dropped phone while coming back: Clarity stays silent during it and returns after it, when it ends within the 7 minutes. Also with the phone call answered in the middle of a join (unit test).
- [ ] 6. A headset hang-up while coming back: no return, and the other person's call is not ended by it.

**In the browser test (two people on TEST) or unit tests:**

- [ ] 7. From the engine giving up until the return: "Reconnecting…", no Rejoin, on the screen and in the bar, also between failed joins; the bar has no Mute and no red button. A minimised call stays minimised, and minimising during it does not stop it.
- [ ] 8. After 6 failed joins, or 7 minutes, Rejoin appears and works, and nothing says the call ended. A page frozen past the 7 minutes asks once before that. A pressed Rejoin that fails does not start a new round.
- [ ] 9. Muted before the drop: the first sound published after the return is muted. A camera that was on returns only once the page is shown, also after two drops with the phone locked throughout.
- [ ] 10. The call ended before the ask: "This call has ended." on the screen and in the bar, and no microphone was requested.
- [ ] 11. Back to chat, starting a group call, ringing someone, accepting another call, a system hang-up, sign-out and page close, each tried **between** asks and **during** a join: no return, no microphone left open, no `hang_up` request.
- [ ] 12. The same person joins from another login while this page is coming back: this page stops, and the other device stays connected.
- [ ] 13. A recorded call: the question is asked, also over a minimised call; nothing joins without the press; Leave stops it; the question closes when the call ends or another call is accepted. When the ask gets no answer, nothing joins.
- [ ] 14. Request volume, counting every request sent: at most 24 asks and 6 pass requests in total, and no separate recording reads, when all asks fail, when all joins fail, when a recorded call's question stays open, and when the network flaps. Seen to fail with each bound removed.
- [ ] 15. The new database function answers only about the caller's own passes, shows recording only to someone who may read the chat, treats a missing login session as mine, and refuses a signed-out caller (test against TEST).
- [ ] 16. Both dropped, one is back first: "Waiting for them to reconnect…", not "Connecting…".
- [ ] 17. A Rejoin the person pressed still behaves as P1920 decided; a group call that loses its connection behaves as before; the other P1793 and P1920 tests pass, and each changed one names this spec.

## Next Steps

1. `/dev p1958`, after P1956's hang-up record is live.
2. AC 1 to 6 need two phones on the desk. Emulation does not count.
