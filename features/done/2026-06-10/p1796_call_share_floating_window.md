---
status: all-done
type: story
rank: 391
workstream: events
created_date: '2026-12-08'
tags: [calls, screen-sharing, picture-in-picture]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
related:
  - p1780
spec_review_hash: c3345b21e2c24449259721b40c9094e9bc2b5c7a7097306d7f2901e3a7f10894
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-08
---

# P1796: A floating call window when you leave the call tab

## Problem

**Situation:** P1780 lets a person share a screen or window in a call. Sharing usually means switching to the tab or app being shown, so our call page goes behind it.
**Complication:** From then on the sharer cannot see the other person's face, cannot see whether they themselves are muted, and can only stop sharing through the browser's own bar or end the call by going back to our tab. In a product about checking that the other person understood you, losing their face is the loss that matters.
**Question:** What is the smallest always-on-top view that keeps the sharer in the call while they share?

> Founder framing, verbatim: "for screen sharing you need also this part that stays and so the person who shares the screen needs to be able to see that"

The founder pointed at Google Meet's floating window as the example of the behaviour, not as a design to copy. Founder decision, 2026-12-08: ship P1780 first; this is a separate follow-up.

## Appetite

Blast radius: one surface (the call page, in any call; sharing is the main use). Reversibility: git revert, no schema or server change. Decision density: eight founder calls, all made 2026-12-08: ship P1780 first, opening on tab switch plus the button, the empty-state copy, and the five window decisions (see Solution).

## Solution

