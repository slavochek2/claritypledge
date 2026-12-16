---
status: qa
type: change-request
rank: 417
workstream: live
created_date: '2026-12-15'
changes: p1799
tags: [redesign, recording, calls, p1799]
disclosure: public
delivery_stage: ship
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: medium
driver: anomaly
spec_review_hash: b753e48f29cab9bb5ac769b43d8e62f6adf99a663e5b27d5cb76ea222e2dfacf
spec_review_vendors: [gemini, openrouter]
---

# P1853: Recording screens say less, and processing shows how long is left

> **Redesign of:** [P1799: Studio-quality recording of calls](done/2026-06-10/p1799_per_person_studio_recording_of_calls.md)
> **What was wrong:** On the first production recording (2026-12-15) the Record panel stayed open after Start, the
> recording row in "Call activity" looked unlike the transcribing row above it, the upload showed two measures of one
> thing, and the longest wait, joining the video, showed no progress at all.

## Operating Mode

An **incremental correction** to P1799, which is read-only shipped history. Build only the delta below.

## Problem Statement

**Situation:** Recording works on production: the first real recording became one video with nobody touching it.
**Complication:** Its screens repeat themselves where little is happening and go quiet where the person waits longest.
For that 90 s recording, joining took 2 min 24 s with only "This can take a while." on screen.
**Question:** What is the least each screen can show while still saying that recording runs and how long is left?

> Founder framing, verbatim, 2026-12-15, on the mark beside the label: *"I'm not sure we need the dot we reasoned many times that a wave moving wave that is subtile like gray and so on is better so up to you."*

## Appetite

Blast radius: normal. Four screens of one Premium feature; what is recorded, uploaded or joined does not change.
Reversibility: git revert, no migration. Decision density: zero open; the founder decided the four changes and left the
mark to the agent.

## Jobs To Be Done

- **Preserved from P1799:** everyone in the call can see it is recorded and stop it; an upload saved in the browser goes on at the next visit.
- **Corrected:** after Start, get back to the call; read "Call activity" at a glance.
- **New:** know roughly when the video will be ready.

## Current State

- **Record panel** (`CallRecordPanel.tsx`): below 1024 px it closes once recording starts (`onStarted={onClose}`); the
  desktop side panel does not pass `onStarted`, so it stays open saying "This call is being recorded."
- **Label and list row** (`CallRecordingControls.tsx`): a still white dot, "Recording", and a Stop pushed to the far side
  (`ml-auto` plus a right margin) to stand under the transcribing row's Stop.
- **Shrunk labels** (`CallActivityLabels.tsx`): a still wave icon for transcribing, a red dot for recording.
- **Upload** (`RecordingUploadNotice.tsx`): bar, then "25%, about 2 min left", in the end-of-call card and the page bar.
- **Chat's Recording row** (`CallLineRecordings.tsx`): "Putting the video together. This can take a while."

```
Call activity                              Recording · 15 Dec, 20:44 · 2 min
(∿∿∿∿ Transcribing  [■] [↗])               Putting the video together. This can take a while.
(●  Recording          [■]     )
```

## Root Cause

Each part was designed on its own and checked on its own. The list row took the label's markup (a dot) while the row
above had a wave; the desktop panel was left out when the small-screen one learned to close; and joining got a sentence
because the server reports no progress. No progress is reported, but the start of the run is stored and its length can
be predicted.

**Measured join times.** Start is the server's claim (`call_recordings.combined_at`), end is the Cloud Run job's
completion, for every finished recording that still matches a run:

| Recording | Length | Separate videos | Join took | 30 s + 0.6 × length × (videos + 1) |
|---|---|---|---|---|
| prod 2026-12-15 | 90 s | 1 | 144 s | 138 s |
| test 2026-12-14 | 138 s | 2 | 271 s | 278 s |
| test 2026-12-14 | 103 s | 2 | 205 s | 215 s |
| test 2026-12-14 (fake cameras) | 80 s | 2 | 140 s | 174 s |
| test 2026-12-11 (fake cameras) | 31 s | 2 | 108 s | 86 s |

The job encodes one video of everyone plus one per recorded device, so length alone is not enough: one device and two
devices differ by half. **Correction to the request:** "57 seconds from stop to finished video" was the time from stop to
the join *starting* (13:46:03 to 13:47:00). The video was finished at about 13:49:24, 3 min 21 s after the stop. The
prediction uses the measured times.

## Redesign

1. **Panel closes itself.** When Start succeeds, the Record panel closes on every screen size. Focus goes to ⋮ once both the
   start question and the panel are gone (a closing dialog must not take it back). If Start fails, the question stays open
   with "Couldn't start the recording. Try again."; a plan refusal shows the Premium message in the panel, both as today.
