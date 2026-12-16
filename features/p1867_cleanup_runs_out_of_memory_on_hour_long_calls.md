---
status: today
type: bug
rank: 1
severity: high
workstream: calls
created_date: '2026-12-16'
tags: [calls, transcription, worker]
disclosure: public
delivery_stage: create-bug
pipeline_ran: [create-bug]
drafted_by: opus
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

`round_clean.clean_round` holds the whole session in memory several times: the decoded pieces, then one 4-byte-a-sample track per
microphone, then a cut copy, a mask of the same size, and the masked copy. Two microphones for 62 minutes are about 120 million
samples, so each such copy is about 0.45 GiB. Hypothesis for which copies matter most: not measured yet.

## Solution

1. **Now:** give the production worker more memory, and queue that call's job again (it has used its three attempts).
   [FOUNDER DECISION: raise the production worker from 2 GiB to 8 GiB, and queue the job again]
2. **Then, in code:** work minute by minute, or release each copy before making the next, so memory does not grow with the
   length of the call. Rooms run up to 176 minutes.

## Risks / Non-Goals

- A worker killed for memory leaves its job "processing" until the 90-minute stale limit, so three tries take over 4 hours. A faster
  release is worth having but is not needed once the memory is fixed.
- Not here: posting live text instead of the cleanup (P1861, P1868). It would avoid this for separate microphones only.

## Done-When

- [ ] The 2026-12-16 call has its transcript
- [ ] A test runs the cleanup over two microphones of 176 minutes inside the worker's memory limit
- [ ] The same for four microphones of 90 minutes
- [ ] A job whose worker was killed does not wait 90 minutes silently: the log or the day report names it
