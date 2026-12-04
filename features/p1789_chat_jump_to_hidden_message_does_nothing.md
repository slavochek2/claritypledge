---
status: week
type: bug
rank: 388
severity: low
date_reported: '2026-12-04'
created_date: '2026-12-04'
drafted_by: opus
exec_model: sonnet
exec_effort: medium
tags: [chat, jump, feedback]
disclosure: public
delivery_stage: create-bug
pipeline_ran: [create-bug]
---

# P1789: A chat jump to a message that exists but is not shown does nothing

## Summary

When a search hit or a quoted message points at a message the server finds but the list does not show, the jump ends silently: no scroll, no note. Deferred from the P1786 review (two reviewers, medium); the founder chose to track it.

## Root Cause

`jumpTo` in `src/app/pages/chat/MessageList.tsx` asks `ensureLoaded` for the message. When that returns true, it waits up to `JUMP_WAIT_FRAMES` for the row and then runs `if (!node) return;` with no feedback (line ~191 after P1786). The list filters rows out before rendering (`hideId`, and `isRemovedRoundLine`, line ~138), so a message can be loaded but never rendered. This predates P1786; P1786 only bounded the wait. Which real flows reach a filtered target: UNVERIFIED.

## Reproduction Steps

1. Open a chat whose list hides a row (a `hideId` row, or a removed listening-round line).
2. Jump to that row's id (search hit, quote, or `?m=<id>`).
3. Observe: nothing happens, and no toast appears.

**Reproduction rate:** 100% for a filtered target (from reading the code; not yet run).

## Expected Behavior

[FOUNDER DECISION: what the reader is told when a found message cannot be shown, e.g. a short toast, and its wording.]

## Actual Behavior

The tap does nothing. The reader may tap again and conclude chat is broken.

## Affected Files

- `src/app/pages/chat/MessageList.tsx`: `jumpTo`, the `if (!node) return;` after the frame wait, and the `messages` filter.

## Severity

**Low.** It is a rare edge case with no data loss; it costs the reader some trust.

## Fix Approach

After the wait runs out with no row, report it, in wording the founder chooses. Keep a superseded or unmounted jump silent (P1786's `jumpSeq` and mounted checks). Consider whether a filtered target should be reported differently from a slow render.

## Acceptance Criteria

- [ ] A jump to a message that is found but not shown tells the reader, using the founder's wording
- [ ] A jump that is superseded, or whose list closes, still says nothing
- [ ] The P1786 and P1631 tests still pass
