---
status: qa
type: change-request
drafted_by: opus
exec_model: opus
exec_effort: high
rank: 470
workstream: live
changes: p1910
tags: [redesign, p1910, calls, android, picture-in-picture]
created_date: '2026-12-27'
disclosure: public
delivery_stage: dev
pipeline_ran: [change-request, dev]
spec_review_hash: a426187733730c85ff216a4a357928d4b3d283086964904ce15666e4980ff4c3
spec_review_vendors: [gemini]
---

# P1941: The Android app's floating call window opens in every call with somebody else in it, whatever the cameras do

> **Redesign of:** [P1910: Leaving the Android app during a video call keeps the other person in a small floating window](done/2026-06-10/p1910_android_floating_call_window.md)
> **What was wrong:** The window opens only if the call has at least one picture: a camera, the person's own included, or a shared screen. So the person's own camera decides whether they get their partner's window, and a voice call gets none.

## Operating Mode

> This spec is an **incremental correction** to P1910, not a greenfield design.
> P1910 is shipped history: apart from the `superseded_by` link, it is not edited.
> Everything P1910 decided and this spec does not name stays as it is.

## Problem Statement

People leave a call to look at something else on the phone and want the person they talk to in front of them. Whether that happens depends on something they do not connect with it: their own camera.

> Founder, 2026-12-27, testing on a phone: "if i dont turn on MY vidoe - when i click on home butotn i dont see the video of my covnersion partenr in small"

The founder also found it odd that the window appears once their own camera is on, even if the other person's is off.

The founder confirmed on the same day that the window appears when either camera is on and does not when both are off. So the rule worked as designed, there is no second fault, and "both cameras off" is the case that changes.

## Jobs To Be Done

- **Preserved from P1910:** keep the other person in view while using another app; come back to the call with one tap.
- **Corrected:** the window follows the call, not the cameras.
- **New:** in a voice call, see that the call goes on and with whom, and return to it.

## Current State

| Your camera | Theirs | Press Home today |
|---|---|---|
| off | off | no window |
| on | off | window with their profile picture |
| off | on | window with their video |
| on | on | window with their video |

## Root Cause

`appCallWindow()` in `src/app/components/calls/app-call-window-model.ts` sets `mayFloat` only when `pictures` is true: a shared screen, or any tile with video, the person's own tile included. P1910 chose this on purpose: its Solution lists "a call without any picture" among the cases without a window.

The Android side (`CallView.floats()`) takes the page's yes or no and knows nothing about cameras, so this condition is the website's alone. Android adds only its own checks (the phone can do it, no photo picker is open). App version 4 needs no change.

## Redesign

The window opens when the person leaves the app during a connected call with somebody else in it. Cameras and shared screens no longer count.

| Your camera | Theirs | Press Home |
|---|---|---|
| off | off | window with their profile picture (or initial) |
| on | off | window with their profile picture (or initial) |
| off | on | window with their video |
| on | on | window with their video |

- In a one-on-one, if the other person switches their camera on while the window is open, their video appears; if they switch it off, their profile picture returns. In a group, P1910's order decides who is shown.
- What the window shows, and in what order, is P1910's: someone else's shared screen, then a person with a camera, then a person without.
- Closing the window with its cross ends nothing: the sound and the call notification stay, as P1910 decided for video calls. The founder accepts that voice calls now get a window.
- Android's Back leaves the app during a call, as today; since it opens the window wherever the call may float, it now does so in voice calls too.

## Predecessor Sections Superseded

| Section | P1910 said | Status | Replaced by |
|---|---|---|---|
| Part 1, When it opens | "during a connected call with at least one picture on the stage" | Superseded | Redesign |
| Part 1, When it does not | "a call without any picture" | Superseded; the rest of that list stands | Redesign |
| What the answers settled; Phone test | "a voice call with your camera on and nobody to float"; "Voice call; alone in a call; left while the own call still rings at the other end: No window" | Superseded for voice calls only | Redesign |
| Acceptance Criteria | "In a voice call, while a call rings, or alone in a call, leaving the app looks as it does today." | Superseded for voice calls only | AC 1, 4 and 5 |

## Invariants

Carried over from P1910:

- Leaving the app never ends, mutes or unmutes a call.
- The website can switch the floating window off for everyone without an app release.
- Ringing keeps working: a call that arrives while the window floats rings as with the app in the background (P1738, P1849).
- Only the trusted page can ask the app to float or to hide the system bars (P1738 Solution 9).
- The call engine still loads only when a person starts a call (2026-11-30, the engine chunk ruling).
- The floating picture adds no track of its own and is attached through the engine (P1796). Whether the engine counts it as visible on Android is question 3's to answer, not assumed. (Answered in P1910: it does.)
- Nobody is muted, transcribed or recorded without a sign of it on the screen (P1909).

New:

- No camera, yours or theirs, decides whether the window opens.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| People who leave a voice call do not want a window over other apps | ACCEPT | Founder, 2026-12-27; the cross closes it and the sound goes on |
| The web view itself still reports the page as visible while floating. `usePageVisible` and the ring know better (P1910); code that asks the browser directly does not: the 15 s recording and transcribing reads go on, and a transcription somebody else starts is joined while floating instead of on return, with its mark on the window | ACCEPT | As in video calls since P1910; changing it would change video calls too |
| The call screen keeps the phone awake (`useWakeLock`), and a voice call left on the table now stays on the screen, so the phone may never sleep | MITIGATE | Measured in the phone check: it did stay awake, so the lock is let go while a call floats without a picture |

