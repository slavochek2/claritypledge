---
status: qa
type: story
rank: 445
workstream: live
created_date: '2026-12-24'
tags: [calls, phone, call-screen]
disclosure: public
delivery_stage: dev
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: opus
exec_effort: medium
driver: heuristic
spec_review_hash: 5540b5ed035196b64b391c4684aa0366fb423098a86d41d65c6ed858b39a5342
spec_review_vendors: [gemini, openrouter]
---

# P1909: On a phone, tap the picture in a call to hide the controls

## Problem

On a phone, the call's top bar, the white card (Request to listen, Clarify) and the call buttons stay over or under the other person's picture for the whole call. Tapping the picture does nothing. WhatsApp and Telegram hide their controls on a tap, so people arrive expecting it, and the face gets the whole screen.

> Founder, 2026-12-24: "full screen is activated just by clicking in the middle … and then everything goes big and then I click again in the middle and … you can see action buttons."

Seen on the founder's Telegram screenshots (Galaxy S25 Ultra, 2026-12-24): with the controls hidden, the buttons, name, timer and Android's status bar are gone; the person's own small picture and the two "microphone is off" labels stay. With the controls shown, the small picture stands higher, above the buttons.

## Appetite

- **Blast radius:** normal. One screen, phones only, but every phone call uses it.
- **Reversibility:** high. Website code only; a revert restores today's screen.
- **Decision density:** low. The behaviour was agreed in conversation; one look on the phone is left (Android's status bar in Chrome).

## Solution

**Phone** here means the call screen's phone layout (under 1024 px wide) on a touch device. **Picture** means a person's camera or someone else's shared screen that is showing on the stage now. A profile picture, a shared screen that is still loading and the notice about your own sharing are not pictures.

### 1. Tap to hide, tap to show

While nothing on the call needs you (section 4), a tap on the pictures hides:

- the top bar's buttons: Minimise, people and time, meeting details (what section 2 names stays; the waiting chip is never there then, section 4),
- the white card with Request to listen and Clarify, if it is there,
- the row of call buttons.

The pictures take all the freed space, at the top too. In a call of two, your own small picture moves down with the edge of the stage and stays clear of the phone's own bottom bar. In a group and beside a shared screen your picture keeps its place in the grid or row. An upright phone shows a wide shared screen at the same size; only the space around it is freed. The next tap brings everything back where it was.

**A tap** is one finger, down and up again within half a second, moved less than 10 px. A second finger, a swipe between pages, even one that turns no page, and a pinch are not taps. A tap on anything that can be pressed does only what it does today, with one exception in section 2; a pager arrow that has no further page does nothing. A mark that is not a button (muted, the connection bars) is part of the picture.

**Where a tap counts:** anywhere on the stage that is not itself a control, also on the empty space around a picture or on the tile of someone whose camera is off, as long as at least one picture is showing (section 4).

**Only a tap hides.** There is no timer.

### 2. What always stays visible

- **You are muted:** a muted mark for you is always on the screen while the controls are hidden. If your picture is not on the page shown, or you have none, the mark stands at the top right, beside the transcribing mark when there is one. The other people's muted marks stay on their pictures; a one-on-one call without listening draws none today, for either person, and gets them for both.
- **You are being transcribed, or this phone records the call:** the small mark that stands beside the time today, at the top right, in its warning colour when the transcript has a problem. While the controls are hidden, a tap on it brings the controls back; that is the one exception.
- **Someone else transcribes:** the line "{name} is transcribing" with its Join, right under the top edge. For a person who joined muted it is the only sign.
- **The call is recorded, and this phone is not:** the label "Recording" with that note and its Stop, on its own line, as today for the whole recording.
- **Everything the call has to say:** the notices at the top (`RoomNotices`), the lines and card under the pictures (`RoomSaid`), and the notice about your own shared screen. They keep their buttons. A screen reader still hears what it hears today.
- Names and marks on the pictures stay as they are.

### 3. When the controls come back by themselves

Once, when it begins:

- a line about a problem appears: weak connection, microphone lost, sound blocked, camera or shared screen failed; or the transcribing mark turns to its warning colour (on a phone that warning is the mark, not a line);
- a line about a plan limit appears;
- recording starts, or someone else starts transcribing;
- the other person of a one-on-one leaves or drops.

After that the person may tap to hide the controls again, and the line stays.

They also come back when anything in section 4 begins, and are shown each time the call screen opens. A short notice that needs no answer (someone joined, a new message) shows at the top as today and brings nothing back.

### 4. When hiding is not offered

A tap on the pictures does nothing while something needs the person or there is nothing to look at:

- a listening round or a request to listen is open for anyone in the call, a finished round's result is still on the screen, or the choice before a request is open;
- someone waits to be let in (host);
- the call is reconnecting (its only words are in the top bar);
- a sheet, dialog, question, the principle screen or the Call activity list is open, another call rings, or "Are you still there?" shows. A tap that closes one of these only closes it;
- no picture is on the stage;
- the call rings, connects, has ended, or you left it;
- on a desktop, and in a narrow window used with a mouse.

The shared screen's own full view (its Maximise button) stays as it is; it is a dialog, so opening it brings the controls back and a tap inside it hides nothing.

### 5. The phone's own status bar

- **Android, in a browser:** hiding the controls also asks for full screen for the whole page, never for the call's part of it alone, because an incoming call and every dialog are drawn outside the call screen. This hides the clock and, in a browser tab, the address bar. Whenever the controls come back, for any reason, or the call screen closes, full screen ends. Full screen ending in any other way (Android's Back, a system screen) brings the controls back and does not leave the call. If the browser refuses, only our controls hide, with no message, and Back does what it does today.
- **iPhone and iPad:** full screen is not asked for. iPhone's Safari offers it only for a plain video, not for a page ([WebKit bug 206854](https://bugs.webkit.org/show_bug.cgi?id=206854), read 2026-12-24).
- **The Android app from Google Play:** full screen is not asked for (`isStoreApp()`). The app's shell, Capacitor 8.6.3, answers such a request by ending full screen at once (`onShowCustomView` in its `BridgeWebChromeClient`, read 2026-12-24), which would look like Back and undo every hide. Only our controls hide until the app itself is changed, in [P1910](p1910_android_floating_call_window.md).

