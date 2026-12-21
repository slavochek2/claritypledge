---
status: all-done
type: story
rank: 432
workstream: live
created_date: '2026-12-18'
tags: [calls, avatar, camera, prototype]
disclosure: public
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: sonnet
exec_effort: high
driver: heuristic
spec_review_hash: 7b822587f7974eeee8289847735593c90aa8569eec0947d89e5ef9968de6d018
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-21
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

### Round 3 (2026-12-18): what the founder's own face showed

The founder tried round 2 on the Mac with their own face, wearing glasses. Verbatim: "if I'm moving away and I'm not in the thing, the avatar should not be there"; "more dots on the eyes and the eyebrows"; "I cannot frown"; "Nose, I would say, is not moving at all"; "the eyes, you know, I can squeeze them in a very different way, but I cannot see it so good"; "when I'm moving my mouth very fast, it's almost not working"; "I also have a tongue"; lips are "kind of okay"; "My biggest movements, I don't know what's my biggest movements".

**Measured the same day** (the real reader on the 3D human head, each movement drawn at full strength; not a person):

| Movement | Reader's score, lift from rest | What the face points did |
|---|---|---|
| Frown (both brows down) | 0.07 left, 0.11 right | brow to eye distance shrinks 17 to 25% |
| Inner brows up | 0.70 | brow to eye distance grows 38 to 45% |
| Eye squint (both) | 0.29 left, 0.13 right | points signal 0.34 to 0.37 of a full movement |
| Nose wrinkle | 0 | points signal 0.16 to 0.20; brow to eye distance shrinks 7 to 9% |
| Cheek raise | 0 | points signal 0.03 |
| Cheeks puffed | 0 | nose points 0.08 to 0.12, cheek points 0.02 or less |

- **Fast mouth:** the reader keeps 94 to 98% of the jaw's travel at 5 openings a second with 30 readings a second, and 75 to 81% with 15. Turning off the reader's built-in smoothing (`numFaces: 2`) changes this by 6 points at most, so that smoothing is not the cause. The drawn frames had no motion blur, which a real camera has. The cause on the founder's face is **unknown**; light mode (about 12 readings a second) may have been on.
- **Distance is available and unused.** The reader's matrix gave a depth of -43.7, -27.1 and -20.1 for the same face drawn at 0.6, 1 and 1.4 times the size. The code reads only the rotation.
- **Leaving the picture** makes the avatar neutral after 0.7 s; it stays on the screen.
- **Glasses:** not measured.
- **Bugs found while reviewing the plan** (each reproduced by running the code):
  - A movement whose biggest lift is under 0.08 loses its personal range. A frown of 0.079 draws at 8%, one of 0.081 at 100%. The test head's left frown lifts 0.07.
  - The raccoon's brow gain of 3 is not limited: an inner-brow score of 0.37 draws at 1.11 of the full shape, and at 2.02 on Strong.
  - After one empty reading followed by a stalled camera, the page reports "no face", as if the person had left.
- **The false brow movement on a nod is amplified:** the 0.39 the reader reports draws at 39%, 57% (Medium) and 69% (Strong). "The stronger of score and points" can add movement but never remove it, and the points are faded out just when the score is wrong.
- **The camera's frame rate is neither requested nor shown.**

## Appetite

Blast radius: low. A dev-only route under `/tree/`, invisible in production, no database, no calls code touched. Reversibility: git revert. Decision density: low. Avatar styles are placeholders the founder judges on the phone.

## Invariants

- Camera frames never leave the device. Nothing is uploaded, stored or logged, and the reader library's own usage report is refused. Only on-device face numbers drive the avatar. (Round 3: the one exception is the founder's own recording, D8: only after Record is pressed, only as a file on that device.)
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
   - The list, with the scores each row is judged on (L/R rows run once per side, and only those have an "other side"):
     - Eyes, L/R: squint (`eyeSquint`), closed (`eyeBlink`).
     - Brows: outer brow raised L/R (`browOuterUp`), inner brows up (`browInnerUp`), brows down (both `browDown`).
     - Nose wrinkle L/R (`noseSneer`), cheek raised L/R (`cheekSquint`), cheeks puffed (`cheekPuff`).
     - Lips: smile L/R (`mouthSmile`), lips pressed (both `mouthPress`), puckered (`mouthPucker`), funnelled (`mouthFunnel`), upper lip up (both `mouthUpperUp`), lower lip down (both `mouthLowerDown`).
     - Jaw: to the left (`jawLeft`), to the right (`jawRight`), forward (`jawForward`).
     - Gaze: left (`eyeLookOutLeft` and `eyeLookInRight`), right (the mirror pair), up (both `eyeLookUp`), down (both `eyeLookDown`).
     - Tongue out: the reader has no score for it, so the row always says "not seen" and shows which mouth or jaw score reacted most.
   - For each movement it records the resting noise, the peak (the 90th percentile of the hold, so one stray frame cannot pass or fail a row) and how far the other side's score moved in the same window. Rows judged on two scores use the weaker one. Too few readings, or the face lost, gives "try again" for that row, not a verdict.
   - It shows a table of works / weak / not seen (Decision Criteria below), with a "Copy results" button so the founder can paste it under Results.
10. **Personal range.** After the resting face, an optional "show me your biggest …" sequence of six movements: squeeze the left eye; squeeze the right eye; brows up with the mouth wide open; nose wrinkled with the brows down; the widest smile; lips puckered. Each prompt updates only its own target scores, never ones that happen to move along. All other scores keep the full 0 to 1 range.
    - Both sides' maxima are recorded separately, but **a pair is drawn on one shared scale, the larger of the two**. Scaling each side by its own maximum would draw both eyes as "full" and erase exactly the asymmetry the founder wants to see. So a left eye that squeezes harder than the right still squeezes harder on the avatar.
    - A movement the person barely made keeps the full range, so it cannot blow up noise.