2. **One wave, no dot.** Changed at the founder's look, 2026-12-16, on a live call: the recording's own wave is gone (it
   repeated the one above and followed no sound), and so is the starter's name in the list (one start transcribes everyone).
   - The "Recording" label and its Call activity row are the word and its Stop: no wave, no dot.
   - In Call activity the transcribing row says "Transcribing" for everyone. Who started it shows while the label is in full,
     for 5 s at the start ("Anna is transcribing"), and in the row's tooltip.
   - The transcribing wave and the corner's use one light gray made for the dark call screen (white at 60%). The transcribing
     wave's present gray is about 2.2:1 against the pill, too faint for a mark that tells people they are recorded.
   - In the list, Stop follows "Recording" at the row's ordinary gap. Under a transcription row the label starts where
     "Transcribing" starts (the wave's place stays empty) and is as wide, so words and Stops stand in columns. Under a
     shorter word ("Muted") the words still line up and the Recording row does not change. When another tab transcribes, the
     row above has no wave and no place is kept.
   - Shrunk, the top-right corner shows one small gray wave, whether transcribing, recording or both. It moves while the
     call is recorded or transcribed. When only the transcription label is on show and it is paused, muted or stopping, the
     wave stands still.
   - The corner button's accessible name and tooltip name what is on, in the labels' own words: "Transcribing. Show call
     activity", "Recording. Show call activity", "Transcribing, Recording. Show call activity", "Muted, Recording. Show
     call activity".
   - With reduced motion set, the corner wave stands still. The transcribing row's level meter moves
     with the voice, as today.
3. **Upload without the percentage.** Title, bar, "about 2 min left", then the keep-this-tab-open line as today. Until a time can
   be told, the time is left out. The bar keeps its value for screen readers.
4. **"Processing video" with a bar.** In the chat's Recording row, replacing "Putting the video together. This can take a
   while.":

   | The recording is | The row says |
   |---|---|
   | stopped, some device still uploading, join not running | "Uploading (1 of 2 done)", as today |
   | stopped, every device done, join not started | "Processing video", empty bar, the full prediction |
   | being joined, its start known | "Processing video", bar, "about N min left" |
   | being joined, its start not read yet or unreadable | "Processing video" alone |
   | given up or failed | "This recording couldn't be put together.", as today |
   | ready, also while a late device's video is added | Download, as today |

   - Predicted length T = 30 s + 0.6 × recording length × (recorded devices + 1), devices being the listing's `devicesTotal`.
   - Time passed counts from the stored start of the join (`combined_at`), measured against the server's clock, so a reload,
     another device or a wrong computer clock shows the same progress.
   - "about N min left", rounded up, at least 1; from 60 min, "about 1 h 49 min left".
   - The bar is 90% × passed / T until T, then 99% - 9% × T / passed: it slows, and never reaches 100%. Screen readers get the same value. Past T the minutes go
     away rather than promise something untrue.
   - The row redraws every 5 s by itself, with no request, so it moves between checks and when the connection drops.
   - The start is read only for recordings the list just returned as being joined, with the existing 30 s check: at once
     when a recording starts being joined, then at most once in 5 minutes whether or not the read worked. It is forgotten when the recording is no longer being joined. A retried join
     has a new start, so a kept one must not outlive its run.
   - A failed read never fails the list. When the video is ready the row becomes Download at the next check.

```
Call activity                              Recording · 15 Dec, 20:44 · 2 min
(∿∿∿∿ Transcribing  [■] [↗])               Processing video
(     Recording     [■]    )               [██████░░░░░░]  about 2 min left
```

## Predecessor Sections Superseded

| Section | P1799 said | Status | Replaced by |
|---|---|---|---|
| After the test call, 2 | "the two Stop buttons stand in one column" | Partially superseded | Redesign 2 |
| After the test call, 4 | "the percentage, about how many minutes are left" | Partially superseded: the percentage goes | Redesign 3 |
| After the test call, 5 | "Putting the video together. This can take a while." | Superseded | Redesign 4 |

The same two details in decisions.md 2026-12-14 [product] are replaced by the founder's 2026-12-15 decision.

## Invariants

- **Nobody is recorded without being told** (P1799). Whenever the page is visible during a recording, everyone in the
  call sees the indicator. The label still shows in full for 5 s on every start or change, and stays full during the
  countdown or a note ("Not recorded on this device").
- **The wave never claims to be a level.** A muted person's recording is silent; the corner wave does not react to them.
- **Never 100% while something is left**, uploading or processing: people close the tab on it.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Shrunk, recording and transcribing look the same at a glance | ACCEPT | Founder prefers a wave to a dot. The word shows for 5 s at every start and on joining, and one hover or press names it. The question before joining stays as P1799 built it, including letting people in when its lookup fails |
| Corner contrast drops when bright video sits behind the translucent pill | ACCEPT | White at 60% is about 7:1 on the dark call screen. The pill's own background is P1799's and unchanged |
| The prediction is off for long calls: the longest measured recording is 138 s | ACCEPT | The minutes disappear past the prediction and the bar never finishes early. Re-fit after the first recording over 20 min |
| Reading the start adds requests to a timer | MITIGATE | Once as a join starts, then at most once in 5 minutes; see Cost Budget |

**Non-Goals**
- Do NOT change the combine job, the tick, the database or the upload.
- Do NOT change the transcribing row beyond its wave's gray and the starter's name in the list: not its meter's movement, or its dot under 360 px.
- Do NOT change "This recording couldn't be put together.", "Uploading (1 of 2 done)" or the keep-this-tab-open lines.
- Do NOT record the chat panel (P1807, next).

## Surfaces in Scope

`src/app/components/calls/` (CallRecordPanel, CallRecordingControls, CallActivityLabels, RecordingUploadNotice,
recording-copy, CallTranscribePill for its wave's gray, RecordingDialogs for focus), `src/app/pages/chat/call/` (CallLineRecordings, its model, use-call-recordings), `src/app/data/call-recordings.ts`, and the
P1799 tests that name the old dot, percentage or sentence.

## Acceptance Criteria

- [x] On desktop, pressing Start closes the Record panel by itself and focus ends on ⋮ (seen in a real browser); a failed start keeps the question open with its error — live two-person call on TEST in Chromium (machine check 2: panel gone, ⋮ focused); failed start, machine check 1
- [x] "Recording" is the word alone, no wave and no dot, in the label and in the Call activity row; the shrunk corner shows one gray moving wave — Chromium at 320, 375 and 1280 px; unit tests
- [x] In Call activity the transcribing row says "Transcribing" to the people who did not start it too, with the starter in its tooltip; the full label still names the starter — unit tests; full label in a live two-person call on TEST (p1711-chat-calls)
- [x] The waves are at least 3:1 against the pill on the dark call screen, and the transcribing wave and the corner's are the same gray — both white at 60%, 7.26:1 on the dark pill, read from Chromium
- [x] In Call activity, Stop follows "Recording" at the row's gap; under an ordinary "Transcribing" row the two Stops' left edges differ by at most 2 px, at 320 and 1280 px — after the 2026-12-16 change again the same left edge at 320 (195/195), 375 (250/250) and 1280 px (1151/1151), and in the live call
- [x] The shrunk corner shows one wave and names what is on; muted with no recording, it stands still and says "Muted", not "Transcribing" — live call for the moving wave and its name; muted and paused in unit tests
- [x] With reduced motion set, the corner wave stands still — reports no animation in Chromium with reduced motion
- [x] After a call, the upload card and the page bar show the bar and "about N min left" and no visible percentage; before a time is known, no time line — live upload on TEST at four widths (machine check 5); states with a time in Chromium and unit tests
- [x] The chat's Recording row says "Processing video" with a bar and "about N min left", is within 2 percentage points of the same place after a reload, drops the minutes past the prediction, stays under 100%, and becomes Download when the video is ready — `e2e/p1853-processing-row.spec.ts` on TEST: reload, clock 3 min ahead, then Download; minutes past the prediction in unit tests
- [x] A join that fails and is retried starts its bar again — unit test, which fails without the fix
- [x] For the five measured recordings the prediction is within 25% of the measured time — unit test over the five
- [x] If the start of the join cannot be read, the list still loads and the row says "Processing video" alone — unit tests for each kind of failure
- [x] Checked at 320, 375 and 1280 px: nothing overflows — Chromium, rows, labels, card and bar
- [x] P1799's other tests still pass — 340 unit tests; machine checks 1, 2, 5 and 9 on TEST

## Cost Budget

The existing 30 s check (P1799) is unchanged and makes no request in a hidden tab. Added to it: two small Supabase reads
(the start, the server's clock), only while a recording in the open chat is being joined: at once each time a recording
starts being joined, otherwise at most once in 5 minutes per chat. Polling, because the join reports only its end. Assumed volume, as in P1799: 10 one-hour recordings a month, 2 people on 2 devices.

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | an hour's recording joins in about 110 min: a read at once and every 5 min = 23 x 2 = 46 if the chat stays open and visible throughout | 2 people x 46 = 92 per recorded hour | 2 min join: 1 read x 2 requests x 2 people = 4; the processing-row test opens the chat 3 times = 6, plus 10 to seed and clean its rows and the usual test-user set-up, on the self-hosted TEST server |
| Egress (bytes) | 46 x about 1 KB = 46 KB | 92 KB | 4 KB |
| Log lines | 0: a failed read is not logged, it falls back to the title alone | 0 | 0 |
| Service unit x price | 0: within the plan's included requests | 0 | 0 |

Worst case, a job that dies and is retried after 13 h: 157 x 2 = 314 requests per chat kept open and visible.
No new request timer, job, service or vendor; the 5 s redraw is local.

1. **Fits the plan limit today?** Fits: 10 recorded hours x 92 = 920 requests and 920 KB a month.
2. **Fits at 10x?** Yes: 9,200 requests and 9.2 MB a month.

## Related

P1799 (predecessor) · P1807 (records the chat panel; built after this) · decisions.md 2026-12-14 [product],
2026-12-10 (labels shrink after 5 s, as Google Meet). Promoted from the task inbox, 2026-12-15.