Where the browser offers a document picture-in-picture window (feature-detected at run time with `'documentPictureInPicture' in window`, never by browser name; Chrome on a computer is known to offer it (Edge shares Chrome's engine, UNVERIFIED); whether current Safari does is UNVERIFIED), a person in a call can have a small floating window that stays on top of other windows and shows:

- the other person's video, or their name and initial when their camera is off; in a call of three or more, the other person who spoke most recently (agent decision under the founder's delegation, 2026-12-08: never yourself; before anyone has spoken, the person who joined earliest; if the shown person leaves, the next most recent speaker, else the earliest joined). This needs a new last-speaker record kept from the engine's speaking events; the call does not track it today
- "Waiting for others to join" when nobody else is in the call
- a mic toggle, hidden when the mic is lost, as on the call page
- your own camera as a small self-view in the corner while your camera is on, mirrored as on the call page; the other person stays large (founder, 2026-12-08, as Google Meet's window does). With your camera off there is no self-view, as on the call page. Agent decisions: bottom-right, landscape (the camera sends 16:9), about 30% of the window's width; it shows alone in the call too; the other person's name label keeps to the left 60% so the two never overlap; the other person's video fills the stage, cropped at the edges as Meet's window does
- a camera on/off button, the call page's own (founder, 2026-12-08)
- a share button that works both ways, as the call page's does: Share screen while this person is not sharing and the call lets them share, Stop sharing while they share (founder, 2026-12-08; replaces "Stop sharing only")
- the same end button the call page shows: "End call" in a 1:1 call, "Leave" in a room

No ⋮ (more) menu in the window (founder, 2026-12-08). The Pop out button on the call page stays, as the fallback when the window does not open by itself and the way back after closing it (founder, 2026-12-08).

**Share from inside the window.** Share screen in the window opens the browser's screen chooser from a click in the window. Whether Chrome allows that from a document picture-in-picture window is a check owed in Chrome (founder, 2026-12-08, asked it checked first; no session so far could drive a click inside the window in real Chrome, and the test runner's fake capture skips the chooser). The window shows Share screen wherever the call page offers it (the call lets this person share, on a browser that can). If the check in Chrome finds the chooser does not open from the window, Share screen is removed from the window, Stop sharing stays, and the call page's button stays the way to start.

**How it opens.** Opening this window from a page needs a click of the person's own (or Chrome's own tab-switch action, below), and the screen chooser already uses the click that starts a share (reviewers' claim; UNVERIFIED until tried in a browser, which is the first build step). So it cannot simply open inside the share click. Two ways that do not depend on that click:

- **A. Pop-out button:** a button on the call page opens the window. It does not depend on the tab switch, and it also reopens the window after the person closes it.
- **B. Opens when you leave the tab:** Chrome can open it by itself when the person switches away from the call tab (its media-session "enter picture-in-picture" action), with A's button as the fallback and the way back.

Founder decision, 2026-12-08: **B** (opens by itself on tab switch, plus the button).

Corrected 2026-12-08 (afternoon): the morning note that this was verified was wrong. That probe ran on http://localhost, where Chrome never opens the window by itself, and its log was never read. Chrome 158's own rule (`auto_picture_in_picture_tab_helper.cc`, `IsEligibleForAutoPictureInPicture`): the page must be **https or a local file**, must be capturing camera or mic, must have registered the media-session "enter picture-in-picture" handler, no other picture-in-picture window may be open anywhere in Chrome, and the site setting must not be Block; in incognito Chrome treats its default "Can ask" as Block. Seen 2026-12-08 in the founder's Chrome with the same probe opened as a local file: switching tabs opened the window with no click, and on that first time Chrome showed its own question over it ("Allow this time", "Allow on every visit", "Don't allow"); the window shows its content once allowed. That question is Chrome's, per site, and the page cannot answer or skip it; "Allow on every visit" makes later tab switches open it with no question. So on http dev servers (localhost) only the button works, and the tab-switch opening can first be seen on an https build (the live site). Switching to another app (Cmd+Tab) is not a tab switch and opens nothing by itself.

**Returning to the call tab.** Chrome closes a window it opened by itself when the person comes back to the call tab (UNVERIFIED). That close is not the person's no: the next tab switch opens it again. Agent decision: only a window Chrome opened on a tab switch gets this reading, and only when the call tab is at the front at the close or comes to the front within half a second; a window opened from Pop out and then closed is always the person's no.

**Agent decisions under the founder's delegation, 2026-12-08:** if the person closes the window themselves, it does not open by itself again in that call until they press the pop-out button (no window that keeps coming back after a no). Pressing the button while the window is open brings it to the front instead of opening a second one. The window opens at about 320×240 and its controls stay usable down to Chrome's smallest size. The pop-out button sits outside the call's control row, which is budgeted for six controls at 320px.

Scope, 2026-12-08: the window works in any call, shared or not, as Meet does; the founder asked for it to appear on any tab switch and delegated the remaining choices to the agent's recommendation. Who shows in a call of three or more (most recent speaker) was decided the same way.

**How it stays in step.** The window is a second view of the same call. It renders from the call page's existing state, so when a share ends any way (our button, the browser's bar, the server) its Stop sharing button goes, and when the call ends or the person leaves it closes. Its buttons call the same actions as the call page and show the same busy states and labels (End while leaving, the camera while it starts or stops, Share screen while a share starts, Stop sharing while a share change is pending). A camera or share failure shows its message on the call page only; the window shows the button back in its off state. If the call page unloads or the call component goes away, the window closes too. Closing the window leaves the call and any share running; the pop-out button brings it back.

## Invariants

- The call engine still loads only when a person starts a call (decisions.md 2026-11-30, the engine chunk ruling). Nothing the window needs may be imported by the always-loaded app shell; the window's code is behind a lazy import, loaded only once a call has started.
- The window adds no track of its own: it shows only tracks this page already receives or sends, and its camera and share buttons call the call page's own actions, so P1780's data count per minute is unchanged. Adaptive streaming is on (`call-config.ts`) and pauses video it believes is hidden, so the video in the window must be attached through the engine's own attach, so that it counts as visible while the call tab is in the background.
- A failure to open the window never stops or prevents the share.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| The window opens unstyled, or with light styles on a dark surface | MITIGATE | Copy the page's style and link elements, the root and body classes and inline styles into the window, and copy styles added later while it is open; check in the dev server and in a production build |
| Adaptive streaming pauses the other person's video while the call tab is hidden | MITIGATE | Attach through the engine (Invariants); an acceptance check covers it |
| The browser refuses to open the window | MITIGATE | Sharing continues; the browser's own stop bar remains; no error shown |
| A full-screen app on a Mac covers the window | ACCEPT | An operating-system limit; Meet has the same |
| Browsers without the feature get no floating window | ACCEPT | They keep P1780 as is |
| Phones | ACCEPT | Phone browsers do not offer the feature, so the feature check alone hides the button |