11. **Per-movement noise floor.** Each movement's resting value and resting noise are measured during calibration and replace the single 0.06 dead zone. It applies with Amplify off as well. Before calibration a small default noise is assumed and the resting value is 0.
12. **Left and right stay separate** from reading to drawing; no pair is averaged or merged. This includes the flat drawings, whose pressed-lips value merges both sides today. A score the reader gives only once (inner brows, jaw opening, pucker) moves both sides equally.
13. **3D characters driven by the whole face** (D2 = C, plus the founder's ask of 2026-12-18 for more characters). Every character is driven by the same 51 scores plus head rotation; none has its own expression logic.
   - **Human** (the three.js face example's head) and **Raccoon** (the MediaPipe demo head), as checked under D2.
   - **Bear, Dragon, Grinning cat ("Cat") and Wooden boy ("Puppet")**, made in the browser from the human head. On every drawn frame the sculpted movements are first added up on the human face, and the moved face is then bent into the character (snout, wide cheeks, brow ridge, long nose). Bending the finished face, not each movement on its own, keeps mixed expressions exact. Eyeballs stay round and move with their sockets, and the teeth are bent with the mouth. Ears, horns and colours are drawn by our code. No new model file is needed.
   - **Famous characters.** The bear is a honey-coloured storybook teddy bear, not a copy of a known drawing: Disney's version is protected, and E. H. Shepard's book drawings stay in copyright in the UK and EU until 2047. It is therefore called "Bear". The grinning cat and the wooden boy come from *Alice* (1865) and *Pinocchio* (1883), whose text and first illustrations are long out of copyright; they are our own drawings and do not copy a film version.
   - Round 1's three flat drawings stay in the picker. They need no 3D, so they are also what a phone without 3D support uses.
14. **Fast movements stay visible.** Round 1 smooths everything over about 60 ms, so a movement that lasts one reading (40 ms) reaches about half its height. Round 2 compares each change with that movement's own resting noise: changes the size of the noise are smoothed strongly, and anything clearly above it passes almost untouched. A short glide between readings keeps the drawing smooth at 12 readings a second.
15. **The points help where a score is weak.** For each eye's squeeze, each side's nose wrinkle and each cheek raise, the change in a distance between nearby face points is a second signal. The stronger of the two drives the avatar.
    - The reader's points are not real-world units, so they are first corrected for the picture's shape, measured in the face's own axes and scaled by face size. Each distance counts only in the direction the movement makes it change (an eye opening wider is not a squeeze).
    - The signal fades out as the head turns away from its resting direction, because point depth is an estimate.
    - A smile lifts the nose wing and the cheek several times as far as a wrinkle does (measured in the closed loop), so the smile's share is taken out of those two signals.
    - Only these movement amounts leave the reader, never the points themselves. The movement test lists the score and the points signal separately, so the founder can see which one carried it. Before calibration there is no resting distance, so only the score is used.
16. **Nothing stale on the face.** If no fresh reading arrives for 0.7 s, for any reason (face lost, camera stalled, reader failing), the avatar eases back to neutral. It starts clean when readings return.

**Signal path, in this order, for each of the 51:** raw score → noise-aware smoothing (14) → minus the resting value → noise floor (11) → shared personal range (10) → the stronger of score and points signal, each taken through the steps before this one on its own (15) → Amplify → side and direction of the chosen head (Mirroring contract) → short glide to the drawn frame.

### Round 3 plan

Reviewed 2026-12-18 by Fable and GPT-6.3 Astra, each writing its own plan before reading this one (2 of 2 received). Both said: record a real face first, stop taking the stronger signal, learn the person, draw small movements more readably. The order below follows that. The goal of the round: **someone who knows the person recognises their mannerisms through the character.**

**Stage 1: repair and record.** Nothing is tuned here.

17. **Fix the three bugs above.**
    - *Small personal range.* Every lift is kept. Its trust t rises smoothly from 0 to 1 between 4 and 8 times that movement's own noise (for a pair, the noisier side's). The drawing strength is blended, not the range: strength = (1 - t) / standard range + t / personal range. A personal range is never taken as smaller than 0.04, so nothing is drawn at more than 25 times its size. Whether a real frown stands 8 noise widths clear is one of the things the recording answers.
    - *Past full strength.* A head's gain g turns an amount a (held between 0 and 1) into 1 - (1 - a)^g. Small movements still draw about g times stronger, a full one draws exactly full, and nothing in between is cut flat.
    - *"Nobody in view"* needs 0.7 s between the first and the last of a run of empty readings, and the last one less than 0.7 s old. A gap of 0.7 s without any reading starts a new run.
18. **Camera rate.** Ask the camera for 30 frames a second and show the rate it really delivers beside the readings a second. The rate has its own counter of the frames the browser received. It is neither the camera's reported setting nor the readings meter, which light mode holds down.
    - **Each picture is read once** (found while building this). The loop took a changed video clock for a new picture, but the clock of a live video also runs between two pictures. On a device that draws 60 frames a second, a 30-a-second camera was therefore read 60 times: double the work, and the readings meter showed 60. The loop now goes by the same counter, and by the clock alone only where the counter is missing or quiet for a quarter second. The scorer feeds each picture once to every version, round 2 included.
19. **A recording made through the page** (the founder as tester, once; not what a user would do; D8), on a phone or with the Mac's camera. The page shows timed prompts and records the camera picture, without sound, together with the prompt times. Five takes, each started by its own Record button:

    | Take | Prompts | Length |
    |---|---|---|
    | 1. Pull faces | rest, then 20 s of one tip at a time without pauses, as item 23 would ask a user: brows up, brows down, scrunch the nose, squeeze the left eye, the right eye, big grin, tongue out, nod | 27 s |
    | 2. Take 1 and 3. Take 2, both with glasses | rest; brows down; inner brows up; nose wrinkle; each cheek raised; cheeks puffed; each eye squeezed; each eye closed; smile without squeezing the eyes; tongue out; the four prompts of round 2's "My biggest movements" not covered yet (brows up with the mouth wide open, nose wrinkled with the brows down, widest smile, lips puckered); normal blinks; a still face while nodding, turning, tilting, leaning in and out; brows down while nodding; "baby, maybe, pepper" said fast; normal talking; leaving the picture and coming back | 2 min 52 s each |
    | 4. No glasses and 5. Dim light (with glasses) | rest; brows down; nose wrinkle; each eye squeezed; smile; tongue out; brows down while nodding; "baby, maybe, pepper" | 49 s each |

    - "Pull faces" comes first because it doubles as the trial: the scorer checks its frame rate before the long takes are made.
    - **Timing.** Rest: 3 s to get ready, 4 s still. A held movement: 2 s relaxing, 2.5 s holding. A tip: 2.5 s. After 2 s of relaxing: blinks, each head movement and brows down while nodding 5 s; the fast words 6 s; talking 30 s; out of the picture 5 s, then 4 s back in it.
    - A beep and a buzz mark start and stop. Prompts about one side show an arrow to the person's own side in the mirrored picture. The page keeps the phone's screen on during a take; otherwise it locks and the camera stops.
    - While recording, the face reader and the avatar are paused, so the phone's work does not cost camera frames. The readings a second of the moment **before** the take are stored with it, as a hint about the phone; the take's own frame rate comes from the video.
    - The camera is asked for 1280 x 960 during a take, so that stage 4 has the detail it needs, and goes back afterwards. The delivered rate is then measured for a second: if the larger picture is refused, or comes at under 24 frames a second, the take is made at the usual size. The scorer shrinks each frame to the size the avatar really reads (640 on the long side).
    - A take is **one file**, `.facetake`: the prompt times followed by the video. The two cannot be separated, and it is not a video to Android's media index, which is what photo apps read (checked on a phone, see the criteria). It holds the phone model, camera size and prompt times, no name.
    - The file is saved when the take ends, with "Save again" as a fallback. A take cut short (Stop, camera lost, page hidden) saves nothing and says so: at most one take is lost, never the session.
    - **On the Mac, takes live in a folder under `~/Library/Caches`**, because the Mac's nightly backup copies the rest of the home folder, Downloads included, off the device. The scorer moves takes there from Downloads or the phone, makes the folder readable by this user only, and refuses a take that lies inside a git repository. A take recorded on the Mac has to be moved the same day, so the scorer is run right after it.
20. **A scorer on the Mac**, in two steps:
    - *Read:* every video frame, with its own time stamp, goes through the real reader in a real Chrome. Frames are decoded in memory and never written to disk. The reader's raw output (scores, points, head matrix) is kept beside the take and follows the same rules as the take (D8): the points are close to the face.
    - *Score:* that output is played through the page's real loop with a made-up clock (readings at the frames' own times, drawing at 60 frames a second). The stored output enters where the reader library does (a stand-in for its `detectForVideo`), so the page's own code runs from there on, points signals included. Because that entry is the same in every version, the scorer can also run the code of an earlier commit: round 2 is scored by round 2's own code, with its bugs. A reading-rate limit imitates a slower phone.
    - *Setups:* none; resting face only; resting face plus round 2's six "biggest movements". The last two are learned from one take and scored on another from the same device: from take 1 as the baseline, or from "Pull faces" for what 20 seconds can give. Stage 2 adds its own setups here; quiet learning will learn from the scored take itself as it plays, never from what comes later in it.
    - **Drawn amount** means the amount handed to the avatar, 0 to 1, after the glide and with Amplify off. A character's own gain comes after that and is not scored here.
    - Per held prompt it prints, left and right apart:
      - *before*: the middle (median) drawn amount from 1.2 to 0.2 s before the hold
      - *held* and *peak*: the median and the 90th percentile during the hold, without its first 0.7 s
      - *missed*: peak minus before is under 0.2
      - *false*: the largest rise (90th percentile minus before) of any movement that was not asked for and does not naturally come along. The movements that come along are listed per prompt. Blinks and eye direction are not counted, because people blink and look around.
      - *wrong side*: the other side's rise is over 0.1 and at least half of the asked side's rise
      - *delay*: from the moment the same signal path **without smoothing and glide** reaches half its height to the moment the drawn amount reaches half of its own. Not given for a missed movement.
    - For the still-face head movements it prints the angle really reached and the largest false rise of a brow and of any other movement (95th percentile minus before). For blinks: how many the reader saw and how many were drawn closed at least half. For the fast words and normal talking: how much of the up and down survives in the drawing, against the same path without smoothing and glide (only the part that follows the person counts, not movement out of step), for the jaw and for the lip movement that keeps least, and the jaw's delay. For leaving the picture: how long until the avatar is at rest, and whether the loop reports "nobody in view". The prompt asks to leave with a smile; leaving with a face already at rest is reported as not tested.
    - First it prints the camera's real frame rate, the worst second and the longest gap.
    - **What it cannot tell:** whether the person really did the movement, and what the reader itself missed or delayed. It compares the prompt with the drawing.

