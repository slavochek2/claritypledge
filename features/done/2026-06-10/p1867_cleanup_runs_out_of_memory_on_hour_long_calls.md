---
status: all-done
type: bug
rank: 1
severity: high
workstream: calls
created_date: '2026-12-16'
tags: [calls, transcription, worker]
disclosure: public
pipeline_ran: [create-bug, reproduce, fix]
reproduce_artifact:
  test_file: services/transcribe-room-batch/tests/test_p1867_memory.py
  root_cause: "The cleanup builds whole-session arrays (float tracks, cut copies, masks, every WAV up front) and keeps each uploaded WAV beside its decoded audio"
  confidence: high
  surfaces_in_scope: [clean_round, chunk_pieces]
  surfaces_deferred: []
  reproduced_at: 2026-12-16
drafted_by: opus
completed_at: 2026-12-16
---

# P1867: The transcript of a call of about an hour never arrives, because the cleanup runs out of memory

## Problem

After a 62-minute call between two people on 2026-12-16 the chat kept saying "Cleaning up the transcript…" and no transcript came.
The cleanup job was started three times, the most it is allowed, and the worker was killed each time.

**Evidence** (production, read only): the worker `transcribe-room-batch` has 2 GiB. Its log says "Memory limit of 2048 MiB exceeded"
with 2415, 2341 and 2176 MiB used, at the three times the job was claimed (09:06, 11:03 and 13:03 UTC). A 46-minute call with two
people finished on 2026-12-03, so the limit is reached between about 46 and 62 minutes for two people. More people reach it sooner: memory
grows with minutes x microphones.

**What is lost:** nothing recorded. The saved audio of that call was checked and is complete in storage.

## Root Cause

Confirmed by measurement: the real job code was run over made-up recordings in a process of its own, reading its peak memory.

| Call | Recorded audio | Before | After |
|---|---|---|---|
| 2 microphones, 46 minutes (finished on 2026-12-03) | 177 MiB | 1817 MiB | 291 MiB |
| 2 microphones, 62 minutes (the failed call) | 238 MiB | 2360 MiB | 350 MiB |
| 2 microphones, 176 minutes | 676 MiB | 4213 MiB | 774 MiB |
| 4 microphones, 90 minutes | 691 MiB | 6402 MiB | 834 MiB |

The failed call itself was then replayed from its saved audio through the new code, with a stand-in transcriber and nothing written: it finished
with 119 blocks over all 62 minutes for both people, at a peak of 426 MiB.

Four things were held for the whole session that only one minute needed: one 4-byte-a-sample track per microphone, a cut copy of it,
the masks and masked copies, and every minute's WAV, made up front while six at a time are sent. Loading also kept each uploaded WAV beside its
decoded audio, which is the same size.

## Solution

Only the recorded 16-bit audio is held for the whole session. Alignment, the loudest-microphone rule and the WAVs are worked out a minute
at a time, and a WAV is made only when a call can take it. The rule is unchanged: on 150 random recordings (1,405 requests) the old and
the new code sent byte-identical audio.

The memory increase this spec first proposed (2 GiB to 8 GiB) is not needed. It would have hidden the bug until four people talked for two hours.

A sweep now also names, as an error in the log, every cleanup still processing after 30 minutes.
The Day page has its own line for it (`cp.calltext`): a call's transcript that failed in the last 48 hours or is stuck.

## Risks / Non-Goals

- A worker killed for memory leaves its job "processing" until the 90-minute stale limit, so three tries take over 4 hours. A faster
  release is worth having but is not needed once the memory is fixed.
- Memory still grows with the recorded audio itself, about 2 MiB per microphone-minute. 2 GiB holds
  roughly 800 microphone-minutes (four people for three hours measured 1476 MiB). Right after a call the whole-recording job of each person
  runs beside the cleanup and holds that person's uploads, so a first attempt is safe to roughly half of that; the retries run alone. The
  largest call so far is 124. A bigger room needs more memory, or audio read from storage twice.
- The order of requests changed from person by person to minute by minute. Nothing reads that order.
- After a failed request the rest of the session is no longer sent, so a retry costs less.
- Not here: posting live text instead of the cleanup (P1861, P1868). It would avoid this for separate microphones only.

## Done-When

- [x] The 2026-12-16 call has its transcript: re-run on the new worker on 2026-12-16 at 16:11 UTC, done on the first attempt in under 6 minutes, 114 blocks from both people in the chat
- [x] A test runs the cleanup over two microphones of 176 minutes inside the worker's memory limit
- [x] The same for four microphones of 90 minutes
- [x] A job whose worker was killed does not wait 90 minutes silently: the log or the day report names it
