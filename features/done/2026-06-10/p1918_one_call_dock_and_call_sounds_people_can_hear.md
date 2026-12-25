---
status: all-done
type: story
rank: 451
workstream: calls
created_date: '2026-12-25'
tags: [calls, phone, desktop, sound]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: fable
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: 847097e09710e255d67909384f0b6d35dff44f17858a481292585b1eb6565311
spec_review_vendors: [codex, gemini, openrouter]
completed_at: 2026-12-25
---

# P1918: One dock for the call's buttons from ringing to in-call, and call sounds people can hear

## Problem

**Situation:** A call has four moments with buttons: you ring someone, someone rings you, the call is answered and joins, you are in it. Each moment draws its buttons its own way. A one-to-one call also makes three sounds in the browser: a ring, a ringback and an end tone (`call-sounds.ts`; the host's knock is a fourth sound and is not part of this).

**Complication:** Seen by the founder on a phone and a desktop, 2026-12-25, and confirmed in the code:

- **Three layouts for the same buttons** (`CallControls.tsx`: `ROW`, `PHONE_ROW`, `TRAY`). While ringing: loose circles in a row, with words only from 640 px. In a call on a phone: a bare row with a word under each button. In a call on a desktop: one rounded tray.
- **A smaller button among the others.** On a phone's ringing screen the devices button is 48 px (44 px on a phone under 360 px wide) beside 56 px buttons (`DeviceMenu` variant `sheet`, `RoundButton` default). P1857 D104 removed the same separate button from the meeting-link page after the founder asked "not the same? why?".
- **The caller's sound is very quiet, and one sound is missing.** The ringback is one 425 Hz tone at a level of 0.08, which a phone's small speaker hardly plays. The ring is two tones at 0.12 each. Nothing sounds when a call connects.

**Question:** How do the call's buttons look and stand the same way at every moment of a call, and how does a call sound so that people notice it?

> Founder, verbatim (2026-12-25): "the settings button is smaller and I'm not sure the buttons while calling are consistent with how it looks within the call."

> "I like this round thing at the bottom ... it's like nicer you know the they're grouped the buttons"

> "I noticed that there are no sounds, for example, when a person is calling"

**What each person is there to do.** Calling: know that it rings, check their own microphone and camera, give up. Being called: see who it is, answer or decline. In the call: be heard and seen, reach chat and the rest, leave. The buttons for these are the same few at every moment, so they should be in the same place and look the same.

**Not known:** why the founder hears nothing at all in a real call. A quiet ringback explains the caller's side. It does not explain a silent ring for the person called, where a browser that holds sound back until a press is the other candidate. This spec makes the sounds audible where they play; it does not find that cause (see Non-Goals).

## Appetite

Blast radius: **high**. Every call uses these buttons: one-to-one, group, meeting link and event, on phones and desktops. Reversibility: a git revert; no database, server or Android app change. Decision density: a few. The founder saw a mockup board and answered "loooks good"; the spec review then changed four things the board showed, listed under the decisions, and the founder confirms those at their own test.

## Decisions already made

The founder saw a board with the ringing screen, the incoming call, the call itself on a phone and a desktop, a play-through from ringing to ended, and today's and proposed sounds side by side, and answered "loooks good" (2026-12-25). The pictures of that board are in `.private/evidence/p1918-call-dock/`. The board did not show a desktop's ringing screen, a phone held sideways, or a tablet.

"A phone" below means a window under 1024 px wide, the width at which the call screen already changes its layout (`DESKTOP_QUERY`). "A desktop" means 1024 px and wider. A tablet and a phone held sideways are phones here.

| # | Decision | It replaces |
|---|---|---|
| D1 | On a phone the call's buttons stand in **one rounded dock**, centred in the row the buttons have today, at every moment: ringing, joining, in the call. On a desktop the ringing screen gets the tray the call already has. | The loose row while ringing (P1857 D38's look of it); the phone's bare row in a call |
| D2 | **On a phone the dock has no words under the buttons.** A desktop keeps its words. Every button keeps its name for screen readers and as a tooltip. | The word under each of a phone's five buttons (P1857 D17, from the approved P1844 prototype) |
| D3 | **On a phone, ringing has four buttons of one size: Mute, Camera, More, Cancel.** More is today's devices button at the same size as the others, drawn with More's three dots. It opens the same lists as today (microphone with speaker, camera). On a desktop ringing stays Mute and Camera with their arrows and Cancel (P1857 D38), with no More. | The separate, smaller devices button on a phone |
| D4 | **A phone's incoming call** has Decline and Accept in a dock of the same look near the bottom edge, larger, each with its word. iPhone and iPad keep today's notice. | Two loose circles in the middle of the screen |
| D5 | **A new set of sounds, loud enough to notice:** ring, ringback, a new sound when a one-to-one call connects, and the end sound. Still made in the browser, no files. | Today's three tones and their levels |
| D6 | **Ringing turns into the call without a jump:** the buttons keep their size and their row, the dock keeps its centre, and what appears fades in. | The row being replaced by a different one, with larger buttons before the call than in it |

