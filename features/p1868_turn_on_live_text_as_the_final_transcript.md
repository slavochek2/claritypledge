---
status: in-progress
type: story
rank: 423
workstream: calls
created_date: '2026-12-16'
tags: [calls, transcription, chat]
disclosure: public
delivery_stage: dev
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: opus
exec_effort: high
spec_review_hash: 7ecac5f349d83bb9e47f73f204d1a133b12639ca4aca1e1634f631be9b0658f1
spec_review_vendors: [gemini, openrouter]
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
   Measured again 2026-12-17: the main cause is the 3-word limit, not the exact match (Results below).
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

## Decision Criteria

**Decision rule (founder, 2026-12-17).** Turn the switch on only if live text comes within about 1 point of the cleanup's error rate,
with almost no doubled words. Otherwise delete the shortcut. If neither has happened by **2027-01-17**, delete it.

### Results (2026-12-17): root causes, before any fix

Measured on the 8 public meetings of P1861 (16 headset tracks, 4,862 reference words, English, human transcript). Our own German calls
were not measured again: their audio was deleted after P1861 by design. The live model gave the same answer every time a piece was sent
(305 of 305 identical), and replaying the handler reproduced P1861's live text piece for piece (304 of 304), so every number below starts
from the same text P1861 scored. Labels: **proven** = measured with a control; **partly known** = measured, with a stated gap; **guess**.

**1. How much of the gap is the doubled words? Nearly all of it, and more (proven on English; own calls a guess).**

| Live text | Error rate | Extra words |
|---|---|---|
| As shipped | 14.0% | 241 |
| Every doubled word at a joint removed | 10.7% | 78 |
| Cleanup (P1861) | 12.8% | 65 |

163 doubled words (169 with a wider search) sit at 49 of 195 joints, about 51 per 20 minutes of one microphone. Removing them puts live
text 2.1 points *better* than the cleanup (95% range 0.2 to 4.1). Controls: planted doubles cut from the human transcript, 373 planted and
363 found; fake joints inside pieces, where nothing is shared, 5 found over 239 joints. Own calls: if their ~80 doubled words per 20
minutes went too, live text would be about 17.5% against the cleanup's 17.3% (guess: a sum on P1861's totals, not a measurement).

**2. Why the doubles happen (proven on English; the alphabet causes proven on text only).** Each double was assigned to the first single
change that removes it.

| Cause | Doubled words | Joints | Public example (end of one piece / start of the next) |
|---|---|---|---|
| The shared second held more than 3 words, and the rule strips at most 3 | 115 | 29 | "...do not know how to work" / "i do not know how to..." |
| The first word of the new piece was cut off or heard differently | 17 | 8 | "...another 1 to get the actual" / "want to get the actual..." |
| A word inside the repeat was heard differently | 15 | 4 | "...wrap up pretty quick" / "wrap up pretty quickly in the..." |
| The last word of the old piece was cut off or dropped | 14 | 6 | "...you might put in later or" / "might put in there..." |
| Other | 2 | 2 | "...and what is" / "cost is ok and what is..." |
| Punctuation or case; the shared second judged silent | 0 | 0 | |

- The repeat is the real shared second, not more: in 151 of 163 doubled words it is no longer than the words heard in that second (4 to
  8). The rule's "3 words per second" came from P1236's counting test and is too low for conversation.
- `normaliseForMatch` keeps only a to z. On text with the real rule: Russian is never stripped ("это правда хорошо" / "правда хорошо да":
  0 words; with any alphabet, 2). German still matches, because both pieces split "für" the same way, but each umlaut word uses up more
  of the 3-place limit. It cannot occur in this English set; its share on German speech is not measured.

**3. Do short pieces cost accuracy by themselves? Yes, about 1 point (proven).** The same audio was cut at pauses (no word cut, nothing
shared, so no joints to repair) and sent to the live model.

| Pieces | Live model | Cleanup model |
|---|---|---|
| 13 s | 11.0% | 18.4% |
| 60 s | 9.9% | 9.8% |
| whole 4 min | 9.4% | |

13 s against 60 s: +1.1 points (95% range 0.7 to 1.8). Controls: the shipped cut against the pause cut, +3.0 (2.0 to 4.0); a known 1%
and 0.5% of words deleted at random read +0.86 (0.69 to 1.02) and +0.51 (0.31 to 0.74). At 60 s the two models do not differ (0.0,
range -1.5 to 1.4), so the model is not part of the gap. The cleanup model invents words in silence at 13 s: 281 words on 46 pieces with
nobody speaking, where the live model wrote none.

**Fix options, replayed on the live model's raw answers (expected effect, partly known: chosen on these same recordings).**

| Option | Error rate | Doubles left | Real words wrongly removed |
|---|---|---|---|
| Today's rule | 14.0% | 163 | 0 |
| Alphabet fix only | 14.0% | 163 | 0 (English cannot show it) |
| Limit 6 or 8 words, any alphabet | 11.5% | 48 | 0 found |
| Limit 8, any alphabet, may skip up to 2 cut-off edge words when 2 or more words match after the skip | 10.7% | 10 | 0 found |
| The same, but a 1-word match after a skip is enough | 10.8% | 6 | 2 cases, up to 6 words |

"Real words wrongly removed" means a stripped word the person did not say in the shared second, by the human timings, with every flagged
word read by hand. Not yet known: German and Russian speech, and recordings not used to choose the option.

