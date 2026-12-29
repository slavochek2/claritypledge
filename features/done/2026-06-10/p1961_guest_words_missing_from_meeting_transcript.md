---
status: all-done
type: bug
rank: 487
severity: high
workstream: clarity-chat
date_reported: '2026-12-29'
created_date: '2026-12-29'
tags: [transcription, meetings, guests, chat]
disclosure: public
drafted_by: opus
exec_model: opus
exec_effort: high
pipeline_ran: [create-bug, reproduce, fix]
reproduce_artifact:
  test_file: e2e/integration/p1961-guest-words-posted.spec.ts
  root_cause: "words are posted by whether the speaker is in the meeting now, not when they spoke; a guest's seat ends with the call"
  confidence: high
  surfaces_in_scope: [meeting-session-transcript]
  surfaces_deferred: []
  reproduced_at: 2026-12-29
completed_at: 2026-12-29
---

# P1961: A guest's words never reach the meeting's transcript

## Summary

After a call with a guest, the transcript in the meeting chat holds only the host's words. The guest was recorded and
transcribed in full, and the text is stored, but the step that posts it skips the guest.

> Founder, verbatim: "trnascription ofr some reason doenst have kay in it? then half the trsnacipt missing!?"
> (the guest's first name, given at the door)

## Root Cause

The words are posted after the call, about two minutes later at the earliest. A guest stops being a member when they press Leave
or when the call ends (P1809 D10, trigger `p1809_held_call_ended`). Two checks then refuse the words, and both ask "is this
person in the meeting **now**" where the question is "were they in it **when they spoke**":

1. `_post_clean_round_item` asks `_chat_access_since(chat, speaker)`. For someone who has left it answers NULL, and the
   function returns without posting and without an error. This is the loss seen in production.
2. The trigger `zz_p1809_held_only_in_meeting` on `chat_messages` refuses a message by a guest who is in no meeting. It never
   fired here, because check 1 returned first. **Fixing check 1 alone would make it fire**, and its exception would roll back
   the whole posting, the host's words included. Run on TEST in rolled-back transactions, one guest line and one host line: today 1 line kept;
   check 1 alone fixed, an error and 0 lines kept; both fixed, 2 lines kept.

A registered member who leaves the chat between speaking and the posting meets check 1 as well.

**Evidence (production, read-only, 2026-12-29).** One meeting, one host and one guest, transcribed 12:05:57 to 12:56:44 UTC.
The guest's seat ended at 12:56:43 and the posting ran at 13:03:36. Stored in `transcribe_clean_texts`: 50 minutes of guest
text (27,932 characters) and 32 of host text (9,228). Recorded in `transcribe_round_clean_posts`: 0 and 32. The job reads
`completed`, no error, nobody marked incomplete. It is the only chat job in production with unposted lines so far.

## Invariants

- Whether words are posted depends on the speaker's place in the chat **when they were spoken**, never when the job runs.
- Posting someone's words gives them no access. A guest who left still reads nothing.
- A guest who is in no meeting still cannot write a message, spend on the Mirror, or send a voice note themselves.
- One speaker's refused line never costs another speaker theirs.
- No consent, a deleted account, or a closed meeting: still nothing is posted.

## Reproduction Steps

1. As a registered host, open a meeting and copy its link. In a signed-out browser, open the link and join as a guest.
2. Let the guest in and start transcription. Both speak for a minute or more.
3. The guest presses Leave, or the call ends.
4. Wait until the session's thread appears in the meeting chat and open it.
5. Observe: only the host's lines.

**Reproduction rate:** 100% by the code, for every guest. Seen once in production.

## Expected Behavior

The thread holds everyone's words in the order they were spoken, each under the speaker's name.

## Actual Behavior

Only the host's words. Nothing says anything is missing.

## Affected Files

- `_post_clean_round_item`, newest body in `supabase/migrations/20261226162135_p1908_breakout_actions.sql` (line 1849)
- `_held_only_in_meeting`, `supabase/migrations/20261214163515_p1809_guests_held_accounts.sql` (line 741)

## Severity

**High**: the main record of a meeting with a guest is missing one side, with no sign that it is.

## Fix Approach

1. In `_post_clean_round_item`, for a meeting that is not closed and still has someone in it, the lines of a speaker who has left
   count when the whole minute was before `left_at`, or when their recording stopped as they left (within 10 seconds). A line holds
   up to a minute of speech, so someone still recording after leaving gets no line that runs past it. This includes a person the
   host removed: what the meeting heard before that stays in its record, as their messages do. Channels, events and one-to-one
   chats keep today's rule.
2. In `_held_only_in_meeting`, let through a transcript line written by the server (no signed-in caller), the exemption
   `_restrict_guard` already makes. A line written by a guest's own session is refused as before.
3. **Whoever leaves or is removed stops recording into the meeting at once** (`_held_left_stops_recording`; it was guests only).
   Otherwise what a registered person said outside, while still recording, would be posted after they came back.
4. **Repair the one affected meeting** by posting the stored lines into its existing thread, through the fixed function. The
   exact statement is shown to the founder before it runs on production.

## Acceptance Criteria

- [x] After a guest leaves, or the call ends, the session's thread shows the guest's words and the host's, in spoken order. — tests 1 and 2; before the migration the first posted 2 of 4 lines, after it 4 of 4 (TEST, 2026-12-29)
- [x] The same for a registered member who left, and for a person the host removed, up to when they left. — tests 3, 6, 7 and 8: lines before leaving are posted, lines after are not; a minute that runs past leaving is not, unless the recording stopped with them; someone who came back has every line. Test 6: leaving ends anyone's recording. Tests 6, 7 and 9 failed on earlier versions of this fix
- [x] The guest who left still cannot read the chat or write in it. — test 1: the guest reads nothing and a message is refused
- [x] A guest in no meeting is still refused when they write a message themselves. — test 5: by their own session and by the server for an ordinary message
- [x] Words of an account that never was in the chat, or without consent, are still not posted. — test 4; the host's line in the same posting is kept
- [x] Integration test on TEST fails before the migration and passes after: `e2e/integration/p1961-guest-words-posted.spec.ts`. — failed on the old functions, then 9 of 9; the suites of P1809, P1861, P1596, P1604 and P1592 also pass (144, 4 skipped), and `test-p1908-breakouts.sh` (178 checks)
- [x] The affected meeting's missing lines can be added to its thread in spoken order: `scripts/archive/migrations/20261229-p1961-post-missing-guest-lines.sql`,
  rehearsed on TEST in a rolled-back transaction on the same shape (host, guest, host, guest in order; a second run changes nothing; it
  refuses while the fix is not live). [post-deploy] After the founder's yes and the migration on production: run it, and see 82 lines by 2 speakers in the thread.

## Related

P1809 (guests), P1604 (a session's words go to its chat), P1861 (live text route, same posting function), P1964 (the chat after
such a call: archive and who was there).
