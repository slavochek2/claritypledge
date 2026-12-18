---
status: in-progress
type: story
rank: 432
workstream: live
created_date: '2026-12-18'
tags: [calls, avatar, camera, prototype]
disclosure: public
delivery_stage: dev
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: sonnet
exec_effort: high
driver: heuristic
---

# P1876: Prototype a face-driven avatar that mirrors your expressions, so the other person sees your feeling without seeing your face

## Problem

**Situation:** In a call, people either show their face or switch the camera off and show nothing.
**Complication:** The founder wants a middle option: the camera reads the face, an avatar the person chose copies the expression, and the other person sees the avatar, never the face. Before building it into calls, two things are unknown: whether phones can run the face reading in a browser alongside a call, and whether subtle expressions read clearly on an avatar.
**Question:** Does a browser-only, on-phone version run smoothly on a Galaxy S22 and on a cheap phone, and is the avatar's expression readable?

> Founder framing, verbatim: "identifying their emotions and using avatar to display their emotions and they can choose between different avatars so in that sense the other person doesn't see them directly but sees their emotion"

Decided in conversation (2026-12-17): **mirror the face, never name the emotion.** The avatar copies smile, frown, brows, eyes, mouth; it never shows a label like "angry" or "anxious". Reason: labels are unreliable (a frown can be concentration), a wrong label is the worst failure for a product about understanding each other, and inferring emotions is a regulated category under the EU AI Act (unverified this session, see Risks).

### Round 2 (2026-12-18): from five expressions to the whole face

**Complication:** after round 1 the founder found the avatar too simple. Founder framing, verbatim: "when it moves, I want it to be much more granular, you know, like a proper face with all the muscles"; "sometimes the way I move my face is different from other people"; "my eye moves a bit and some people have this thing right their eye squeezes a bit more and then other eyes ... is it like only left eye"; "tongue, movement, I can do so many things, especially with my teeth and tongue, you know., lips, eyes, stirn [forehead]". Where to start: "maybe the beginning just recognizing on my face all the points".