The full-screen part is one switch in the code. `[FOUNDER DECISION: keep it in the browser? Chrome shows its own "to exit full screen, drag from the top and touch the back button" at every hide, for 9 to 13 seconds, over the bottom of the picture and most of your own small one (seen on the S22 Ultra, Chrome 159). Decided on the founder's phone at the build's look; nothing else here depends on it.]`

### 6. Without seeing or touching the screen

The stage gets one more button, for screen readers and keyboards: "Hide controls", or "Show controls" while they are hidden. It is there only when it would do something. While the controls are hidden, Tab moves among what is still visible, this button included, and never reaches a hidden control. The button, or Escape, brings the controls back and keeps the focus on the button; Escape does not minimise the call from the hidden state. An open dialog takes Escape first. If the focus was on a control that hides, it moves to this button.

The words "Hide controls" and "Show controls" are the founder's (2026-12-24); they are for screen readers and keyboards. A screen reader finds the button whenever it is there; it becomes visible only while it holds the keyboard's focus, so a sighted keyboard user can see where they are.

## Invariants

- This feature never takes away the last sign that you are muted, transcribed or recorded.
- This feature never hides anything that needs an answer.
- Hiding changes only what is drawn. The call, the transcript, a typed draft and an open question go on unchanged; hidden parts stay mounted (P1857: "A panel holding unfinished work is hidden under an overlay, never unmounted"). They are not drawn at all rather than moved off the screen, which our own check for lost buttons would report (`offscreen-action-detector.ts`).
- Every Stop asks, or does not ask, exactly as it does today (2026-12-04, P1783).
- While the controls are shown, the call buttons keep their full height and never leave the screen (2026-12-14, P1845).

