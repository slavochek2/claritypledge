---
status: week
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
delivery_stage: create-bug
pipeline_ran: [create-bug]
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
   the whole posting, the host's words included.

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

1. In `_post_clean_round_item`, for a meeting that is not closed, a speaker who has left counts for lines spoken before
   `left_at`. This includes a person the host removed: what the meeting heard before that stays in its record, as their
   messages do. Channels, events and one-to-one chats keep today's rule.
2. In `_held_only_in_meeting`, let through a transcript line written by the server (no signed-in caller), the exemption
   `_restrict_guard` already makes. A line written by a guest's own session is refused as before.
3. **Repair the one affected meeting** by posting the stored lines into its existing thread, through the fixed function. The
   exact statement is shown to the founder before it runs on production.

## Acceptance Criteria

- [ ] After a guest leaves, or the call ends, the session's thread shows the guest's words and the host's, in spoken order.
- [ ] The same for a registered member who left, and for a person the host removed, up to when they left.
- [ ] The guest who left still cannot read the chat or write in it.
- [ ] A guest in no meeting is still refused when they write a message themselves.
- [ ] Words of an account that never was in the chat, or without consent, are still not posted.
- [ ] Integration test on TEST fails before the migration and passes after: `e2e/integration/p1961-guest-words-posted.spec.ts`.
- [ ] The affected meeting shows the guest's 50 minutes in its thread, in order. [production write, after the founder's yes]

## Related

P1809 (guests), P1604 (a session's words go to its chat), P1861 (live text route, same posting function), P1962 (the chat after
such a call: archive and who was there).