**Stage 2: the person's own face.** Each item stays only if it beats the baseline on take 2.

21. **Head movement no longer invents expressions.** Setup includes a nod, a turn and a tilt with a still face. The false response each one causes is learned and subtracted, before Amplify.
22. **A personal solver replaces "the stronger of the two".** A small regression, fitted in memory during setup, goes from the face points, scores and head angles to this person's movements. Brows per side (measured against the middle of the face, not only against each other), both lid outlines and lip contact are inputs. It replaces the constants measured on the test head. If both signals are unreliable, the movement eases to rest. Tilt alone does not reduce trust; nod and turn do.
23. **Setup any user would do: none needed, 20 to 30 seconds if they like, better with use** (D10). Three layers, each adding to the one before:
    - *Nothing asked:* the avatar works at once. The resting face is picked up from the first calm seconds.
    - *"Pull faces for 20 seconds":* playful, with one tip at a time (brows up, frown, scrunch your nose, squeeze one eye and then the other, big grin, tongue out, nod). It can be skipped or stopped at any point and keeps what it has. The tip on screen tells the solver which movement it is seeing.
    - *Quiet learning while in use:* resting face, head-movement effects and each movement's range keep adjusting. Slowly, and never from a single odd reading. It cannot teach the nose, cheek or tongue reader, because nobody says when one of those happened.
    - Learned numbers live in memory only, as today. Keeping them on the person's device between calls is a question for the product spec.
    - It replaces "Calibrate resting face" and "My biggest movements". The movement test stays as a tester's tool. "Light mode" says what it does, is offered only when readings are slow, and lowers fur and picture sharpness before it lowers readings.

**Stage 3: make it readable.**

24. **Small movements show on a stylised head:** creases at the brow, nose bridge, smile line and lower lid that grow with the movement; bolder brows; gaze from the iris points. Each character gets its own response curve, measured at 5, 10, 20 and 40% of a movement at the size of a call tile.
25. **The avatar moves with the person:** closer is larger, sideways moves it, within its frame. After 0.7 s of fresh empty readings it fades out and the page says nobody is in view; it fades back in on return. A stalled camera or a failing reader goes to neutral, as in item 16.

**Stage 4: what the points cannot see.**

26. **Nose wrinkle, cheeks and tongue from the picture.** The points do not move for a cheek raise or a puff, so no point arithmetic can find them. Small patches at the nose, cheeks and mouth are lined up using the points, and a small regression is fitted on this person's own setup. No download, no licence, nothing leaves the device. Runner-up: a small neural network loaded at runtime. Before any tongue detection, check that a "tongue out" shape is visible on both heads: nothing drives it today.

**Considered, not in this round**
- *Driving lips, lids and brows straight from the points' movement*, past the 51 scores (Fable). Strong idea, but it carries more of the person's face than scores do, so it needs an answer on the "movement, never shape" invariant. Try it if stage 2 leaves visible loss.
- *An extra sculpted shape for the founder's own one-eye squeeze* (Astra). Same condition.
- *Exaggerating the start of each movement* (Fable). It shows more than the person did; Amplify already exists.
- *Breathing:* a face camera cannot see it, and an invented one would show something the person is not doing. The same goes for invented blinks, smiles or eye movement.

### Round 3 decisions

- **D7 Order: record first.** Stage 1, then the founder's recording, then stages 2 to 4, each judged on that recording.
- **D8 Recording, an exception to "never stored"** (it covers the take and the numbers the reader makes from it)**:** the prototype may save a recording when the founder presses Record, as a file on the phone, which the founder moves to their Mac by cable. It is never uploaded, never in the repo, and agents read the scorer's numbers, not the pictures. Confirmed by the founder 2026-12-18: it stays on their phone and their Mac.
- **D9 The tongue is in scope,** which reverses D6. Teeth stay out. Confirmed by the founder 2026-12-18.

