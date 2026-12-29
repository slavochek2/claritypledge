---
status: all-done
type: bug
rank: 470
severity: high
date_reported: 2026-12-28
created_date: 2026-12-28
drafted_by: opus
exec_model: opus
exec_effort: medium
tags: [calls, android, bluetooth, hang-up]
disclosure: public
pipeline_ran: [create-bug, reproduce, fix, finish, kdd, ship]
root_cause: "the store-app hook was given the engine's leave, not the red button's, so no hang_up was sent and the direct flow kept the call"
reproduce_artifact:
  test_file: src/tests/p1949-headset-hang-up.test.tsx
  root_cause: "call-provider.tsx passed call.leave to useCallSignals; directRef kept the call, so ring returned silently"
  confidence: high
  surfaces_in_scope: [android-system-hang-up]
  surfaces_deferred: []
  reproduced_at: 2026-12-28
completed_at: 2026-12-28
superseded_by: p1963
---

# P1949: After a headset hangs up a call, the call buttons do nothing and the other person stays in the call

## Summary

In the Android app, when a Bluetooth headset (or Android itself) ends a one-to-one call, the app leaves the sound but never ends the call. Call and Video call in that chat then do nothing, and the other person sits alone in it.

## Root Cause

- `CallConnection.onDisconnect` sends `callEndedBySystem` to the page. `useStoreAppCall` answers it with the `leave` it was given.
- `call-provider.tsx` gives it the engine's bare `call.leave`, not the red button's `leave` (`use-after-leave.ts`), which calls `leaveDirect('hang-up')`.
- So no `hang_up` is sent, and `directRef` in `use-direct-call-flow.ts` still names the call.
- `ring` there returns without a word when `directRef` names an unended call in the same chat. Both buttons go through it.
- The state clears only when the server ends the call.

Known since P1920, which deferred it as INBOX-633 for a founder decision.

**Evidence** (founder's Galaxy S22 Ultra, app 1.6, 2026-12-28, phone log and the production call row `be7d9504-1ef0-4b07-917c-2d3cc29fe9d5`):

| Local time | Event |
|---|---|
| 22:21:15 | A Bluetooth headset connects during the call |
| 22:21:16.928 | `BluetoothInCallService: BT - hanging up call` |
| 22:21:16.970 | The app sends `callEndedBySystem` to the page |
| 22:22:21 | The server records the end (`hung_up`), 64 seconds later |

Not known: whether the headset's button was pressed or the headset sent the hang-up by itself.

## Invariants

- Every way this tab ends its one-to-one call by a person's act goes through `leaveDirect` with a named reason, never through the engine's `leave` alone.
- A lost connection and a page close still only leave (P1920 D2).

## Reproduction Steps

1. In the Android app, signed in, open a one-to-one chat, press Call, and have the other person answer.
2. With a Bluetooth headset connected, press its hang-up button.
3. The call closes on the phone. The other person is still in the call.
4. Press Call or Video call in the same chat. Nothing happens.

**Reproduction rate:** 100% by the code path; seen once on a real phone.

## Expected Behavior

A hang-up from a headset or from Android ends the one-to-one call for both people, like the red button (P1920), and Call works again at once. In a group, event or meeting call it still only leaves.

Product call: recommended to the founder on 2026-12-28, who answered "ok so how we fix it". Taken as yes. On 2026-12-28 the founder said to ship it.

## Actual Behavior

The founder: "the call ended (and i cant call again) buttons audio and video dont work".

## Affected Files

- `src/app/contexts/call-provider.tsx`: `useCallSignals(direct, call, conversationId, call.leave)`
- `src/app/contexts/use-store-app-call.ts`: `onCallEndedBySystem`
- `src/app/contexts/use-direct-call-flow.ts`: the silent return in `ring`

## Severity

**High**: the person cannot call back, with no message, and the other person is left alone.

## Fix Approach

Give the store-app hook the provider's own `leave` (from `useAfterLeave`) instead of the engine's. It already ends a one-to-one for both and only leaves other calls. Web change only.

**Risk:** Android may end a call for its own reasons. An answered phone call holds the Clarity call (`onHold`), it does not disconnect it, so that case is unchanged.

## Acceptance Criteria

- [x] After a system hang-up in an answered one-to-one, one hang-up is sent to the server and the call ends for both.
- [x] Call and Video call in the same chat ring again right after.
- [x] A system hang-up in a group call only leaves it, and no hang-up is sent.
- [x] A phone call answered meanwhile still only holds the Clarity call.
- [x] A headset hang-up reaches the page and takes the fixed path: the phone log shows the event arriving from a real headset, and the tests replay that event, also with the page hidden. **Not yet tried on a phone with the fix**; the founder shipped without it. [post-deploy] On the S22 with a Bluetooth headset: hang up from the headset, the other side's call ends, and Call and Video call ring at once.

## Evidence

`src/tests/p1949-headset-hang-up.test.tsx` drives the real call provider with the phone's event. Before the fix, 2 of 4 failed: Call and Video call did not ring again. The group-call and phone-call controls passed before and after.

Review: two rounds, both without a serious finding. Written down, not changed: a group call ended by a headset shows no Rejoin screen (as before); the end tone's volume after a headset hang-up has not been heard on a phone.

**Known limit:** the fix does not stop a headset from hanging up. In the founder's call the headset sent the hang-up 1.7 seconds after connecting; whether a button was pressed is not known.
