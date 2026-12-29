---
status: qa
type: story
rank: 488
created_date: '2026-12-29'
tags: [calls, meetings, android, notifications]
disclosure: public
delivery_stage: ship
pipeline_ran: [create-spec, dev, kdd, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: 5d5c10255dc2f9d1d66968fc86089fd0059c56a47b47ce3f8bbfed20d6334565
spec_review_vendors: [gemini, openrouter]
---

# P1965: "Are you still there?" reaches you when you are not looking at the call

## Problem

**Situation:** A person alone in a meeting for 20 minutes is asked "Are you still there?" and has 60 seconds to press **Stay**, or they leave the meeting (P1787, widened to every meeting by P1825).
**Complication:** The question is only a dialog on the call's page, with no sound and no notification. Somebody waiting for guests is usually in another tab, another app, or looking at the small call window. There they get no sign of it, and are out of the meeting a minute later.
**Question:** How does the question reach the person wherever they are, with enough time to answer?

> Founder, 2026-12-29: "when a person is alone in the call meet makes a ping .. and the person must go back to tab or app and confirm.. they are there [...] even if i am on desktop on other tab.. on the small window there is a small cta to go back.. then i see countdown and need to say yes i am here.. do we have this already? [...] does it work on android, webapp, and desktop and the popped out windows?"

What happens today, read from the code on 2026-12-29:

| Where the person is | Today |
|---|---|
| On the call's page (desktop, installed web app, phone, Android app) | The dialog with the countdown and Stay |
| Another tab on a computer, or another app covering the browser | The dialog opens in the hidden page. No sound, no notification |
| Another app beside the browser, the call's page still partly showing | The dialog opens there. No sound, no notification |
| The pop-out call window (P1796) | Still reads "Waiting for others to join" |
| The Android app's small window (P1910) | The dialog is behind the window's own picture and not drawn |
| The Android app in the background with no small window, or the phone locked | Only the usual ongoing-call notification |
| A phone browser in the background | Nothing |

Two faults in today's timing, found in review, matter more once people rely on the question from another tab:

- **A short reconnect loses the question.** The page counts someone as alone only while the call is `in-call` (`alone-check-model.ts`, `isAlone`). A reconnect restarts the page's 20 minutes and closes an open question, while the server's clock (`alone_since`) runs on. In a hidden page nothing tells the server, so the person is removed without being asked.
- **A late question promises time that is not there.** The answer time counts from the moment the question appears. In a hidden page that can be late, and the server's limit does not move with it.

## Appetite

- **Blast radius:** medium. It touches every meeting with one person in it, and replaces the server function that ends calls (`chat_call_sweep_call`), which every call depends on.
- **Reversibility:** high for the website, medium for the server function (a second migration), lower for the Android part (an app version people install).
- **Decision density:** low. The founder approved the five parts below on 2026-12-29.

## Solution

Parts 1 to 5 were approved by the founder, 2026-12-29. Part 6 and the fixed end in part 5 come from the spec review (agent decision): without them the question can be lost or promise too much time. "The question" is the existing check: same start (20 minutes alone), same meetings, same Stay.

**1. A sound.** One short sound when the question appears, and once more when 30 seconds are left. It is made with the call sounds' own notes (`call-sound-notes.ts`) but is its own sound (agent decision): the "wants to join" chime would tell a waiting host that a guest has come. Once the question closes, no sound follows. A question that opens with 30 seconds or less left plays only the first.

**2. The pop-out window.** While the question is open, the window shows it in place of whatever line it has for an empty call ("Waiting for others to join", "{name} left the call"): the question, the countdown and **Stay**. Stay works there, without going back to the tab. The call buttons stay where they are. The page's dialog and the window show one and the same question: answering either closes both. While the question is open the person's own camera picture is not drawn in the window, so the question fits; the "muted by the host" line is hidden too, and the chip for waiting guests shows only its number. If the pop-out is not open, it is not opened for this (a browser opens one only on a press or a tab switch).

**3. The Android app's small window.** It shows "Are you still there? Tap to return" in place of the line it shows when nobody else is there. It replaces every such line, "{name} left the call" included. That window has no buttons (P1910). Back in the app, the dialog with the countdown is there.

**4. A notification while the person is not at the call's page.** That means the page is hidden, or its window is not the one in use (another app beside it), or the Android app is away or floating as the small window. Pressing or typing in the pop-out counts as being at the call; the pop-out merely being open beside another tab does not, so the notification comes then too. Leaving the page while the question is open shows the notification then; coming back removes it, and the question stays.
- *Browsers:* only where the person has already allowed notifications; this adds no new permission question. Pressing it brings the tab that holds the call to the front, also with several tabs of the site open and the call minimised. It makes no sound of its own, because part 1 already plays one. It goes away when the question closes for any reason.
- *The Android app, built last:* web pages inside the app cannot show notifications, so the page tells the app and the app shows one, with the phone's notification sound, also on a locked phone, and alerts once more when 30 seconds are left, on the same notification. Pressing it opens the call. The page leaves its own sound out only when the app answers that it has shown the notification with sound; if the app cannot (an older version, notifications off, or a call in progress), the page plays its own. During a call Android replaces a notification's sound with a short tone of its own and does not vibrate (`isInCall` in Android's `NotificationAttentionHelper`), so then both alerts of the notification are silent and both sounds come from the page. The app keeps the phone awake for the answer time only, screen off. App versions without it get everything else here (two minutes, the small window's line, the page's own sounds) and no error. It reaches people with the next app version.

**5. Two minutes to answer** instead of 60 seconds. The end is fixed: 22 minutes after the person became alone or last pressed Stay. A question that appears late shows only the time that is left, and a page that wakes after the end leaves without asking, but not before the call has had 15 seconds to notice a lost connection, and never while it is reconnecting: a guest may have come meanwhile. The server's limit moves from 21 to 22 minutes after the later of "alone since" and the last Stay, so it still ends a meeting whose page is closed. The server change goes live before the website change: the other way round, the server would end the meeting while the page still offers a minute.

**6. A reconnect does not restart the clock.** Someone who was alone before a reconnect, and is alone after it, has been alone the whole time: the 20 minutes go on, and an open question stays open. Someone who turns out to be alone after a reconnect counts from when the reconnect began. For the same reason, a visit shorter than 2 minutes while the page is hidden closes the question but does not restart the 20 minutes: the server looks once a minute and may not have seen the visitor. If that older stretch runs out, the page does not leave by itself, because the server may well have seen the visitor: the server ends the meeting if it did not, and otherwise the page counts 20 minutes from the end of the visit (review round 1: a guest whose connection dropped could cost the host the meeting).

Notes for the build:

- The question's state (seconds left, Stay, "could not reach the server") lives inside `AloneCheckDialog` today. The pop-out and the small window need the same state, not a second timer.
- `closeCallNotice` marks a call's tag as closed for the page's life, and `call-notify-sw.js` answers clicks only for tags starting `call-`. This question can come back every 20 minutes, so it needs its own tag, its own closing, and exactly one click handler. Neither existing handler can find the call's tab: one focuses the first tab of the site, the other goes by address, and a call can be minimised on any address. The worker has to ask its tabs which one holds the call, and focus the first that says yes without waiting for the others.
- `playOnce` in `call-sounds.ts` cannot be stopped once scheduled; the second sound must be.
- After Stay, the page's new 20 minutes count from the press, not from the server's answer, so the page is never behind the server.
- `use-ring-signals.ts` already treats "visible but floating" as not in front (`inFront`). Start from the same test, and add the window's own focus and the pop-out's focus.
- `EventMeetingRoom.tsx` mounts the dialog a second time, for a call of its own outside the app-wide call. It has no pop-out or small window; everything else here applies to it, its tab answering the notification included.
- Android part, first step: during a real call with the phone locked, show a test notification and listen on the speaker, the earpiece and a headset. Android's source says it replaces their sound during a call (part 4); how the page's own sound comes through on a locked phone is not measured yet.
- `p1825-sweep-definition.test.ts` pins `interval '21 minutes'` and changes with the limit.
- **A Stay pressed in the pop-out is sent while the page is hidden.** Rule 3 of [metered-services.md](../docs/technical/metered-services.md) (a hidden tab makes no requests) needs a ninth exception, written in the same change: a person's own press of Stay in the pop-out sends its one `chat_call_still_here` at once, with no automatic retry. It is the same reasoning as exceptions six and eight. The founder approved Stay in the window on 2026-12-29. The automatic "still here" at the start of a stretch stays visible-only.
- The new server function starts from the newest definition of `chat_call_sweep_call` on main at build time (today `20261226162135`), changing only the two 21-minute intervals and the comment.

## Invariants

- The server ends a forgotten meeting without any help from the page (P1787). No part of this makes the page the only thing that ends it.
- The page never shows more time than the server will give, also when the question appears late or after a reconnect.
- Only a person's press counts as Stay. Showing the question, playing the sound, showing or pressing the notification, or coming back to the page does not. (Closing the dialog with Escape, a press beside it, or the phone's Back is a person's press and counts as Stay, as today.)
- A question that runs out leaves without telling the server anything (P1908, decisions.md).
- A person whose others are in breakout rooms is not alone and is not asked (P1908).
- If a sound, a notification or a window is refused, the question and the call go on.
- The Android small window has no buttons (P1910, founder 2026-12-24).

## UX Notes

- **Question open, person at the page:** the dialog as today, plus the sound. No notification.
- **Question open, person elsewhere on a computer:** sound, notification if allowed, and the pop-out if it is open.
- **Question open, Android app away or floating:** one notification with sound from the app (or the page's own sound if the app cannot), and the small window's line if it is open.
- **Stay pressed:** the question closes everywhere and the 20 minutes start again.
- **Stay fails to reach the server:** while time is left the question stays open, and the place it was pressed says so, as the dialog does today.
- **Someone joins:** the question, notification and any pending second sound are gone.
- **Time runs out:** the person leaves the meeting as today, and the notification goes away.
- **Very small pop-out (240 x 160):** the question, countdown and Stay are whole and readable; Stay is at least 40 px high. This holds with the camera on and with the "could not reach the server" line, which takes the question's place.

## UI Contract

| Place | Text |
|---|---|
| Dialog, unchanged but for the time | "Are you still there?" · "You have been alone in this meeting for 20 minutes. You will leave it in {time}." · **Stay** |
| Pop-out | "Are you still there?" · {time} · **Stay** (blue) · after a failed Stay, "Could not reach the server. Press Stay again." in place of "Are you still there?" |
| Android small window | "Are you still there? Tap to return" |
| Notification, browser and app | Title "Are you still there?" · text "You have been alone in this meeting for 20 minutes." |

{time} counts down as minutes and seconds ("1:45"). The notification gives no time, because it can be read later than it was shown. New wording: the small window's line (founder approved), and the dialog's time as "1:45" instead of "60 seconds". New or changed text goes through the languages the site and the app already have.

## Alternatives Considered

- **Copy Meet's small window (a button back to the call).** Rejected: Stay in the window itself saves the trip back.
- **Ask after 10 minutes, as Meet does.** Rejected: the founder chose 20 (P1787), and a host waiting for late guests should not be asked early.
- **Ask in one-to-one and group calls too.** Rejected: they end after 5 minutes alone (P1711, P1793), and that stays.
- **Keep 60 seconds.** Rejected: finding the tab or the phone takes longer than reading a dialog. Meet's help page gives 2 minutes.
- **Send the question from the server as a push.** Not needed: the page is running and knows. It would add a server timer and a message per person.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A hidden page's timers are slowed by the browser, so the question or its second sound comes late | MITIGATE | The end is fixed from the start of the stretch, so a late question shows less time, never too much; both sounds are timed in a real hidden tab over the full 22 minutes |
| The Android page in the background plays no sound or runs late | MITIGATE | Unproven until the phone check. The app keeps the phone awake for the answer time, and its notification shows in any case |
| Two alerts at once (sound and notification), or none | MITIGATE | The browser notification is silent; in the app the page is quiet only once the app confirms its own |
| After a very short visit to a hidden page the question can come with little or no time left | ACCEPT | It follows the server's clock, and only the server ends the meeting then. Rejoin works as today |
| Phone browser in the background, iPhone above all, may stop the page | ACCEPT | Nothing can be shown from a stopped page. The server ends the meeting; Rejoin works as today |
| The person has notifications off or Do Not Disturb on | ACCEPT | Their choice. Sound and the pop-out remain |
| Another open spec (P1956, P1958) replaces the same server function first | MITIGATE | Start from the newest definition on main; `p1825-sweep-definition.test.ts` checks the definition |

**Non-Goals**

- Do NOT change when the question is asked, or which calls ask it.
- Do NOT change the 5-minute rule of one-to-one and group calls.
- Do NOT add a permission question, a setting to turn this off, or a Stay button inside a notification.
- Do NOT add buttons to the Android small window, or open one for a person who was alone from the start.

## Cost Budget

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | Visible page, as today: 1 as a stretch alone starts, then 2 per Stay (the press, and the new stretch). Hidden page: 1 per Stay, new | at most 1 + 3 Stays x 2 = 7 per person alone (one question per 20 min) | 1 + 2 Stays x 2 = 5 |
| Egress | 1 request x about 1 KB (a true or false with headers; estimate) = 1 KB | 7 x 1 KB = 7 KB | 5 x 1 KB = 5 KB |
| Log lines | 1 request x 1 = 1 | 7 x 1 = 7 | 5 x 1 = 5 |
| LiveKit participant-minutes | 1 person x 1 extra minute = 1 per question nobody answers | at most 1 per abandoned meeting | 0: the server test sets the times back instead of waiting |

The server function runs as often as today and reads the same rows. Sounds and browser notifications are local and free.

1. **Fits the plan limit today?** Yes. Extra minutes per month = abandoned meetings x 1, against the LiveKit row's 5,000 participant-minutes a month; each such meeting can already use 21. Extra Supabase traffic = Stays pressed from a hidden page x 1 KB, against the 5 GB row.
2. **Fits at 10x?** Yes. An abandoned meeting goes from at most 21 minutes to at most 22, so at any scale the change adds at most 1/21 to what those meetings already use.
3. No upgrade needed.

## Acceptance Criteria

- [x] Alone in a meeting for 20 minutes with the call's page in front: the dialog appears with a sound, counts down from 2:00, and a second sound plays at 0:30. Seen in a real call on TEST with the page's clock moved on; both sounds played on time in the 20-minute measurement below.
- [x] With another tab in front and the pop-out open: the pop-out shows the question, the countdown and Stay. Pressing Stay there keeps the person in the meeting past 22 minutes without opening the call's tab, and closes the dialog too. A real press in a real call on TEST; the first try found the pop-out taking no presses at all while the dialog was open (it copied that from the page), fixed here.
- [x] With another tab in front and notifications allowed: a notification appears; pressing it brings the call's tab forward with the question still open, also with a second tab of the site open and the call minimised. The same with another app in use beside the call's window. With notifications not allowed: no permission question, and the sound still plays. In a real call on TEST with two tabs at the same address, the press chooses the tab with the call and asks the browser to bring it forward. A test cannot make the browser really do that (it takes a person's press). [post-deploy] Press a real one once.
- [x] Someone joining, a Stay, or time running out removes the question, its notification and the second sound everywhere.
- [x] A second question 20 minutes after a Stay alerts in all the same places again.
- [x] A connection that drops for a few seconds and comes back, before the question or while it is open, does not lose it: the person is still asked at 20 minutes, or still sees it with the right time.
- [x] In the Android app, after the other person has left while the call floats: at 20 minutes alone the small window reads "Are you still there? Tap to return", and going back to the app shows the dialog with the time that is left. Checked on a phone. — founder: ship unseen, [post-deploy] look on a phone, before the new app version goes out to everyone.
- [x] In the new Android app version, away from the app and with the phone locked: one notification, and one sound when the question appears and one at 0:30, never two at once (during a call they come from the page, part 4); pressing it opens the call. An older app version shows no notification and no error. Checked on a phone. — founder: ship unseen, [post-deploy] look on a phone, before the new app version goes out to everyone.

## Done-When

- [x] On TEST, a meeting with one person is kept at 21 minutes and ended past 22 with no Stay; a Stay inside the last 22 minutes keeps it; one-to-one and group calls still end after 5 minutes alone (the P1787, P1793 and P1825 integration tests, updated). 8 of 8 passed on a TEST lane.
- [x] A test reads the server's limit from the newest `chat_call_sweep_call` and fails if the page's 20 minutes plus the answer time exceed it. Another fires the question 60 seconds late and sees 1:00 left, not 2:00.
- [x] A test with a hidden page and a reconnect at minute 10 gets the question at minute 20; one with a reconnect while the question is open keeps it; one with a 20-second visit at minute 10 is asked at minute 20.
- [x] In a real browser tab, hidden for the whole 20 minutes, the question's sound and notification come within 60 seconds of the 20-minute mark, and the second sound before the end; the measured times are written here. Measured in Chromium 159 (example page, a live microphone and a connected stand-in for the call): the question, the first sound and the request for the notification 0.4 s after 20:00, the second sound 89.8 s later, 30 s before the end. In two earlier runs the hidden page was replaced after 9 and 12 minutes and measured nothing; with the browser's unloading of background tabs switched off, and the stand-in call connected, it stayed. The likely cause is that unloading on a computer short of memory, not proven.
- [x] Tests cover a guest who drops soon after coming to a hidden page, a guest whose connection drops again and again, a page that wakes after the end with a guest in the meeting, and time running out during a reconnect: the host is not taken out.
- [x] Tests cover a failed Stay from the pop-out, two Stays at once from both places, and no sound or notification while others are in breakout rooms.
- [x] metered-services.md carries the ninth exception.
- [x] The pop-out is checked at 320 x 240 and 240 x 160 with the camera on and with the failed-Stay line, and the dialog at 375 px, 320 px and desktop. Measured again on the final code, also with 12 guests waiting: nothing cut or overlapping.

## Related

- [P1787](done/2026-06-10/p1787_calls_and_event_meetings_long_enough.md) (the question), [P1825](done/2026-06-10/p1825_meeting_admission_like_google_meet.md) (every meeting), [P1796](done/2026-06-10/p1796_call_share_floating_window.md) (pop-out), [P1910](done/2026-06-10/p1910_android_floating_call_window.md) and [P1941](done/2026-06-10/p1941_floating_call_window_opens_in_every_call.md) (Android window), [P1908](done/2026-06-10/p1908_breakout_rooms_in_calls.md) (breakout rooms), [P1920](done/2026-06-10/p1920_red_button_ends_a_one_to_one_call_for_both.md) (a press from a hidden page)
- [Google Meet Help](https://support.google.com/meet/answer/7290456): asks after 10 minutes, 2 minutes to answer (read through a search summary, 2026-12-29)