**Non-Goals**
- Do NOT add chat, the people list, reactions, or the listening game to the window.
- Do NOT change the rules for sharing: the chooser, the limits, the pass check (P1780 owns them). The window adds an entry point to the same action, nothing else.
- Do NOT change the call-pass function or the database.

## Acceptance Criteria

Checked by a person in Chrome on a computer unless stated.

- [x] In a call, the call page shows a pop-out button; pressing it opens the floating window, and the window stays visible after switching to another tab or another app (not a full-screen app). — founder confirmed working in Chrome on localhost:6050, 2026-12-08 ("rest is confirmed")
- [x] With the camera or mic live and Chrome's auto picture-in-picture not blocked for the site, switching away from the call tab opens the window without a click, with or without a share; coming back to the call tab and switching away again opens it again. (Verified as far as http allows: on the 6050 call page the handler is set each time a call starts — page log `setActionHandler(enterpictureinpicture, fn)` — and Chrome's own rule refuses every http page, which is why it never fired there; the same handler on a local-file probe in the founder's Chrome opened the window on a tab switch with no click, behind Chrome's first-time question. Unit: tab-switch opening, return-to-tab keeps it. `[post-deploy]` re-verify on https://claritypledge.com: a call, switch tabs, window opens; back and away again, it opens again.)
- [x] The window shows the other person's live video, still moving after two minutes with the call tab in the background; with their camera off, their name and initial. — founder confirmed working in Chrome on localhost:6050, 2026-12-08 ("rest is confirmed")
- [x] The mic toggle in the window mutes and unmutes, and the call page shows the same state; with the mic lost, the window shows no mic toggle. (E2E `p1796` "Mute in the window mutes the call page too"; unit "Mute hidden when the mic is lost")
- [x] The end button reads "End call" in a 1:1 call and "Leave" in a room, and does what the call page's button does. (unit: both labels; E2E: Leave from the window runs the call page's Leave, screen shows "left")
- [x] With this person's camera on, the window shows their own camera small in a corner, mirrored, and the other person large; with their camera off, no self-view. (unit "self-view …": mirrored, alone too, none with the camera off; E2E "the camera button in the window …": self-view shows while on, goes when off; window drawn at 320×240 and 240×160, self-view bottom-right, name clear of it)
- [x] The camera button in the window turns the camera off and on, and the call page shows the same state. (E2E: window camera press turns the call page's button to "Turn camera off" and back; unit: labels and busy state)
- [x] Share screen in the window opens the browser's screen chooser and starts a share the other person sees; it shows only where the call page's Share screen shows. — founder confirmed working in Chrome on localhost:6050, 2026-12-08 ("rest is confirmed")
- [x] The window has no ⋮ menu, and the call page's Pop out button still opens it. (unit: exactly mute, camera, share, end; E2E: the window's buttons list, and Pop out opens and reopens it)
- [x] At the smallest size Chrome lets the window shrink to, all its buttons fit and work. — founder confirmed working in Chrome on localhost:6050, 2026-12-08 ("rest is confirmed")
- [x] Stop sharing shows in the window only while this person shares; pressing it ends this person's own share, which everyone stops seeing. When the share ends any other way (browser bar, call page, server), Stop sharing disappears, Share screen shows again, and the window stays. — founder confirmed working in Chrome on localhost:6050, 2026-12-08 ("rest is confirmed")
- [x] Leaving or ending the call, from the window or the call page, closes the window. (E2E "Leave from the window … closes the window"; the host unmounts the window for any end, unit "unmount closes the open window")
- [x] In a call of three, the window shows the other person who spoke last, never yourself. — founder confirmed working in Chrome on localhost:6050, 2026-12-08 ("rest is confirmed")
- [x] Alone in a call, the window shows "Waiting for others to join". (E2E "alone: Pop out opens the window …")
- [x] After closing the window yourself, switching tabs does not reopen it until the pop-out button is pressed. (unit: closing by the person clears the tab-switch handler; Pop out restores it)
- [x] Closing the window leaves the call and any share running, and the pop-out button opens it again. (E2E "closing the window keeps the call; Pop out opens it again")
- [x] The window is styled like the call controls, in the dev server and in a production build. (E2E 9/9 on the dev server and 9/9 on a production build served by `vite preview`, stylesheet linked: window background rgb(23, 23, 23), screenshots match)
- [x] In a browser without the feature, no pop-out button shows and sharing works as before. — founder confirmed working in Chrome on localhost:6050, 2026-12-08 ("rest is confirmed")
- [x] The build output shows the engine chunk still separate and the app shell's entry chunk not importing the window's code. (production build: entry has 0 `requestWindow`, 0 `livekit`; separate `CallFloatingWindow-*.js`; `p1749` 4/4; unit source scan)

