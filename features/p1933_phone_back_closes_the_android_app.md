---
status: week
type: bug
rank: 461
severity: medium
workstream: C1
date_reported: '2026-12-25'
created_date: '2026-12-26'
drafted_by: opus
exec_model: opus
exec_effort: high
tags: [navigation, back, android-app]
disclosure: public
delivery_stage: create-bug
pipeline_ran: [create-bug]
---

# P1933: The phone's Back button closes the Android app instead of going back a page

## Summary

Found by the founder on 2026-12-25 in the Android app (version 3, Galaxy S22 Ultra): on `/compare/slava`, one press of the phone's Back closed the app. It does so on every page: the store shell has no in-page Back handling. The founder approved a fix on 2026-12-26 (it reaches people only in a new app version, version 4 or later; INBOX-648).

## Root Cause

`MainActivity extends BridgeActivity` (`android/app/android/app/src/main/java/com/claritypledge/app/MainActivity.java`) registers no Back handling, and the app does not use Capacitor's App plugin, whose `backButton` event is how a Capacitor page would hear the key. The only callback on the activity's `OnBackPressedDispatcher` is P1910's `CallView`, enabled only during a call that may float or while the call's controls are hidden. Otherwise Android's default runs: the app leaves the screen.

Confirmed on the test app on 2026-12-25: `/compare/slava`, one Back press, the app closed.

## Invariants

- During a call, Back keeps P1910's behaviour: it brings hidden controls back first, then floats the call or leaves the app. Back never navigates the call page away (that would drop the call).
- The Retry screen (P1738 Solution 1) is not a page: Back there behaves as today.
- Back from the app's first page (nothing behind it) leaves the app, as today.
- Only the site's own pages are ever in the WebView's history (P1738: other hosts open outside the app), so going back cannot reach another site.

## Reproduction Steps

1. Store or test app, signed in. Open a profile, then Compare.
2. Press the phone's Back.
3. Observe: the app closes; expected: the profile.

**Reproduction rate:** 100%.

## Expected Behavior

[FOUNDER DECISION, approved 2026-12-26.] The phone's Back goes to the previous page in the app, like a browser's Back; with no page behind, it leaves the app.

## Actual Behavior

The app closes from any page.

## Affected Files

- `android/app/android/app/src/main/java/com/claritypledge/app/MainActivity.java` — no Back handling.
- `android/app/android/app/src/main/java/com/claritypledge/app/CallView.java` — the call's Back callback, which must keep priority.

## Severity

**Medium.** Every Back press loses the person's place; there is a workaround only on pages with an on-screen Back.

## Fix Approach

A second `OnBackPressedCallback`, added before `CallView`'s (the dispatcher runs the most recently added enabled callback first, so the call's keeps priority). It goes back in the WebView when `canGoBack()` and no call is running and the Retry screen is hidden; otherwise it steps aside and Android's default runs. The decision lives in a small pure function with a JVM unit test (like `CallViewTest`). Needs a phone check on the test app; ships in app version 4 or later.

## Acceptance Criteria

- [ ] On a page reached from another page, the phone's Back returns to that page (compare to profile).
- [ ] On the first page after opening the app, Back leaves the app.
- [ ] During a call, Back behaves as P1910 defined (controls first, then floating or leaving), and never leaves the call page.
- [ ] Unit test for the decision passes; fails with the old behaviour.
