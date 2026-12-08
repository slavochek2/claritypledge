---
status: week
type: story
rank: 391
workstream: events
created_date: '2026-12-08'
tags: [calls, screen-sharing, picture-in-picture]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
related:
  - p1780
---

# P1796: A floating call window when you leave the call tab

## Problem

**Situation:** P1780 lets a person share a screen or window in a call. Sharing usually means switching to the tab or app being shown, so our call page goes behind it.
**Complication:** From then on the sharer cannot see the other person's face, cannot see whether they are muted, and can only stop sharing through the browser's own bar or end the call by going back to our tab. In a product about checking that the other person understood you, losing their face is the loss that matters.
**Question:** What is the smallest always-on-top view that keeps the sharer in the call while they share?

> Founder framing, verbatim: "for screen sharing you need also this part that stays and so the person who shares the screen needs to be able to see that"

The founder pointed at Google Meet's floating window as the example of the behaviour, not as a design to copy. Founder decision, 2026-12-08: ship P1780 first; this is a separate follow-up.

## Appetite

Blast radius: one flow (a person sharing, in a call). Reversibility: git revert, no schema or server change. Decision density: three founder calls, all made 2026-12-08 (see Solution).

## Solution

Where the browser offers a document picture-in-picture window (feature-detected at run time with `'documentPictureInPicture' in window`, never by browser name; Chrome and Edge on a computer are known to; whether current Safari does is UNVERIFIED), a person in a call can have a small floating window that stays on top of other windows and shows:

- the other person's video, or their name and initial when their camera is off; in a call of three or more, the person who spoke most recently
- a mic toggle, hidden when the mic is lost, as on the call page
- Stop sharing, only while this person is sharing
- the same end button the call page shows: "End call" in a 1:1 call, "Leave" in a room

**How it opens.** Opening this window needs a fresh click, and the screen chooser already uses the click that starts a share (reviewers' claim; UNVERIFIED until tried in a browser, which is the first build step). So it cannot simply open inside the share click. Two ways that do not depend on that click:

- **A. Pop-out button:** a button on the call page opens the window. It always works, and it also reopens the window after the person closes it.
- **B. Opens when you leave the tab:** Chrome can open it by itself when the person switches away from the call tab (its media-session "enter picture-in-picture" action), with A's button as the fallback and the way back.

Founder decision, 2026-12-08: **B** (opens by itself on tab switch, plus the button).

Scope, 2026-12-08: the window works in any call, shared or not, as Meet does; the founder asked for it to appear on any tab switch and delegated the remaining choices to the agent's recommendation. Who shows in a call of three or more (most recent speaker) was decided the same way.

**How it stays in step.** The window is a second view of the same call. It renders from the call page's existing state, so when a share ends any way (our button, the browser's bar, the server) its Stop sharing button goes, and when the call ends or the person leaves it closes. Its buttons call the same actions as the call page and are disabled the same way while leaving or reconnecting. If the call page unloads or the call component goes away, the window closes too. Closing the window leaves the call and any share running; the pop-out button brings it back.

## Invariants

- The call engine still loads only when a person starts a call (decisions.md 2026-12-01, the engine chunk ruling). Nothing the window needs may be imported by the always-loaded app shell; the window's code loads with the call code.
- The window shows only tracks the sharer already receives and publishes nothing, so P1780's data count per minute is unchanged. Adaptive streaming is on (`call-config.ts`) and pauses video it believes is hidden, so the video in the window must be attached through the engine's own attach, so that it counts as visible while the call tab is in the background.
- A failure to open the window never stops or prevents the share.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| The window opens unstyled, or with light styles on a dark surface | MITIGATE | Copy the page's style and link elements and the root element's classes into the window; check in the dev server and in a production build |
| Adaptive streaming pauses the other person's video while the call tab is hidden | MITIGATE | Attach through the engine (Invariants); an acceptance check covers it |
| The browser refuses to open the window | MITIGATE | Sharing continues; the browser's own stop bar remains; no error shown |
| A full-screen app on a Mac covers the window | ACCEPT | An operating-system limit; Meet has the same |
| Browsers without the feature get no floating window | ACCEPT | They keep P1780 as is |
| Phones | ACCEPT | Phones cannot share (P1780), so they never see the button |

**Non-Goals**
- Do NOT add chat, the people list, reactions, or the listening game to the window.
- Do NOT change how sharing starts, stops or is limited (P1780 owns that).
- Do NOT change the call-pass function or the database.

## Acceptance Criteria

Checked by a person in Chrome on a computer unless stated.

- [ ] In a call, the call page shows a pop-out button; pressing it opens the floating window, and the window stays visible after switching to another tab or another app (not a full-screen app).
- [ ] Switching away from the call tab opens the window without a click, with or without a share.
- [ ] The window shows the other person's live video, still moving after two minutes with the call tab in the background; with their camera off, their name and initial.
- [ ] The mic toggle in the window mutes and unmutes, and the call page shows the same state; with the mic lost, the window shows no mic toggle.
- [ ] The end button reads "End call" in a 1:1 call and "Leave" in a room, and does what the call page's button does.
- [ ] Stop sharing shows in the window only while this person shares; pressing it ends the share for everyone. When the share ends any other way (browser bar, call page, server), Stop sharing disappears and the window stays.
- [ ] Leaving or ending the call, from the window or the call page, closes the window.
- [ ] In a call of three, the window shows the person who spoke last.
- [ ] Closing the window leaves the call and any share running, and the pop-out button opens it again.
- [ ] The window is styled like the call controls, in the dev server and in a production build.
- [ ] In a browser without the feature, no pop-out button shows and sharing works as before.
- [ ] The build output shows the engine chunk still separate and the app shell's entry chunk not importing the window's code.

## UX Notes

- Happy path: a person in a call switches to another tab or starts sharing and switches to their document; the window appears and they still see the other person.
- Refused: the window does not open; sharing continues with no message.
- Empty: the sharer is alone in the call, so the window shows "Waiting for others to join" (founder, 2026-12-08).
- Reconnecting: the window's buttons are disabled as the call page's are, until the call is back.