- **D11 Users are not testers** (founder, 2026-12-18, verbatim: "I'm just a test user but we cannot practically ask all users to do this kind of video recording and so on"). The recording and the movement test are for testing only. Results are judged with **no setup** first; the 20 seconds are an optional extra.
- **D10 Setup for any user:** optional, 30 seconds at most, and the avatar must be usable without it. The founder's direction, verbatim: "any user should be able to go through some setup"; "I don't know if we can expect that the person spends more than 30 seconds"; "maybe with time, just by observing the person, we can improve the model". Confirmed by the founder 2026-12-18: the avatar works with no setup, an optional playful setup takes 20 to 30 seconds, and it keeps learning quietly in use.

**Open source checked 2026-12-18** (licences as GitHub reports them). Nothing found replaces this work; none is a better browser reader for nose, cheeks and tongue.
- OpenSeeFace (BSD-2-Clause): learns each user's own expressions from examples they act out. The same idea as item 22; desktop and Unity, so the method is borrowed, not the code.
- Kalidokit (MIT) and three-vrm (MIT): turn this same reader's output into character movement. No new signal. three-vrm matters if a product uses VRM characters.
- Project Babble (own licence, terms not read): mouth and tongue tracking with a headset camera, not a phone.
- LibreFace (own licence, terms not read) and OpenGraphAU (Apache-2.0 code; terms of its training data not checked): facial muscle readers in Python, candidates for item 26's runner-up.
- Research: SpecTracle (a headset, not a phone) reports a personal setup of about 11 seconds improving tracking by 42%. "Online Modeling for Realtime Facial Animation" (2013, depth camera) improves while in use with no setup; related patents exist (US9734617), to be checked before a product.

### Round 3 criteria

- **A stage 2 or 4 change stays** when, on take 2, it shows more of the movement it is for and adds no more false movement elsewhere than the baseline.
- **The setup earns its place:** take 2 is scored with no setup, with the 20 seconds, and with the 20 seconds plus quiet learning. If the 20 seconds do not clearly beat no setup, the setup goes.
- **One face is not every face.** Before anything learned here is called good for users, at least two other people try it without a tester's recording (they only use the page and say what they see).
- **False brow movement** on a still-face nod of 15 degrees: at most 0.10 drawn, Amplify off (0.39 today), while a frown during the nod still shows.
- **The round succeeds** when someone who knows the founder, watching the avatar replay at call size, can tell which movement was made. Fable and Astra both name this as the real test; numbers cannot score "I feel this person".
- **If nose, cheeks or tongue stay under 3 times their noise** on take 2, they are reported as "not possible with this camera reader" and left out, not faked.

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
- A 3D head facing the viewer has its own left on the screen-right, so names cannot be trusted. Measured 2026-12-18: on both heads the `_L`/`Left` movements act on the screen-right half, while in the human head file the parts named `eyeLeft` and `eyeRight` sit on the opposite side from the movements of the same name.
- So the code measures each loaded head. Left/right pairs (brows, lids, cheeks, nose, lip corners) are told apart by which half of the head moves. Jaw and mouth sideways are told apart by the direction they move in. Eyeballs are told apart by where they sit. A head whose sides cannot be told apart is an error, not a guess.
- Gaze: the person looking to their own left gives `eyeLookOutLeft` and `eyeLookInRight`. On the avatar the screen-left eye turns outward and the screen-right eye turns inward, so both look to the screen-left.
- Head rotation is the resting rotation undone and then the current one (rest⁻¹ · now), so a turn from any resting angle is a clean turn. It is then mirrored as a rotation: nodding is unchanged, turning and tilting flip **in the 3D scene's own axes**. Round 1's `MIRROR_ROLL = 1` is correct only for flat drawings, whose rotation already runs the other way; it must not be copied into 3D. The test is what appears on screen, as in a mirror.

### Decision Criteria (pre-registered; thresholds proposed, the founder may change them)

- **A movement works** when doing it alone lifts its score by at least 0.15 over rest, and by at least 3 times the resting noise, while the same score on the other side rises less than half as much.
- **Not seen:** the lift is under 0.03, or under 3 times the resting noise. **Weak:** everything in between, and any movement where the other side rose half as much or more (the table shows both numbers, so "both sides moved" is not mistaken for "barely seen").
- The verdict is on the score and, for item 15's six movements, also on the points signal; the better of the two counts and the table shows both. Rows with no left/right pair skip the other-side rule.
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
| (Round 2) Head turns leak into the points signal (item 15) and look like expressions | MITIGATE | Measured in the face's own axes, one direction only, and faded out as the head turns; the closed-loop test bounds it at 0.10 |
| (Round 2) More detail means more visible jitter | MITIGATE | Per-movement noise floor from calibration (item 11) |
| (Round 2) Too many 3D canvases on a phone (the reader may hold one too) | MITIGATE | One 3D canvas, reused for every character; the 51 bars refresh about 10 times a second and only while shown |
| (Round 2) The free 3D heads state no licence | ACCEPT for the prototype | Loaded at runtime from their public sources, never committed here; a product needs a licensed character (D2) |
| (Round 2) A character looks like a protected design | MITIGATE | Our own drawings, generic names, no film or book art copied (item 13) |
| (Round 2) 3D drawing on top of face reading is too heavy for a cheap phone | ACCEPT | Measured by the phone checks; light mode applies |

**Non-Goals**
- (Round 2) Do NOT commit a model file or copy a protected character's look or name.
- (Round 2) Do NOT build a tongue or teeth detector (D6), a native app, or two-phone sync in this round. (Round 3: the tongue moves into scope, D9.)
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

- Moved to P1891 (founder shipped without it): Browser check owed: `/tree/face-avatar` on the founder's Galaxy S22 with the camera on: the avatar follows smile, frown, raised brows, eye closing and mouth opening; readings per second recorded under Results
- Moved to P1891 (founder shipped without it): Browser check owed: `/tree/face-avatar` on the S22: a one-sided smile shows on the same side of the avatar, as in a mirror
- Moved to P1891 (founder shipped without it): Browser check owed: `/tree/face-avatar` on the S22 with light mode on: drawing stays at 30 frames a second or more (meter)
- Moved to P1891 (founder shipped without it): Browser check owed: `/tree/face-avatar` on a weaker phone: readings per second with light mode off and on, recorded under Results (or the founder records that no weaker phone was available)

Round 2. "Made-up" scores are fed in at the point where the reader hands over its scores, so the whole signal path and the real loaded heads are under test. "Head widths" are the width of that character's head.

