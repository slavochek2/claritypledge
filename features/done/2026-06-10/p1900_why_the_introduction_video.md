---
status: all-done
type: task
rank: 443
created_date: '2026-12-22'
tags: [video, events, onboarding]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: medium
driver: anomaly
completed_at: 2026-12-22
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

## Done-When

- [x] The founder has the take table and one clear verdict (see Result)
- [x] Either a rough cut he has watched, or a list of exactly which lines to record again and how
- [x] The final video, about 60 seconds at most with captions, is approved by the founder (2026-12-22: "yes this one is fine")
- [x] The source file is unchanged (same checksum before and after: `d3741391…`, also equal to the phone original)
- [x] Placement: the founder asked to see it here instead of in a follow-up spec (2026-12-22), see Placement
- [x] The founder has seen both pages and approved the look and the two short lines (2026-12-22, "ok lets ship")
- [x] The two videos and the poster are in the public media bucket, public copies equal to the local files by checksum [post-deploy] both play on the live site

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

## Placement (2026-12-22)

The founder asked for the video at the top of the hike registration form (when the introduction is required) and of `/prepare`, instead of the texts there. One small vertical picture with a play button sits beside a short line and opens the video full screen, because inline it would push the questions off a phone screen. A wide tile was tried first and dropped: the founder saw two videos in it.

| Page | Cut | Line kept below, for people who do not play it (founder approved 2026-12-22) |
|---|---|---|
| Hike form | full, 47 seconds | "Before the hike, everyone does a short introduction. You don't have to agree with it or use it." |
| `/prepare` | 39 seconds, without the first and last sentence, which speak about an event | "A few small habits and shared words can change the quality of all your relationships, personal and professional." |

The site states 15 minutes for the hike introduction (`SOCIAL_HIKE_RECIPE.prepare.statedMinutes`), the same as the video. `introduction_film_seen` and `introduction_film_play` record how many people see and play it.

## Cost Budget

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | 1 picture + 1 video per play (range requests) | user-driven, no timer | 0 plays (unit tests load nothing) |
| Egress (bytes) | page view 0.08 MB; play up to 10.9 MB (form) or 9.1 MB (`/prepare`) | user-driven | 0 |
| Log lines | 0 | 0 | 0 |
| Service unit x registry price | 10.9 MB = 0.0102 GiB x $0.12 = $0.0012 per full play; at most 2 Mixpanel events per page view | user-driven | 0 |

1. **Fits today?** Yes. Google Cloud Storage row: 100 GiB a month free, so 100 / 0.0102 = about 9,800 full plays a month before any charge. The registry row leaves out Asia and Australia; read from the same Cloud Billing Catalog service on 2026-12-22: Asia is the same (100 GiB free, then $0.12 per GiB), Australia $0.19 and China $0.23 from the first GiB. Mixpanel: page views x 2, against 1M events a month.
2. **Fits at 10x?** Yes: 10,000 full plays a month are 102 GiB, about $0.24 over the free part in Asia, and at most about $24 if every viewer were in China.

## Related

- P1773: the form text this video supports
- P1675: why hikes require the introduction
- `/slava:util:video-edit-talk` covers trimming, the sync check and loudness. It excludes multi-clip assembly, so the joining step here goes beyond it.