**Founder, 2026-12-17 ("ok" to the recommendation):** build the fourth option (limit 8, any alphabet, skip up to 2 cut-off edge words only
when 2 or more words match after). The audio of the next own German call may be kept locally to score it, then deleted; only numbers go
into this spec. Check it there and on public meetings not used above before the switch decision.

**The rule as built (spec review, 2026-12-17).** Matching keeps letters, marks and digits of every script (`\p{L}\p{M}\p{N}`,
apostrophes dropped so "don't" = "dont", spellings joined to one Unicode form). The matched repeat may be up to **6** words, not 8.
Up to 2 words may be skipped at **each** edge (the start of the new piece, the end of the old one; so up to 4 in one match, and up to 8
words removed with the 6 matched) only when 2 or more words match after the skip, and an exact match without a skip always wins over
one with a skip; among skips, the fewest skipped words win, then the longest match. Skipped words at the start of the new piece are removed; the old
piece is already stored and is never changed. Why 6 and exact-first, re-measured on the same 8 meetings: both score the same as the
founder's option (10.7%, 10 doubles left), and both keep more of the P1236 recording, which is mostly repeated counting and "test test":

| Rule | Error rate | Doubles left | P1236 recording, words kept (today 129, audio ~132) |
|---|---|---|---|
| Option 4 as replayed (limit 8, largest strip wins) | 10.7% | 10 | 111 |
| Limit 8, exact match first | 10.7% | 10 | 116 |
| **Limit 6, exact match first (built)** | 10.7% | 10 | 118 |

Known cost: on speech that repeats itself ("test test test", "1 2 3 4 5 1 2 3"), the skip still removes about 11 more words per
3 minutes than today. On the public meetings every word a reviewer's check flagged (8) was read by hand and was a misheard repeat
("VCR" / "PCR", "we're" / "you're"), so none was real speech. Skip only at the start: 33 doubles left; only at the end: 25.
Known costs found in code review, accepted: a skip deletes up to 2 words on the strength of 2 matching words after them ("I think the
store" after "...to the store" loses "I think"); with apostrophes joined, "its" / "it's" is a 1-word exact match; scripts written
without spaces (Chinese, Thai) get no repeat removal. None of these was seen in the 32 public microphones measured.

### Results (2026-12-17): held-out public meetings, the built rule

Eight AMI meetings fixed before any result and not used above (ES2003a, ES2009a, ES2014a, IS1001a, IS1004a, IS1006a, TS3005a,
TS3008a), built like P1861's S01-S08: two headsets, 4 minutes, 16 microphones, 4,341 human-transcript words. Each 13 s piece went
through the real handler on this branch with the real live model; the cleanup is the P1861 rig's (cleanup model, 60 s, loudest-mic
masks). The old rule was replayed on the same model answers. A Python copy of the new rule matched the handler at all 189 joints.

| | Error rate | Doubled words | "not" / numbers / names lost or changed |
|---|---|---|---|
| Live, new rule | 11.6% | 23 (7.2 per 20 min of one microphone) | 2 of 39 / 5 of 67 / 107 of 533 |
| Live, old rule | 14.9% | 154 (48 per 20 min) | |
| Cleanup | 13.3% | | 5 / 8 / 133 |

Live text with the new rule is 1.7 points better than the cleanup (95% range 0.4 to 3.2 better) and 3.25 better than the old rule
(11.61% against 14.86%; 2.2 to 4.5). Raw words the new rule removes beyond the old one: 154 (the same number as the old rule's doubles
by coincidence: the double counter works on normalised words near a joint and drops fillers, so the two counts differ in kind). The 6
of those a timing check flagged were read by hand and all were repeats the model misheard identically in both pieces (both pieces say
"used", the person said "useful"), so no real speech was removed (proven on English; German and Russian
not measured on speech). 22 of the 23 doubles left are joints with one matching word, which the 2-word minimum refuses by design
("And uh" / "And what"); 1 is a shared second judged silent.

**Decision rule on the public half:** error rate passes; "not"s, numbers and names pass. Doubled words: 7.2 per 20 minutes of one
microphone (the old rule 48; the investigation set 3.1). Whether that is "almost no" is the founder's call; it is above the agent's
proposed 5 in Done-When below, a number the founder has not agreed. Our own German call is not measured yet, and the rule needs both,
so it is not decided. Two choices in the built rule also wait for the founder's ok: limit 6 instead of the approved 8, and up to 2
skipped words at each edge rather than 2 in all (both measured above).

## Done-When

- [ ] The decision rule above passes: on our own calls and on public meetings not used to choose the fix, live text is within about
      1 point of the cleanup, with almost no doubled words, and loses or changes no more "not"s, numbers and names. Otherwise the shortcut
      is deleted, and by 2027-01-17 at the latest
      (proposed reading, agent's, not yet the founder's: live text error rate at most 1.0 point above the cleanup's, pooled per set;
      at most 5 doubled words per 20 minutes of one microphone, a number chosen by the agent and not derived from anything; the count
      of reference "not"s, numbers and names missing or changed no higher than the cleanup's)
- [ ] P1861 Decision Criterion 2 passes on recordings that were not used to choose the limit
- [x] Test: German and Russian repeats at a joint are removed; a real second "Ja" after a silence stays
      (dedup.test.ts "German and Russian repeats at a joint are removed"; handler.test.ts "a real second \"Ja\" after a silence stays")
- [ ] The switch is on in production, after the founder says so

## Related

P1861 (built this, switched off) · P1867 (the cleanup runs out of memory on hour-long calls) · P1236 (the repeat rule)
