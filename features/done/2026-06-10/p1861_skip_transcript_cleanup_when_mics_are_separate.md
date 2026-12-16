---
status: all-done
type: story
rank: 422
workstream: calls
created_date: '2026-12-16'
tags: [calls, transcription, chat, cost]
disclosure: public
pipeline_ran: [create-spec, dev, kdd, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
spec_review_hash: 35c7bd6836258c3bbec63a729c886a614a0095fa796a2bccebec552967a24736
spec_review_vendors: [gemini]
completed_at: 2026-12-16
---

# P1861: An online call's transcript appears without the cleanup wait when the microphones are already separate

## Problem

**Situation:** When a transcribed session ends, its chat shows "Cleaning up the transcript…" while a
worker re-transcribes every microphone's saved audio and posts the result as a thread (P1596, P1604).
The cleanup exists for people around one table, where each phone also hears the neighbours: every
second it keeps only the loudest microphone.
**Complication:** On an online call each microphone normally hears only its own person, so there is
nothing to remove. The live text already exists when the call ends, yet after a 62-minute call the
cleanup had still not finished 11 minutes later. The loudest-microphone rule also drops words when two
people talk at once (P1596 benchmark, people at one table: long sentences lost 17% against 10% without
it; short replies kept 60% against 78%).
**Question:** When can the live transcript be posted as it is, and how do we know it is safe to?

> Founder, verbatim (2026-12-16): "what's the point of cleaning it up if it is online? You know, there
> is a bit of cleaning up is only needed when it was messy. But when it's an online meeting, we don't
> need to clean it up."

### Evidence

Counts only, production, read 2026-12-16; no transcript text was read. A word counts as matched when the
run of 4 consecutive words starting at it also appears on the other microphone within 20 seconds.

| Session (2 microphones each) | Live words | Matched on the other microphone |
|---|---|---|
| A: call, 62 min | 9,051 | 0 |
| B: call, 46 min | 6,770 | 0 |
| C: call, 4 min | 331 | 61 of 115 (53%) and 61 of 216 (28%) |
| D: in-person session, no call | 13,830 | 3,579 of 6,888 (52%) and 3,557 of 6,942 (51%) |

Session C is why "this was a call" is not the test: its microphones did overlap. The likely cause is two
people in one room or a loudspeaker (not confirmed).

## Appetite

Blast radius: one flow (what a finished session posts to its chat and history). Reversibility: high, one
switch returns to today's behaviour. Decision density: low, two founder calls below.

## Decisions already made

- **Decide from the recording, not from "is this a call"** (founder agreed in conversation, 2026-12-16).
- **Use a share of matched phrases, not any match.** People in Clarity Pledge calls repeat each other on
  purpose, so a few matches are normal.
- **Start with the phrase check; use a sound comparison to test how reliable it is.**
- **This narrows a founder ruling.** P1596 (2026-10-30) says the chat receives only the cleaned version.
  After this spec it also receives live text, only when every condition below holds.

## Solution

When a session ends, the existing job first decides which of two routes to take.

**Post the live text** when all of these hold:
1. Cross-microphone overlap is below the threshold for every microphone. A session with one microphone
   has nothing to compare and passes: the cleanup cannot remove anything there either.
2. The live text is known to be complete for every microphone (below).
3. The text can be compared by words. Text in a script written without spaces (Thai, Lao, Khmer, Burmese,
   Chinese, Japanese) does not pass, because the phrase check would see no matches and wrongly call it
   separate. This is read from the characters; no language is stored.
4. The live text has words. A session with no live words goes to the cleanup, which already handles an empty
   result.
5. The session never had rounds: no round exists and the host never reset any. A reset deletes the rounds, so
   counting rounds alone would post speech P1699 says is never posted.

**Otherwise, or if any check errors,** run today's cleanup unchanged.

**How overlap is measured.** Join each microphone's live pieces in time order first, so a phrase split across
two pieces still matches. Ignore case and punctuation. Count every word inside a matched run of 4, and divide
by that microphone's words. A microphone with no words counts as 0%. The evidence table counted only the first
word of each run, so this measure reads the same or higher.

- **Threshold:** 5% of a microphone's words, provisional. Observed values are 0% and 28% or more. Decision
  Criteria 2 confirms or changes it before the switch goes on.
- **Same posting path.** The live text goes through the job's existing post step, so the thread, session
  history, consent and access checks, and retry protection all behave as today. Lines are grouped per
  speaker per minute from the session's start, the shape the cleanup posts now, not one message per 13-second
  piece.
- **Time of speech, not time of storage.** A live line is stamped when it is stored, after the piece was recorded,
  sent and transcribed. History shows each person only the stretch they were present for, by the block's time.
  Blocks must therefore carry the time the words were spoken; otherwise someone who joins late could see words
  from before they joined, and a person's last words could vanish from their own history.
- **The route is decided once.** It is saved on the job before anything is posted, and a retry follows the saved
  route. Today a job can post and then fail before it is marked finished; a retry that chose the other route would
  add a second transcript under the first.
- **Knowing the live text is complete.** A live piece that fails or is dropped is never retried, and the
  server cannot tell it from silence: neither leaves a line. The saved audio still has those words. The
  build must give the server a per-microphone answer to "was any piece lost, and has the last one arrived?"
  No answer means not complete. Any lost piece means cleanup.
  Silent pieces must count as received, which they do not today.
- **The waiting line.** "Cleaning up the transcript…" shows only once the cleanup route is chosen. Before
  that the chat shows a neutral line. Today both moments are one "processing" state, so the state the chat reads
  has to tell them apart.
  **Founder decision, 2026-12-16:** the neutral line reads "Preparing the transcript…".
- **Record the route.** Each job stores which route it took and why (overlap share, lost pieces,
  language), as numbers and codes, never text.
- **Off by default.** The switch goes on only after both Decision Criteria pass.

**Founder decision, 2026-12-16 (scope):** this covers every session without rounds, so one-on-one calls, group
calls, event meetings that never had rounds, and plain transcribe rooms. Events with rounds keep today's cleanup for now,
including online ones. Live pieces are about 13 seconds long and can straddle the end of a round, so words
said at one table could land in the next table's thread.

## Invariants

- Any doubt leads to the cleanup, never to posting live text.
- A session's words reach exactly the people they reach today.
- One session posts by one route. A retry never adds the other route's text beside it.
- A sentence one person said never appears under two people because the cleanup was skipped (P1611: zero
  strays is the bar).

## Implementation Notes

**Found while building: the last words never reached the live text.** Stop, pause and mute each set the flag that blocks
ordinary pieces before the recorder hands over its last one, so up to 13 seconds were dropped every time (the saved audio
kept them, so the cleaned text had them). Posting live text needs them, so the closing piece is now sent: for a person's
own Stop, a pause, a room move and a mute in the same tab. It is not sent after sign-out, a refusal, or a mute pressed in
another tab (words said after that press could be in it). The server accepts a closing piece for 2 minutes after the end,
the same allowance saved audio has.

**How "complete" is known.** Every live piece carries its recorder start, where its audio ends (counted in samples) and
whether it is the last. `transcribe-slice` writes one row per piece it handled to `transcribe_live_pieces`, silent ones
included. The worker then checks, per microphone: no number missing, no audio missing between two pieces, every stored
line still there, the run closed, and no more saved audio than live text covers. An answer Gemini blocked or cut short
leaves no row, so it counts as lost, not as silence. A tail of 150 ms or more is now sent (it was 500 ms), because a clipped
"no" before a mute is a word.

**The live text dropped real repeats.** Each piece repeats the last second of the one before, and that repeat is removed. The
removal compared with the person's last stored line, so a second "Yes" after a silence, or a sentence starting with "No" after an
unmute, was deleted. It now compares only with the piece right before it in the same run, and
only when that shared second holds sound: two pieces that each say just "No" are two answers. This fixes the live view too, with the
switch off.

**Leaks a share cannot see.** The 5% share is over the whole session, so two and a half minutes in one room inside an hour's
call read 4.3%. Two more checks send a session to the cleanup: 20 repeated words within any 40 of one microphone, and more than
one piece that is nothing but a short phrase (3 words or more) the other microphone also has. All three numbers are provisional
until Decision Criteria 2. What still passes: one short leaked phrase in a long call, a leak heard as different words, and leaked
three-word fragments spread among the person's own words. A stricter word check would also fire on people repeating each other,
which this product asks for, so recordings decide, not a guess.

**Someone who joins late or leaves early.** History is cut at whole minutes. A live piece is up to 14 seconds with one time, so a
piece with words near the minute a reader's history starts or ends at (16 s before to 2 s after, the most its time can be wrong)
sends the session to the cleanup (`late_join`). In practice this is most group sessions where someone joins after the first minute while another person is talking. One-on-one
calls rarely hit it.

**The saved route can still change until something is posted.** A retry is checked again, and a saved live route with nothing
posted may become the cleanup (a line was deleted, the switch went off, the worker was rolled back). Once text is posted the
route never changes.

**When the closing piece is missing, or a device has not said it is done,** the job waits until 130 seconds after the end. After that a microphone that
never closed passes only if no piece was due and the saved audio holds nothing more. Audio that reached neither the live text nor
the saved audio is lost on both routes; a person whose audio stops more than a minute before their end is marked incomplete on
both.

**Always cleaned, by design (the safe direction):** someone muted for the whole session, a mute pressed in another tab, words across a
late joiner's minute,
Part 1 of a session that rolled over at 176 minutes if its last piece did not arrive, and one person on two devices at once.

**Deploy order:** migration, then `transcribe-slice` and the worker, then the app. An app that reaches an older server
sends the old shape. The switch is `transcribe_channel_posting.live_route_enabled` and ships off.

**Not fixed here:** someone who stops while muted or paused never reports that their device finished, so the job waits its
full 2 minutes (from before this spec; still inside the 4-minute criterion).

## Decision Criteria

Written before the checks run.

1. **Does live text read well enough?** Take session B, which has both versions, and at least one more
   separate call. Pick 20 one-minute stretches at random before reading either version. Score both against
   the audio. Live text passes if its word error rate is at most 2 percentage points worse than the cleaned
   text, and it has no more meaning-changing errors (a lost "not", a wrong number or name). If it fails,
   stop and bring the founder the alternative: re-transcribe each microphone alone, which keeps the wait
   but loses no overlapping speech.
2. **Is the phrase check reliable?** Compare its answer with a sound-level comparison (does one microphone
   rise whenever the other person speaks?) on at least 20 recordings, 10 or more of them leaking. Use our
   own sessions plus the public AMI meetings from P1596. It passes if no leaking recording is called
   separate, and at least 8 in 10 separate recordings are. Include recordings where someone repeats the
   other person back, and recordings with faint leaking. Found in review: also include recordings that leak for only a few
   minutes of a long call, recordings where the leak is short sentences, and recordings where it is short fragments between the
   person's own words.

Recordings of real people are scored locally. Only scores go into this spec.

### Results (2026-12-16): not passed, so the switch stays off

Every recording went through the real live-text handler, the real 13-second cut and the real route decision. Real recordings were
scored on our own machine.

**1. Words.** Live text is 3.0 points worse on our own calls and 1.2 points worse on the public meetings. The limit is 2.

| Scored against | Words | Live: errors (missing / extra) | Cleaned: errors (missing / extra) | "Not"s and numbers lost or changed, live / cleaned |
|---|---|---|---|---|
| 20 random minutes of sessions A and B, German, against local Whisper | 2,903 | 20.3% (119 / 293) | 17.3% (125 / 193) | 9 / 7 |
| 8 public meetings, English, against the human transcript | 4,862 | 14.0% (221 / 241) | 12.8% (360 / 65) | 16 / 20 |

Live text keeps more speech than the cleanup. What it has too much of is extra words: the joints between pieces hold 24% of the words and
45% of the extra ones, because the repeated second is removed only when both pieces heard it identically. That is also how today's live view reads.

**2. Leaks.** 13 of 16 leaking recordings went to the cleanup; the criterion asks for all. 10 of 12 separate ones were called separate, which
passes.

| Recordings | Result |
|---|---|
| Clip-on microphones at one table (6), one room for 90 s of 10 min (2), a faint leak of everything (2), sessions C and D | 10 built or public + 2 own: all sent to the cleanup |
| Only sentences of 5 words or fewer leak (2) | both called separate, at 3.2% and 4.2% |
| Only fragments of about a second leak (2) | one caught, one called separate at 2.5% |
| Headsets with the wearer's own speech (8), sessions A and B | all called separate, at 1.8% or less |
| Two people repeating each other back all the time (2) | cleanup, the safe side |

Sound levels could not tell a leak from two people talking at once, so the comparison looks for the same waveform at a steady delay on both
microphones. It finds it in C and D and not in A and B. Session A had no cleaned text (P1867), so its minutes were cleaned by the same code locally.
TS3003a has no clip-on recordings and was replaced by ES2002a before any result.

**What follows is P1868:** the joints, other alphabets, a 2% limit tried on new recordings, then the switch.

## Alternatives Considered

- **Skip whenever it is a call.** Rejected: session C was a call and its microphones overlapped.
- **Compare the sound instead of the words.** More direct, and it catches faint leaking, but the audio has
  to be downloaded and processed after every session. Kept as the reference in Criterion 2, and the
  fallback if the phrase check fails it.
- **Show live text first, replace it when the cleanup finishes.** Rejected: people would read, quote or
  Clarify lines that then change, and the cleanup would still be paid for.

## Cost Budget

This removes work; it adds no polling, no timer and no new paid call. Prices: Gemini row of
[metered-services.md](../../../docs/technical/metered-services.md), read 2026-10-27, `gemini-4-argon` at $4.00
input and $20.00 output per 1M tokens from 2026-12-01. Assumes 25 audio tokens a second (the registry's
figure for the transcribe model, unverified for this one) and 1.33 tokens a word.

| Measure | Per user | Per hour (one person-hour) | Per test run |
|---|---|---|---|
| Requests | Cleanup skipped: 1 call per minute per microphone x 60 min = up to 60 fewer Gemini calls. Added per job: 1 database read of the session's lines, 1 of the completeness record, 1 write of the route. Added while recording: at most 1 small write per live piece, 3,600 s / 13 s = 277, or 0 if it joins the presence write each piece already makes | same | 0 paid calls; the model is mocked |
| Egress (bytes) | Added: 9,000 words x about 6 bytes = 54 KB per two-person hour read by the worker. Removed: 115 MB of audio per person-hour (P1596) | 27 KB added, 115 MB removed | under 1 MB |
| Log lines | 1 route line per job | 1 | 1 per job tested |
| Gemini spend | Input 3,600 s x 25 x $4.00 / 1M = $0.36. Output 4,500 words x 1.33 x $20.00 / 1M = $0.12. Saved: up to $0.48 | $0.48 saved, upper bound (silent minutes are not sent today) | $0 |

1. **Fits the plan limit today?** Yes, it reduces net traffic.
2. **Fits at 10x?** Yes, for the same reason.
3. **Upgrade needed?** No.

Added by the build, also with the switch off:

| Extra | Count | Cost |
|---|---|---|
| The closing piece of each run (stop, pause, mute) | At most 1 Gemini live call per stop, pause or mute, for audio that used to be dropped: 13 s at $0.005 a minute = $0.0011. 60 mutes an hour = $0.07 | paid, small |
| End marker, when the tail is under 150 ms | 1 edge request, no Gemini | free tier |
| Ledger row and the read of the piece before | 1 small write and at most 2 small reads per piece (277 pieces an hour); the read replaces the one the old rule made | negligible |
| A new app against an old server | 1 refused request per page load, 2 if a pause and a resume overlap, each with 1 log line; then the old shape. 0 when deployed in order | none |
| Test run | 3 test users created and removed, about 120 database calls on our own TEST server, 0 paid calls | $0 |

Decision Criteria 2 is a one-off check on recordings. It compares sound levels locally and needs live text
for the AMI recordings: 20 recordings x 10 min x 4 microphones x $0.005 a minute = $4.00 at most.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Faint leaking is heard as different words, so the phrase check misses it | MITIGATE | Criterion 2 includes faint leaking; any miss fails it |
| Someone repeats the other person back and it looks like leaking | ACCEPT | The cost is today's cleanup and wait, not wrong text |
| Live pieces were lost, so the posted transcript has holes | MITIGATE | Completeness condition; unknown counts as incomplete |
| Devices often fail to report that they finished, so most calls still go to cleanup | MITIGATE | In session A one of two devices never reported its last upload. Measure from the recorded route; the completeness signal must not depend only on a final report from the device |
| Live text is cut every 13 seconds and may read worse at the joins | MITIGATE | Criterion 1 |
| The older per-person pass still re-transcribes every session | DEFER | P1604 retires it after the friends test |

**Non-Goals**
- Do NOT change how the cleanup works when it runs.
- Do NOT change the live transcription model, its audio, or what audio is saved. Recording which live pieces
  arrived is the one addition.
- Do NOT retire the older per-person pass.
- Do NOT re-process past sessions.

## Acceptance Criteria

This ships switched off (founder, 2026-12-16). The four criteria that need the switch on are in
[P1868](../../p1868_turn_on_live_text_as_the_final_transcript.md), unchecked.

- [x] With the switch off a finished session is cleaned and posted as today, and the line before it is chosen reads "Preparing the
      transcript…"
- [x] The last words before a stop, a pause or a mute reach the live text, and nothing said while muted does

## Done-When

- [x] Decision Criteria 1 and 2 scored and written into this spec, before the switch goes on (not passed: the switch stays off, P1868)
- [x] Test: overlapping microphones, a lost live piece, a missing completeness answer, Thai text, no words, an
      event whose rounds were reset, and an error in the check each lead to the cleanup
- [x] Test: deliberate repeat-back below the threshold still posts live text
- [x] Test: a retry after a partly finished job posts nothing twice and never mixes routes, including a job that posted
      and then failed before it was marked finished
- [x] Test: with the switch off, behaviour is identical to today
- [x] Every finished job shows its route and reason in the database
- [x] Both founder decisions recorded in this spec
- [x] Browser: "Preparing the transcript…" seen in the chat, in session history and in the transcript view at 1280, 768, 390, 375
      and 320 px, with real data on TEST and no console errors
- [x] `P1688_LIVE=1` call test S1 (muted in a call, nothing of that person is sent) passed with the new `transcribe-slice` on TEST,
      2026-12-16: 1 passed, functions trusted at start and end

## Related

P1596 (the cleanup, the founder ruling narrowed here) · P1604 (one session, one thread; the waiting line) ·
P1611 (zero strays) · P1742 (cost of live transcription, a separate question) · P1802 (each recorder numbers
its pieces from 0, so a lost-piece check must work per recorder)
