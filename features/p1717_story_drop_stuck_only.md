---
status: week
type: change-request
drafted_by: opus
exec_model: opus
exec_effort: medium
rank: 353.5
changes: p1440
tags:
  - redesign
  - p1440
  - day
  - kanban
  - founder-input
created_date: 2026-11-23
disclosure: public
delivery_stage: ship
pipeline_ran: [change-request, dev, finish, ship]
---

# P1717: A story is the founder's input to an agent; the board offers no "Done" on it, only Drop on a stuck one

> **Redesign of:** [P1440: Day stories reach the agent, and grounded reflection](done/2026-06-10/p1440_day_stories_reach_the_agent_and_grounded_reflection.md)
> **What was wrong:** P1440 made every story a work item with a founder-facing **Done** control on every
> story that was not yet done, from the moment it was saved. The founder writes a story to explain their
> position on a statement; that story is handed to an agent to act on or answer. Offering the founder
> "Done" on their own input asks them to close a task that is not theirs.

## Operating Mode

> This spec is an **incremental correction** to P1440, not a greenfield design.
> The predecessor spec is **read-only shipped history** — do not recommend edits to it.
> Implement the delta below. Settled P1440 decisions (story markers, hashes, stuck after 3 sends,
> Resend, editing reopens a story, the write route) are not re-examined.

## Problem Statement

The founder, 2026-11-23, in the /day hand-off session:

> "I can myself say done on a story I add ... I add a story as an explanation of my position on the
> point ... Now, I don't know if me myself marking it as done makes any sense. It's up to you to
> reflect and then improve, I guess."

Measured in the founder's decisions log on 2026-11-23: 61 `story_done` markers. Agents closed 39
(answered 25, declined 10, acted 4), the one-time backfill 17, and the founder's board Done 5.

## Jobs To Be Done

- **Preserved from P1440:** a story reaches an agent; the board shows where it is (Not sent / Sent ×N /
  Stuck / Done · outcome); a story an agent never handles is never silently dropped (stuck after 3 sends,
  Resend).
- **Corrected:** the founder is not asked to close their own input while an agent can still pick it up.
- **Kept, narrowed:** an escape hatch for a story that no agent has handled after 3 sends: **Drop**.

## Current State

`tools/kanban/src/components/day/ReflectionTab.tsx`, `StoryState`: `open = !readOnly && entry.state !== 'done'`,
so **Done** shows on every Not sent, Sent and Stuck story (on the statement card and in "Earlier stories");
Resend shows on Stuck only. Done writes `story_done` with outcome `acted`, note `marked on the board`;
the chip then reads "Done · acted", the same as an agent that acted.

```
Not sent [Done]      Sent ×1 [Done]      Stuck [Resend] [Done]      Done · acted
```

## Root Cause

P1440 Solution A (write path) specified one "mark story done" operation "used by the board's 'mark done'
control and by a CLI the hand-off agent calls", and the board rendered that control on every open story,
not only on the stuck ones that spec named as the founder's case ("shown as **stuck** on the board, where
the founder can re-send or mark it").

## Redesign

```
Not sent             Sent ×1             Stuck [Resend] [Drop]      Dropped        Done · answered
(no control)         (no control)        (founder's escape hatch)   (board-closed) (agent-closed)
```

- No close control on a Not sent or Sent story, on the card or in "Earlier stories".
- Stuck: **Resend** and **Drop** [FOUNDER DECISION: label "Drop" — proposed by the agent, founder delegated the design].
- Drop writes exactly the marker the board wrote before (outcome `acted`, note `marked on the board`);
  no schema or CLI change. The board's route refuses a Drop on a story that is not stuck (added 2026-12-22 after
  review: a second tab could still drop a story after Resend in the first one).
- A story closed from the board reads **Dropped** [FOUNDER DECISION: chip wording], not "Done · acted".
  Agent-closed chips are unchanged. The 5 historical board-closed stories also read Dropped.
- Drop still waits while an edited story is unsaved (P1440 O5), with the reason in its tooltip and
  accessible name.

## Predecessor Sections Superseded

| Section | P1440 said | Status | Replaced by |
|---------|-----------|--------|-------------|
| Solution A, write path | "used by the board's 'mark done' control" | Narrowed | Drop, on a stuck story only |
| Solution A, board state | "The board shows each story's state (open / sent / done · outcome)" | Extended | board-closed reads "Dropped" |

## Invariants

- The marker the board writes is byte-identical to P1440's (outcome `acted`, note `marked on the board`).
- A story is never dropped without the founder clicking Drop; a story is never closed by the board at all
  while it is Not sent or Sent.

## Not changing

`day-story-done.ts` CLI (an agent closes at any send count), `MARK_OUTCOMES`, the prompt builder, the stuck threshold (3),
Resend, read-only earlier runs.

## Surfaces in Scope

- `tools/kanban/src/components/day/ReflectionTab.tsx` (`StoryState`, comments)
- `tools/kanban/src/components/day/DayPage.tsx` (comments only)
- `tools/kanban/server/day.ts`, `tools/kanban/server/dayStories.ts` (`dropLine`)
- `tools/kanban/e2e-day/day-page.spec.ts` (P1440 group); `sidebar.ts` and the other two Day specs (opening the page
  when the menu starts collapsed on a phone, P1883)

## Acceptance Criteria

- [x] A Not sent or Sent story shows its chip and no Drop/Resend, on the card and in Earlier stories.
- [x] A stuck story shows Resend and Drop; Drop clicked twice posts once and writes the P1440 marker.
- [x] A board-closed story's chip reads "Dropped"; an agent-closed one keeps "Done · <outcome>".
- [x] Drop is disabled while an edited story is unsaved, with the reason in title and accessible name.
- [x] Regression: the rest of the P1440 e2e group passes; earlier stories' buttons stay 40px tall and clear of the bottom bar at 375px and 320px.
- [x] Visual check of the stuck and Dropped states (not done by the implementing agent). Done 2026-12-22 on screenshots of the test board with invented data, not on the live board: the founder approved the desktop ones and the words, an independent reviewer passed 1440, 375 and 320px.

**Evidence, 2026-12-22 (updated onto main after P1860):** the Day browser suite passes 198 of 198 (`playwright.day.config.ts`, four parts); kanban type check clean. Review: three rounds, one serious bug (a second tab could drop a resent story) fixed with a test that failed before.