- [x] With the points toggle on, the camera preview shows the face points sitting on the face: on the portrait, the points for both eyes and the mouth land within 5% of the preview width of where they are in the mirrored, cropped picture (unit test of the mapping, and a screenshot). Off by default, drawn only on the camera preview, and cleared when the face is lost. — preview-map.test.ts; in the browser the points sit on the eyes, nose and lips of the computer-drawn test head (that head was used here instead of the portrait); 0 drawn pixels after the face is lost; off by default
- [x] All 51 movement scores are shown live behind the same toggle, grouped by face area, with left and right side by side and a mark at the resting value. A unit test checks that each of the 51 names appears exactly once and matches the names the real reader returned. — movements.test.ts, ScoreBars.test.tsx; 51 bars counted in the browser at 320 px
- [x] The movement test classifies made-up score series as works / weak / not seen / try again exactly as the Decision Criteria and item 9 say, including the other-side rule, a one-frame spike, and too few readings (unit test). In the browser it runs through the whole list, and "Copy results" puts the table on the clipboard as plain text. — movement-test.test.ts; browser run of all 28 rows with the test head following the instructions, table read back from the clipboard
- [x] Personal range (unit tests): a personal maximum of 0.3 draws as a full movement; with maxima of 0.45 left and 0.25 right, both squeezed fully draw as 1 and about 0.55; a prompt never changes scores it does not target; a barely made movement keeps the full range. — signal.test.ts, use-guided-steps.test.ts; scaling each side by its own maximum makes a test fail
- [x] Noise floor (unit test, raw scores, Amplify off): a movement resting at 0.02 ± 0.01 (standard deviation) draws a 0.06 reading at 0.035 or more; one resting at 0.05 ± 0.04 draws a 0.06 reading as 0. — signal.test.ts; removing the floor makes a test fail
- [x] Fast movements (unit test at 25 readings/s and 60 frames/s, through the real loop steps): a lift of 0.15 that lasts one reading reaches at least 75% of its height on the drawn frames and is back under 25% within 120 ms of ending, while jitter of ± 0.01 is drawn at less than half its size. In light mode the drawn value keeps moving between readings (no steps). — face-loop.test.ts; the single-reading lift peaks at about 81% in the least favourable timing tried
- [x] No reading for 0.7 s brings the avatar back to neutral, for a lost face, a stalled camera picture and a failing reader (unit tests). — face-loop.test.ts; the lost face also seen in the browser
- [x] Every one of the 51, set alone to 1, visibly moves every one of the six 3D characters (largest move at least 0.5% of the head width, on the drawn geometry or the eyeballs), or is listed in the mapping as weak on that head with the reason. No movement may be listed for both heads. — measured on both real heads, all six characters: smallest of all is 2.46% of the head width (Cat, upper lip shrug); none listed as weak
- [x] Left stays left on all six 3D characters: for each left/right pair, the left score alone moves the screen-left half at least 3 times as much as the screen-right half, and the same for right. Left gaze turns both eyeballs to the screen-left, and jaw and mouth to the left move to the screen-left; the same for right. — measured on the real heads: smallest side ratio 4.5 (Raccoon); gaze, jaw and mouth directions right on all. The Raccoon has no separate eyeballs, so its gaze is sculpted
- [x] Closed loop in a real browser: the 3D human head, drawn with a known one-sided eye closing, one-sided smile, gaze, turn, nod and tilt, is fed in as the camera. The avatar shows each one on the mirrored side and in the mirrored direction. — eye closing on either side, smile, gaze, turn, nod and tilt all on the mirrored side. Eye closing is partial with only the resting face calibrated and full once the movement test has run (see Results)
- [x] Head turned, nodded or tilted by 15° in that closed loop with a still face, after calibrating straight on: the points signals stay at or below 0.10. The largest false score from the reader itself is recorded under Results. — points signals at most 0.03; largest false score recorded below
- [x] Head rotation (unit tests): with a resting pose that is already turned and nodded, a further turn, nod and tilt each come out as that one movement, mirrored. — pose.test.ts; undoing the rest in the wrong order, or not mirroring, makes a test fail
- [x] Mixed expressions on all six 3D characters: squeeze with gaze, smile with open jaw, and blink with cheek raise show no eyeball through a closed lid and no teeth through the lips (screenshots). — screenshots of all six with the three mixes, at rest and turned
- [x] All six 3D characters and three drawings switch without reloading, and switching 20 times leaves one 3D canvas. If the 3D library or a head fails to load, or the 3D picture is lost later, the page says so with "Try again" and the flat drawings keep working. Without 3D support the page starts on a flat drawing and says why. — 20 switches: 1 canvas; library blocked, head blocked and picture lost each show the message and recover; with 3D switched off the page starts on a drawing (the reason text is checked in FaceAvatarControls.test.tsx)
- [x] Network log: only GET requests, all to the pinned reader, 3D library (with its two decoders) and head addresses. No model file is in the git diff. — 0 non-GET; hosts are jsdelivr (reader, 3D library, both heads) and the reader's model address. The app's own shell also reads one list from its test backend on every page. Corrected in round 3: these checks ran under a minute, see "Usage log" under Results. No model file in the diff
- [x] At 320 px wide every new control is fully visible and at least 40 px tall, and no page text names an emotion. — measured at 320, 375 and 1280 px; page text scanned for emotion words: none
- Moved to P1891 (founder shipped without it): Browser check owed: `/tree/face-avatar` on the S22, movement test run by the founder; the results table pasted under Results.
- Moved to P1891 (founder shipped without it): Browser check owed: `/tree/face-avatar` on the S22: the founder's own one-eye squeeze shows on the same side of the avatar and not on the other.

Round 3:

- [x] A personal range has no jump: the drawn amount of a full movement changes smoothly as its biggest lift goes from 0.04 to 0.12 at low noise, and a lift within the noise still draws nothing (unit test) — signal.test.ts ("no cliff at 0.08")
- [x] No movement drives a shape past full strength on any character at any Amplify level (unit test over all characters) — head3d/amounts.test.ts, all characters and Amplify levels. (Changed in stage 3: the limit is now set per character. Brows, nose and cheeks of the stylised heads may go up to 3 times past the sculpted shape, because at the sculpted size a full frown could not be seen on them. Everything else still stops at the shape.)
- [x] One empty reading followed by a stalled camera is not reported as "nobody in view"; 0.7 s of fresh empty readings is (unit test) — face-loop.test.ts
- [x] The page asks for 30 frames a second and shows the rate the camera delivers: with a made-up camera that sends 15 frames a second it shows about 15, not 30, with light mode on and off — made-up 15-a-second camera in Chrome: "Camera: 15/s" with light mode on and off
- [x] Recording: the file and its prompt times save on the device only after Record is pressed; the network log shows no request carrying it — recorded in Chrome with a made-up camera: file saved, no request other than GET
- [x] Recording: while a take runs no face reading happens and the screen is kept on; a take cut short saves nothing; afterwards the avatar works again at the usual camera size — use-take-recorder.test.tsx; in Chrome the camera goes to 1280x960 for the take and back to 640x480, readings 30/s afterwards
- [x] Recording: the prompt times in the file match the video to within 0.15 s (checked with a made-up camera that changes its picture at each prompt) — in Chrome on the Mac the picture changes 46 to 105 ms after the prompt time, the reaction time of the made-up camera included; on the S22 60 to 89 ms, after a fix (351 to 376 ms before it, see Results)
- [x] Recording works on a real Android phone's Chrome and in Chrome on the Mac: the saved file holds at least 27 frames a second from a made-up 30-a-second camera at 1280 x 960 — Galaxy S22 Ultra, Chrome 159: 30.05 a second, worst second 29, longest gap 66 ms; Mac: 30
- [x] On the phone, the saved take is not listed as a video or picture in Android's media index — S22: listed as a plain file (media_type 0), absent from the video and the image lists, which do hold other files
- [x] The scorer prints the same numbers twice for the same recording (both steps run again from the video), and reports a planted wrong-side movement and a planted missed movement — two complete reads of one recording gave byte-identical readings and output; the planted missed brow raise and wrong eye were both named, and so were 13 faults planted in the scorer itself
- [x] The scorer finds nothing wrong when the made-up face does what the prompts ask and the reader can see it: it does not report those as missed or wrong-sided — raised brows, both eye squeezes and the smile of the made-up face: none missed, none on the wrong side. Frown and nose stay "missed" there because the reader hardly sees them on a 3D head (0.10 to 0.13 and 0.00)
- [x] The scorer runs round 2's own code: a frown whose biggest lift is under 0.08, at a resting noise of 0.008 or less, draws small there and full in the fixed code — a frown of 0.07 at a noise of 0.004 and 0.007: held at 0.07 in round 2, at 0.95 and 0.91 now
- Moved to P1891 (founder shipped without it): Browser check owed: `/tree/face-avatar` on the Mac with its real camera: the founder records "Pull faces", and the scorer reads the file
- [x] Baseline numbers for round 2 on the founder's takes are recorded under Results, with the camera's real frame rate
- [x] Stages 2 to 4: for each item kept or dropped, the take 2 numbers before and after are recorded under Results
- Moved to P1891 (founder shipped without it): False brow movement on a still-face nod of 15 degrees is at most 0.10 drawn, and a frown during the nod still shows
- [x] The avatar follows the face with no setup at all; the 20-second setup can be skipped or stopped and keeps what it has; scores for the three setup layers are recorded under Results
- [x] Quiet learning: one odd reading changes no range by more than 5%, and an hour of made-up ordinary readings does not make small movements draw as full ones (unit test)
- [x] Nobody in view: the avatar fades out and the page says so; it returns with the face. Leaning in makes it larger
- Moved to P1891 (founder shipped without it): Browser check owed: `/tree/face-avatar` on the S22: the founder frowns, wrinkles the nose, squeezes one eye and talks fast, and each shows on the avatar
- Moved to P1891 (founder shipped without it): Browser check owed: avatar replay at call size, watched by someone who knows the founder: they name the movements they see

## Results

Real-phone numbers go here (phone, readings/s off, readings/s light mode, reading time ms).

Fake camera on a Mac in headless Chrome without a graphics card, for scale only: 15–18 readings/s, 46–74 ms per reading. Light mode there: 12 readings/s, 26 drawn frames/s. Each reading blocks drawing for ~65 ms without a graphics card, so the 30-frames bar is checked on the phone, not here.

### Round 2, measured on a Mac

The test face is the 3D human head, drawn with known movements and fed in as the camera. It is not a person, so these numbers judge the code, not the reader's skill on a real face.

- **Speed:** about 60 readings and 60 drawn frames a second, 9 to 11 ms per reading, with a graphics card. Building one character frame takes 0.3 to 0.9 ms (Bear is the slowest). The phone is the test that counts.
- **False scores from a head turn.** With a still face turned, nodded or tilted by 15°, the reader itself reports movements that are not there. The largest is `browOuterUpLeft` at 0.39 (head nodded up), then `browInnerUp` 0.37 (nodded down) and `mouthPressRight` 0.31. The points signals stay at 0.03 or less at 15°, but reach up to 0.13 at 8°, where they are only partly faded. The avatar shows the reader's false brow movements; nothing in this round corrects them.
- **One-eye closing needs the personal range.** The reader lifted the score by only 0.24 (left) and 0.35 (right) for a fully closed eye on this head, so with the resting face alone the avatar's eye closes part of the way. After the movement test has recorded that person's maximum, it closes fully, on the right side. On the phone: calibrate the resting face, run the movement test, then judge the avatar.
- **The movement test can only widen the personal range.** It never shrinks or erases what "My biggest movements" recorded; running that again replaces it.
- **The movement test's results live in memory.** They survive Close, a camera failure and switching apps. Reloading the page drops them.
- **Movement test on the test head:** 13 of 28 rows "works", 5 "weak", 10 "not seen". Not seen: nose wrinkle and cheek raise (both sides), cheeks puffed, lips funnelled, jaw sideways and forward, tongue. Several of those were never acted out by the test head, so this row count says nothing about the founder's face.

### Round 3, stage 1, measured on a Mac

- **Usage log.** The reader library posts a usage report to Google (`odml.pa.googleapis.com`) once a minute and when it closes: system, library version, counts and reading times, no pictures and no face numbers. It has no switch for it. Rounds 1 and 2 did not notice, most likely because their network checks ran under a minute. Sessions longer than a minute before this fix will have sent it. The page now refuses that address. Watched in Chrome for 66 s and through "Turn off camera": 1 report before the fix, none after. The scorer stops on any request that is not on its list, which is how it was found.
- **Each picture was read twice.** The clock of a live video also moves between two pictures, so rounds 1 and 2 read a 30-a-second camera 60 times a second. The readings a second given above for round 2 are therefore twice the real number of pictures.
- **Small points known and left** (code review, eight rounds, no serious bug open): a blink that wavers around half closed can count twice; a camera that stalls just as the person leaves can hide the expression they left with; an absence is printed one reading (about 33 ms) short; the prompt times can start one picture late; a locked phone is reported as "no takes"; a camera that is already at 1280 x 960 is labelled "not larger"; the page moves when a recording ends, because the prompt area goes away.

### Round 3, stage 1, checked on the Galaxy S22 Ultra (made-up camera, Chrome 159)

- **Prompt times were 0.35 s early, fixed.** The page took the video's time 0 from the recorder's "start" message. Pictures with a counter drawn into them showed that the phone records from the moment it is asked (within 5 ms) but sends that message 195 to 242 ms later. The page now watches for the first picture from the moment it asks. Prompt times against the video: 351 to 376 ms before, 60 to 89 ms after.
- **Nothing from a take is sent.** A whole take with every request listed: only GET requests. One earlier run also showed POST requests to the app's own test backend. The face-avatar code holds no call that sends; the likely source is the app shell's offline pack, which loads the app's own content at most once in 6 hours.