**Reversed on purpose, narrowly.** P1857's invariant "the call buttons never shrink or leave [the call screen]" (from P1845) gets one exception: on a phone, by the person's own tap. P1845's reason was buttons pushed off the screen by notices, which stays forbidden. Record it in `docs/decisions.md` when this ships.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A first-time user hides the controls by accident and cannot find Leave | MITIGATE | Only a still tap on a picture hides, and any tap on a picture brings everything back |
| Muting quickly takes two taps while hidden | ACCEPT | Same as WhatsApp and Telegram; the person chose it |
| Taps meant for the marks, links or pager on the pictures hide the controls | MITIGATE | Those keep their own press; tested for each |
| [P1902](p1902_one_thing_per_step_in_a_listening_round.md) item 5 makes the small picture draggable to four corners | MITIGATE | A drag is not a tap; whichever ships second keeps both, and a picture keeps the corner it was dragged to and moves only with the stage's edge |
| Full screen changes the visible height in the middle of a call | MITIGATE | Checked on the real phone, not only in emulation (P1830) |
| P1865 and P1908 add things this must react to | MITIGATE | Whichever ships second adds them to section 3 or 4: the host muted you (P1865); a room invitation, a request for help to the host, the last 30 seconds of a room (P1908) |

**Non-Goals**

- Do NOT hide anything on a timer.
- Do NOT add a full-screen button or a row in More.
- Do NOT change the desktop call screen.
- Do NOT change Minimise or the "Return to call" bar (founder, 2026-12-24).
- Do NOT add an "end-to-end encrypted" label: calls are not (founder conversation, 2026-12-24; `src/app/content/tos.md`).
- Do NOT make the small picture draggable here (P1902).
- Do NOT touch the Android app's code (P1910).

## Acceptance Criteria

- [x] On a phone, in a call of two with cameras on, one tap on the picture hides the top bar, the white card and the call buttons, and the other person's picture uses the space; a second tap brings all of it back in the same places. Evidence: a real call between Chrome on the founder's S22 Ultra (Android 16) and the Mac, cameras on, TEST server; screenshots `real-*.png` in `.private/docs/reviews/p1909/`; every button returned to the same place, to the pixel.
- [x] The person's own small picture moves down when the controls hide and is never under the phone's bottom bar or the call buttons. Evidence: the same call: its bottom edge goes from 475 of 643 px to 758 of 772 px, and stands above the white card when the controls are shown.
- [x] With nothing happening in the call, two minutes in either state neither hide nor show the controls. Evidence: `e2e/p1909-tap-hides-call-controls.spec.ts`, both sizes, fake clock.
- [x] With the controls hidden, the person can see that they are muted, also on page 2 of a group of five and with a shared screen; that they are being transcribed; that someone else transcribes, having joined muted; and that the call is recorded. Evidence: `e2e/p1909-tap-hides-call-controls.spec.ts`, one step per sign, both sizes.
- [x] With the controls hidden, each item of section 3, and each item of section 4 that can begin during a call, brings them back within 2 seconds. Evidence: `e2e/p1909-tap-hides-call-controls.spec.ts`, one test per item, 2 s limit.
- [x] After a line from section 3 brought them back, a tap hides them again and the line stays. Evidence: `e2e/p1909-tap-hides-call-controls.spec.ts`; the month's warning card is drawn by the app over the call, so only its return of the controls is checked there.
- [x] While any item of section 4 lasts, a tap on the pictures hides nothing; a finished round's result stays until it is closed. Evidence: `e2e/p1909-tap-hides-call-controls.spec.ts`, one test per item; the finished round is closed and a tap hides again.
- [x] In a group, swiping between pages, a short swipe that turns no page included, does not hide the controls; a tap does. Evidence: `e2e/p1909-tap-hides-call-controls.spec.ts`, and a real swipe in the iOS Simulator.
- [x] With a shared screen and all cameras off, a tap hides the controls and a pinch does not. With no picture at all, a tap hides nothing. Evidence: `e2e/p1909-tap-hides-call-controls.spec.ts`.
- [x] Minimising and returning shows the controls. Evidence: the same call, `real-12` and `real-13`.
- [x] On a desktop, a click on the picture does nothing, as today. Evidence: `e2e/p1909-tap-hides-call-controls.spec.ts` at 1280x720.