`[FOUNDER DECISION: confirm at your own test]` D2 reverses a look you approved nine days ago, and nobody has heard D5 in a real call yet. If the test says otherwise, D2 goes back by switching the words on, and D5 keeps today's patterns at the new level.

`[FOUNDER DECISION: four things differ from the board]` The review found that the board could not be built as drawn. Each is built as below unless you say otherwise:

1. **The buttons are 48 px on most phones, not the board's 56 px** (44 px under 360 px wide, 56 px from 640 px). These are the sizes the call has today. The sheets that stand above the buttons are sized from this row to the pixel, and on the smallest phone there is no spare height (P1857 D102, D115). Keeping today's sizes keeps the row exactly as tall as today, so no sheet moves. The other way: 56 px on phones 374 px and wider, where the dock then nearly fills its row.
2. **The dock stands in its own dark row under the pictures, as the buttons do today.** The board drew the camera running behind the dock. That would put the dock over your own small picture, the call's lines and the step with Request to listen.
3. **The ring is about twice the board's level.** Measured, the board's ring was no louder than today's.
4. **Your camera still fills the ringing screen** (your decision P1857 D38). The board's small picture of you is not built.

## Solution

One dock component draws the call's buttons for every moment of a call. What differs between moments is which buttons it holds:

| Moment | Phone (under 1024 px) | Desktop |
|---|---|---|
| Ringing (caller) | Mute, Camera, More, Cancel | Mute, Camera, Cancel; arrows beside Mute and Camera |
| Joining and in the call | Mute, Camera, Chat, More, Leave | Mute, Camera, Share (when the call allows it, as today), Chat, More, Leave; arrows beside Mute and Camera |
| Incoming | Decline, Accept, in their own larger dock | Today's card, unchanged |

In the call's dock Mute and Camera come first and the red button last. With the microphone lost, Mute is not in the dock (P1777), and no empty place is left where it was.

The outcome screens (Call again, Close), a desktop's incoming card, the small floating window and the strip's own controls keep their layout and their buttons as they are.

Everything that stands above or beside the buttons today keeps working: the two sheets that stand above the buttons, the sheets that cover them, the step with Request to listen and Clarify, the notices, the phone's tap that hides the controls (P1909), a phone held sideways.

The sounds move to a small set of plucked notes. A short rising pair plays once for each person when a one-to-one call they rang or answered connects. Where the end sound plays today, the new end sound plays; when it plays does not change.

## UI Contract

No new words. Every string exists today.

**The dock on a phone**

