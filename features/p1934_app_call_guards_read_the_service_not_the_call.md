---
status: week
type: bug
rank: 462
severity: medium
workstream: C1
date_reported: '2026-12-26'
created_date: '2026-12-26'
drafted_by: opus
exec_model: opus
exec_effort: high
tags: [android, calls, back]
disclosure: public
delivery_stage: create-bug
pipeline_ran: [create-bug]
---

# P1934: The Android app's call guards read the call service, not the call

## Summary

Three guards in the Android app that keep a running call safe read `OngoingCallService.isRunning()`, which is false when Android refused the service, and the app's idea that a call is on never ends when the page holding the call reloads or fails without saying the call ended. Found by the code review of P1933.

## Root Cause

The page tells the app a call connected or ended (`StoreShellPlugin.callState`). On "connected", `OngoingCallService.start` records the call (`currentConv`) and asks Android for the foreground service; Android 12 and later refuse it when the call connects while the app is in the background, and the call then goes on as a page with `isRunning()` false (`OngoingCallService.java`, the `start` catch). P1933 made the phone's Back read the page's word (`OngoingCallService.callOn()`), but these still read the service:

- `MainActivity.loadAppLink`: a link opened during a call is ignored only `if (OngoingCallService.isRunning())`, so with the service refused it reloads the page and drops the call.
- `MainActivity.openCallChat`: a chat notification during a call only brings the app forward `if (OngoingCallService.isRunning())`, same gap.
- `MainActivity` `shouldOverrideUrlLoading`: the Google sign-in Custom Tab rule "not during a call" reads `isRunning()`.

Separately, when the WebView loads a new document during a call (the page reloads itself, or fails and shows Retry), the page that held the call is gone and never says "ended": `currentConv` and, if it started, the service and its notification stay for the rest of the process. `callView.forget()` runs then; nothing clears the call.

UNVERIFIED on a phone: how often the service is refused in practice.

## Invariants

- A call the page reports as connected is protected whether or not Android granted the service.
- A call is never reported as on after the page that held it is gone.

## Reproduction Steps

1. Android 12 or later, test app. Start a call, put the app in the background before it connects, so the service is refused (logcat: "call service not started").
2. With the call connected, open a claritypledge.com link from another app.
3. Observe: the page reloads and the call drops.
4. Separately: during a call, make the page reload (or lose the network until Retry shows). Observe: the call notification stays, and the app still treats a call as on.

**Reproduction rate:** read from the code; not yet driven on a phone.

## Expected Behavior

During a call the page reports, by its word, a link or a chat notification only brings the app forward and the Custom Tab rule holds; when the page holding a call is replaced, the app ends its record of the call (and the service).

## Actual Behavior

As in Root Cause.

## Affected Files

- `android/app/android/app/src/main/java/com/claritypledge/app/MainActivity.java` — `loadAppLink`, `openCallChat`, `shouldOverrideUrlLoading`, `onPageStarted`.
- `android/app/android/app/src/main/java/com/claritypledge/app/OngoingCallService.java` — `callOn()`, `stop`.

## Severity

**Medium** — needs a call whose service was refused, or a page reload during a call; when it happens the call drops or the notification is stuck.

## Fix Approach

Read `OngoingCallService.callOn()` in the three guards. On a new top-level document in `onPageStarted` while a call is on, end it as "ended" does (`OngoingCallService.stop`). Lands after P1933 (which adds `callOn()`), and coordinates with P1930, which also edits `openCallChat`.

## Acceptance Criteria

- [ ] With the service refused, a link or a chat notification during a call does not reload the page; the call goes on.
- [ ] After the page holding a call reloads, the call notification is gone and the phone's Back goes back a page again.
- [ ] A JVM test for each decision, failing before the fix.