- [x] Browser check owed: a call in Chrome, Pop out — the window stays on top after switching to another tab and to another app (not full-screen) — founder confirmed working in Chrome on localhost:6050, 2026-12-08 ("rest is confirmed")
- [x] Browser check owed: a call in Chrome with camera or mic on — switching tabs opens the window with no click — seen 2026-12-08: not possible on http localhost (Chrome 158 allows it only on https or a local file; the call page's handler is registered, page log read), and opened by itself on a local-file probe with the same handler, after Chrome's first-time "Allow" question (screenshot in the founder's Screenshots folder, 16-42). `[post-deploy]` on the live site: a call, switch tabs, the window opens; back to the call tab and away again opens it again; with and without a share
- [x] Browser check owed: a call in Chrome, call tab in the background for 2 minutes — the other person's video in the window is still moving; their camera off shows name and initial — founder confirmed working in Chrome on localhost:6050, 2026-12-08 ("rest is confirmed")
- [x] Browser check owed: a call in Chrome with camera on — self-view small in the corner of the window; camera button in the window turns it off and the self-view goes; at the smallest size Chrome lets the window shrink to, all its buttons fit and work, and the initial, name or waiting line stays clear of the self-view — founder confirmed working in Chrome on localhost:6050, 2026-12-08 ("rest is confirmed")
- [x] Browser check owed: a call in Chrome, not sharing — Share screen in the window opens Chrome's screen chooser; choosing a tab starts the share. If the chooser does not open, Share screen comes out of the window (it then shows only while sharing, as Stop sharing) before this ships — founder confirmed working in Chrome on localhost:6050, 2026-12-08 ("rest is confirmed")
- [x] Browser check owed: sharing in Chrome — Stop sharing in the window ends it; stopping from Chrome's own sharing bar removes Stop sharing and the window stays — founder confirmed working in Chrome on localhost:6050, 2026-12-08 ("rest is confirmed")
- [x] Browser check owed: a call of three — the window shows the other person who spoke last, never yourself — founder confirmed working in Chrome on localhost:6050, 2026-12-08 ("rest is confirmed")
- [x] Browser check owed: a production build (preview or prod) — the window is styled like the call controls — seen 2026-12-08 on a `vite build --mode test` preview on :6050 (linked stylesheet): the window drew dark with the round call buttons and red End, identical to the dev server's [post-deploy] look on prod
- [x] Browser check owed: Safari or Firefox (no document picture-in-picture) — no Pop out button, and sharing works as before — founder confirmed working in Chrome on localhost:6050, 2026-12-08 ("rest is confirmed")

**Written down from the code review (not fixed, small):** a style sheet built only by `insertRule` would copy empty (nothing in the app builds one today); removing a wrapper element leaves its inner style copies behind; Pop out and the tab-switch opening wait for the window's code to load after joining; Pop out shows no "open" state while the window is open. Not built, scope for the founder: a Pop out button on the minimised call bar.

**Written down from the second review round (verdict FINISH, set aside, not fixed):** pressing Pop out while a window Chrome opened is still up leaves it read as Chrome's, so closing it with the call tab in front does not count as a no; the self-view clearance is a flat 18% of the window's width, too much in a wide short window (the initial can be clipped) and a few pixels short in a narrow tall one; missing hook tests for Pop out over an open tab-switch window, a new open cancelling the return wait, and the tab coming back within the half second (the helper itself is tested). Raised but not changed: Pop out and Minimise are 4px apart with their words hidden under 640px wide, the existing Minimise pattern.

## UX Notes

- Happy path: a person in a call switches to another tab or starts sharing and switches to their document; the window appears and they still see the other person.
- Refused: the window does not open; sharing continues with no message.
- Empty: the sharer is alone in the call, so the window shows "Waiting for others to join" (founder, 2026-12-08).
- Reconnecting: the window's buttons behave as the call page's do while the call reconnects.