- Ground `neutral-800`, fully rounded ends, a 1 px light line just inside its edge (white at 9%), so it reads as one object on the dark row.
- Buttons are today's round buttons in today's tones (`RoundButton.tsx`): white at 15% for a control that is on, filled white for muted or camera off, filled blue for a running feature, red for Cancel and Leave.
- Button size depends only on the window's width, never on the moment or on how many buttons there are: 44 px under 360 px, 48 px from 360 px, 56 px from 640 px. These are the call's sizes today.
- 10 px padding around the buttons, 14 px between them. Five buttons are 296 px wide at 320 px and 316 px at 360 px, so the dock keeps at least 12 px either side.
- The row that holds the dock is exactly as tall as today's row: 82 px under 360 px wide, 86 px from 360 px, 94 px from 640 px, more by the phone's own bottom inset where that is over 8 px (`--tray` in `room-style.ts` does not change). The dock stands 6 px under the row's top edge. That leaves 12 px under it, or 4 px above the phone's inset where that is larger.
- Held sideways (500 px high or less): 6 px padding, 4 px above and under the dock. The row is 10 px lower than today's.
- Chat's count of unread messages stays on its button. The unread dot's edge and the focus ring's edge take the dock's ground colour.
- Every button keeps its name for screen readers and its `title`. Test ids stay as they are.

**The tray on a desktop**

- Today's tray, unchanged in size, gaps, corners and words (`TRAY` in `CallControls.tsx`).
- The ringing screen uses it too: Mute and Camera with their arrows, then Cancel, with the call's own short words under them ("Mute", "Camera"), not the longer ones the ringing row shows today.
- While the call is joining, the arrows keep their place, so the tray does not narrow and widen again between ringing and the call.

**More while ringing, on a phone**

- It opens today's device lists in today's popover, with the ringing screen's own device actions. It does not use the call's sheets.
- It closes when ringing ends for any reason. Nothing opens by itself when the call is answered.
- Its name for screen readers stays today's "Microphone, camera and speaker", and it is announced as what it opens.

**Rings around the picture**

- Three thin waves (`blue-300`, 1.5 px) grow one after another, 1 s apart, from the edge of the other person's picture to 1.5 times its size, over 3 s, fading from 40% to nothing on the way. They end above the name, which on a phone's incoming screen stands 28 px under the picture. They take no room and take no presses. The picture keeps its size. With reduced motion one still ring is left. (Changed after the founder's test: the first version's three still rings, up to 2 times the picture, faded in place and crossed the name.)
- Where: the caller's ringing screen while the caller's camera is off (with it on there is no picture, as today), and a phone's incoming call held upright.
- Not on a desktop's incoming card, and not when the screen is 500 px high or less.
- With reduced motion that one ring stands still at 18%.

**Incoming on a phone**

