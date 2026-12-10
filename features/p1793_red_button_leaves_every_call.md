---
status: week
type: story
rank: 389
workstream: calls
created_date: '2026-12-04'
tags: [calls, direct-call, leave, rejoin]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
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
bar). Reversibility: medium, code plus probably a server rule change (git revert and a migration
rollback). Decision density: alone time decided 2026-12-10; one copy call open (below).

## Solution

1. In a one-on-one call the red button is **Leave** (same label, colour and place as in group calls),
   on the call screen and on the call bar. Pressing it takes only you out. Ringing keeps **Cancel**:
   a call nobody answered has nobody to leave behind.
2. The person who left gets P1777's leave screen: "You left the call" and **Rejoin** while the call is
   still on, and the same way back to the chat.
3. The person who stays sees that the other left and that they are alone, and can leave too. The
   call ends when nobody is in it, or by the alone rule below.
   When the other person dropped without pressing Leave (lost connection, closed laptop), the one who
   stays sees that they are reconnecting rather than gone, and the call waits the same alone time for
   them (founder, 2026-12-10). Exact wording: [FOUNDER DECISION: copy, proposed "{name}'s connection
   dropped. Waiting for them to reconnect…"]
4. **The alone rule.** Today an answered one-on-one where one person has been alone for 60 seconds is
   ended by the server sweep (P1711 D23, migration `20261125112703`, the `v_dm` branch). With Leave,
   that rule decides how long the person who stays waits for a Rejoin.
   **Founder decision (2026-12-10): 5 minutes**, the group rule, replacing the 60-second `v_dm` branch.
   Evidence that day: the founder switched Wi-Fi mid-call; the new network could not reach the site
   for several minutes, and the call was gone by the time they were back ("I just switched Wi-Fi and
   now I cannot rejoin"). A dropped connection is not a hang-up, and 60 seconds is shorter than a
   network switch. The 2-minute empty-room rule is unchanged.
5. Everything P1711 decided about ending a one-on-one for other reasons stays: the end message and
   tone when the call really ends, a transcript started in the call stopping with it, ringing
   timeouts and declines.

## Invariants

- From P1777 (D3): Rejoin first checks that the call is still on, so it never starts a new call. A
  one-on-one keeps that.
- From P1711 D23 (amended 2026-11-26): when a one-on-one really ends, the other person is told "The
  call has ended." and a transcript started in it stops. Only who ends it changes, not how the end is
  shown.
- The leave screen holds no connection, microphone or camera (P1777 D3).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| The person who stays does not notice they are alone and waits | MITIGATE | Say so on their screen (Solution 3); the alone rule ends it anyway |
| Two people each think the other hung up and both ring again, so two calls ring | ACCEPT | Same as today after a dropped call; P1711's one-call-per-chat rule still holds |
| Rejoin after the alone rule ended the call | ACCEPT | P1777 already shows "This call has ended" in that case |
| A server-side change is needed for "only you leave" in a direct call | MITIGATE | Verify first in `/dev` whether `hang_up` is the only path; any migration goes through the usual test-then-prod steps |

**Non-Goals**
- Do NOT change group chat calls or event meeting rooms: they already work this way (P1777).
- Do NOT change ringing (Cancel, Decline, timeouts).
- Do NOT add "end for everyone" as a second button in this spec.
- Do NOT change the device menus or the people list.

## Acceptance Criteria

- [ ] In an answered one-on-one, the red button reads **Leave** on the call screen and on the call bar.
- [ ] Pressing Leave in a one-on-one shows "You left the call" with Rejoin to the person who left; the other person stays in the call and sees that they are alone.
- [ ] Rejoin within the alone time brings the person back into the same call and both hear each other.
- [ ] When both leave, or the alone time passes, the call ends and both see the existing end message.
- [ ] Ringing still shows Cancel and Decline and behaves as before.
- [ ] Group chat calls and event meeting rooms behave exactly as before (existing tests stay green).
- [x] The founder's decision on the alone time is recorded in this spec (5 minutes, 2026-12-10).
- [ ] A person whose connection drops in an answered one-on-one (network switched off for 2 minutes) can come back into the same call; the other person was not ended.

## Cost Budget

Per `docs/technical/metered-services.md`: this touches the call pass and the server sweep.

| Path | Requests per occurrence | Note |
|---|---|---|
| Leave in a one-on-one | 1 leave + 1 chat read | Same as a group Leave in P1777 (no new request kind) |
| Rejoin | 1 running-call read + 1 call pass | Same as P1777's Rejoin |
| Alone sweep | 0 new | The existing sweep already reads one-on-ones; only its timing may change |

Verdict: fits; no new recurring request.

## Related

- P1711 (done) D23: the rule this reverses for the red button.
- P1777: Leave, the leave screen and Rejoin for group and event calls; this extends them to one-on-ones.
