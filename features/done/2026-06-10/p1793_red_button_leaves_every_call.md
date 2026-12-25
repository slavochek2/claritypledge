---
status: all-done
type: story
rank: 389
workstream: calls
created_date: '2026-12-04'
tags: [calls, direct-call, leave, rejoin]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: a658fcad4ab7aeff86a68a634a6933ad52fe05a36e7e79ab2b4a91aef2452e6f
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-10
superseded_by: p1920
---

# P1793: The red call button means "leave" in every call

## Problem

**Situation:** The red button at the bottom of a call does two different things. In a one-on-one
(direct) call it says **End call** and hangs up for both people (P1711 D23, "as in Telegram"). In a
group chat call and an event meeting room it says **Leave**: only you go, the call goes on, and since
P1777 you get "You left the call" with **Rejoin**.

**Complication:** In P1777's manual test the founder pressed End call in a one-on-one, saw "call
ended", and found no Leave and no Rejoin. The founder's words:

> "I see only end call, I don't see leave, but I guess we need to unify it. So it's fractured. We have
> one-on-one calls that are different from meeting room and so on."

Today a person who drops out of a one-on-one by mistake (a wrong click, a bad moment) ends it for
both, and the only way back is to ring again.

**Question:** Make the red button mean "leave" in one-on-one calls too, as it already does in every
other call.

**Founder decision (2026-12-04, option A of two, answered "yes makes sense agreed"):** one red button
that means leave, everywhere. In a one-on-one the other person stays in the call and the person who
left gets the same leave screen with Rejoin. Option B (keep End call for one-on-one) was rejected.

## Appetite

Blast radius: one flow, but every one-on-one call (ringing, answered, ended, the end tone, the call
bar). Reversibility: medium, client code plus one server migration (git revert, and a migration that
restores the 60-second branch). Decision density: alone time decided 2026-12-10; the two copy lines
for the person who stays are drafts awaiting the founder (Solution 3).

## Solution

1. In a one-on-one call the red button is **Leave** (same label, colour and place as in group calls),
   on the call screen, the call bar and the floating call window. Pressing it takes only you out.
   Ringing keeps **Cancel**: a call nobody answered has nobody to leave behind.
2. The person who left from the call screen gets P1777's leave screen: "You left the call" and
   **Rejoin** while that same call is still on, and the same way back to the chat. A Leave from the
   call bar leaves without the screen, as in groups; the way back is **Call** in the chat, which
   joins the running call instead of ringing (`chat_call_ring` answers `answered` for it).
   Rejoin is tied to the call, not the chat: it joins only the call that was left (the pass names
   it), and a new call in the chat shows the leave screen as ended. A failed rejoin only leaves; it
   never ends the call for the other person.
