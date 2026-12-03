---
status: in-progress
type: bug
rank: 378
severity: medium
workstream: events
date_reported: 2026-12-03
created_date: 2026-12-03
drafted_by: opus
exec_model: opus
exec_effort: high
tags: [chat, listening-game, calls]
disclosure: public
delivery_stage: fix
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

- [ ] A removed round line leaves no row and no day divider; a chat holding only such lines shows its empty state.
- [ ] A message a person deleted still says "Message deleted" in the chat and the chat list.
- [ ] The chat list shows the newest remaining message when the newest line is a removed round, live and after a reload.
- [ ] The server's last-message choice skips removed round lines and nothing else.