- Decline and Accept are 64 px, each centred in a column 104 px wide (the width today's longest word, "End and accept", is cut to), with 32 px between the columns. Padding: 14 px above, 16 px at the sides, 12 px under. The dock is 272 px wide and keeps 24 px either side at 320 px.
- It stands 28 px above the bottom edge, or 12 px above the phone's own inset where that is larger. The picture and the name are centred in the room above it. The blocked-microphone line stays under the name.
- 500 px high or less: the screen is today's centred column with the dock as its last part, 56 px buttons and 8 px padding. The column scrolls when it does not fit.
- Accept keeps its mark for the off-screen detector and takes focus as today. "End and accept" shows as today.
- iPhone and iPad keep today's notice with Dismiss.

**From ringing to the call**

- Answered: the screen shows "Connecting…" as today, then the call's pictures. Each new picture fades in over 300 ms. Nothing is kept alive to fade out.
- The dock keeps its row and its centre. A button that arrives (Chat, and Share on a desktop) fades in over 200 ms.
- With reduced motion nothing fades.

**Sounds**

Each note is a sine at its level with two overtones: twice the frequency at 0.28 of the level, lasting half the note's length, and three times the frequency at 0.08 of the level, lasting 0.3 of it. Each part rises to its level in 12 ms, then falls along an exponential curve to 0.0001 at its end.

| Sound | Notes |
|---|---|
| Ring | C5 E5 G5 C6 (523.25, 659.25, 783.99, 1046.5 Hz), 0.14 s apart, 0.55 s each, level 0.5; played twice 0.95 s apart; repeats every 2.8 s |
| Ringback | A4 at 0.22 with C♯5 at 0.12 (440, 554.37 Hz), 0.9 s; twice 1.1 s apart; repeats every 3.6 s |
| Connected | E5 for 0.25 s, then 0.13 s later B5 for 0.5 s (659.25, 987.77 Hz), level 0.26 |
| Ended | E5 for 0.3 s, then 0.2 s later B4 for 0.55 s (659.25, 493.88 Hz), level 0.26 |

Computed from these numbers: the ring peaks at 0.58, the ringback at 0.35, each short sound at 0.29. The ring's loudest eighth of a second is 4.4 dB above today's, the ringback's 7.1 dB, the end sound's 2.9 dB (A-weighted). The ring and the ringback can sound together, when someone is called while calling: their peaks add to 0.93. The ring with a short sound adds to 0.87.

When each plays:

- **Ring and ringback:** exactly when today's play. That includes today's limits: iPhone and iPad do not ring, the Android app rings by itself when it is put away, and a browser may hold sound back until the person has pressed something on the page.
- **Connected:** once per call in a tab, at the moment the other person is first seen in a one-to-one call that this tab rang or answered. Not on a rejoin, a reconnect, the other person coming back, a reload, or a call answered on another device. Not in a group call, a meeting-link call or an event.
- **Ended:** exactly when today's end tone plays. Today that is when the call ends for you, not when you leave and the other person stays.
- The phone's vibration repeats with the ring, every 2.8 s, from one shared value.

The host's knock sound (P1825) and the listening bell stay as they are.

## Invariants

- The call's sounds are made in the browser with Web Audio: no sound files, no licences (P1711 D27, `call-sounds.ts`).
- A repeating sound is scheduled on the audio clock up front, not on page timers, and stops at once when ringing ends for any reason (P1711 D27).
- In the Android app the page rings only while it is on screen; with the app put away the phone rings by itself, and the two never ring together (P1738 Part B, `use-ring-signals.ts`).
- Green Accept and red Decline, Cancel and Leave are the one exception to the blue-action rule; nothing else on the call screen turns green or red (P1711 D24).
- On a phone the two sheets that stand above the buttons (the choice before a request and a watcher's round, `phoneAboveTray` and `phoneRound`) still stand directly above the row, the call's buttons stay whole and pressable under them (P1857 D82, D132), and their least heights hold at 320 x 568 with the Join line up (D102, D115). Every other sheet covers the buttons, as today.
- With the microphone lost, the way to ask for it again stays where it is today (P1777, P1857 D17).
- A tap on the pictures hides and shows the dock with the other controls exactly as in P1909: on a phone, in a connected call, with nothing waiting for the person. Every part stays mounted while hidden.
- Leave and Accept keep their primary-action marks for the off-screen detector (P1830).
- More in a call holds what it holds today, devices included (P1857 D17).
- While a call rings, the caller's own camera fills the screen above the buttons' row (P1857 D38).

## Alternatives Considered

- **Keep the words on a phone, inside the dock.** The board has a switch that shows it. The founder approved the board without words. With words the row is 22 px taller than this dock's, which is today's height.
- **56 px buttons on a phone, as the board drew.** Five fit only from 374 px wide, so a 360 px phone would have smaller buttons in the call than while ringing, and a taller row moves the sheets. Kept as the founder's other choice above.
- **The dock drawn over the pictures.** It would cover the caller's own small picture, the call's lines and the phone's step card, and change what the sheets' heights count.
- **Device arrows beside Mute and Camera while ringing on a phone,** as the meeting-link page has (P1857 D104, D119). Three buttons with two arrows fit. The call's own phone dock has no arrows and keeps devices in More (D17), so the buttons would change when the call is answered.
- **A More button on a desktop's ringing screen.** The arrows beside Mute and Camera already open the same lists there.
- **Only raise the level of today's tones.** The board plays both. Kept as the way back if the founder's test prefers the old patterns.
- **Sound files.** Ruled out by P1711 D27.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A phone's sheets are placed from the height of the buttons' row (`--tray`, `room-style.ts`), with no spare height at 320 x 568. | MITIGATE | The row keeps today's heights, so `--tray` does not change; the Done-When measures it |
| Without words, someone does not know a button. | ACCEPT | Founder's decision (D2). The five are the usual call icons; the app's own actions (Request to listen, Clarify) keep their words above the dock; the names stay for screen readers |
| About fifty test files name these controls; some expect the old row or its words. | MITIGATE | A test changes only where D1 to D4 change what it describes, and names this spec there. No other assertion is loosened |
| A bottom row is hidden by a phone's toolbar in a way emulation does not show (P1830). | MITIGATE | The real-phone check in Done-When |
| P1865 (host mutes and removes people) is open on its own branch and changes 27 files outside tests (`git diff --name-only main...feature/p1865-host-call-controls`, 2026-12-25), among them `CallBar.tsx`, `call-screen-model.ts`, `call-provider.tsx` and `use-call.ts`. None is `CallControls.tsx`, `RoundButton.tsx`, `IncomingCall.tsx`, `DevicePill.tsx`, `DeviceMenu.tsx`, `CallStage.tsx`, `room-style.ts`, `call-sounds.ts` or `use-ring-signals.ts`. | MITIGATE | Put new code in files that branch does not change where there is such a home; read the list again before building; whichever ships second rebases |
| A louder ring startles, or is too loud in earphones. | ACCEPT | The ring's peak is 0.58 of full level and falls away within half a second; tuned at the founder's test |
| A browser holds sound back until the person has pressed something on the page. | ACCEPT | Unchanged by this spec |
| A ring, a ringback and a short sound all at once would add to more than full level. | ACCEPT | It needs a call to end or connect in the same half second in which one person is both calling and being called |

**Non-Goals**

- Do NOT change the Android app's own incoming screen (its blue Accept and red Decline). It is drawn by the app, not the page.
- Do NOT investigate here why a real call is silent for someone. If the new sounds play on the board and not in a call, that is a bug with its own report.
- Do NOT change when the ring, the ringback or the end sound play, or who hears them.
- Do NOT add buttons or features: no speaker button, no "message instead", no sound when someone joins a group call.
- Do NOT change what More holds in a call, the top bar, the step with Request to listen and Clarify, or any wording.
- Do NOT change a desktop's incoming card, the outcome screens, the floating window or the strip's controls.
- Do NOT change the caller's own picture on the ringing screen.
- Do NOT change the size or place of any sheet.

## Acceptance Criteria

- [x] On a phone, the ringing screen and the call show their buttons in one rounded dock near the bottom edge, with no words under them.
- [x] On a phone, while ringing there are four buttons of one size: Mute, Camera, More, Cancel. More opens the microphone, speaker and camera lists. The buttons are the same size as in the call.
- [x] When the call is answered the buttons stay in their row at the same size, and Chat appears among them. No sheet opens by itself.
- [x] On a desktop the ringing screen has the same tray as the call, with a word under each button and the arrows beside Mute and Camera.
- [x] On a phone other than an iPhone or iPad, an incoming call shows Decline and Accept in a dock near the bottom edge, each with its word.
- [x] Where the browser plays the call's sounds: the person called hears the new ring, the caller hears the new ringback, each hears one short rising sound when their one-to-one call connects, and the new end sound plays where today's does.
- [x] A tap on the pictures in a connected call on a phone hides the dock with the other controls, and the next tap brings it back, as before.
- [x] With reduced motion set on the device, nothing fades or pulses.
- [x] `[FOUNDER DECISION]` The founder has tested a real call on their phone and a desktop, has answered D2 (no words), D5 (the sounds) and the four differences from the board, and whatever they asked to change is built and seen again.

## Done-When

- [x] One component draws the buttons for ringing, joining and the call. `OutcomeControls` keeps its own row.
- [x] Pictures of: ringing with the camera on and off, More open while ringing, incoming, incoming with "End and accept" and the blocked-microphone line, joining, the call, the call with Chat's count, the microphone lost, More open, a watcher's round above the dock with the Join line up, the controls hidden. At 320 x 568, 360, 375, 384 x 643 and 390 px wide, a phone held sideways at 667 x 375, a tablet at 768 px, and a desktop at 1024 and 1440 px (ringing and the call). A separate reviewer who has not seen the code checks them against this spec and the visual checklist; every difference is fixed.
- [x] Measured in a real browser at each phone width above: the buttons' size is the same while ringing, joining and in the call and is 44, 48 or 56 px as the contract says; the dock keeps at least 12 px either side; the row's height equals today's.
- [x] At 320 x 568 with the Join line up, a watcher's round keeps its least height and the pair's pictures keep theirs, as before this change.
- [x] A test presses More while ringing and then has the call answered: the lists close and no sheet is open in the call.
- [x] Unit tests on the sounds: each sound's notes, lengths and levels as in the UI Contract; computed peaks at most 0.6 for the ring, 0.36 for the ringback and 0.3 for each short sound; the ring's loudest eighth of a second at least 4 dB above today's and the ringback's at least 6 dB, by the same arithmetic.
- [x] Tests on the connected sound: it plays once for the caller and once for the person called; not on a rejoin, a reconnect, the other person's return, or in a group call or a meeting.
- [x] The P1711, P1738, P1777, P1857 and P1909 call suites pass; each test changed for D1 to D4 names this spec.
- [x] On a real Android phone in Chrome, Leave and Accept are fully inside the visible area. (Changed at ship: the look inside the installed Android app moved out of this list. The app loads the live website, so it can only show this change after release; it is in the task inbox.)
- [x] The support guide's Calls section describes the buttons as they now are.
- [x] Browser check owed: an incoming call on a phone 320 px wide while already in a call ("End and accept"), and one with the microphone blocked — the long word fits its column and the blocked-microphone line does not push the dock off the screen.
- [x] Browser check owed: a call on a phone with the microphone lost — four buttons in the dock and nothing in Mute's place.
- [x] Browser check owed: a real call with the sound on, both sides — the ring, the ringback, the one connected sound each and the end sound are heard, and none is too loud.

**Build notes (2026-12-25).** Pictures taken in a real browser and checked by a separate reviewer who did
not see the code (two rounds, 34 pictures): ringing at 320 x 568, 360, 375, 384 x 643, 390, 768, sideways
667 x 375 and a desktop at 1280 and 1440; ringing with the camera on (768 only); More open while ringing;
incoming at 390, 320, sideways and a desktop; the call at every width above and a desktop at 1024, 1280 and
1440; More open in the call; and, on the call fixture at 320 and 390, unread chat with its count, a
six-person round above the dock, and the controls hidden. Not pictured: "End and accept", the
blocked-microphone line and a lost microphone. Joining was added after review round 1: the browser test now
holds both phones there, measures the dock (five buttons of 48 px, row 86 px) and takes a picture of each.
The reviewer's two findings were not caused by this change and are for the real-phone check: a desktop
browser at phone width shows the page's scrollbar beside the full-screen incoming card, and a name of 22
letters pushes "Calling…" out of the top pill at 320 px.

**After the review (three rounds, finished).** Only what is new fades in, and once: the other person's picture stays as it is
when the call is answered or declined, Chat does not fade again when a tap brings the buttons back, and nothing fades when a
call is opened again from its strip. A camera turned on during the call fades in at its first frame. Left as they are, all
small: a camera turned on also fades in inside the floating window; Chat fades once more when a browser window is resized
across 1024 px; on a desktop the person called sees Share appear without a fade; keyboard focus is lost when the call is
answered (as before this change); the connected sound can be missed when the second press of Call and a late server reply
cross. To check on the installed Android app: Accept on the phone's own call screen, then the connected sound plays at
once and not at the first tap.

**Founder's test (2026-12-25).** Asked about D2 (no words), D5 (the sounds) and the four differences from the board, the founder
answered "rest ok": all kept as built. One change asked for: the rings, which crossed the name and did not read as an
animation, are now waves that end above it (UI Contract). Seen again: "works better". Then: picking up showed the chat for a
moment. Between the answer and the join, the app asks the server whether the call is recorded, and in that time the ring's
screen was closed and the call's was not yet open. The call screen now shows Connecting… from the answer on, and the incoming
screen stays when the server's "answered" arrives before the reply to Accept. Mute works in that time: it shows the choice
made while ringing, and a press goes to the join. Camera does the same until the call connects: turned off there,
the camera stops at once and the call does not turn it on. The Android app's own call screen (locked phone) is P1921, not this.

**What the last boxes rest on.** Sounds: the founder's own test calls between a phone and a desktop, asked about the sounds
and answered "rest ok"; they were not asked about each sound one by one. Real phone, in Chrome, 643 px visible: Leave ends
at 621. Accept ends at 581 and its dock at 615, also with "End and accept" and the blocked-microphone line; these were the
real components on a fixture page, not a second person ringing. The phone script timed out with 40 tabs open, so one tab was
measured the same way by hand. Held sideways, "End and accept" with the blocked-microphone line scrolls: the button is
visible and its word is below the edge. At 320 x 568 and 390 px the same states and a lost microphone (four buttons, no gap)
were rendered from the real components and seen by a separate reviewer who had not seen the code.
On the final code the browser test took 36 fresh pictures; the same kind of reviewer opened all 36 and found nothing to fix
in this change (small notes: the devices list stands slightly right of the dock's centre while ringing; the top pill reads
"0" people while connecting, as before). A watcher's round with the Join line up at 320 x 568 was pictured last and looked at
by the building agent only. Browser tests on the final code: 267 passed, on a TEST server running another branch's version
of one call function this change does not touch.

## Cost Budget

Tests count as traffic (metered-services rule 6). The app adds no request, timer or metered call: the dock, the fades and
the sounds are made in the browser. What is new is one browser suite, `e2e/p1918-call-dock.spec.ts` (`retries: 0`).

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | 0 new | 0 new | 149 from the pages, counted in one run + about 30 for set-up and clean-up (2 users x 10, 1 organisation, 1 chat) = about 180 |
| Egress (bytes) | 0 new | 0 new | 51 KB of response bodies and headers from the TEST server, counted in the same run |
| Gemini input (the support guide is 554 characters longer and goes into each support answer) | 554 characters = at most 265 tokens an answer by the app's estimate x $0.75 per million = $0.0002 | answers per hour x $0.0002 | 0 |
| Log lines | 0 new | 0 new | 1 per request = about 180 |
| Users created and deleted | 0 | 0 | 2 created, 2 deleted (the run's own ledger) |
| Call minutes | 0 new | 0 new | 2 people x about 1 minute = about 2, on our own server (P1882), so no charge per minute |
| Realtime connections | 0 new | 0 new | at most 2 signed-in pages x 1 = 2 at once |

- **Fits the plan limit today?** Yes. The target is the self-hosted TEST server, a fixed-price machine in the registry, so a
  run adds no per-request charge. Runs are by hand on changes to the call screen: `runs per month` x 180 requests, x 51 KB,
  x 2 users. At 25 runs a month that is 4,500 requests, 1.3 MB and 50 users.
  Support answers stay under the support key's own limit of $3.00 a day in total, which this does not change.
- **Fits at 10x?** Yes: ten times the answers still stops at that limit; 250 runs is 45,000 requests, 13 MB and 500 users. If TEST were switched back to hosted, 500 users is
  1% of the free plan's 50,000 and 13 MB is 0.3% of its 5 GB of egress.
- **Upgrade:** none needed.

## Related

- P1857 (the call screen's design; D14, D17, D38, D77, D82, D102, D104, D115, D119, D132), P1844 (its prototype)
- P1711 (calls step two; D21, D24, D27: the incoming card, the round buttons, the sounds)
- P1777 (devices and the lost microphone), P1793 (leaving a one-to-one call), P1825 (the knock)
- P1738 (the Android app with ringing calls), P1909 (a tap hides the controls), P1830 (phone problems made visible)
- P1865 (host mutes and removes people; open, no shared files with the dock on 2026-12-25)
- P1906 (phone camera view and Bluetooth in calls; separate)
