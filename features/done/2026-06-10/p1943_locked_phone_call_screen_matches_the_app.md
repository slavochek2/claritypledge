---
status: all-done
type: story
rank: 472
workstream: calls
created_date: '2026-12-27'
tags: [calls, android, phone, design]
disclosure: public
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: 76f2870f4d7bf0cff6ccd28e8e96a7b571ccadfe8a72c0f4bc62fda2a3871f38
spec_review_vendors: [gemini]
completed_at: 2026-12-28
---

# P1943: The Android app's locked-phone call screen looks like the call screen inside the app

## Problem

**Situation:** A call reaches the Android app in three ways. With the phone locked, the app draws its own full screen (`IncomingCallActivity`). With the phone in use in another app, Android draws its call banner. With Clarity open, the page draws its full screen (`IncomingCall.tsx`).

**Complication:** The first and the third are both Clarity's, and they look like two products. They were built separately (P1738 Part B, 2026-12-08; P1711, then P1918) and never matched. P1918 gave the page's screen its dock and rings and did not touch the app's own screen.

**Question:** How does the locked screen show the same call screen as the app, without losing anything that makes it work over a lock?

> Founder's intention (2026-12-27): "When a call comes in, people should see one Clarity call screen, whether the phone is locked or the app is open."

What differs, read from the code on 2026-12-27:

| | Locked phone today | Inside the app (the model) |
|---|---|---|
| Buttons | Two full-width bars, Accept above Decline | Two round 64 px buttons with icons in a rounded dock near the bottom, Decline left, Accept right |
| Accept | Blue | Green (Decline is red in both) |
| Ground | rgb(17, 24, 39) | neutral-900, the dock neutral-800 |
| Picture | 120 dp in the upper part | 96 px, centred in the room above the dock |
| No picture | An empty grey circle | The person's initials on blue |
| While it rings | Nothing moves | Three waves around the picture |
| Icons | None | On both buttons; a video call has a camera on Accept and beside the status line |
| Name of the product | The product's name at the top | None |

The words already match.

## Appetite

