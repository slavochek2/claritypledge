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

## Appetite

Blast radius: low. A dev-only route under `/tree/`, invisible in production, no database, no calls code touched. Reversibility: git revert. Decision density: low. Avatar styles are placeholders the founder judges on the phone.

## Invariants

- Camera frames never leave the device. Nothing is uploaded, stored or logged. Only on-device face numbers drive the avatar.
- No emotion labels anywhere on the page, including debug text visible to the person.

## Solution

A dev-gated prototype page at `/tree/face-avatar`:

1. **Camera + face reading, in the browser.** Google MediaPipe Face Landmarker (web, on-device, 52 expression scores per frame). Loaded at runtime from a pinned CDN version inside the prototype only, so no new package is installed into the shared `node_modules` (an install is ALWAYS-ASK). The production version would add it as a real dependency under its own spec.
2. **Three avatars to pick from**, each drawn from the expression scores (brows, eye openness/squint, smile, frown, mouth open, pressed lips, cheek puff, head tilt and turn). Placeholder set: a round human-ish face, an animal, an abstract shape. [FOUNDER DECISION: final avatar set and look. Placeholders are fine for this round.]
3. **Calibrate my resting face.** A few seconds of holding a relaxed face records the person's baseline, so that a naturally stern or sad resting face is not shown as a feeling. Expressions are drawn relative to that baseline.
4. **Amplify subtle expressions.** A control (off / medium / strong) that boosts small movements so a slight frown becomes visible.
5. **Smoothness meter.** Shows face readings per second and drawn frames per second, so the founder can compare phones. Under ~10 readings/sec the meter says so plainly.
6. **Light mode for weak phones.** Lower the reading rate (e.g. every other frame) with smoothing between readings, switchable by hand, to see whether a cheap phone becomes usable.
7. **Optional small camera preview**, off by default, only for the person themselves to check tracking. The avatar is the main view.

Phone access: the founder's S22 reaches the dev server as `localhost` via `adb reverse` (docs/technical/browser-tools.md), which also satisfies the browser's secure-context requirement for the camera.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Cheap phones too slow in a browser | ACCEPT | Measuring that is the point of the prototype; the light mode tests the fallback |
| CDN or model download unavailable on the phone | MITIGATE | Clear error state naming what failed; pinned version |
| Camera permission denied | MITIGATE | Explain and offer retry; no blank screen |
| EU AI Act treats emotion inference as regulated (prohibited at work and in education) | MITIGATE | Mirror only, no labels (Invariant). Legal reading is from memory, UNVERIFIED; re-check before any production spec |
| Front camera mirroring flips left/right expressions | MITIGATE | Avatar must mirror like a mirror; verify with a one-sided smile |

**Non-Goals**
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

## Results

Real-phone numbers go here (phone, readings/s off, readings/s light mode, reading time ms).

Fake camera on a Mac in headless Chrome without a graphics card, for scale only: 15–18 readings/s, 46–74 ms per reading. Light mode there: 12 readings/s, 26 drawn frames/s. Each reading blocks drawing for ~65 ms without a graphics card, so the 30-frames bar is checked on the phone, not here.

## Open Questions

1. Which cheap phone can the founder borrow for the comparison? (The S22 result alone answers "works on good phones", not "works on weak ones".)
2. After this round: does talking to an avatar feel closer or more distant than video? Only a real conversation answers that (suggested: a Zoom-avatar call this week, independent of this build).
