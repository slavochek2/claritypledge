---
status: qa
type: bug
rank: 415
severity: critical
workstream: foundation
date_reported: '2026-12-14'
created_date: '2026-12-14'
drafted_by: opus
exec_model: opus
exec_effort: high
tags: [android, calls, notifications, store-app]
disclosure: public
delivery_stage: ship
pipeline_ran: [create-bug, reproduce, fix, ship]
date_resolved: '2026-12-14'
root_cause: The component that turns calls on was never mounted; its tests rendered it alone
resolution: Mounted in ChatLayer; calls turn on at the first open, once per phone and account
reproduce_artifact:
  test_file: src/tests/p1849-reproduce.test.tsx
  root_cause: "StoreAppCallsCard, the only caller of setReceiveCalls, is never mounted, so receive calls stays off and the phone is never registered"
  confidence: high
  surfaces_in_scope: [chat-layer]
  surfaces_deferred: []
  reproduced_at: 2026-12-14
---

# P1849: The Android app never rings when it is closed or the phone is locked

## Summary

Nothing in the app ever turns on "receive calls", so the phone is never registered for calls and no call rings unless the app is open on screen. Ringing in the background is what [P1738](done/2026-06-10/p1738_android_app_with_ringing_calls.md) built the app for, and what its two Google Play declarations describe. It blocks the Play submission.

## Root Cause

**Confirmed in code (2026-12-14).** `StoreAppCallsCard` (`src/app/components/pwa/StoreAppCallsCard.tsx`) is the only caller of `setReceiveCalls` on the site, and no app component renders it. Only its test does (`src/tests/p1738-part-b-page.test.tsx`). It was added in 7c6a89793 (2026-12-11) and never mounted. The card's own tests passed because they rendered the card directly.

The chain: "receive calls" stays off on the phone, so the phone reports `canRing: false`, so `registerThisPhone` unregisters its push token, so the server has no phone to send the ring to.

**Not proven:** that ringing works once it is on. Only a repeat of the locked-phone call on the Play build shows that.

## Invariants

- Android's notification question is asked by itself at most once per phone and account. Never again by itself after a refusal, and never over a later "Turn off calls".
- Nothing is asked during a call or a ring.
- The regression test renders the real mount point (`ChatLayer`), not the component alone.

## Reproduction Steps

1. Install the Play build (versionCode 2) and sign in. No question about notifications or calls appears.
2. Lock the phone.
3. From another account, call this person from their direct chat.
4. Observe: the phone stays silent and dark. The caller stays on "Calling…".

**Reproduction rate:** 100% (2 of 2 calls on a Samsung SM-S908B).

## Expected Behavior

Founder decision, 2026-12-14: on the first open after sign-in, Android's own notification question appears, and after Allow, calls ring. No card of our own comes first. If notifications are already allowed, calls turn on without a question. If calls cannot ring (notifications refused, or the full-screen alert is off), the existing card says so and opens Android's setting.

## Actual Behavior

No question and no card. Two calls to the locked phone never rang (`chat_calls.rang_at` is null). The phone reported: receive calls off, notifications on, full-screen alert allowed, cannot ring.

## Affected Files

- `src/app/contexts/chat-layer.tsx`: the missing mount. It needs the call context, so it sits next to `CallNotifyCard`.
- `src/app/components/pwa/StoreAppCallsCard.tsx`: asks once by itself, then shows the card only when calls cannot ring.

## Severity

**Critical**: the app's main purpose does not work for anyone, and the Play submission waits on it.

## Fix Approach

Website code only. `setReceiveCalls` already exists in Play build 2 and shows Android's question itself, so no new app build is expected.

1. Mount the card in `ChatLayer`.
2. When a signed-in person has never been asked on this phone, and no call or ring is under way, call `setReceiveCalls(true)`. Remember the ask per account before making it. If the app could not ask, forget it so the next open tries again.
3. After a refusal, the card says calls cannot ring and opens Android's notification setting, because Android stops showing its question after refusals and a button that asks again would do nothing. Coming back with notifications on turns calls on.
4. "Turn off calls" counts as an answer: no question by itself later, and the card closes for that app session.

[P1770](done/2026-06-10/p1770_call_notification_card_after_first_call.md) asks browsers on a card after a first call. That decision is for browsers and stays; inside the app its card does not show, because the app's web view has no browser notifications.

## Acceptance Criteria

- [x] In the app, a signed-in person who was never asked gets Android's notification question on open, with no card of ours first
- [x] After Allow, the phone reports it can ring and is registered for calls
- [x] With notifications already allowed, calls turn on without a question
- [x] After a refusal, no later open asks by itself; the card says calls cannot ring and opens Android's setting
- [x] After "Turn off calls", no later open turns them on or asks by itself
- [x] Nothing is asked during a call or a ring
- [x] The regression test renders `ChatLayer` and fails when the mount is removed
- [x] Browsers see no change
- [x] Everything up to the phone's own ring is checked: with the app's native side stood in, the real site ends with calls on and the phone registered. [post-deploy] On the Play build, a call to the locked phone rings with the full call screen

**Evidence (2026-12-14).** `src/tests/p1849-reproduce.test.tsx` (12 tests through the real `ChatLayer`; 10 of the first 11 fail with the mount removed), `src/tests/p1738-part-b-page.test.tsx`, and `e2e/p1849-app-turns-calls-on.spec.ts` (the whole site in a browser with a stand-in for the app's native side). None of these runs Android: its question and the ring are unproven until the phone test.

## Known Limits

- "Receive calls" is one setting per phone, so a second account signing in on the same phone is asked once and can turn it back on.
- "Not now" hides the card for that app session; it returns at the next one.
- Coming back from Android's setting, the offer can flash briefly while calls turn on.