### Round 3, the founder's recordings and the round 2 baseline (2026-12-18, S22 Ultra)

Camera: 30 pictures a second at 960 x 1280 in the four takes in normal light (worst second 27 to 29). Dim light gave 25 a second at 480 x 640, still above the 24 that count as enough. Just before each take the phone read 15 to 17 faces a second and drew 15 to 19 pictures a second, so the scores below (made from every picture) are better than what the phone showed live.

Missed is a rise of less than 0.20 against the pause before the prompt. In brackets: against the resting face, because the movement was often begun during "relax". "False" counts prompts in which another movement rose by more than 0.20. The tongue is counted from round 3 on, so round 2's earlier totals (17 of 27 on take 2, no setup) read as 18 of 28 here.

| Round 2 | Missed | False prompts | Largest false while the head moves |
|---|---|---|---|
| Take 2, no setup | 18 of 28 (14) | 6 of 17 | 0.75 |
| Take 2, 20 s of pulling faces | 17 of 28 (10) | 11 of 17 | 1.00 |
| Take 1, no setup | 16 of 28 (11) | 8 of 17 | 0.66 |
| Take 1, 20 s of pulling faces | 14 of 28 (10) | 9 of 17 | 1.00 |
| No glasses, no setup / 20 s | 6 / 8 of 11 | 3 / 4 of 7 | - |
| Dim light, no setup / 20 s | 4 / 5 of 11 | 2 / 2 of 7 | - |

- **The reader's scores for nose wrinkle, cheek raise and puffed cheeks are exactly 0 on the founder's face in every recording.** No tuning of those scores can show these movements.
- **Both long takes never left the picture**, so "nobody in view" is tested with a made-up camera only.
- Talking was kept well at every picture (jaw 0.86 fast, 0.96 normal). At 15 readings a second the fast jaw keeps 0.83, so the phone's reading rate is not what loses it. The cause is open.

### Round 3, stages 2 and 4: what each change did on take 2 (2026-12-18)

All rows are the same recording. "20 s" is the "Pull faces" take used as the setup. False prompts are out of 17. Head is the largest false movement while the head moves.

| | Missed of 28 (against the resting face) | False prompts | Head |
|---|---|---|---|
| Round 2, no setup | 18 (14) | 6 | 0.75 |
| **Now, no setup** | **16 (9)** | **6** | 0.72 |
| Round 2, 20 s | 17 (10) | 11 | 1.00 |
| Now, 20 s, quiet learning off | 9 (3) | 9 | 0.81 |
| **Now, 20 s and quiet learning** | **8 (2)** | **7** | 0.73 |

Five of the last 8 are counted as missed only because the movement had begun before its prompt. The other three are puffed cheeks and the pucker, which do not show at all, and the left eye squeeze, which shows (0.59) but does not stand clear of this take's resting level.

| Change | Take 2 before | Take 2 after | Verdict |
|---|---|---|---|
| Nose, cheeks, tongue and frown read from the picture, learned in the setup | 17 (10) missed, 11 false | 12 (3) missed, 11 false | kept |
| Resting face picked up by itself | 12 (3) missed, 11 false, no setup 18 | 10 (5) missed, 9 false, no setup 17 | kept |
| Resting head direction picked up by itself | 10 missed, 9 false | 8 (3) missed, 9 false | kept |
| A nod's effect on the brows learned and taken out (item 21) | false brow on the nod 0.55 | 0.42 | kept; brows only. Applied to all scores it lost the nose wrinkle on take 1 |
| Reader's brow and nose values fade while the head is tipped, if the setup taught them | false brow at 8 to 15 degrees: 0.35 typical, 0.45 at most | 0.04 typical, 0.21 at most; a frown during the nod reaches 0.99 | kept |
| A movement's range widens when more is shown in use | 9 false, sum of false movement 5.65 | 7 false, 4.26 | kept; on take 1 one more false prompt |
| Ranges learned in use without a setup | 16 missed, 6 false | 16 missed, 7 false | dropped |
| A tongue rule that needs no teaching (for everybody) | no setup: 16 (11) missed, 6 false; tongue 0 | 16 (10) missed, 6 false; tongue 1.00 | kept |
| A movement held for long is not learned as the resting face (a frown faded within 20 s before) | 8 (3) missed, 6 false; no setup 16 (10), 6 false | 8 (2) missed, 7 false; no setup 16 (9), 6 false | kept: a long frown has to stay a frown |
| The same protection for the picture numbers right after the setup | 8 (2) missed | 10 (8) missed | dropped |
| Turn and tilt added to the setup | gap between real and false signals 0.06 | 0.00 | dropped; the setup stays under 30 s |

- **What a user gets with no setup (D11):** the tongue, the resting face and head direction picked up by themselves, the stronger drawing of stage 3, and an avatar that moves and fades. Against round 2 without setup, missed counts are 11 against 16 (take 1), 16 against 18 (take 2), 5 against 6 (no glasses), 3 against 4 (dim light). **The nose wrinkle and the cheek raise still need the setup:** no rule tried held across the five recordings.
- **The tongue rule on a second face:** the real page, fed with a computer-made human head through a made-up camera, showed the tongue with no setup. Real other people are still needed.
- **Faces that do not look calm to the reader:** some people's relaxed face reads as raised brows or a smile. They got no resting face and no tongue at all; now 20 seconds of watching finds their usual values (unit test through the real loop; found in review, not on the recordings).
- **The setup earns its place:** 8 missed with it against 16 without, with one more false prompt.
- **The other takes**, 20 s and quiet learning against round 2 with 20 s: take 1 misses 9 against 14 (false prompts 10 against 9); no glasses 3 against 8 of 11 (false 3 against 4); dim light 2 against 5 of 11 (false 3 against 2). In dim light only the tongue is read dependably from the picture.
- **Not possible with this camera reader on this face:** puffed cheeks (0 on every take). Left out, not faked. The inner brows raised alone are hardly better: 0.24 on take 2, nothing on take 1. The pucker shows on take 1 (0.34) and not on take 2.
- **Still weak:** a raised left cheek shows at about half strength on take 2; leaning in close (3.5 times closer) still invents movement (0.73); chin up draws the outer brow at about 0.3.
- **Limit of this evidence:** one person, one evening, one phone. The choices were made on take 1 and takes 2 to 5 were looked at repeatedly while building, so take 2 is no longer an untouched test.

### Round 3, stage 3: readable on the characters (2026-12-18)

