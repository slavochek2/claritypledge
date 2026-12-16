---
status: in-progress
type: story
rank: 424
workstream: live
created_date: '2026-12-16'
tags: [calls, call-bar, navigation, prototype]
disclosure: public
delivery_stage: dev
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
spec_review_hash: dd07181e717b870692e7d30420261a9467dd082034d5e351cfedf5caffe40451
spec_review_vendors: [gemini, openrouter]
---

# P1863: The green call bar is full width everywhere and clearly leads back to the call

## Problem

**Situation:** When you leave the call screen during a call (you open a chat or a link), a green bar at the top is the way back. Tapping the chat's name on it returns to the call. Mute and Leave are on the right.
**Complication:** In a video call on 2026-12-16 a tester did not see the bar as the way back. They looked for an X or an arrow. "Tap to return" is small print under the name, and nothing on the bar looks like a button that returns. On the transcribe room page the bar is also short: it stops at the width of the text column.
**Question:** What should the bar look like so a person who has never seen it knows at once how to get back to the call, on a phone and on a desktop?

> Founder framing, verbatim: "the thing with green banner when you exit .. how we improve that.. its weird especially on the transcribe room page because there its inconsistently short"

> "on the green bar we make it full everywhere. But do we keep it green?"

> "the next session can show us different experiences in /tree to select from how to do it better"

Tester, 2026-12-16, translated from German: "You have to press that green bar at the top to get back to the video. Only you do that. Everywhere else there's an X somewhere, or an arrow."

## Appetite

Blast radius: medium. Every minimised call shows this bar, but the call itself does not change. Reversibility: high, a git revert; no database change. Decision density: one real choice, made by looking at a prototype.

## What other apps do

| App | When you leave the call screen |
|---|---|
| Telegram Desktop | A thin bar (38 px) at the top of the window. Microphone left, name in the middle, "End call" right. Pressing the middle returns. Blue in the default theme, grey while muted. Read in its source, 2026-12-16. |
| WhatsApp on a phone | A bar at the top with mute and end call on it. Before May 2024 you tapped the green status bar. Source: WABetaInfo, beta notes; final look not checked. |
| WhatsApp on a desktop | Look not verified: the app could not be opened for viewing on 2026-12-16. The Mac app (26.49.74) ships the words "Call in progress", "Click to return", "Tap to return" and "Current video call, minimized", so it has a minimised call with a worded way back. Where and how these are drawn is unknown. |

So a bar at the top is a known pattern and it does not have to be green. Neither source shows a bar with a labelled return button. Our tester needed one.

## Solution

Two stages. Stage 2 starts only after the founder has picked.

### Stage 1: a clickable prototype at `/tree/call-bar` (development only, fake data)

Three versions, on a phone and a desktop width, each shown over a chat page, the transcribe room, the live session, the principle screen and an ordinary page:

| Version | What it is |
|---|---|
| A. Clear button | Today's bar, full width, with a visible "Return to call" button with an arrow instead of the small print |
| B. Arrow on the left | A thinner bar in Telegram's layout: back arrow and name on the left, timer, Mute and Leave on the right; the whole bar is the target |
| C. Bar plus small picture | Version A on a phone. On a desktop, a small picture of the other person stays in the bottom-right corner; pressing it returns to the call. With no video to show (audio call, ringing, group with cameras off) there is only the bar |

A switch changes the colour: today's green or blue. Recommended: green. It is what the bar is now, and blue is the colour of ordinary actions on our pages.

Each version also shows: muted, reconnecting, ringing, someone transcribing, someone waiting to be let in, a lost microphone (no Mute button), the call ended or lost while away (today a grey bar with Rejoin and OK), and a very long name. At 320 px the bar may wrap to a second line, as today; it may not overflow.

