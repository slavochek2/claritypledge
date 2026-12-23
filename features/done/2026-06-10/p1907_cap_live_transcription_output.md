---
status: all-done
type: bug
rank: 375
workstream: calls
severity: high
date_reported: '2026-12-23'
date_resolved: 2026-12-23
root_cause: "No output limit on any of the three senders, and the text of an unfinished answer was used"
resolution: "A limit of 100 + 30 tokens per second of audio; an answer that hits it is dropped"
created_date: '2026-12-23'
tags: [calls, transcription, cost, metered-services]
disclosure: public
pipeline_ran: [create-bug, reproduce, fix, ship]
drafted_by: opus
exec_model: opus
exec_effort: medium
driver: anomaly
reproduce_artifact:
  test_file: supabase/functions/_shared/gemini-transcribe.test.ts
  root_cause: "All three senders of gemini-3.5-transcribe send no maxOutputTokens, so an answer that repeats itself runs to the model's own limit of 32,768 tokens"
  confidence: high
  surfaces_in_scope: [transcribe-slice, transcribe-clip, chat-voice, transcribe-room-batch]
  surfaces_deferred: []
  reproduced_at: 2026-12-23
  fix_shape: decided
completed_at: 2026-12-23
---

# P1907: One 14-second piece of speech can cost $0.39 and post pages of repeated text

## Summary

On rare audio the transcription model repeats one phrase until its own output limit: 32,768 tokens, $0.39 at $12 per million, for a 14 s piece that normally costs under a cent. Nothing in our requests stops it, and in live transcription the repeated text is posted as if someone had said it. Found while measuring P1742 (INBOX-617).

## Root Cause

Confirmed on the live model: 2 of about 3,000 pieces, the same result on every try. With `maxOutputTokens: 400` the same pieces stop at 400 tokens ($0.005). `transcribe-slice/index.ts` and `_shared/gemini-transcribe.ts` (voice notes and clips) send no limit. `readTranscriptAnswer` marks such an answer unfinished but still returns its text; `transcribeWav` does not look at why the answer ended.

## Reproduction Steps

1. Take a piece the model repeats on (public AMI meeting EN2002d, headset 0, 642.5 s to 656.5 s).
2. Send it as `transcribe-slice` does.
3. The answer is one phrase repeated, 32,768 output tokens, finish reason `MAX_TOKENS`.

`scripts/p1742-silence-gate-bench.py runaway` does this with and without a limit.

## Expected and Actual

- **Expected:** the answer is stopped early, its text is not shown, and the piece counts as not transcribed, so the clean-up from the recording covers it.
- **Actual:** the full cost is paid and the repeated phrase is posted.

## Fix Approach

- Every request carries `maxOutputTokens` = 100 + 30 for each second of audio. Real speech needed at most 87 tokens in 14 s (1,754 pieces of English meetings, most under 60); the limit there is 520, so about six times that. Fast synthetic speech in Hindi, Thai, Tamil, Telugu, Kannada and Russian used 5.7 to 8.4 tokens a second on the live model (2026-12-23), against more than 30 allowed.
- An answer that still hits the limit is not text. Live: empty and not complete, so it is recorded as lost and not as silence. Voice notes and clips: a failed attempt, which already has a retry limit and an error message.
- The after-call worker sends up to 5 minutes at a time, and the same audio gives the same repetition again. It halves such a piece until it is 20 s or shorter, drops only that stretch, keeps the rest, and marks the person's transcript incomplete.
- Other unfinished answers (a safety stop) keep today's behaviour: the text there is stays visible.

This changes one line of P1861's test, which kept the text of a `MAX_TOKENS` answer. That line was written when no limit of ours could cause it.

## Surface Audit

`grep -rl "gemini-3.5-transcribe" supabase services scripts src` finds three production senders: `transcribe-slice/index.ts`, `_shared/gemini-transcribe.ts` (serves `transcribe-clip` and `chat-voice`) and `services/transcribe-room-batch`, which the first version of this audit missed because it searched `supabase/functions` only. The rest are benchmark scripts. The worker's other model call, the clean-up, already refuses an unfinished answer.

## Cost Budget

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests, normal speech | unchanged | unchanged | 0 paid calls (faked) |
| Requests, a repeating voice note | 3 instead of 1 (the existing attempt limit), each uploading the note again | n/a | 0 |
| Requests, a repeating 5-minute worker piece | 9 instead of 1, for one repetition; at most 31 if every part repeats | n/a | 0 |
| Worst output, 5-minute worker piece | one repetition: 9,100 + 4,600 + 2,350 + 1,225 + 663 = 17,938 tokens = $0.22, plus about 1,700 tokens = $0.02 of normal speech in the good halves, was $0.39; every part repeating: 48,108 tokens = $0.58. Audio sent again while halving: 562 s x 25 tokens x $2 / 1M = $0.03, or 1,200 s = $0.06; at 32 kB a second and a third more for base64 that is 24 to 51 MB more upload | n/a | 0 |
| Worst output, live piece (14 s) | 520 x $12 / 1M = $0.006, was $0.393 | 277 pieces x $0.006 = $1.73 if every piece hit it, was $109 | 0 |
| Worst output, 2-minute voice note | 3,700 x $12 / 1M = $0.044 per attempt, at most 3 attempts = $0.13; was $1.18 | n/a | 0 |
| Worst output, 3-minute clip | 5,500 x $12 / 1M = $0.066, was $0.393 | n/a | 0 |

A dropped live piece also sends its session to the clean-up from the recording, which most sessions get anyway. One error line for each dropped answer. Measured at 2 in about 3,000 pieces, so this fits today and at 10x.

## Acceptance Criteria

- [x] Both senders send an output limit that grows with the length of the audio (`gemini-transcribe.test.ts`, `handler.test.ts`, P1907 tests)
- [x] A live answer that hits the limit posts nothing and leaves no "silent" record (`handler.test.ts`)
- [x] A voice note or clip that hits the limit counts as a failed attempt, never as text (`gemini-transcribe.test.ts`)
- [x] The after-call worker sends the limit, never saves a repetition, and keeps the speech around it (`test_p1907_output_limit.py`; live: the 14 s loop is dropped, the 5 minutes around it come back whole)
- [x] The piece that ran to 32,768 tokens stops at the new limit on the live model: 520 tokens and refused through the fixed function; a normal 14 s piece returned its text in 20 tokens (2026-12-23)
