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

- [ ] On the founder's Galaxy S22, opening `/tree/face-avatar` and allowing the camera shows an avatar that follows smile, frown, raised brows, eye closing and mouth opening, verified by a screenshot or recording from the real phone
- [ ] A one-sided smile shows on the matching side of the avatar, as in a mirror
- [ ] Three avatars can be switched without reloading
- [ ] After calibrating with a relaxed face, the avatar's resting expression is neutral
- [ ] With amplify on, a slight brow raise is visibly larger on the avatar than with amplify off (side-by-side screenshots)
- [ ] The smoothness meter shows readings per second on the S22, and the number is recorded in this spec
- [ ] Light mode lowers the reading rate and the avatar still moves smoothly
- [ ] Denying the camera shows an explanation and a retry, not a blank page
- [ ] No network request carries camera images, verified in the network log (only the library and model downloads)
- [ ] The route does not exist in a production build

## Open Questions

1. Which cheap phone can the founder borrow for the comparison? (The S22 result alone answers "works on good phones", not "works on weak ones".)
2. After this round: does talking to an avatar feel closer or more distant than video? Only a real conversation answers that (suggested: a Zoom-avatar call this week, independent of this build).
