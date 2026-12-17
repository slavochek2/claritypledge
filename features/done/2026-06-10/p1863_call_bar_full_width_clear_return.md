---
status: all-done
type: story
rank: 424
workstream: live
created_date: '2026-12-16'
tags: [calls, call-bar, navigation, prototype]
disclosure: public
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
spec_review_hash: 9a2522fbb4db5b33f1554b8670d8660570fa85d5d803ecfb30e98b93dd0763bd
spec_review_vendors: [gemini]
completed_at: 2026-12-17
---

# P1863: The call bar is full width everywhere and clearly leads back to the call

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

Two stages. Stage 1 is done and the founder has picked; stage 2 is what is left to build.

### Stage 1: a clickable prototype at `/tree/call-bar` (development only, fake data)

Three versions, on a phone and a desktop width, each shown over a chat page, the transcribe room, the live session, the principle screen and an ordinary page:

| Version | What it is |
|---|---|
| A. Clear button | Today's bar, full width, with a visible "Return to call" button with an arrow instead of the small print |
| B. Arrow on the left | A thinner bar in Telegram's layout: back arrow and name on the left, timer, Mute and Leave on the right; the whole bar is the target |
| C. Bar plus small picture | Version A on a phone. On a desktop, a small picture of the other person stays in the bottom-right corner; pressing it returns to the call. With no video to show (audio call, ringing, group with cameras off) there is only the bar |

A switch changes the colour: today's green or blue. The founder picked blue (below).

Each version also shows: muted, reconnecting, ringing, someone transcribing, someone waiting to be let in, a lost microphone (no Mute button), the call ended or lost while away (today a grey bar with Rejoin and OK), and a very long name. At 320 px the bar may wrap to a second line, as today; it may not overflow.

### Founder's picks (2026-12-16, after using the prototype)

- **Version B**, the thin bar with the arrow on the left. Everything on the bar except Mute and Leave returns to the call.
- **Blue** (`bg-blue-700`), not green. A full-width bar with the red Leave on it is not mistaken for an ordinary button, and the colour rules keep green for success.
- **The words "Return to call"** next to the arrow, replacing "Tap to return".
- Mute stays white while muted, as today: an exception to the no-white-buttons rule, for this bar only.
- The look of a separate return button no longer applies: B has none.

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

The transcribe room needs care. Its column carries the width limit and the space that clears the top navigation in one element, so moving the bar out of it would put the bar under the navigation. Separate the two: the bar sits directly under the navigation with no gap above it, as on other pages, and the 1rem the column adds under the navigation moves below the bar. With no call on, nothing on the page may move. Keep the 8 px gap below the bar that `e2e/p1711-chat-calls.spec.ts` measures. The layout already makes room for the sidebar. The recording upload notice is drawn in the same slot and becomes full width too. The grey "call ended" bar also becomes full width; its wording stays.

**The look to build** (drawn as version B in `src/app/tree/call-bar/mock-bars.tsx`, `RowB`; copy the look, never import it):

| Part | Desktop | Phone (below 640 px) |
|---|---|---|
| Row | One line, at least 48 px high, `bg-blue-700`, white text | The same |
| Left | Arrow (24 px), then "Return to call" in semibold | The same |
| Name and status | On the same line after the words: name, then timer or status, then "N waiting" | On a smaller second line under the words |
| Right | Mute, then Leave (Cancel while ringing), 40 px each | The same |
| Too little room | The name is cut first; the words, the timer or status and "N waiting" never are | The same |

The screen-reader name of the return button is "Return to call: {name}", followed by `pillWaitingText` as it is (" · 2 waiting") when someone waits. Use the existing `CALL_HEADER_COPY.returnToCall` string and remove `CALL_SCREEN_COPY.tapToReturn` once nothing reads it.

Details that differ from the prototype drawing or are easy to miss:

- Pressable area: everything left of Mute, edge to edge, in one button. The gaps around the round buttons and the "is transcribing" line are not part of it.
- The muted Mute button is white with a dark icon (`text-zinc-900`), not today's green one.
- The grey ended bar keeps its present markup, height, buttons and words. Only its width changes, and only in the transcribe room.
- The declined, busy and no-answer states use the same blue bar, with their status text after the name.
- The principle screen's fallback bar: arrow, "Return to call", and the call's name placed as in the table. With no name, the words alone, never twice.

**Where the code is** (read 2026-12-16):

- `src/app/components/calls/CallBar.tsx`: `Strip` draws the live bar for every place; `CallBar` draws the grey ended bar.
- `src/app/components/calls/EventRoomPrincipleOverlay.tsx`, near line 251: the principle screen's own fallback bar. It repeats the green and "Tap to return", so it changes too. It has no Mute, Leave or timer.
- `src/app/pages/transcribe-room-frame.tsx`: the column that limits the width and clears the navigation.
- Keep the test ids `principle-back-to-call`, `call-bar-live`, `call-bar`, `call-bar-return`, `call-bar-label` (on the name, status and waiting text, without the words), `call-bar-status`, `call-bar-waiting`, `call-bar-mute` and `call-bar-end`. `e2e/p1711-chat-calls.spec.ts` measures several of them, and `src/tests/p1711-call-bar-strip.test.tsx` expects the old words.