## Done-When

- [x] The phone criteria have browser tests at 360x643 and 320x568 with touch, one test per condition named in sections 3 and 4 that can hold or begin during a call, and one in a narrow window with a mouse; the desktop criterion is tested at 1280x720; the two-minute wait uses a fake clock. Evidence: `e2e/p1909-tap-hides-call-controls.spec.ts`: with `e2e/p1857-call-layout.spec.ts` 228 of 228 passed.
- [x] Those tests were seen to fail: the gesture tests with the tap rule loosened to any touch, and each "hides nothing" test with its own condition removed. Evidence: 41 tests each run with its own rule removed, each failed on the right check (360x643); the late full-screen answer and the tap-through test were seen to fail the same way.
- [x] Keyboard and screen reader: while hidden, no hidden control is reachable by Tab or present in the browser's accessibility tree, the button is, and the focus is not lost. Tested in the browser. Evidence: `e2e/p1909-tap-hides-call-controls.spec.ts`, the browser's accessibility tree included; in the iOS Simulator Leave is out of reach while hidden.
- [x] On the founder's S25 in Chrome, with the Mac as the second person: hide, show, turning the phone sideways, and the bottom button row whole after returning; with full screen kept, also Android's Back and an incoming call while hidden. Screenshots attached. Evidence: a real call between Chrome on the founder's S22 Ultra (Android 16) and the Mac, cameras on, TEST server; screenshots `real-*.png` in `.private/docs/reviews/p1909/`. The founder connected the S22 Ultra in place of the S25. Hide, show, sideways, the bottom row whole at 613 of 643 px, Android's Back (controls back, still in the call) and a third person's incoming call while hidden all passed. One earlier run on the test page, straight after a test tool had been attached to Chrome, did not bring the controls back after Back; it did not recur in the 4 runs that followed or in the real call, and its cause is unknown.
- [x] In an Android app build without P1910's change, hiding works, the controls stay hidden, and the status bar stays. The store app loads only the live site, so this runs in the test build, or is ticked with a `[post-deploy]` clause. Evidence: the test app already on the S22 Ultra, showing this branch's page: hidden after 6 s still, status bar visible throughout; `app-*.png` in the same folder. The app's own Terms sheet covers the lower part of those pictures.
- [x] iPhone: hide and show in the iOS Simulator's Safari, screenshots attached. The simulator has no camera, so your own small picture is not checked there. Evidence: iPhone 17, iOS 27.2, real presses by an Xcode UI test, a call of two and a group of five; screenshots in `.private/docs/reviews/p1909/`.
- [x] These suites pass: P1711, P1799, P1822, P1825, P1845, P1857, P1862 in `e2e/`, and the P1780 and P1863 unit tests. Evidence: all pass, P1825 run by hand (`P1825_LIVE=1`) and P1799's label check included; P1711 18 of 18 with one leftover test event of a stopped run ignored, whose "Today's event" strip covered the page it measures.
- [x] An independent look at the screenshots against `.claude/rules/visual-qa.md`. Evidence: two looks, reports in `.private/docs/reviews/p1909/`. Faults it found in this change were fixed. Left for the founder's look: the wave mark touches one "Opted in" mark at 320 px in a group, and the third person's small picture beside a shared screen.

## Alternatives Considered

- **A minimise/maximise button, or a row in More** (the founder's first idea): one more control on a screen that was just made calm, for something people already do by tapping.
- **Hide after a few seconds, as video players do:** a first-time user would see Leave and Mute vanish.
- **Hide the small picture too:** the founder's Telegram screenshot keeps it, and seeing yourself is part of the call.

## Related

- [P1857](done/2026-06-10/p1857_calm_call_screen_phone_and_desktop.md): the call screen this changes; D2, D73, D102, D103, D110.
- [P1902](p1902_one_thing_per_step_in_a_listening_round.md): draggable small picture.
- [P1910](p1910_android_floating_call_window.md): the floating window, and the status bar in the Android app.
- [P1845](done/2026-06-10/p1845_plan_limit_notices.md), P1830: notices, button row and real-phone height.