`[FOUNDER DECISION: version A, B or C]`
`[FOUNDER DECISION: green or blue]`
`[FOUNDER DECISION: the button's look on a coloured bar. The app-wide rule says no white buttons; on green the candidates are a filled blue button or white text with a white border. The prototype shows both. The Mute button is already white while muted: keep that, or change it too?]`
`[FOUNDER DECISION: the words. Proposed: "Return to call", already used in the chat header.]`

### Stage 2: build the picked version in the real bar

"Everywhere" means every place the bar is drawn today:

| Place | Width today, read from code | Change |
|---|---|---|
| Ordinary pages and chats | Full width of the content, beside the sidebar | New look |
| Transcribe room: join, running and ended views | Limited to the 672 px text column | Full width of the content, new look |
| Live session screen | Full width of the screen's column | New look |
| Pages without our layout | Full width | New look |
| The principle screen opened inside a call | Full width, with its own fallback bar when the call has ended | New look, both the bar and the fallback |

"Full width" means, edge to edge: the area beside the sidebar where the sidebar shows, and the whole window everywhere else, including the principle screen.

The transcribe room needs care. Its column carries the width limit and the space that clears the top navigation in one element, so moving the bar out of it would put the bar under the navigation. Separate the two. The recording upload notice is drawn in the same slot and becomes full width too. The grey "call ended" bar also becomes full width; its wording stays.

If version C is picked, stage 2 builds only its bar. The small picture gets its own spec: it would cover page content and keeps receiving video.

## Invariants

- Exactly one call bar is on screen while a call is minimised, never two and never none (P1711).
- The way back opens the call screen, except on the principle screen inside a call, where it closes that screen.
- The bar never covers page content or the transcript bar, and never pushes a full-height page's bottom controls off the screen (P1711 D8).
- During a live call Mute and Leave stay one press away. While ringing, Cancel does.
- A minimised call that is being transcribed still says who is transcribing; any transcript warning still brings the transcript bar back (2026-11-28, P1711).
- Pressing the bar while someone waits to be let in opens the call on People (P1825).
- The principle screen inside a call goes back through the same bar as a minimised call (P1725 UAT round 2).
- No white or grey action button (2026-11-13), unless the founder decides otherwise for this bar above.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A labelled button, Mute, Leave and a long name do not fit at 320 px | MITIGATE | The prototype shows 320 px with a long name; the name is cut first, never the timer or the button |
| Version C keeps receiving video while the call is minimised, which uses call data | DEFER | Its own spec, with a Cost Budget (`docs/technical/metered-services.md`) |
| P1857 changes the call screen at the same time | MITIGATE | P1857 does not list this bar. Build on whichever has shipped first |
| One tester is little evidence | ACCEPT | The small print is visible on inspection, and the short bar is a plain inconsistency |

**Non-Goals**

- Do NOT change the call screen itself; P1857 owns it.
- Do NOT change what minimises a call.
- Do NOT change the floating window (Pop out).
- Do NOT import anything from `src/app/tree/` into production code.

## Acceptance Criteria

Stage 1
- [ ] `/tree/call-bar` shows versions A, B and C at phone and desktop widths, over the five kinds of page, with the colour switch and the listed states.
- [ ] The founder has picked a version, colour, button look and words, and they are written into this spec.

Stage 2
- [ ] During a minimised call, the bar's left and right edges match the area defined under "Full width" on every place in the table, measured at 1440 px, 375 px and 320 px.
- [ ] The picked way back is visible without reading small print, and pressing it returns to the call from every place in the table.
- [ ] In the transcribe room the last control is fully on screen with the bar and its transcribing line showing, and the page does not move when there is no call.
- [ ] Every state listed in stage 1 shows correctly, with no sideways overflow at 320 px.
- [ ] On a real Android phone the bar and the page's bottom controls are both visible.
- [ ] In the founder's check, one person who has never seen the bar leaves a call and returns on the first try without help.

## Related

- P1711: the bar's origin (D8, D24), shipped
- P1725: the same bar over the principle screen, shipped
- P1857: the new call screen; keeps chat inside the call, which removes one common reason to see this bar
