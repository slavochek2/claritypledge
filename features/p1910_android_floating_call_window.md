---
status: week
type: story
rank: 446
workstream: live
created_date: '2026-12-24'
tags: [calls, android, picture-in-picture, google-play]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: 3013c75c22ee5dfc606c55ca0ae6e8762c9c4e359cf2f7368ff7682135070199
spec_review_vendors: [gemini, openrouter]
---

# P1910: Leaving the Android app during a video call keeps the other person in a small floating window

## Problem

**Situation:** In the Android app, a call goes on when the person leaves the app: a call service keeps the microphone running (`OngoingCallService`, P1738), and the founder could still hear the other person with the screen off (decision log, P1849). On a computer, Chrome already opens the call in a small window when the person switches tabs (P1796).
**Complication:** On the phone nothing shows the other person any more. People leave a call to look at a map, a calendar or a message, and lose the face they were talking to. What the other person then sees is unknown: the call service asks Android for the microphone only, so the camera probably stops (UNVERIFIED, Part 0 answers it).
**Question:** Can the call shrink to Android's own floating window (picture-in-picture) when the person leaves the app, as Telegram's does?

> Founder, 2026-12-24: "What I'm saying is minimize and leave the app. It's a different kind of minimize."

## Appetite

- **Blast radius:** normal. The Android app's main screen and one new way of drawing the call. A mistake can break calls or ringing in the published app.
- **Reversibility:** medium. The website half reverts at once; the app half needs another Play release, and people update when they update. So the website can switch it off (Invariants).
- **Decision density:** low. Two founder decisions, both with a recommendation.

## Solution

### Part 0: a test on the founder's S25, before anything is built

**To start (2026-12-25, P1909 is on main):** the test may run on the S22 Ultra (Android 16) and is checked on the S25 before any release. The build needs one package, `@capacitor/android` 8.6.3, in `android/app/node_modules`, installed with scripts off. The founder allowed it "if you must" after a security check, which found nothing against it (published 2026-11-25, matches the lock file, signed, no install scripts). The rest of that lock file is not needed, and one tool in it has a known serious fault. Missing too: the files `npx cap sync android` normally writes (`assets/public`, `capacitor.plugins.json`, `res/xml/config.xml`, `capacitor-cordova-android-plugins/`). Test full screen and leaving the app with nothing attached to Chrome (decision log, 2026-12-25).

A test build of the app (`apptest`, a separate app beside the real one, on the test site), with throwaway code that can do three things: let the main screen enter picture-in-picture, switch the page's camera off on leaving, and hide and show the system bars. The Mac is the second person. It answers the Research Questions below; the Decision Criteria say what happens next. Installing the test app on the founder's phone, and anything that rings or opens there, is announced first.

### Part 1: the floating window

