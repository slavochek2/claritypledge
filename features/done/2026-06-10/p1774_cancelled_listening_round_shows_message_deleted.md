---
status: all-done
type: bug
rank: 378
severity: medium
workstream: events
date_reported: 2026-12-03
date_resolved: 2026-12-03
root_cause: "Server-removed listening round lines were treated as messages a person deleted"
resolution: "Removed round lines are hidden in the chat and skipped as last message; a live removal keeps the reader place"
created_date: 2026-12-03
drafted_by: opus
exec_model: opus
exec_effort: high
tags: [chat, listening-game, calls]
disclosure: public
pipeline_ran: [create-bug, reproduce, fix]
reproduce_artifact:
  test_file: src/tests/p1774-cancelled-round-line.test.tsx
  root_cause: "deleted listening_round lines fall through to MessageRow; get_my_chats picks them as last message"
  confidence: high
  surfaces_in_scope: [chat message list, chat list preview, live list patch, get_my_chats]
  surfaces_deferred: []
  reproduced_at: 2026-12-03
  fix_shape: decided
related:
  - p1725
  - p1767
completed_at: 2026-12-03
---

# P1774: A cancelled listening round shows as "Message deleted"

## Summary

After a call, the event chat shows "Message deleted" for rounds that were cancelled. The founder: "what is message deleted why is it deleted [the partner] deleted it or what". Nobody deleted a message.

## Root Cause

When a round is cancelled, declined, or stops before the reveal, the server soft-deletes its `listening_round` line (P1725). `CallLineOrMessage` in `MessageList.tsx` passes every deleted message to `MessageRow`, which says "Message deleted". `get_my_chats` has the same gap: the removed line can be a chat's last message.

Confirmed on prod, read-only, 2026-12-03: both such lines in the reported chat belong to rounds with status `cancelled`, with the line's delete time equal to the round's end time.

## Invariants

- A message a person deleted still says "Message deleted", in the chat and the chat list.
- Hiding a removed round line never reveals who cancelled or declined.

## Reproduction Steps

1. Two people in an event call, both opted in to the Listening Game.
2. One raises the strap to start a round.
3. That person presses Cancel.
4. Open the event chat: "Message deleted".

**Reproduction rate:** 100%

## Expected Behavior

Nothing is left in the chat, and the chat list shows the newest remaining message.

## Actual Behavior

The chat and, when it is the newest line, the chat list say "Message deleted".

## Affected Files

- `src/app/pages/chat/MessageList.tsx`
- `src/app/pages/chat/chat-preview.ts`, `src/app/pages/chat/chat-refetch.ts`
- `get_my_chats` (latest: `20261125112703_p1711_call_ringing.sql`)

## Severity

**Medium** — nothing is lost, but it reads as if the partner deleted a message.

## Fix Approach

Founder was offered "nothing" or a "Round cancelled" line, with "nothing" recommended, and answered "ok fix". Drop removed round lines from the list before grouping, and skip them when the server picks a chat's last message. The raw JSON in the same screenshot is consistent with a stale tab: the released bundle contains the round row. Reload not yet checked.

## Acceptance Criteria

- [x] A removed round line leaves no row and no day divider; a chat holding only such lines shows its empty state. *Unit tests (p1774), browser at 1280/375/320 on TEST.*
- [x] A message a person deleted still says "Message deleted" in the chat and the chat list. *Unit controls; chat also seen in the browser.*
- [x] The chat list shows the newest remaining message when the newest line is a removed round, live and after a reload. *Browser on TEST: row added, then removed, live and after reload. The round line was written to the database directly, not through a real call.*
- [x] The server's last-message choice skips removed round lines and nothing else. *TEST integration spec: failed before the migration, passed after.*

## Known limitations

- A chat page made only of cancelled rounds shows the empty text under "Load earlier messages" (the button works).
- The chat list row can be blank until its refresh. Cancelling your own round might uncount one new message; by reading this needs a lost scroll event, not reproduced.
- A finished round line of an erased account is hidden too; the round itself is deleted with the account.
- Codex did not review (usage limit). Gemini ran three times, GLM and Opus once.