3. The person who stays sees, in place of "Connecting…", the other person's name, the timer still
   running, and a line saying they are alone; they can leave too. Which line depends on how the other
   went, read from the call engine's own report of the departure (`CLIENT_INITIATED` means they left
   or closed the page; any other reason, or none, means their connection dropped):
   - left: [FOUNDER DECISION: copy, proposed "{name} left the call. You're the only one here."]
   - dropped: [FOUNDER DECISION: copy, proposed "{name}'s connection dropped. Waiting for them to
     reconnect…"] (founder, 2026-12-10: a dropped connection waits the same alone time).
   While the engine still holds a dropped person (its departure timeout, seconds), their tile stays.
   No countdown is shown. The floating call window shows the same line in place of "Waiting for others
   to join" (review round 10).
4. **The alone rule.** The server sweep ends an answered one-on-one where one person has been alone
   for 60 seconds (P1711 D23; the definition before this spec is in
   `20261209160914_p1787_call_limits.sql`, the `v_dm` branch). With Leave, that rule decides how long the person who stays waits for a Rejoin.
   **Founder decision (2026-12-10): 5 minutes**, the group rule, replacing the 60-second `v_dm` branch.
   Evidence that day: the founder switched Wi-Fi mid-call; the new network could not reach the site
   for several minutes, and the call was gone by the time they were back ("I just switched Wi-Fi and
   now I cannot rejoin"). A dropped connection is not a hang-up, and 60 seconds is shorter than a
   network switch. The 2-minute empty-room rule is unchanged, and a one-on-one's end reason stays
   `hung_up` (so the browser shows its end as today). The alone clock starts at the first sweep run
   that sees one person, and the sweep runs once a minute, so the end lands 5 to 6 minutes after the
   other person goes.
5. **The last one out ends it.** Leave with nobody else in the call, or before this tab's join has
   finished, ends the call for both as End call did (P1711 D23): the end tone, `hang_up`, and the
   other's leave screen turns to "This call has ended." So "both left" ends at once, not after the
   2-minute empty rule.
6. **A lost connection is a Leave, not a hang-up.** When the engine gives up reconnecting
   (`connection_lost`) in an answered one-on-one, that person's screen shows "The call connection was
   lost." with **Rejoin**, and Call in the chat works again (the tab lets go of the call). The call
   goes on for the other person under the alone rule. With the screen minimised, the call bar shows
   the same message with **Rejoin** beside OK (review round 1). While this tab is the one
   reconnecting, it never shows the other person as gone, and a Leave or reload then only leaves
   if the other person was in the call when it was last connected (review round 1). A lost or
   taken-over connection is let go without a hang-up from the moment it is reported (review round 7).
   When the chat's live updates come back after a network loss, a leave screen reads its call again,
   so an end missed meanwhile shows as "This call has ended." (found by the offline E2E).
7. **Every other way out, decided:**

   | Path | Today | After P1793 |
   |---|---|---|
   | Red button (screen, bar, floating window) | ends for both | leaves (Solution 5 for the last one out) |
   | Page close or reload while in the call with the other person | ends for both | leaves |
   | Page close while alone or still connecting | ends for both | ends for both (unchanged) |
   | Starting or joining a group or event call | ends for both | leaves (Solution 5 applies) |
   | Lost connection | the 60-second sweep ended it | leaves (Solution 6) |
   | Leave while a Rejoin (or Call in the chat after leaving) still connects | ends for both | leaves (review round 1) |
   | The same person joins from another tab or device (takeover) | the old tab kept the call; closing it ended it for both | the old tab lets go (review round 1) |
   | Sign-out, switching account | ends for both | ends for both (unchanged: that session cannot rejoin) |
   | "End and accept" another one-on-one | ends for both | ends for both (unchanged: ringing is a non-goal and the button says End) |
   | A join that never connected | ends for both | ends for both (unchanged) |
8. Everything P1711 decided about ending a one-on-one for other reasons stays: the end message and
   tone when the call really ends, a transcript started in the call stopping with it, ringing
   timeouts and declines.

## Invariants

- From P1777 (D3): Rejoin first checks that the call is still on, so it never starts a new call. A
  one-on-one keeps that; the server backs it (a one-on-one pass needs an answered running call,
  CC012, and the client asks for the call it left by id).
- From P1711 D23 (amended 2026-11-26): when a one-on-one really ends, the person still in it is told
  "The call has ended." with the end tone, and a transcript started in it stops. Only who ends it
  changes, not how the end is shown.
- The leave screen holds no connection, microphone or camera (P1777 D3).
- `chat_call_sweep_call` is replaced from its latest definition on main. P1825 replaces it again and
  must start from this spec's migration.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| The person who stays does not notice they are alone and waits | MITIGATE | Say so on their screen (Solution 3); the alone rule ends it anyway |
| The server reports no reason for a departure, so every Leave reads as a dropped connection | MITIGATE | The two-party E2E asserts the left line after a real Leave against TEST's engine |
| Rejoin after the alone rule ended the call | ACCEPT | The leave screen shows "This call has ended"; a race past that check lands on the join's refusal message |
| Repeated Leave and Rejoin reaches the per-person pass limit (passes per 5 minutes) | ACCEPT | The refusal message says so; accidental leaves are few |
| A one-on-one that ends after 5 minutes alone is recorded as `hung_up`, not `alone` | ACCEPT | Keeps the browser's direct-call end path; analytics read it as a hang-up |
| P1825 and this spec both replace `chat_call_sweep_call` | MITIGATE | This migration starts from P1787's definition (identical on main and TEST); P1825 rebases on it |
| Both press Leave within the moment it takes each to see the other go: neither is the last one out, so the call runs empty until the 2-minute empty rule, and Call in the chat meanwhile joins it rather than ringing | ACCEPT | Known limitation (review round 1, Opus 3); the joiner sees "Connecting…", never a line about the other person |
| A phone browser that freezes a background tab disconnects it as a clean leave, so the stayer reads "left" for someone who only switched apps | ACCEPT | Known limitation (review round 1, Opus 7); the call still waits the alone time either way |
| The stayer's line on the Listening Game stage at 320 to 375 px was not seen in a browser (the portrait stage was) | ACCEPT | Review round 1, Gemini 3, unverified; it sits at the stage's top edge like the portrait stage's |

**Non-Goals**
- Do NOT change group chat calls or event meeting rooms: they already work this way (P1777).
- Do NOT change ringing (Cancel, Decline, timeouts, End and accept).
- Do NOT add "end for everyone" as a second button in this spec.
- Do NOT change the device menus or the people list.

## Acceptance Criteria

- [x] In an answered one-on-one, the red button reads **Leave** on the call screen, the call bar and the floating window.
- [x] Pressing Leave in a one-on-one (with the other person in the call) shows "You left the call" with Rejoin to the person who left; the other person stays in the call and sees the left line, not "Connecting…".
- [x] Rejoin within the alone time brings the person back into the same call: both are in the call with one other tile each.
- [x] When the last person leaves, the call ends at once: the other's leave screen reads "This call has ended."
- [x] When the alone time passes, the person still in the call gets "The call has ended." with the end tone.
- [x] Ringing still shows Cancel and Decline and behaves as before.
- [x] Group chat calls and event meeting rooms behave exactly as before (their tests stay green; the P1711 one-on-one tests that asserted End call are rewritten to the new rule).
- [x] The founder's decision on the alone time is recorded in this spec (5 minutes, 2026-12-10).
- [x] The server sweep ends an answered one-on-one after 5 minutes alone (5 to 6 minutes, as it runs once a minute), not 60 seconds (tested against TEST).
- [x] When the other person's connection drops in an answered one-on-one, the person who stays is not ended, sees the dropped line, and is still in the call past the old 60-second end.
- [x] A person whose connection drops is shown "The call connection was lost." with Rejoin once the engine gives up (on the screen, or in the call bar when minimised), and Rejoin brings them back into the same call.
- [x] Founder check: in a real one-on-one, turn the network off for about 2 minutes, then back on: the other person stayed in the call, and Rejoin brings you back. — run by the agent on the founder's instruction (2026-12-10: "You have everything... Why are you asking me?"): two real Chromium browsers on TEST, A's network cut for 120 s on the call screen; B told "Uat Anna's connection dropped. Waiting for them to reconnect…" at 49 s and still in the call at 02:00; A shown "The call connection was lost." with Rejoin at 49 s; back online, Rejoin put both back in the same call. [post-deploy] a real Wi-Fi switch on the live site.
- [x] Reloading the page while in a one-on-one with the other person does not end the call for them.

## Done-When

- [x] Unit tests for Leave, the stayer's line, the lost connection and page close pass, with the P1711, P1777 and P1796 one-on-one tests rewritten to Leave.
- [x] The TEST integration test shows the sweep keeps a one-on-one at 4 minutes alone and ends it after 5 as `hung_up`.
- [x] The two-party E2E against TEST's call engine passes: Leave and Rejoin, a dropped tab (the other told, the call kept past a minute, Call in the chat joins again), a real page reload, going offline while minimised (the bar's Rejoin), and the last one out ending it.
- [x] The migration is applied to TEST and recorded in `deploy-manifest.json` (`test.migrations`).
- [x] The two copy lines are marked as founder decisions in the code and asked in the handoff.
- [x] Browser check owed: /chat in an answered one-on-one with the floating window open (Chrome), the other person presses Leave — the window shows "{name} left the call. You're the only one here." in place of "Waiting for others to join" — seen 2026-12-10 in real Chromium on TEST: after Pop out and A's Leave, the window read "Uat Anna left the call. You're the only one here."; A's screen read "You left the call"; B then left and A's screen read "This call has ended."

## Cost Budget

Per `docs/technical/metered-services.md`: this touches the call pass and the server sweep.

| Path | Requests per occurrence | Note |
|---|---|---|
| Leave in a one-on-one | 1 engine disconnect + 1 chat read | Same as a group Leave in P1777 (no new request kind) |
| Rejoin | 1 running-call read + 1 call pass | Same as P1777's Rejoin |
| Alone sweep | 0 new | The existing sweep already reads one-on-ones |
| Alone tail | up to 5 participant-minutes (was 1), plus transcription if on | Per Leave or drop where the other stays; ACCEPT, the founder chose 5 minutes |

Verdict: fits; no new recurring request.

## Related

- P1711 (done) D23: the rule this reverses for the red button.
- P1787 (done): the sweep definition this migration starts from.
- P1825: replaces the same sweep function later; starts from this spec's migration.
- P1777: Leave, the leave screen and Rejoin for group and event calls; this extends them to one-on-ones.