- **When it opens:** the person leaves the app (Home, the recent-apps button, another app's notification) during a connected call with at least one picture on the stage: the other person's camera, a shared screen, or their own camera while someone else is in the call. It opens the same way when the call was minimised inside Clarity: the small window shows the call, never a tiny chat page.
- **When it does not:** a call that rings or connects, a call without any picture, being alone in the call, the phone's screen being switched off, and Android 11 or older (only newer versions open it by themselves on the way out, and an older phone is not here to test on). These work as today.
- **What it shows:** one picture and nothing else. Someone else's shared screen if there is one; otherwise one other person, chosen as the computer's floating window chooses (P1796: who speaks, else who spoke last), except that a person whose camera is on goes before one whose camera is off. If nobody else has a camera on, that person's profile picture, or their initial. Never you. No top bar, no buttons, no white card.
- **Signs:** muted, transcribing and recording marks stay on the picture ([P1909](p1909_tap_the_picture_to_hide_call_controls_on_a_phone.md)'s invariant).
- **Moving, resizing and enlarging** are Android's own; nothing is built for them.
- **Coming back:** Android's enlarge button, the app's icon or the ongoing-call notification brings back what was on the screen before leaving, an open round, draft or sheet included; if the call was minimised inside Clarity, it still is.
- **Closing the small window** (dragging it away) does not end the call: the sound goes on with the ongoing-call notification, as when leaving the app today. (Founder, 2026-12-24. A drag is easily an accident, and the notification still leads back.)
- **If the call ends** while floating, the window closes, the app stays in the background, and the end message is there when the person returns. Android has no plain way to do this without closing the app's page; question 9 finds out. If it cannot be done, the window shows the end message instead and the person closes it.
- **If the person switched picture-in-picture off** for Clarity in Android's settings, or the phone does not support it, leaving works as today. No message.

The website tells the app when a call may float, ahead of time and again at every change, and the app tells the website when it does, over the bridge the app already has (`StoreShellPlugin`, trusted page only). The app forgets the permission by itself when the call service stops, the page loads anew or the "can't reach Clarity" screen shows, so none of these is ever shrunk. An older app refuses the unknown request, which the page ignores and behaves as today; an older page never asks, and the app never floats.

**Off switch:** one setting in the website's code. With it off, the page never tells the app that a call may float. Changing it takes a website push, not an app release; a page already open keeps the old setting until it is loaded again.

The app's manifest gains `android:supportsPictureInPicture`; no permission is added.

### Part 2: the status bar while the controls are hidden

P1909 hides the call's controls on a tap. In the app the phone's status bar stays, because the app's shell refuses a page's full-screen request. In the same release the app gets a way for the page to hide and show the system bars, used only while a call's controls are hidden. It hides the status bar at the top; Android's own bar at the bottom stays, as in Telegram. The call then uses the freed strip beside the camera hole too: today the app keeps that strip empty (`fitBetweenSystemBars` in `MainActivity`). The bar returns when the controls return, the call ends or the page changes. Android's Back, pressed while the controls are hidden, brings the controls and the bar back and does nothing else.

### Part 3: release

One new version of the app (version code 3) on Google Play, first on the internal track, checked on the S25, then production with the founder's approval in that session. The website half ships first and does nothing until the new app is installed.

## Research Questions

Each is answered with a recording or screenshot from the S25 and what the Mac shows at the same moment. The first two are run on **today's** app too, as the control.

1. After leaving the app in a video call: does the other person still see you, and for how long?
2. Does the sound go on both ways for five minutes?
3. In the floating window: does the other person's video keep moving, and does your own camera keep sending?
4. Does the page draw correctly at the small size, and return to its full size with the call buttons whole?
5. What does the page report while floating: visible or hidden? (Our code pauses reads and other work on hidden pages.)
6. A second call or a phone call arriving while floating: does it ring as it does today? The app marks itself off screen when it is paused (`MainActivity.onPause`), and picture-in-picture pauses it, so the native ring is expected. Accepting it does what it does today with the app in the background.
7. Locking and unlocking the phone while floating.
8. Can the app hide the status bar and bring it back without the page jumping or a call button being cut off?
9. When the call ends while floating: can the window close while the app's page stays alive in the background?
10. With the page switching its camera off on leaving: what does the Mac show, and how fast?

## Decision Criteria

Set before the test:

1. **Build Part 1** if in the floating window the other person's video keeps moving and the sound goes on both ways for five minutes, in 3 of 3 runs, and coming back restores the full call screen in 3 of 3.
2. **Your own camera stops while floating** but 1 holds: build it if question 10 shows your picture replaced within 5 seconds, as with a camera switched off. If a frozen face stays longer, stop and ask the founder.
3. **1 fails:** do not build Part 1 on the web view. Report what a native picture would take and stop for the founder.
4. **Part 2** is built if question 8 passes in 3 of 3 runs, whatever happens to Part 1. Whether it justifies a Play release alone is the founder's call.

## Invariants

- Leaving the app never ends, mutes or unmutes a call.
- The website can switch the floating window off for everyone without an app release.
- Ringing keeps working: a call that arrives while the window floats rings as with the app in the background (P1738, P1849).
- Only the trusted page can ask the app to float or to hide the system bars (P1738 Solution 9).
- The call engine still loads only when a person starts a call (2026-11-30, the engine chunk ruling).
- The floating picture adds no track of its own and is attached through the engine (P1796). Whether the engine counts it as visible on Android is question 3's to answer, not assumed.
- Nobody is muted, transcribed or recorded without a sign of it on the screen (P1909).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Android's web view stops video or camera when the app is paused | MITIGATE | Part 0 decides before anything is built |
| The other person sees a frozen face after you leave | MITIGATE | Decision Criterion 2; if today's app already does it, report it as its own bug |
| The floating window shows a private call over other apps, for example while sharing the screen from another app | ACCEPT | The same as every call app; Android has a per-app switch |
| The new app meets the old website, or the reverse | MITIGATE | Both directions tested; each falls back to today |
| Google reviews the new version again | ACCEPT | No new permission and no new store declaration |
| Makers other than Samsung behave differently | DEFER | Checked on the S25 only; reports from others open a bug |

**Non-Goals**

- Do NOT build a small movable video inside the app or website; minimising inside Clarity keeps the "Return to call" bar (founder, 2026-12-24).
- Do NOT request the background-camera service type; that is a new Google Play declaration.
- Do NOT add mute or leave buttons to the floating window in this version.
- Do NOT build it for Android 11 or older.
- Do NOT build for iPhone: a website cannot do this there, and iPhone mutes a web page's microphone in the background (decision log, "iOS Safari mutes the capture track").
- Do NOT build it for Chrome on Android; this is the Google Play app.
- Do NOT change the desktop floating window (P1796).

## Acceptance Criteria

- [ ] On the S25, in a video call in the app, pressing Home leaves a small window with the other person moving in it, on top of the home screen and of other apps, and it can be dragged.
- [ ] The conversation goes on both ways for five minutes while using another app.
- [ ] Tapping the window and its enlarge button returns to the call screen with every button whole.
- [ ] Closing the small window leaves the sound on and the ongoing-call notification in place.
- [ ] In a voice call, while a call rings, or alone in a call, leaving the app looks as it does today.
- [ ] Leaving while the call is minimised inside Clarity shows the call in the small window; coming back shows the page that was open.
- [ ] When the call ends while floating, no small window is left showing an old picture.
- [ ] The other person never sees a frozen picture of someone who left the app for more than 5 seconds.
- [ ] A call arriving while the window floats rings.
- [ ] In the app, hiding the call's controls (P1909) also hides the phone's status bar, and showing them brings it back.

## Done-When

- [ ] Part 0's answers are written into this spec, with the criterion that decided what was built.
- [ ] Each acceptance criterion that was built is evidenced by a recording or screenshot from the S25.
- [ ] Old app with new website, and new app with old website: calls work as today in both.
- [ ] With the off switch off, the window does not open.
- [ ] The Android unit tests and the existing call suites pass.
- [ ] The new version runs on the S25 from Google Play's internal track, `[post-deploy]` and from production after release.

## Cost Budget

Calls run on the call engine; prices are the LiveKit rows in `docs/technical/metered-services.md`. The window adds no request, timer or poll of ours, and no connection: a connected person is counted per minute whether or not the app is in view.

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | 0 x 0 = 0 new | 0 | 0 |
| Egress (bytes) | one received picture, at most 5.6 MB per minute x the minutes floating; 10 minutes = 56 MB | 5.6 MB x 60 = 336 MB, at most | Part 0: about 12 runs x 5 min x 2 people x 5.6 MB = 672 MB |
| Log lines | 0 new | 0 | 0 |
| Service unit | 0 extra participant-minutes | 0 | Part 0: 12 runs x 5 min x 2 people = 120 participant-minutes, on the test server |

These are upper bounds: 5.6 MB per minute is the metered-services registry's figure for one received picture with the camera on (P1750), and a picture that is not shown is paused by the engine, so a group call sends one picture, not all.

## Pre-deploy Checklist

- [ ] Founder approves the production release on Google Play in the session that sends it.
- [ ] The website half is live before the app's release is sent.

## Alternatives Considered

- **A small movable video inside Clarity:** chat and Clarify are already inside the call, and on a phone it would cover the page (conversation, 2026-12-24).
- **A window drawn by the app over other apps** (Android's "display over other apps"): needs a permission that people rightly distrust and Google reviews closely.
- **Asking Android for the camera in the background:** keeps your camera on, but does not show you the other person, and needs a new declaration.

## Related

- [P1909](p1909_tap_the_picture_to_hide_call_controls_on_a_phone.md): tap to hide; ships first and does not wait for this.
- [P1738](done/2026-06-10/p1738_android_app_with_ringing_calls.md), [P1849](done/2026-06-10/p1849_android_app_never_rings_in_background.md): the app, ringing, the call service.
- [P1796](done/2026-06-10/p1796_call_share_floating_window.md): the computer's floating window.
- [P1899](p1899_android_app_pricing_page_and_plan_notices.md): website text for the app; needs no app release.