Blast radius: **normal**. One native screen; the ring, its notification, Accept, Decline and the hand-over to the page are not changed. A mistake here can still cost someone a call, so those are tested again. Reversibility: a git revert before release; after release, a new app version. Decision density: one founder call (the product's name on this screen) and the founder's look at the pictures, both settled 2026-12-27.

## Decisions already made

| # | Date | Decision | Source |
|---|---|---|---|
| D1 | 2026-12-27 | The locked screen changes to match the in-app one, not the other way round: round buttons, colours, order, ground. | Founder |
| D2 | 2026-12-27 | Android's own banner (phone in use, another app open) is out of scope: Android draws it. | Founder |
| D3 | 2026-11-26 | A locked phone shows the caller's name and photo. | P1738 D6 |
| D4 | 2026-12-25 | The call's buttons are one dock from ringing to the call. Look tested and approved by the founder. | P1918 D1, D4 |

**Founder, 2026-12-27: the product's name stays**, written ClarityPledge (one word, P1944, same day), at the top of the locked screen, small and grey, as the one difference, and the look is approved from the side-by-side pictures. Inside the app a person knows where they are; on a locked phone the name is the only thing that says which app is ringing. It stands apart at the top edge, so the picture, name and dock are in the same places with or without it.

## Invariants

- The screen rings over the lock and turns the display on (P1738).
- Accept asks Android to unlock, then opens the chat, where the page answers. A cancelled unlock rings again for what is left (P1738 review round 2).
- Decline works without unlocking and goes through `CallActionReceiver`, which holds the process until it reaches the server.
- The screen closes when the call stops anywhere, for any reason, or reaches its deadline. After Accept, while Android asks to unlock, it waits for the answer to that question instead, as today. One screen per call; a call being answered is never replaced by another ring.
- The picture is fetched in the background, only from the allowed sources (`photoAllowed`, checked when the ring is read), with its size and time limits. No picture, a slow one or a broken one never delays or changes the buttons.
- Green Accept and red Decline are the one exception to the blue-action rule (P1711 D24).

## Solution

Redraw the native screen to the page's phone layout, using the values in `IncomingCall.tsx`, `RoundButton.tsx`, `CallRings.tsx`, `person-avatar.tsx`, `gravatar-avatar.tsx`, `call-screen-copy.ts` and `call-ring` in `index.css` as the source. It stays a native screen: it must draw at once, over the lock, with no page and no network.

Only what the screen shows changes. The code that receives, answers, declines and ends the call stays as it is.

A small automated check reads both sides' real files and compares five texts (Accept, Decline, "is calling you…", "Video call…", "Incoming call from …"), the initials made from a name, and the colours of the ground, the dock, Accept, Decline, the rings and the initials' circle, so a later change to one side is noticed. "ClarityPledge" and the page's own extra words are not compared. The cause of this spec is that nothing did.

## UI Contract

No new words apart from the product's name. 1 px on the page is 1 dp here; text sizes are in sp, so they follow the phone's text size.

**Upright phone (more than 500 dp high)**

- Ground `#171717` (neutral-900), to every edge, behind the status and navigation bars, which are see-through. The bars' own icons are white.
- Everything else is placed between the phone's bars, as the app places its page (`fitBetweenSystemBars` in `MainActivity.java`): 32 dp of room at the top, 24 dp at the sides, at least 32 dp between caller and dock.
- Dock: `#262626` (neutral-800), fully rounded ends, a 1 dp line inside its edge in white at 9%. Padding 14 dp above, 16 dp at the sides, 12 dp under. Two columns 104 dp wide with 32 dp between: 272 dp in all. It stands 28 dp above the phone's navigation bar.
- Decline left, Accept right. Circles 64 dp, `#dc2626` and `#16a34a`. Icons 24 dp, white, the page's own (lucide `phone-off`, `phone`; `video` on Accept in a video call). The word 6 dp under the circle, 12 sp, white at 80%. The circle is what is pressed, as on the page.
- Caller centred in the room above the dock: picture 96 dp, 28 dp, name 20 sp semibold white and at most 288 dp wide, cut with "…", then the status 14 sp in white at 75%. In a video call a 16 dp camera stands 6 dp before the status.
- No picture, or until it arrives: initials by the page's rule (`getInitials`), 30 dp bold white on `#3b82f6`. In dp, not sp: the circle does not grow with the text size, so its letters do not either.
- Rings: three waves, `#93c5fd`, 1.5 dp, 1 s apart, each growing from the picture's edge to 1.5 times its size over 3 s, slowing towards the end, while fading from 40% to nothing. Drawn whole (144 dp at the widest), behind the picture, taking no room and no presses. They stop while the screen is not visible. With animations switched off on the phone: one still ring at 1.25 times, 18%, drawn on purpose, since a switched-off Android animation otherwise jumps to its invisible end.
- "ClarityPledge" (founder decision above): 14 sp, white at 60%, centred, near the top edge under the status bar. It takes no room from the caller; where it would touch the room of the rings around the picture (large text on a short phone), it is not shown. Not shown at 500 dp high or less.

**500 dp high or less (held sideways, small split sizes)**

- One centred column that scrolls when it does not fit: picture, 12 dp, name and status, 16 dp, dock with 56 dp circles and 8 dp padding, the same two columns, 8 dp above and below the whole. No rings, as on the page. Android does not redraw this screen by itself when the phone is turned, so the screen does it: same caller, the picture already fetched, and an Accept already under way stays under way.

**Differences from the page that stay**

- The letters are in the phone's own font; the page's are in Inter.
- The name may take two lines before it is cut, as today on this screen; the page cuts at one. A name that fits one line looks the same.
- On an upright phone the room above the dock scrolls when large text does not fit; the page has no such rule.
- A press shows Android's own ripple. The page has only a pointer's hover colour.
- "End and accept", the blocked-microphone line and "Connecting…" belong to the page and are not drawn here.
- A window 1024 px wide or more gets a card on the page; the locked screen stays full screen.

**Large text and screen readers**

- At the phone's largest text size nothing overlaps and both buttons are whole and pressable; the room above the dock scrolls if the caller does not fit.
- Each button is one control with one name ("Decline", "Accept"); the word under it is not read a second time. The name is read as "Incoming call from …", as today. Rings, initials and icons are not read out; ClarityPledge is.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Accept and Decline change sides and shape for people used to the bars | ACCEPT | They now match the app and Android's own order, and the founder chose it (D1) |
| Drawing under the system bars puts the dock behind the navigation bar on some phones | MITIGATE | Placed from the phone's reported insets, read while locked; checked with navigation buttons and with gestures |
| Endless ring animation costs battery or keeps running unseen | MITIGATE | It stops when the screen is hidden, closed or answering |
| The two screens drift apart again | MITIGATE | The automated check in Solution |
| Version 4 is still in Google's review | ACCEPT | This work stays on main until the founder asks for a push; `/push` raises the version itself |

**Non-Goals**

- Do NOT change `IncomingCall.tsx` or its parts, except a comment that names the native twin.
- Do NOT change Android's call banner, the ringtone, the notification, the push message or anything on the server.
- Do NOT edit the app's version number or name, or touch the version in review.
- Do NOT load the page inside the lock screen.

## Acceptance Criteria

- [x] On a real locked phone, a voice call shows the screen in the UI Contract, with a caller photo and without one, and two pictures, locked and in-app, from the same caller and phone agree on every line of the UI Contract apart from its listed differences.
- [x] The same for a video call, with the camera icon on Accept and beside "Video call…".
- [x] Accept on the locked phone asks to unlock, opens the chat, and the call connects.
- [x] Decline on the locked phone ends the call without unlocking, and the caller sees "Call declined".
- [x] When the caller gives up, and when nobody answers, the screen closes by itself.
- [x] Held sideways, on a small screen size, and at the largest text size, the caller is readable and both buttons are whole and work.
- [x] A screen reader reads the caller and the call type and finds two buttons, "Decline" and "Accept". Checked in what Android hands to a screen reader; not heard in TalkBack.
- [x] With a photo address that never answers, the screen appears at once with initials and both buttons work.
- [x] The founder has decided about the product's name on this screen and approved the side-by-side pictures. Both on 2026-12-27.

**How this was checked (S22 Ultra, 2026-12-28)**

- Real calls to the locked phone, without a caller photo (`e2e/p1943-locked-call.spec.ts`): voice accepted and connected, video declined, caller gave up, nobody answered (closed after about 42 s).
- Made-up calls on a temporary build that differs only in letting the computer open the screen and in one photo address that never answers: the caller photo, voice and video, over the lock; the photo that never answers, and sideways, each with Accept (the unlock question appears) and Decline (closes, still locked).
- The same temporary build over the lock, at the largest text size, at normal width and at 320 dp wide: Accept and Decline pressed, each did its job.

## Done-When

- [x] The automated check passes, and fails when a colour or a word is changed on one side only.
- [x] The app's existing native unit tests and both builds (test app, store app) pass.
- [x] Ready for the next app version: rebased onto main on 2026-12-28, checks and builds pass there. After the merge it stays unpushed until the founder says so.

## Alternatives Considered

- **Show the page's own screen over the lock.** One screen instead of two, but it needs a page load, a session and a network before anything appears, while the phone is already ringing. Rejected: it adds a failure mode to the moment that must not fail.
- **Change the in-app screen to match the locked one.** Rejected by the founder (D1).

## Related

P1738 (the app and its ring), P1918 (the dock and rings), P1921 (what the page shows after Accept), P1711 (direct calls), P1940 (open: hand-over after a refused microphone, page side only), P1941 (open: floating window, page side only).