### Founder's feedback after using the built bar (2026-12-16): one bar, not two

> "Why two banners? But then it disappears and then this thing below appears. It's also a bit weird. ... and then when the thing is ending again this transcript the bar is appearing at the top"

While a call is minimised and transcribed, the blue bar is the only bar, from the first second to the last. It says "Transcribing" after the timer; the "{name} is transcribing" line under it is gone (a screen reader is still told the name). This replaces every mention of that line above. The transcription bar stays away at the start, while muted in the call, while stopping, and while the last words are saved after hanging up. It comes back only when it has something to say or fix: paused by hand, microphone lost, silent or switched, audio not arriving, offline, and when a transcript that was running before the call goes on after it.

## Invariants

- Exactly one call bar is on screen while a call is minimised, never two and never none (P1711).
- The way back opens the call screen, except on the principle screen inside a call, where it closes that screen.
- The bar never covers page content or the transcript bar, and never pushes a full-height page's bottom controls off the screen (P1711 D8).
- During a live call Mute and Leave stay one press away. While ringing, Cancel does.
- A minimised call that is being transcribed still says who is transcribing; any transcript warning still brings the transcript bar back (2026-11-28, P1711).
- Pressing the bar while someone waits to be let in opens the call on People (P1825).
- The principle screen inside a call goes back through the same bar as a minimised call (P1725 UAT round 2).
- No white or grey action button (2026-11-13), except Mute while muted on this bar (founder's picks).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A labelled button, Mute, Leave and a long name do not fit at 320 px | MITIGATE | On a phone the name and status sit under the words, so all fit at 320 px in the prototype; the name is cut first |
| P1857 changes the call screen at the same time | MITIGATE | P1857 does not list this bar. Build on whichever has shipped first |
| One tester is little evidence | ACCEPT | The small print is visible on inspection, and the short bar is a plain inconsistency |

**Non-Goals**

- Do NOT change the call screen itself; P1857 owns it.
- Do NOT build version C's small picture. It was not picked.
- Do NOT change what minimises a call.
- Do NOT change the floating window (Pop out).
- Do NOT import anything from `src/app/tree/` into production code.

## Acceptance Criteria

Stage 1
- [x] `/tree/call-bar` shows versions A, B and C at phone and desktop widths, over the five kinds of page, with the colour switch and the listed states.
- [x] The founder has picked a version, colour, button look and words, and they are written into this spec.

Stage 2
- [x] During a minimised call, the bar's left and right edges match the area defined under "Full width" on every place in the table, measured at 1440 px, 375 px and 320 px. Evidence: 432 measurements in Chromium (16 states, 9 places, 3 widths) with the real app and a pretend call, 0 off; a real two-person call checks the edges in `e2e/p1711-chat-calls.spec.ts`.
- [x] The bar is blue and shows the arrow and "Return to call" at normal text size, "Tap to return" is gone from the app, and pressing the bar returns to the call from every place in the table. Evidence: same 432 checks, with the press in each place; the old words are in no file outside `/tree`.
- [x] In the transcribe room the last control is fully on screen with the bar and its transcribing line showing, and the page does not move when there is no call. Evidence: real two-person call in `e2e/p1711-chat-calls.spec.ts`; with no call, the header and the bottom sit where they did before the change in 3 views at 3 widths.
- [x] Every state listed in stage 1 shows correctly, with no sideways overflow at 320 px. Evidence: same 432 checks; at 320 px a long status with "N waiting" takes a second line, as the rule for what may be cut allows.
- [x] On a real Android phone the bar and the page's bottom controls are both visible. Evidence: `scripts/phone-check-android.mjs` on the founder's Galaxy S22 Ultra, a chat and the running transcribe room with a pretend call, plain, transcribing and the longest text: 6 of 6 pass (visible height 643 px, 100vh 699 px).
- [x] While a call is minimised and transcribed only the call bar shows, at the start, muted, stopping and after hanging up; it says "Transcribing". Evidence: `e2e/p1711-chat-calls.spec.ts` "only the call bar ever shows, hang-up included" passes on a real two-person call, watching every change to the page; the layout matrix (17 states, 9 places, 1440/375/320 px) 459 of 459.
- [x] In the founder's check, one person who has never seen the bar leaves a call and returns on the first try without help. Waived by the founder: they used it themselves and chose to ship without a first-time person.

## Known small findings (review, not fixed)

- A page opened in the seconds between hanging up and the last words being saved can show the transcription bar's "Stopping…" until they are.

## Related

- P1711: the bar's origin (D8, D24), shipped
- P1725: the same bar over the principle screen, shipped
- P1857: the new call screen; keeps chat inside the call, which removes one common reason to see this bar