- Do NOT build a small movable video inside the app (founder, 2026-12-24: it covers the page on a phone).
- Do NOT add buttons to the window.
- Do NOT change the Android app's code or its version.
- Do NOT change the computer's floating window (P1796).

## What Stays the Same

No window while a call rings or connects, or when you are alone in a call; once open it stays until the call ends; a shared screen comes first; the off switch; the camera switching itself off while the page is hidden; Android 11 and older, iPhone and Chrome on Android get no window.

## Surfaces in Scope

**In scope:** `app-call-window-model.ts` and its comments; `src/tests/p1910-app-call-window.test.tsx`; `docs/support-guide.md`, Calls, and the file generated from it; the P1910 entry in `docs/decisions.md`. AC 8 failed on the phone at first, so also `use-call-wake-lock.ts` and its one line in `CallScreen.tsx`.

**Out of scope:** everything under `android/`, `AppCallWindow.tsx`, the computer's floating window, the rest of the call screen.

## Acceptance Criteria

- [x] AC 1. On a phone, pressing Home during a connected call opens the window in all four cases: both cameras off, only mine on, only theirs on, both on.
- [x] AC 2. With their camera off, the window shows their profile picture or initial; if they turn it on while the window is open, their video appears.
- [x] AC 3. In a voice call, closing the window with the cross keeps the sound and the call notification.
- [x] AC 4. While the only call is still ringing or connecting, leaving the app opens no window.
- [x] AC 5. Alone in a call, leaving the app opens no window.
- [x] AC 6. Tests cover the four camera cases, ringing and being alone. "Both off" fails with the old rule; ringing and being alone fail when their own condition is removed.
- [x] AC 7. All existing tests in P1910's test files, `src/tests/p1910-off-switch.test.tsx` included, pass unchanged except the two that state the old rule: "needs a connected call, somebody else and one picture" and "once when a call may float...".
- [x] AC 8. A voice call left floating and untouched does not keep the phone's screen on past its own timeout.

AC 1 to 5 and 8 are checked before the push with the test app (`android/app/README.md`, "Phone check of a page change"), because version 4 loads the live website. Installing it is announced to the founder first.

## Done-When

- [x] The P1910 entry in `docs/decisions.md` is marked as changed in part and links here: voice calls get the window too.
- [x] The support guide says that the window opens in every connected call with somebody else in it, voice calls included, and no longer only "during a video call". (Version 4 went live for everyone on 2026-12-27, so the guide describes the window now.)

**After the push, on the real app (version 4, named 1.4):** version 4 loads the live website, so the same checks are repeated on it once the website change is live, and the result is reported to the founder.

## Evidence so far (2026-12-27)

- The two P1910 test files: 28 of 28 pass. With the old rule 2 fail ("both cameras off" and "once when a call may float..."); without the "somebody else" condition 2 fail; without the status condition 3 fail.
- `src/tests/p1941-floating-call-wake-lock.test.tsx`: fails without the screen fix and when the picture is ignored.
- All unit tests: 24,796 passed, none failed.
- Code review: five rounds, no serious bug. Written down, not changed: a call minimised inside Clarity never kept the phone awake and still does not; the call screen's clock goes on ticking while it floats, as in video calls; no test of the wiring between the call screen and the screen-awake hook.

**Phone check (Galaxy S22 Ultra, Android 16, test app, real one-on-one calls on the test server with a browser on the Mac as the second person).** "Window" is Android's own word for the app's state (`mode=pinned`); pictures were taken of the app's page only.

| What was done | Result |
|---|---|
| Home while the call rings at the other end | No window |
| Home, both cameras off | Window with their initials (the test account has no picture; P1910's phone test showed a picture) |
| Their camera on, then off, with the window open | Their moving video, then the initials again |
| Home, only mine on / both on / only theirs on | Window: initials / moving video / moving video |
| Voice call, closed by the cross | Window gone, app stays in the background, call service and notification stay. The Mac heard the phone buzz, and the phone went on receiving the Mac's sound; the figures match those with the app in front. Coming back shows the running call |
| Home when alone in the call | No window |
| Screen kept on by Android's account (debugger detached) | No call: no. Voice call in front: yes. **Voice call floating: yes at first, no after the fix.** Video floating: yes |

Not tested here: locking the phone, group calls, and a voice call left until the screen really goes dark (Android's own record that nothing holds the screen on was read instead).

## Cost Budget

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | recording and transcribing state, one read each per 15 s, only while a voice call floats: 8 a minute; at most one cached profile picture | 480 | 10 minutes = 80 |
| Egress (bytes) | small JSON answers; video only if a camera or shared screen starts after a voice call was left, at most 5.6 MB a minute (P1910's figure) | 336 MB, at most | 56 MB, at most |
| Log lines | 0 new | 0 | 0 |
| Service unit | 0 extra participant-minutes: a connected person counts whether or not the app is in view | 0 | about 10 minutes x 2 people = 20 participant-minutes |

## Related

- [P1910](done/2026-06-10/p1910_android_floating_call_window.md) and `docs/decisions.md`, 2026-12-26 [product].
- [P1933](p1933_phone_back_closes_the_android_app.md): Back in the app. During a call it leaves Back to P1910's rule, so the two do not conflict.
