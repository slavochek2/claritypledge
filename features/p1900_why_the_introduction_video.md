---
status: in-progress
type: task
rank: 443
created_date: '2026-12-22'
tags: [video, events, onboarding]
disclosure: public
delivery_stage: dev
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: opus
exec_effort: medium
driver: anomaly
---

# P1900: A short video that says why an event asks for the introduction

## Problem

**Situation:** Events that require the short introduction explain why in a few lines on the registration form (P1773).
**Complication:** The founder reports that people did not read those lines and still asked why it is there. He was advised to show a short video at that moment. The script, about 55 seconds, is settled, and he recorded himself on 2026-12-22, but not in one clean take.
**Question:** Can the good pieces be joined into one video that looks natural, or should he record again?

> Founder, verbatim: "I have a hard time speaking straight and remembering everything and looking at the camera nicely. So I don't know if we can get the pieces together where I looked straight and I was saying without interruption the full sentence and then piece them together"

> "the spec should quickly analyze the video and then tell me if [...] i should record again or if we can do it together like that"

## Appetite

Blast radius: low (one video file, nothing on the site changes). Reversibility: full, the source is never modified. Decision density: low, the script is settled; the founder approves the verdict and the final cut.

## Inputs

- **Script:** `.private/docs/introduction-video-script.md` (six numbered lines, plus why each stays). Kept private until the video is published.
- **Recording:** location unknown. On 2026-12-22 a search of the Mac's Movies, Desktop, Downloads, Documents and Screenshots folders and a Spotlight search showed no new recording, so it may still be on the phone. **First step: ask the founder for the file.**

## Solution

**Part 1: quick analysis, then a verdict.**

1. Check length, resolution, frame rate and audio/video sync.
2. Transcribe locally and match every attempt to the six script lines. Small wording differences are fine if the meaning holds.
3. For each complete attempt, look at frames across the whole line: eyes on the lens, eyes open, no visible reading, framing and light close to the other picks.
4. Show the founder one table: script line, best take with timecode, words complete (yes/no), looking at the camera (yes/partly/no), problem.
5. Give one verdict: **assemble**, **record only the missing lines** (named), or **record everything again**. See Decision Criteria.

**Part 2: rough cut, if the verdict allows.**

Join the picks in script order. Cover each join with a slight change of zoom, so the jump looks intended. Even out loudness and add captions. Deliver one file to watch, plus a list of the takes used.

**If anything is recorded again:** one line at a time, script directly beside or below the lens, camera at eye level, same clothes, place and light as the kept takes, two good takes per line. Saying each line in his own words is better than reading it.

## Decision Criteria

Set before anyone has analysed the footage:

1. **Is a take usable?** Yes if the line is complete without a restart and he looks at the lens for nearly all of it. A brief glance away is fine.
2. **Assemble or record?** Six usable lines: assemble. One or two missing: record only those, if the setup can be matched. Three or more missing, or light, sound or framing too different to join: record everything again, line by line.
3. **Is the cut good enough?** The founder watches it. If it looks stitched together to him, record again.

## Invariants

- The source recording is never modified, moved or deleted.
- Footage stays on the Mac: no upload to an outside editing or AI service without the founder's explicit yes.
- Nothing is published or uploaded to the public media bucket before the founder approves the final cut.
- Script line 5 (why everyone does it first) is never cut.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Joins look jumpy | MITIGATE | Zoom changes at joins; criterion 3 decides |
| He looks away in the best-spoken take | MITIGATE | Use another take or record that line again |
| A cut changes his meaning | MITIGATE | Cut only between complete sentences |
| Script says 15 minutes and the real time may be longer | DEFER | Founder confirms before publishing |

**Non-Goals**

- Do NOT synthesise his voice or generate missing words.
- Do NOT use AI eye-contact correction by default. It can look unnatural, and recording one line again is the safer fix. Discuss it only if the founder still wants it after the rough cut.
- Do NOT install new software without asking.
- Do NOT change the registration form or `/prepare` here. Placement gets its own spec once the video is approved. The current first line says "before this event", so `/prepare` needs a different one.

## Done-When

- [x] The founder has the take table and one clear verdict (see Result)
- [ ] Either a rough cut he has watched, or a list of exactly which lines to record again and how
- [ ] The final video, about 60 seconds at most with captions, is approved by the founder
- [x] The source file is unchanged (same checksum before and after: `d3741391…`, also equal to the phone original)
- [ ] A follow-up spec for placing the video is filed, or the founder has declined it

## Result (2026-12-22)

The founder recorded a new, single-take video and asked to drop the first recording and its rough cuts. Verdict on the new one: **usable as it is, no joins and no re-recording.** Cut v1 is 47.5 seconds, vertical, with captions, and has no cut inside the take.

| Script line | Source time | Words complete | Looking at the camera |
|---|---|---|---|
| 1 | 0:15.6-0:19.3 | yes | yes |
| 2 | 0:19.8-0:29.2 | "In our biggest disagreements" is left out | yes |
| 3 | 0:29.8-0:34.1 | yes | yes |
| 4 | 0:34.9-0:42.3 | yes | yes |
| 5 | 0:42.9-0:54.0 | yes | yes |
| 6 | 0:54.6-1:02.3 | yes | yes |

"Yes" for looking means only blinks: no eyes-down moment longer than 0.15 seconds in a frame-by-frame measurement, confirmed on still frames. The sound ran 0.13 seconds behind the picture in the recording and is corrected. Location data is removed from the finished file.

## Related

- P1773: the form text this video supports
- P1675: why hikes require the introduction
- `/slava:util:video-edit-talk` covers trimming, the sync check and loudness. It excludes multi-clip assembly, so the joining step here goes beyond it.