**Steelman (the agent's reading, for the founder to correct):** the avatar is worth having only if it carries the small, personal signals people read in each other: a one-eye squint, a half smile, a brow flick, a tongue poke. An avatar that turns every face into the same few cartoon moves tells the other person less than a voice does. So round 2 must answer three questions. How much of one particular person's face can a phone browser capture? Where is the loss today? How close can an avatar get?

**Where the loss is today** (measured 2026-12-18 by running the real reader on the test portrait and reading the code):
- The reader gives **478 face points** (lips, eyes, brows, face outline; 10 of them on the irises) and **52 named scores** (51 movements plus a "neutral" score), with left and right separate. For example, left-eye squint and right-eye squint are two scores.
- Round 1 reads **20 of the 51** movements. It folds some together: eye squint into eye openness, inner and outer brow into one, both pressed-lip sides into one. It uses **none of the 478 points**.
- The 31 unused movements:
  - cheek raise and nose wrinkle
  - dimples, lip stretch, upper-lip raise and lower-lip down
  - lip roll, lip shrug, lip funnel and lips closed
  - mouth sideways, jaw sideways and jaw forward
  - eye direction (8 scores)
- **Not measured by this reader at all:**
  - **The tongue:** no tongue score, no tongue points.
  - **The teeth:** only shown indirectly, by how far the lips open.
  - **Forehead wrinkles:** only the brow movements that cause them.
- Calibration records the resting face only, not how far each person moves. A person whose biggest squint scores 0.3 draws a third of a squint.
- Amplify drops anything under 0.06 to hide jitter, which also drops the smallest real movements.
- Light mode takes about 12 readings a second, so a flick shorter than about 1/12 s can fall between readings.

**Hypothesis (UNTESTED):** for brows, eyes, lips and jaw, most of the loss is in what we draw and how we map each person, not in what the camera sees. The reader may still respond weakly to some movements; only a measurement on the phone answers that. Tongue and teeth are a different case: this reader has no signal for them, so copying them would need a second detector (see D6).

## Appetite

Blast radius: low. A dev-only route under `/tree/`, invisible in production, no database, no calls code touched. Reversibility: git revert. Decision density: low. Avatar styles are placeholders the founder judges on the phone.

## Invariants

- Camera frames never leave the device. Nothing is uploaded, stored or logged. Only on-device face numbers drive the avatar.
- No emotion labels anywhere on the page, including debug text visible to the person. Movement names (for example "left eye squint") are anatomical, not emotions, and are allowed.
- (Round 2) The face-points view is shown only to the person themselves. Anything meant for another person carries the face's **movement**, never the **shape** of the person's face. The founder's goal is that "the other person doesn't see them directly", and 478 points of a face are close to the face. Movement test results are shown for copying, never stored or sent.

## Solution

A dev-gated prototype page at `/tree/face-avatar`:

1. **Camera + face reading, in the browser.** Google MediaPipe Face Landmarker (web, on-device, 52 expression scores per frame). Loaded at runtime from a pinned CDN version inside the prototype only, so no new package is installed into the shared `node_modules` (an install is ALWAYS-ASK). The production version would add it as a real dependency under its own spec.
2. **Three avatars to pick from**, each drawn from the expression scores (brows, eye openness/squint, smile, frown, mouth open, pressed lips, cheek puff, head tilt and turn). Placeholder set: a round human-ish face, an animal, an abstract shape. (Round 2 adds the 3D characters of item 13; the final set for a product is decided after the founder has used them.)
3. **Calibrate my resting face.** A few seconds of holding a relaxed face records the person's baseline, so that a naturally stern or sad resting face is not shown as a feeling. Expressions are drawn relative to that baseline.
4. **Amplify subtle expressions.** A control (off / medium / strong) that boosts small movements so a slight frown becomes visible.
5. **Smoothness meter.** Shows face readings per second and drawn frames per second, so the founder can compare phones. Under ~10 readings/sec the meter says so plainly.
6. **Light mode for weak phones.** Lower the reading rate (e.g. every other frame) with smoothing between readings, switchable by hand, to see whether a cheap phone becomes usable.
7. **Optional small camera preview**, off by default, only for the person themselves to check tracking. The avatar is the main view.

**Round 2 additions** (same page, same branch):

8. **See what the reader sees (the person only).** A toggle on the camera preview draws the 478 points over the face. Beside it, live bars for all 51 movement scores, grouped by face area (brows, eyes, eye direction, cheeks and nose, lips, jaw). Left and right sit side by side, and each bar marks the person's resting value.
9. **Movement test.** A guided list of single movements; for each: rest for 1 s, then hold the movement for 2 s.
   - The proposed list:
     - Each eye: squint, closed.
     - Brows: each raised alone, inner brows up, brows down.
     - Nose wrinkle, and each cheek raised.
     - Lips: each side smiling, pressed, puckered, funnelled, upper lip up, lower lip down.
     - Jaw: to each side, forward.
     - Eyes: look left, right, up, down.
     - Tongue out (expected "not seen"; it is in the list to confirm that).
   - For each movement it records the resting noise and the peak of the target score, and how far the same score on the other side moved.
   - It shows a table of works / weak / not seen (Decision Criteria below), with a "Copy results" button so the founder can paste it under Results.
10. **Personal range.** After the resting face, an optional "show me your biggest …" sequence records each person's own maximum for each movement. The avatar then maps that person's rest-to-maximum onto the full drawing range. Left and right are kept separate, so a left eye that squeezes harder than the right still squeezes harder on the avatar.
11. **Per-movement noise floor.** One 0.06 dead zone for everything is replaced by each movement's own resting noise, measured during calibration. A quiet channel then lets through small real movements, and a jittery one stays still.
12. **Left and right stay separate** from reading to drawing; no pair is averaged or merged.
13. **3D characters driven by the whole face** (D2 = C, plus the founder's ask of 2026-12-18 for more characters). Every character is driven by the same 51 scores plus head rotation; none has its own expression logic.
   - **Human** (the three.js face example's head) and **Raccoon** (the MediaPipe demo head), as checked under D2.
   - **Bear, Dragon, Grinning cat and Wooden boy**, made in the browser from the human head. Its resting shape is bent into the character (snout, wide cheeks, brow ridge, long nose), and every sculpted movement is carried through the same bend, so a squint on the bear is the same squint with a bear's face around it. Ears, horns and colours are drawn by our code. No new model file is needed.
   - **Famous characters.** The bear is a honey-coloured storybook teddy bear, not a copy of a known drawing: Disney's version is protected, and E. H. Shepard's book drawings stay in copyright in the UK and EU until 2047. It is therefore called "Bear". The grinning cat and the wooden boy come from *Alice* (1865) and *Pinocchio* (1883), whose text and first illustrations are long out of copyright; they are our own drawings and do not copy a film version.
   - Round 1's three flat drawings stay in the picker. They need no 3D, so they are also what a phone without 3D support uses.
14. **Fast movements stay visible.** Round 1 smooths everything over about 60 ms, which halves a flick that lasts one reading. Round 2 smooths a still channel strongly and a fast-moving one hardly at all (a speed-dependent filter), for each movement separately.
15. **The points help where a score is weak.** For each eye's squeeze, each side's nose wrinkle and each cheek raise, the change in a distance between face points (scaled by face size, relative to the resting face) is a second signal; the stronger of the two drives the avatar. Only these movement amounts leave the reader, never the points themselves. The movement test lists the score and the points signal separately, so the founder can see which one carried it. Before calibration there is no resting distance, so only the score is used.

### Round 2 decisions

The founder's handover message of 2026-12-18 left the D1 to D6 line as an unfilled template, while its instructions described the recommended option for D1, D2, D5 and D6 exactly. All six are therefore recorded as recommended; the founder can reverse any of them.

- **D1 Order: measure, then draw.** Build order: face points and all 51 bars; the movement test with Copy results; personal range and per-movement noise floor; then the 3D characters. All of it is built in one round, and the movement test on the S22 judges it.
- **D2 Avatar: C, a 3D character** rigged with the standard 52-movement set (the same names the reader gives). Not chosen: A, a more detailed 2D drawing; B, a generic mask moved by the 478 points, which stays a possible later experiment for movements that have no name.
  - Checked 2026-12-18 (files downloaded, shape names read). Each head has all 52 shapes, including a "tongue out" shape that nothing drives:
    - **Human head**: `facecap.glb` from the three.js examples, 325 KB, shape names in the `_L`/`_R` form, credited to Face Cap. Eyeballs and teeth are separate parts, so eye direction turns the eyeballs.
    - **Raccoon head**: from Google's MediaPipe avatar demo, 492 KB in PlayCanvas's compressed copy, with exactly the reader's names.
  - **Neither file states a licence.** The MediaPipe demo code is Apache 2.0, but no licence is stated for the model. For this dev-only, single-phone prototype they load at runtime from their public sources at a pinned revision, the way the face reader does. They are never committed into this public repo. The 3D library also loads at runtime from a pinned CDN version, so there is no install.
  - The four characters made from the human head inherit the same limit. **A product needs a base head with a clear licence** (commissioned, bought, or built in VRoid). That choice belongs to the production spec, and the bending code would then work on the new head.
- **D3 Personal range: the short version** (six movements, about 30 s) in the normal flow. The full list lives in the movement test, whose peaks also fill the personal range for the movements it covered.
- **D4 Faithful vs. private: maximum detail in this prototype**, because nothing is sent. Whether people get a detail control is decided in the two-phone spec.
- **D5 Same spec:** round 2 stays in P1876, same branch, slot w10.
- **D6 Tongue and teeth: left out.** "Tongue out" is in the movement test to confirm "not seen". The teeth of a 3D head show when the lips open; that is the model's own teeth, not a reading of the person's. A tongue detector would be a separate spec, filed only if the founder still wants it after seeing round 2.

### Mirroring contract (Round 2)

- The avatar behaves like a mirror: a movement on the person's own left shows on the **screen-left** of the avatar, as in round 1.
- A 3D head facing the viewer has its own left on the screen-right, so names cannot be trusted: for each loaded head, the code measures which side of the head each left or right shape actually moves and picks the shape on the screen side that matches. A head whose sides cannot be told apart is an error, not a guess.
- Eye direction: "in" and "out" stay with their eye, so the person looking to their own left makes the avatar look to the screen-left. Jaw and mouth sideways follow the same rule.
- Head rotation is taken relative to the resting head pose, as a rotation and not as three separate angles, then mirrored left to right: nodding is unchanged; turning and tilting flip.

### Decision Criteria (pre-registered; thresholds proposed, the founder may change them)

- **A movement works** when doing it alone lifts its score by at least 0.15 over rest, and by at least 3 times the resting noise, while the same score on the other side rises less than half as much. **Weak:** it lifts, but less than that. **Not seen:** no lift.
- The target and the other side are judged on the stronger of score and points signal (item 15). Movements with no left/right pair skip the other-side rule.
- **If the founder's own distinctive movements come out "not seen"** on the S22 even with personal range (the one-eye squeeze above all), the browser reader is the ceiling. The next step is a depth-camera reference or a native app under a new spec, not more avatar work.
- **If most come out "works" or "weak"**, the loss was in mapping and drawing, and items 10 to 15 are the fix.

Phone access: the founder's S22 reaches the dev server as `localhost` via `adb reverse` (docs/technical/browser-tools.md), which also satisfies the browser's secure-context requirement for the camera.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Cheap phones too slow in a browser | ACCEPT | Measuring that is the point of the prototype; the light mode tests the fallback |
| CDN or model download unavailable on the phone | MITIGATE | Clear error state naming what failed; pinned version |
| Camera permission denied | MITIGATE | Explain and offer retry; no blank screen |
| EU AI Act treats emotion inference as regulated (prohibited at work and in education) | MITIGATE | Mirror only, no labels (Invariant). Legal reading is from memory, UNVERIFIED; re-check before any production spec |
| Front camera mirroring flips left/right expressions | MITIGATE | Avatar must mirror like a mirror; verify with a one-sided smile |
| (Round 2) The reader responds weakly to some movements in a phone browser | ACCEPT | Measuring that is the point of round 2; the Decision Criteria say what follows |
| (Round 2) Head turns leak into the point distances (item 15) and look like expressions | MITIGATE | Distances are measured in 3D and scaled by face size; a still portrait turned or tilted must draw a near-neutral face |
| (Round 2) More detail means more visible jitter | MITIGATE | Per-movement noise floor from calibration (item 11) |
| (Round 2) The free 3D heads state no licence | ACCEPT for the prototype | Loaded at runtime from their public sources, never committed here; a product needs a licensed character (D2) |
| (Round 2) A character looks like a protected design | MITIGATE | Our own drawings, generic names, no film or book art copied (item 13) |
| (Round 2) 3D drawing on top of face reading is too heavy for a cheap phone | ACCEPT | Measured by the phone checks; light mode applies |

**Non-Goals**
- (Round 2) Do NOT commit a model file or copy a protected character's look or name.
- (Round 2) Do NOT build a tongue or teeth detector (D6), a native app, or two-phone sync in this round.
- Do NOT touch live calls, call code, or send anything to another device (two-phone sync is the next step, separate spec).
- Do NOT add a package to `package.json` or run any install.
- Do NOT add analytics, storage or backend calls.
- Do NOT show emotion labels or scores named after emotions.

## UX Notes

- Happy path: open page → explain camera use in one line → allow camera → avatar moves with the face within a second or two → pick avatar → calibrate → try amplify.
- Loading: the "Turn on camera" button itself reads "Starting the camera…" while the model downloads (several MB on first open). It is an operation label in the control, per the P1586 loading standard.
- Error: camera denied, no camera, model failed to load, no face in view ("Can't see your face, move into the light").
- Phone first: portrait layout, avatar large, controls below, touch targets ≥ 40 px, one primary action per view.

## Acceptance Criteria

Checked here with a fake camera fed by a public-domain portrait (real face reader, real browser):

- [x] A real face drives the avatar: with the portrait in view there is no "Can't see your face" message and the drawing differs from the neutral one — no-face message absent; live drawing differs from neutral by up to 9.6 units
- [x] Head tilt is mirrored: the portrait rotated 15° clockwise in the raw camera feed (counter-clockwise in the mirrored view) tilts the avatar counter-clockwise, and the reverse — clockwise feed → rotate(-16.1), counter-clockwise → rotate(+12.5); before the fix the signs were reversed
- [x] Three avatars switch without reloading, and the selected one is marked (`aria-pressed`) — Fox and Blob each aria-pressed=true after a tap, no reload
- [x] After calibrating on the still portrait, the avatar draws the neutral face looking straight ahead: every drawn coordinate within 0.5 of the neutral avatar's (calibration records the resting expression and the resting head position) — max coordinate difference 0.05 after calibrating
- [x] Calibrating with no face in view ends with "Couldn't see your face. Try again." and the button works again — browser shows the failed text, Calibrate enabled again
- [x] Amplify: a 0.1 score draws at 0.18 or more on Medium and 0.3 or more on Strong, and a 0.03 resting score draws as 0 (unit tests); on the portrait, Strong changes the drawing — expression.test.ts; Strong changed the portrait drawing in the browser
- [x] Face readings per second never count the same camera frame twice (unit test), so the meter cannot exceed the camera's frame rate — face-loop.test.ts same-frame test, which fails with the check removed
- [x] Light mode holds readings at about 12 a second or less and draws more frames than it takes readings (smoothing between readings, meter); in light mode the slow warning says the phone is too slow, never "try light mode" — meter 12 readings/s, 47 frames/s; warning text per mode in FaceAvatarControls.test.tsx
- [x] Error states, each with "Try again": camera denied shows the blocked message; another camera failure shows "The camera couldn't start…" with the technical detail; no face for 0.7 s shows "Can't see your face. Move into the light." — denied and busy (NotSupportedError detail) shown in the browser; no-face message shown with no face in view
- [x] "Turn off camera" stops the camera and returns to the first screen; "Turn on camera" works again without reloading — track released, Turn on camera back, second start ran at 25 readings/s
- [x] Opened over plain http (not localhost or https), the page says the camera needs a secure page, not "close other apps" — browser with navigator.mediaDevices removed (what a plain-http page lacks) shows the secure-page text; a real plain-http load was not reachable from this Mac
- [x] At 320 px wide every control is fully visible (no clipped button) — no control outside the 320 px viewport, every button at least 40 px tall
- [x] No text on the page names an emotion — page text scanned for emotion words: none
- [x] Network log: only GET requests to `cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.4.0` and `storage.googleapis.com/mediapipe-models/` for the reader, no POST, nothing carrying camera images — reader requests all GET, no POST
- [x] Not in a production build: no shipped `.js` file contains the route or the page text, checked against a known public route as a control — final code: 0 shipped .js files contain the route or page text; control /meeting-types found in 1

On real phones (only the founder can do these):

- [ ] Browser check owed: `/tree/face-avatar` on the founder's Galaxy S22 with the camera on: the avatar follows smile, frown, raised brows, eye closing and mouth opening; readings per second recorded under Results
- [ ] Browser check owed: `/tree/face-avatar` on the S22: a one-sided smile shows on the same side of the avatar, as in a mirror
- [ ] Browser check owed: `/tree/face-avatar` on the S22 with light mode on: drawing stays at 30 frames a second or more (meter)
- [ ] Browser check owed: `/tree/face-avatar` on a weaker phone: readings per second with light mode off and on, recorded under Results (or the founder records that no weaker phone was available)

Round 2:

- [ ] With the points toggle on, the camera preview shows the face points following the face. Off by default, and the points are drawn only on the camera preview, never on the avatar.
- [ ] All 51 movement scores are shown live, grouped by face area, with left and right side by side and a mark at the resting value. A unit test checks that each of the 51 names appears exactly once and matches the names the real reader returned.
- [ ] The movement test classifies made-up score series as works / weak / not seen exactly as the Decision Criteria say, including the other-side rule (unit test). In the browser it runs through the whole list, and "Copy results" puts the table on the clipboard as plain text.
- [ ] Personal range: a personal maximum of 0.3 draws as a full movement, left and right keep separate maxima, and a movement the person barely made does not become a tiny range that blows up noise (unit tests).
- [ ] Per-movement noise floor: a movement resting at 0.02 ± 0.01 lets a 0.06 movement through, while a jittery one resting at 0.05 ± 0.04 holds a 0.06 reading back (unit test; ± is the standard deviation).
- [ ] A flick that lasts one reading (40 ms) reaches at least 75% of its height on the avatar, while resting jitter of ± 0.01 is drawn at less than half its size (unit test). Round 1's smoothing reaches about 49%.
- [ ] Every one of the 51 is drawn by all six 3D characters, or is listed as deliberately unused with the reason (test on the mapping table against both heads' shape names).
- [ ] Left stays left: on each of the six characters, a made-up left-only eye squeeze, smile and brow raise each move the screen-left half at least 5 times as much as the screen-right half, and the same for right (measured on the loaded heads in a real browser).
- [ ] A still portrait turned 15° or tilted 15° after calibrating straight on keeps the expression near neutral on the 3D characters: no movement is drawn above 0.25.
- [ ] Turning, nodding and tilting the portrait rotates the 3D head the way a mirror would (signs checked in the browser; mirroring maths in a unit test).
- [ ] All six 3D characters and three drawings switch without reloading. If the 3D library or a head fails to load, the page says so with "Try again", and the flat drawings keep working.
- [ ] Network log: only GET requests, all to the pinned reader, 3D library and head addresses. No model file is in the git diff.
- [ ] At 320 px wide every new control is fully visible and at least 40 px tall, and no page text names an emotion.
- [ ] Browser check owed: `/tree/face-avatar` on the S22, movement test run by the founder; the results table pasted under Results.
- [ ] Browser check owed: `/tree/face-avatar` on the S22: the founder's own one-eye squeeze shows on the same side of the avatar and not on the other.

## Results

Real-phone numbers go here (phone, readings/s off, readings/s light mode, reading time ms).

Fake camera on a Mac in headless Chrome without a graphics card, for scale only: 15–18 readings/s, 46–74 ms per reading. Light mode there: 12 readings/s, 26 drawn frames/s. Each reading blocks drawing for ~65 ms without a graphics card, so the 30-frames bar is checked on the phone, not here.

## Open Questions

1. Which cheap phone can the founder borrow for the comparison? (The S22 result alone answers "works on good phones", not "works on weak ones".)
2. After this round: does talking to an avatar feel closer or more distant than video? Only a real conversation answers that (suggested: a Zoom-avatar call this week, independent of this build).
