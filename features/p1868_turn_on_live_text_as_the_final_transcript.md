---
status: week
type: story
rank: 423
workstream: calls
created_date: '2026-12-16'
tags: [calls, transcription, chat]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
---

# P1868: Switch on the live text as the final transcript, once its doubled words are gone

## Problem

**Situation:** P1861 built a way to post a finished call's live text at once when the microphones are separate. It shipped switched off.
**Complication:** The recordings test on 2026-12-16 did not pass. The live text doubles words where two 13-second pieces meet, and
very short leaks can slip under the 5% limit. Scores and method are in P1861, "Results".
**Question:** What has to change so the switch can go on?

> Founder, verbatim (2026-12-16, on P1861): "what's the point of cleaning it up if it is online? You know, there is a bit of cleaning up
> is only needed when it was messy. But when it's an online meeting, we don't need to clean it up."

## Appetite

Blast radius: one flow, plus the live text everyone sees. Reversibility: high, one switch. Decision density: low.

## Solution

1. **Doubled words at the joints.** Each piece repeats the last second of the one before. The repeat is removed only when both pieces
   heard exactly the same words, so a word cut at the edge stays twice. Measured: the joints hold 24% of the words and 45% of the extra ones.
2. **Other alphabets.** `normaliseForMatch` in `supabase/functions/transcribe-slice/dedup.ts` keeps only a to z, so "für" becomes two words, and a
   word in Cyrillic becomes none: for Russian no repeat is ever removed. It should keep letters of every script.
3. **The overlap limit.** Try 2% instead of 5%: in the test every leak read 2.3% or more and every real separate session 1.8% or less. That number was
   chosen on the same recordings, so it counts only if it holds on new ones.
4. **Then switch on:** `transcribe_channel_posting.live_route_enabled`.

## Risks / Non-Goals

- Removing too much is worse than too little: a doubled word is visible, a deleted one is not. P1236 rejected two looser text rules for
  that reason (`dedup.ts`, header). Word times from the transcriber, or comparing the sound of the shared second, do not guess from text.
- The word-error comparison depends on the reference: local Whisper leaves out stutters, human transcripts keep them. Use both.

## Acceptance Criteria

Moved from P1861, where they could not be checked with the switch off.

- [ ] After an online call with separate microphones, the transcript thread is in the chat within 90 seconds
      of the last person stopping when every device reported that it finished, and within 4 minutes when one did
      not but the live text is known to be complete; "Cleaning up the transcript…" never appears
- [ ] Each person's words in that thread are under their own name, at most one block per speaker per
      minute, blocks in minute order
- [ ] After a session where the microphones overlap, the chat shows "Cleaning up the transcript…" and then the
      cleaned thread, as today
- [ ] Session history shows the same text as the chat thread to someone who was there throughout, including
      their last words; someone who joined late sees no words from before the minute they joined

## Done-When

- [ ] P1861 Decision Criterion 1 passes: on 20 one-minute stretches of our own calls and on the public meetings, live text is at most
      2 points worse than the cleanup, and loses or changes no more "not"s, numbers and names
- [ ] P1861 Decision Criterion 2 passes on recordings that were not used to choose the limit
- [ ] Test: German and Russian repeats at a joint are removed; a real second "Ja" after a silence stays
- [ ] The switch is on in production, after the founder says so

## Related

P1861 (built this, switched off) · P1867 (the cleanup runs out of memory on hour-long calls) · P1236 (the repeat rule)
