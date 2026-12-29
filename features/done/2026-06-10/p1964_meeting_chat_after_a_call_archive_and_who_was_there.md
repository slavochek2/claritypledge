---
status: all-done
type: change-request
drafted_by: opus
exec_model: opus
exec_effort: medium
rank: 488
changes: p1929
tags:
  - redesign
  - p1929
  - p1809
  - meetings
workstream: clarity-chat
created_date: '2026-12-29'
disclosure: public
pipeline_ran: [change-request, dev]
completed_at: 2026-12-29
---

# P1964: After a call, the meeting's chat is in the Inbox and shows who was there

## Problem Statement

The founder had a call with a guest. The call was in a meeting made a week earlier with "Get a link for later", which had been
sitting in the list as an empty chat and was archived in a clean-up. After the call the chat was still in Archived, and its
Members list no longer named the guest.

> Founder, verbatim: "weirdly after talking to [the guest] the group chat got autoamtically archived - why? i was expecting
> trnascritp .. so i guess it hsoudl stay in inbox? also why members of chat dotn show guest.. [they were] there.. shoulditn he
> still be a member of that chat? or a left member or just guest who cant access it more.. not sure.."

Approved by the founder 2026-12-29: a call I start or join brings the chat back to my Inbox; people who left are listed apart.

## Current State

- **Archive (P1929):** only Archive and Unarchive change a chat's archived mark. Nothing about a call does.
- **Members (P1800, P1952):** the list and its count hold current members only. A guest's seat ends when they leave or the call
  ends (P1809 D10), so after the call a guest is gone from the list.

## What Was Wrong

- **Archive.** P1929 weighed incoming messages, which other people send. Joining a call is something I do myself, in that chat,
  and its transcript lands there minutes later. Hiding the chat I just used is not what archiving it meant. This is P1929's
  own falsifier: "people ask why an archived chat … did not come back".
- **Members.** "Has no access" and "was never here" look the same.

## Redesign

1. **A call I start or join, in a chat I archived, moves that chat back to my Inbox**, once, when I am connected. Any kind of chat.
   Archiving it again during or after the call sticks: a reconnect or a move between breakout rooms does not undo it.
   Pressing Rejoin after losing the call is joining, so the chat comes back; an automatic reconnect is not.
2. **Unchanged:** a new message never does this. Neither does someone else's call I do not join, a ring I do not answer, or a
   transcript arriving. Another person's archive is never touched.
3. **The Members list of a group or meeting has a second part, "Left"**, under the current members: everyone who was in and is
   not now, most recent first, whether they left, their call ended, or the host removed them (the list does not say which). A
   guest is marked "guest". A guest's name is plain text, not a link: a guest has no profile page to show.
4. **The count does not change.** "2 members" counts current members only. With nobody in Left, the part is not shown.
5. Being in Left gives no access, no button and no message. A person who comes back moves up to the members.

[FOUNDER DECISION: copy. Placeholders, from the founder's own words.] "Left" · "guest" (already in use, P1809)

## Predecessor Sections Superseded

| Predecessor | What it said | Now |
|---|---|---|
| P1929, Solution (line 63) | "Only Archive and Unarchive change a chat's archived mark (`set_chat_state`), a new message never does" | A call I join does too. The second half stands |
| P1952, Solution 2 | The number "counts what the Members list counts" | It counts the current members in it |
| P1809 D10 | A guest out of the meeting is out of the member list | Still out of the meeting, now listed under Left |

## Invariants

- A new message never takes a chat out of the archive (P1929).
- `circle_members` and `circle_guests` keep answering with current members only: Add people and the counts read them.
- Only current members can read who left. A guest in the call, who has no members list, gains nothing.
- The line on the Archived page, "These chats stay archived when new messages arrive.", stays true and stays as it is.

## Surfaces in Scope

- The successful join in `src/lib/calls/use-call.ts` (`move('in-call')` inside `join`, which breakout moves do not pass through)
  and whatever owns both the call and the chat list; `src/app/pages/chat/chat-provider.tsx` (`setArchived`).
- `src/app/pages/chat/group/MembersDialog.tsx`, `src/app/data/meeting-people-service.ts`, one new read-only database function.
- **Out:** the in-call people panel, channels, events, one-to-one chats' lists, the Archived page, alerts.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| The mark is written from a list not loaded yet, when the call starts from a meeting link | MITIGATE | Do not depend on the list being loaded. Test it |
| Writing fails while the call is fine | ACCEPT | The chat stays archived as today; never an error over a call |
| Someone with hundreds of past guests (a standing link) | MITIGATE | The read is limited to the 100 most recent |
| A guest who later signs up | none | Their seat comes back (P1809 D13): they are a member again |

Do NOT add a setting. Do NOT add rejoin or invite buttons to Left. Do NOT change what the host's Remove does.

## Acceptance Criteria

- [x] I archive a meeting, start a call in it, and hang up: the chat is in my Inbox, not in Archived. — `e2e/p1964-archived-chat-after-a-call.spec.ts`, a real call on TEST: back in the Inbox once connected
- [x] The same when I join from the meeting's link, with the chat list never opened before. — same file, second test: opened from the link, no chat list before; the chat is in the Inbox and there is no Archived row
- [x] The same in a one-to-one chat, when I call and when I answer. A ring nobody answers changes nothing. — `src/tests/p1964-archived-chat-returns.test.tsx`: with the real call code and a fake engine, the caller once answered and the person who answers each get the chat back, once; a ring nobody answers, and a call left or hung up while still connecting, write nothing. Not tried between two real phones
- [x] A new message, or a call I do not join, leaves my archived chat archived. — nothing but a join of mine writes: same file; P1929's own tests still pass
- [x] I archive the chat during the call: a reconnect, or a move to a breakout room and back, leaves it archived. — a real call on TEST: still archived 5 seconds later and after hanging up. Reconnect and breakout move: with the real call code and a fake engine
- [x] After a guest's call, Members shows them under "Left" with "guest", without a link; the number counts current members only. — `src/tests/p1964-members-left.test.tsx` and the screenshots
- [x] A registered person who left, and one the host removed, are under Left. After coming back they are only among the members. — `e2e/integration/p1964-circle-left.spec.ts`, 6 of 6 on TEST
- [x] Nobody outside the meeting, and nobody who left it, can read who was in it (checked against the server). — same file: a stranger, the people who left, a signed-out visitor and a guest in the meeting get nothing or a refusal
- [x] At 320 px, 375 px and desktop the list scrolls, long names are cut with "…" and "guest" stays whole. — screenshots at 320, 375 and 1280, reviewed separately from the build

## Falsifier

People archive a chat they still call in, and ask why it keeps coming back.

## Related

P1961 (the guest's words missing from the same call's transcript), P1947 (how an unnamed meeting is named).
