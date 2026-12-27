---
status: all-done
type: story
rank: 446
workstream: live
created_date: '2026-12-24'
tags: [calls, android, picture-in-picture, google-play]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: d2d70022e4cee6c2124f5818b9fd48f28e8783f47c32ea6dc8d294a23adcb526
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-25
superseded_by: p1941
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
- **When it does not:** a call that rings or connects, a call without any picture, being alone in the call, the phone's screen being switched off, and Android 11 or older (only newer versions open it by themselves on the way out, and an older phone is not here to test on). No window opens then, as today; a camera that was on is switched off while the app is away (see "What the answers settled").
- **What it shows:** one picture and nothing else. Someone else's shared screen if there is one; otherwise one other person, chosen as the computer's floating window chooses (P1796: who speaks, else who spoke last), except that a person whose camera is on goes before one whose camera is off. If nobody else has a camera on, that person's profile picture, or their initial. Never you. No top bar, no buttons, no white card.
- **Signs:** muted, transcribing and recording marks stay on the picture ([P1909](p1909_tap_the_picture_to_hide_call_controls_on_a_phone.md)'s invariant).
- **Once it floats it stays** until the call ends, also when the last camera goes off or the other person leaves (it then says so).
- **Moving, resizing and enlarging** are Android's own; nothing is built for them.
- **Android's Back** leaves the app, as today, so during such a call it opens the window too. A screen the app opens for an answer, such as the photo picker, is not leaving.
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

One new version of the app (version code 4; 3 is the P1913 release) on Google Play, first on the internal track, checked on the S25, then production with the founder's approval in that session. The website half ships first. The window and the status bar do nothing until the new app is installed; switching the camera off while the app is away works in the published app too, on purpose.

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

## Part 0 answers (2026-12-25, Galaxy S22 Ultra, Android 16, WebView 159)

A throwaway build of the test app and the current website, in a real one-on-one video call on the test server with a browser on the Mac as the second person. Figures are read from the call engine once a second on both sides, with nothing attached to the web view. "Today" is the same build with the floating window off.

| # | Answer |
|---|---|
| 1 | **Today: no.** Your camera stops at once. The other person looks at your last picture for 6.1 to 6.2 s (3 of 3), then sees your profile picture. After you come back the camera is still dead, while its button says it is on; it takes two presses to bring it back. This is a bug of its own, in the published app now. |
| 2 | **Today**, a 45 s control: the other person's sound kept arriving and the phone's microphone kept sending, but the room was silent, so nothing audible proves the second half. **With the window floating: yes**, five minutes, 3 of 3; the phone was made to buzz and the Mac heard it, the last time at 4:37. |
| 3 | **Yes to both, 3 of 3 runs of five minutes.** The other person's video: about 20 pictures a second, no second without one. Your own camera: about 25 a second in the two runs that began with it on, no second without one (in the first run it was already dead from the control, see 1). |
| 4 | **Yes, 3 of 3.** The page is 110 x 196 at first; coming back gives 360 x 699 with every call button in exactly its old place. Android's enlarge button does the same. |
| 5 | **Visible** the whole time, so nothing of ours pauses. Closed by its cross, the page turns hidden: the sound goes on, the call notification stays, and the camera dies as in 1 (profile picture after about 6 s). |
| 6 | **Yes, for a second Clarity call:** the phone's own ring showed on top while the window went on, and the first call was not disturbed. An ordinary phone call was not tried. |
| 7 | **Not testable here:** the phone has a secure lock, so only the founder can unlock it. Answered later with the founder on the real build: the camera comes back by itself, see "Phone test of the real build". No criterion depends on it. |
| 8 | **Yes, 3 of 3 in a call:** the bar goes and returns, the page does not jump, and every call button is exactly where it was. In a second round of 3, on an ordinary page, the page also gained the strip beside the camera hole (699 to 724 high) and gave it back. Capacitor counts the camera hole into every bar's size, so the app must drop the top itself. |
| 9 | **Yes.** `moveTaskToBack` closes the window within about 0.3 s, the home screen stays in front, and the page behind it goes on running (both forms of the call, once each). |
| 10 | With the page switching its camera off, the Mac shows the profile picture after **0.7 s** (3 of 3). |

**Also seen**

- **Heat.** After about 50 minutes of testing the battery stood at 47.6 °C; Samsung closed the floating window by itself ("Multi window closed. Your phone is too hot") and the call went on in sound. The temperature also climbed between calls, and the throwaway code redrew the page 60 times a second throughout, so the figure says nothing about the real feature. With the real build the battery went from 33.1 to 38.3 °C in 20 minutes of testing, on the cable and with four app installs, and the window was never closed by the phone. Not compared with an ordinary call.
- Android sends the app no "leaving" signal (`onUserLeaveHint`) when the window opens by itself; `onPictureInPictureModeChanged` is the one to use.
- Dragged to the top of the screen, Samsung turns the window into a split screen. The call goes on there and the page draws whole.

**The criteria that decide:** 1 passes 3 of 3, so **Part 1 is built**. 4 passes (question 8, 3 of 3), so **Part 2 is built**. 2 does not apply: the camera keeps sending while floating.

**What the answers settled in the design**

- **The camera while the app is away** (questions 1, 5, 10), to be proven on the phone with the real build: in a connected call, whenever the app's page is hidden (the window closed by its cross, a voice call with your camera on and nobody to float, the phone locked), the page switches its own camera off and, when the person is back, on again. The other person sees the profile picture at once instead of a frozen face, and the dead camera after coming back is gone. This is in the website half, so it also mends the published app.
- **The end of a call while floating** (question 9): the app closes the window; the end message waits in the page.
- **A second call** (questions 5, 6): the page counts as visible while floating, so it would ring too, on top of the phone's own ring. While the window floats, only the phone rings.

## Phone test of the real build (2026-12-25, Galaxy S22 Ultra)

The feature's own code with two test hooks (the website served from the Mac, commands over the cable), in real calls on the test server with a browser on the Mac as the second person. Nothing was attached to the web view. Screenshots show the founder's home screen, so they stay out of this public file. The first round ran before P1918 was on main. After P1918 and the last fix (`4dea65ffa`) the rows marked † were run again and gave the same result (without the drag to "Close" and the scrolled list).

| What was done | Result |
|---|---|
| Home during a video call † | A 9:16 window with the other person moving; every call button in its old place after coming back |
| Five minutes over the calculator | 20 of 20 samples (every 15 s) had picture and sound both ways: about 20 pictures a second in, 25 out |
| Dragged, enlarge button | Moves; the button brings the call back at full size, 360 x 699 |
| Recent apps, then Home; another app opened on top | The window shows both times |
| Closed by its cross, and by dragging it to Android's "Close" † | The call goes on in sound both ways, the call notification stays, the other person sees the profile picture after about 1 s; on return the camera is on and its button says so |
| Voice call; alone in a call; left while the own call still rings at the other end | No window, as today |
| Minimised inside Clarity † | The call in the small window; the same page after coming back, and a list scrolled to 1234 is still at 1234 |
| The call ended while floating | The window was gone about 1 s after the server ended it, the home screen stayed in front, and "The call has ended." waited in the app |
| The other person left | The window says that they left and that you are the only one here |
| A second call while floating † | The phone rang by itself; the page started no tone and its card did not show in the window |
| Controls hidden and shown, 3 times (Back, Back, tap) † | Page height 699, 724, 699 each time; Back brought the controls back and stayed in the call; Back with controls shown opened the window |
| Left with the controls hidden | Still hidden after coming back, and a tap showed them |
| New app, website from before this change † | As today: no window, the picture freezes for 6.2 s, the camera is dead after coming back |
| App from before this change, new website † | No window; profile picture after 1.3 s and the camera is on again after coming back, so **today's camera bug is mended without an app release** |
| Off switch off | No window; everything else as in the row above |
| **Locked and unlocked by the founder, from the call screen** (4 times) | No window opened. The sound went on. The other person saw the profile picture within about 1 s, and moving video again 1 to 2 s after the unlock, without a press; the button says the camera is on |
| **Locked and unlocked while the window floats** (3 times) | The window is still there after the unlock, where the founder had moved it; the video comes back in the same way |
| What the window looks like | Moving picture; muted marks for both people; profile picture when the other camera is off; a shared screen in its own wide shape |
| A chat message that arrives while the call floats over that chat | Stays unread; read once the app is back in front |

What the founder saw at the unlock: "for a second it just goes like smaller than bigger". That is the camera coming back.

**Not tested:** an ordinary phone call during the window, answering a permission question mid-call (the question itself opened no window), leaving with the phone held sideways, and opening the other app from a notification (another app was opened directly).

**Found in review, written down, not changed:** the test that compares the message names on both sides (app and website) does not check the word `floating` inside the `callFloating` message.

### The same code on the Galaxy S25 Ultra (Android 17, 2026-12-26)

Run with the test app, so this does not replace step 3 of "Release of version 4": the build from Google Play is still to be checked there.

- Home during a call, the status bar with the controls, the cross, a minimised call, a call in the background, a second ring and the look of the window: passed.
- The founder floated the call over another app, then locked the phone once from the call screen and twice while floating: the sound never stopped and the video was back within 3 seconds of unlocking.
- The test app was removed afterwards; the real app (version 3) was not touched.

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

**Known limitations** (code review, 2026-12-25)

- A page input that opens the camera directly (`capture`) after a permission question could let the window open over the camera. The site has no such input; one that is added needs the app's picker mark to wait for a real pause.
- While someone's shared screen is in the small window, the sharing person's muted mark is not shown; the call screen shows it.
- While the call floats, the page does not count as in front: a chat behind it is not marked read, and a meeting host's waiting list is not read, so a knock shows once the host is back in the app.

**Non-Goals**

- Do NOT build a small movable video inside the app or website; minimising inside Clarity keeps the "Return to call" bar (founder, 2026-12-24).
- Do NOT request the background-camera service type; that is a new Google Play declaration.
- Do NOT add mute or leave buttons to the floating window in this version.
- Do NOT build it for Android 11 or older.
- Do NOT build for iPhone: a website cannot do this there, and iPhone mutes a web page's microphone in the background (decision log, "iOS Safari mutes the capture track").
- Do NOT build it for Chrome on Android; this is the Google Play app.
- Do NOT change the desktop floating window (P1796).

## Acceptance Criteria

Tested on the Galaxy S22 Ultra (founder, 2026-12-25); the S25 check comes before the release, see "Release of version 4". Evidence: the table "Phone test of the real build".

- [x] In a video call in the app, pressing Home leaves a small window with the other person moving in it, on top of the home screen and of other apps, and it can be dragged.
- [x] The conversation goes on both ways for five minutes while using another app.
- [x] Tapping the window and its enlarge button returns to the call screen with every button whole.
- [x] Leaving by the recent-apps button or by opening another app's notification shows the window as Home does. Switching the screen off opens none.
- [x] Closing the small window leaves the sound on and the ongoing-call notification in place.
- [x] In a voice call, while a call rings, or alone in a call, leaving the app looks as it does today.
- [x] Leaving while the call is minimised inside Clarity shows the call in the small window; coming back shows the page that was open.
- [x] When the call ends while floating, no small window is left showing an old picture.
- [x] The other person never sees a frozen picture of someone who left the app for more than 5 seconds.
- [x] A call arriving while the window floats rings, once: on the phone, not on the page as well.
- [x] After the app was away (the window closed by its cross, or the phone locked and unlocked), a camera that was on is on again, and its button tells the truth.
- [x] In the app, hiding the call's controls (P1909) also hides the phone's status bar, and showing them brings it back.

## Done-When

- [x] Part 0's answers are written into this spec, with the criterion that decided what was built.
- [x] Each acceptance criterion that was built is evidenced on the S22 Ultra (screenshots and measurements; the results are in the table above).
- [x] Old app with new website, and new app with old website: calls work as today in both.
- [x] With the off switch off, a page loaded after that never opens the window.
- [x] The Android unit tests and the existing call suites pass, but for one test that fails the same way without this change: of 287 call tests 285 passed; one was flaky and its whole file then passed 107 of 107; `p1847-hidden-window-call.spec.ts` "A calls B, A's window minimised while it rings" fails 3 of 3 on `main` and 3 of 3 here with the same three extra requests (in the task inbox since 2026-12-18).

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

N/A for the website half: no secret, migration or function comes with it. The steps for the app come after the merge and are listed below.

## Release of version 4 (after the merge)

Tracked in the task inbox (INBOX-648) and by the "Android release owed" check (P1925), because a closed spec is not read again. In this order:

1. The website half is live.
2. Version 3 is published on Google Play, and P1928, which gives each build its own version name, is on `main` (founder's request, 2026-12-25). Only then is version 4 built; `/push` builds and uploads it.
3. The new version runs on the S25 from Google Play's internal track: Home during a video call, the enlarge button, the cross, and lock and unlock.
4. The founder approves the production release in the session that sends it.
5. After the release, the same version runs from Google Play.

## Alternatives Considered

- **A small movable video inside Clarity:** chat and Clarify are already inside the call, and on a phone it would cover the page (conversation, 2026-12-24).
- **A window drawn by the app over other apps** (Android's "display over other apps"): needs a permission that people rightly distrust and Google reviews closely.
- **Asking Android for the camera in the background:** keeps your camera on, but does not show you the other person, and needs a new declaration.

## Related

- [P1909](p1909_tap_the_picture_to_hide_call_controls_on_a_phone.md): tap to hide; ships first and does not wait for this.
- [P1738](p1738_android_app_with_ringing_calls.md), [P1849](p1849_android_app_never_rings_in_background.md): the app, ringing, the call service.
- [P1796](p1796_call_share_floating_window.md): the computer's floating window.
- [P1899](../../p1899_android_app_pricing_page_and_plan_notices.md): website text for the app; needs no app release.