- **Full frowns were nearly invisible** on the bear, dragon and puppet: the sculpted shapes are small, and the brows rest on the edge of large eyes. The brows are now moved by the movement itself (inner ends down in a frown, up in worry) and pass in front of the eye. Nose, brow and cheek shapes of the stylised heads go up to 3 times past the sculpted size; the human head at most 1.3 times.
- **Creases** grow between the brows, over the nose bridge, from nose to mouth corner and under the lower lid. None at rest. On the bear, cat and dragon they are readable only close up; there the brows and the nose shape carry the movement.
- **Response curves** were measured per character at 5, 10, 20, 40 and 100% on 180-pixel pictures. No movement is drawn weaker than it was read (unit test).
- **Nobody in view, checked on the real page with a made-up camera** (375 and 320 wide): the avatar is at 0.4 strength 0.9 s after the face leaves and gone after 2 s, the page says it cannot see a face, and it is back at 0.9 within 0.2 s. Leaning in makes it larger, moving sideways moves it as in a mirror. No request other than GET was made.
- **Light mode** (item 23) now simplifies the picture first. Readings are held at about 12 a second only if fewer than 30 frames a second are still drawn after 2 seconds (unit tests). The round 1 criterion for light mode above describes the old behaviour.
- **Still weak at the size of a call tile:** the raccoon's nose wrinkle and one-eye squeeze change about 3% of its head, the human's squeeze about 2%; the other characters change 5 to 34%.
- **Not built:** gaze from the iris points (item 24). None of the takes asks for a look to the side, so it could not be judged on take 2.

### Round 3: what the founder saw on the S22 (2026-12-19)

In their own words, shortened. They did not say which parts were with the 20 second setup and which without.

- The tongue shows only when it is stuck out a lot.
- The lips, and closing an eye, are not always picked up.
- Breathing in or out hard and air in the cheeks are not recognised.
- The nose is "a bit better"; a frown at the nose is still not picked up well.
- Overall: some features of the face are missing, "but it's okay".

### After the founder's look: the tongue, and a page for other people (2026-12-19)

- **The tongue shows sooner.** It used to start at a strength of 0.95 and was fully out at 1.40; a tongue fully out reads 1.5 to 2.1. Now it starts at 0.60 and is fully out at 1.05. A wide smile reads up to 1.0 on the same rule, so a smile raises the start by up to 0.30.
- **One rule for everybody.** The rule learned in the setup was worse than the general one (dim light: typically 0.38 drawn against 1.00, and up to 0.51 while talking), so the setup no longer teaches the tongue. Its prompt stays: it teaches what is not a nose or cheek movement.
- **False tongue, all four recordings:** at most 0.21 for 1% of fast talking on take 2, below 0.10 on the others. Missed and false counts are otherwise unchanged, except dim light with the setup: 3 missed instead of 2, 2 false instead of 3.
- **Not measured:** a tongue only partly out. No recording has one; the unit test uses a made-up one.
- **A page for guests:** `node scripts/face-avatar-site/build.mjs <folder>` builds the avatar as plain files without the testing buttons, for any https site. It sends nothing; it loads the reader and the heads from their public addresses. Published on 2026-12-19 with the founder's yes at `https://ladischenski.com/face-avatar` (not listed on the site, noindex). The founder was told that the heads state no licence (D2) and said yes to all nine avatars for this test. To update it: build, copy into `public/face-avatar` of that site's repo, and set the two `./assets/` paths in its `index.html` to `/face-avatar/assets/`. Not checked on an iPhone.

### The tongue was out all the time (2026-12-19, founder's report, corrects the section above)

- **What happened:** the rule compares the picture with the resting face. When the light changes after that face was taken in, a closed mouth can look like a tongue. Reproduced by darkening the recorded picture numbers after 4 seconds: the published version then showed a tongue 62% to 100% of the time outside the tongue prompt (three recordings). The recordings alone never showed it, because their light does not change.
- **Now:** no tongue without an open mouth, by the reader's own jaw score (nothing below 0.06, all from 0.2), and it starts at 0.80 instead of 0.60 (fully out at 1.25). Same test: 0% to 3% with a smaller change of light, 1% to 12% with a larger one, mostly in wide smiles and fast talking. In the unchanged recordings there is no false tongue, and the tongue prompt still draws typically 1.00.
- **A tongue that lies in the mouth (founder's idea):** it is now always there, and seen when the mouth opens. It moves with the jaw only; it does not claim to follow the real tongue until that comes out.

### Four winter characters (2026-12-19)

The founder asked for more characters in a winter mood. Four were added, all made from the human head like the others, so every expression, fold and the tongue work on them. Names and looks are proposals until the founder has seen the pictures, and so is putting them on the public page.

- **Snegurochka** and **Ded Moroz** come from folklore. The headdress, its embroidery and the braid are our own shapes.
- **Brown bear** and **Snow hare** are our own designs, not copies of any film character: the bear wears a green knitted hat with a striped band, the hare has blue ear tips and a red scarf.
- New prop shapes: ring (fur trim, scarf), dome (hat), crest (headdress) and braid, in `head3d/winter-shapes.ts`; a ball can have a coloured tip.
- The beard is hair grown from the skin of the jaw (`grow` in `head3d/character-kit.ts`), added after the bends. It moves with the jaw and leaves the lips where they are. Stretching the chin with a bend was tried first and rejected: it stretched the open mouth too.
- Checked: the six earlier 3D heads draw pixel for pixel the same in nine expressions; the picker holds 13 buttons with no cut label at 320, 375 and 1280 px.
- Checked on the real page with the drawn Human head as the camera, at 320, 375 and 1280 px: about 30 readings a second, and all four follow a calm face, a smile and an open mouth. With the jaw fully open the beard's tip drops exactly as far as the chin. Not yet tried on a phone or with a real face. On a slow phone the headdress is the part to look at: its points are rewritten on every frame.
- Parts without fur are no longer drawn again in every fur layer (Snegurochka: 1,229 triangles a layer instead of 39,479).
- Known and left as they are: the braid's strands cut slightly into each other where they cross; the hairline has a small step in front of the ear, behind the headdress; the `gloss` setting of a prop has no effect on any character; with 13 avatars the last picker row holds one button.

### Public page and the Galaxy S25

- The four winter characters are on the public page (ladischenski.com/face-avatar). Its text font, missing there before, now loads.
- On a Galaxy S25 the GPU face reader loads but fails on every frame with a face in it ("Design matrix norm is too small"), so the page said the face reader did not load. `withCpuFallback` in `face-reader.ts` now frees the GPU reader after 3 such failures with no good reading between them, and uses the CPU reader. Frames with no face neither count nor clear the count. A CPU reader that takes over 30 s, or fails, shows the error. The founder checked the fix on the S25 with their own face; the S22 keeps the GPU reader.
- Known and left as they are: on an affected phone the page says "Can't see your face" for about a second while it switches; the first load of the face reader has no time limit (as before).

## Open Questions

1. Which cheap phone can the founder borrow for the comparison? (The S22 result alone answers "works on good phones", not "works on weak ones".)
2. After this round: does talking to an avatar feel closer or more distant than video? Only a real conversation answers that (suggested: a Zoom-avatar call this week, independent of this build).
