---
status: week
type: change-request
drafted_by: opus
exec_model: opus
exec_effort: high
rank: 1000108.0
workstream: infrastructure
changes: p1755
disclosure: public
tags:
  - redesign
  - p1755
  - day-page
  - kanban
created_date: 2026-12-16
delivery_stage: change-request
pipeline_ran: [change-request]
---

# P1860: The Day page shows only what needs you, and an old verdict cannot hide a new problem

> **Redesign of:** [P1755: Elevate all failing health checks into first-class decision cards](done/2026-06-10/p1755_unify_day_page_action_queue.md)
> **Also corrects:** [P1605](done/2026-06-10/p1605_day_accepted_until_record.md) (when a verdict may hide a card). **Replaces:** [P1471](p1471_day_page_footer_and_card_declutter.md), approved 2026-10-13 and never built.
> **What was wrong:** P1755 made every failing check a card of its own, whoever has to act, and accepted the longer list in its risk table. P1605 hides a card by its label until a date, so a verdict about one problem also hides the next problem filed under the same label. Answered cards stay in the list at full height, and the footer carries counts nobody asked for.

## Operating Mode

> This spec is an **incremental correction** to P1755, not a greenfield design.
> The predecessor specs are **read-only shipped history**.
> Settled decisions (one list beside one open item, P1468; Start fixing sends what P1707/P1440 say it sends) are not up for re-examination, except where the table below names them.

## Problem Statement

The founder opens the Day page to answer what needs him, hand off the rest, and trust that nothing is hidden. On the 2026-12-16 run he paged through 14 cards. 9 recommended "Give to the agent"; 5 needed his own choice. Another 18 were folded under "18 already evaluated: 15 accepted, 3 false", under a story card.

> "the list of issues grows so big that it's hard to see. And then I have to click, I click open, and then there are more issues that are hidden and that's a bit weird."

> "my understanding is, you know, with all maybe what worked, issues, and on the right, I progressed on an answer. But then we have also this thing, 18 already evaluated and so on."

> "some things are repeating from day to day, or redundant maybe as cards"

Screenshot annotations, 2026-12-16: "list grows huge..", "what is the value of this?!" (the evaluated line), "these are not seen by me!!" (problem rows marked Accepted), "i think we need to put here only what works?" (the checklist), "i expect my issues here?".

Measured on the founder's day data, runs 2026-12-02 to 2026-12-16: 137 cards answered; 89 of them recommended the agent, and on 75 of those he kept the recommendation.

## Jobs To Be Done

- **Preserved from P1755:** every failing check is reachable and can be handed off or parked. Preserved from P1605: a settled cause does not cost attention again.
- **Corrected:** the list is what needs the founder, not everything that failed. A verdict settles a *problem*, not a *label*.
- **New:** when agents keep failing at something, the founder gets a different question, not the same one.

## Current State

- `view.issues` is the pager (`DayPage.tsx`, `issues = view?.issues`). Agent work and founder choices are mixed in it.
- `ListPane.tsx` renders every row, answered ones included, at two lines each.
- `evaluate()` (`scripts/day-loops.ts`) matches a record by fingerprint only. `hidden` is true until `expires`, unless a `threshold` is set and the finding carries a `reading`. No finding carries one today (P1605 Known limitations).
- `isAgentWork()` (`lib/day.ts`) returns false after one failed send, so the card asks the founder the same question again, with "Give to the agent" recommended again.
- `Checklist` in `DailyReport.tsx` lists connections, problems, passes and skips.
- The footer shows "N still yours", "N of M rated" with a bar, "N unsaved" and a key hint.

**Before (2026-12-16):**
```
[ list: 15 rows, 14 ticked ]   [ open card or statement          ]
                               [ ▶ 18 already evaluated: 15 ... ]
[ ▶ 0 for you · 5 with the agent · 29 clean · 14 accepted ...    ]
‹ Previous 15 of 15 Next ›   1 of 1 rated ▬▬▬  1 2 3 rate · ← → move   Sent 13:41
```

## Root Cause

1. **Two opposite fixes to one request.** P1445 hid agent work in a fold and real failures vanished with it. P1755 removed the fold, so agent work filled the pager. Neither separated "needs an answer from me" from "must be visible to me".
2. **A label is treated as a problem.** Some fault keys name one thing (`tokens:expired:<key>`, `ops:issue-47`). Others name a kind of thing (`opsmail:unread`, `kdd:uncaptured`, `rls:new-policies`). A verdict on a kind hides every later member of that kind. On 2026-12-16 a 4 November verdict about a naming bug hid an unrelated finding, and a 4 December verdict about late scheduled jobs hid later, different emails.
3. **A verdict can hide something that waits on the founder.** One record's own cause text says "needs the founder", and it hid the card.
4. **"Failed" resets on every "fixed".** A fault that is fixed and returns a week later starts again at zero, so repeated failure is never noticed.
5. **P1471 was approved and never scheduled.** It stayed in `week` with no build.

## Redesign

### R1. One card per thing that needs the founder; one card for the agent

The pager holds: founder cards, then one agent card, then the statements.

- **Founder card:** any active issue where `isAgentWork` is false.
- **Agent card** (title "The agent takes these"): every issue where `isAgentWork` is true, answered or not. Each row shows its title and state, opens its details (Point A, Obstacle, Point B, evidence), and offers **Add a note** and **Park**. Rows need no click: Start fixing sends them, as today.
- The same card ends with the folds that were separate boxes: **Known, nothing to do (N)**, each with who concluded it, why, and until when, and **Waiting on in-flight work (N)**. The "already evaluated" line is gone from the page and the terminal card.
- The agent card exists when it has at least one row, known or waiting item. It never counts as needing the founder. The page never opens on it while a founder card is unanswered.

### R2. Same cause, one card

Founder cards that share a `cause` and offer the same option ids are one pager step: the first card's text, then "Also covers: …" with the other titles. One answer writes one decision line per covered fault, in one request. Findings of `disp.budgets` with no cause share one. In the agent card the same groups are one row.

### R3. A verdict hides a problem only while it is the same problem

In `evaluate()`, an `accepted` or `false` record hides a card only when all hold:

1. **Not expired, threshold not passed** (unchanged).
2. **Same facts.**
   - A fault key that names one thing is the same by its name. A key names one thing when it has three or more parts, or its last part ends in a digit; a last part of `unknown` never names one thing.
   - Any other key names a kind. Then every fact in today's evidence must already be in the evidence of the report the verdict was about: the newest report that carries the fault, started at or before the record. Facts are numbers, commit ids, P-numbers, identifiers, paths and quoted text, read by one pure function. Missing evidence on either side proves nothing, so the card shows.
3. **It does not need the founder.** The card's recommended option is the agent's, or it is `wait` and the founder himself chose `wait` on this fault at or before the record. A card marked `needs_yes` with any other recommendation shows.

A card that fails 2 or 3 shows with the earlier verdict beside it ("Earlier verdict … shown because it is not the same problem" / "… because it needs you"). Agent work that resurfaces lands in the agent card, so a strict test costs the founder one row, not a card. A live in-flight owner still folds a resurfaced wait card under Waiting.

The P1655 fold rules (`cap-verified`, `retiring-key`) are evidence from the same run, so they are unchanged.

### R4. Two failed tries make a new question

- A **try** is a send of this fault to an agent in the 30 days before this run, on an earlier run. The fault being reported again means the try did not hold, whether it was never fixed or came back.
- With one failed try the card stays agent work and goes out again by itself.
- With two or more it is a founder card with a notice naming the count, and these options in place of the usual ones:
  - **Try another way** (recommended): the agent must find why the earlier fixes did not hold before touching it. The prompt says so.
  - **Accept it: don't ask for 90 days.** Nothing is sent. The fault is listed under Known as the founder's own decision.
  - **Drop the check.** Sent as the founder's decision to stop this check from filing the fault; also hidden for 90 days.
  - Park, as on every card.
- Weekly insights, `needs_yes` cards and cards whose recommendation was never the agent's keep their own options.

### R5. Answered cards fold to one line

The list shows unanswered items and the open one. Answered cards are one row, "✓ N answered", that expands in place. The agent card is one row: "Agent: N". Statements follow the same rule.

### R6. The footer says one thing

Removed: "N still yours", "N of M rated" and its bar, "N unsaved", the key hint. The pager's "k of N" is the one count. No bottom bar on Stats and Analytics. (P1471 R1, R6.)

A typed story saves as it is typed (after a pause, and on leaving the box). Start fixing first saves any story still unsaved and sends nothing if that save fails. Accept leaves statements. (P1471 F2, founder-approved 2026-10-14.)

### R7. The bottom list is only what worked

"N of M checks worked", opening to the passes. New people and unpushed commits stay as chips on that line.

What it loses moves up, so nothing disappears: a broken connection, with its Fix, and a failing check that has no card ("No card: report this") sit in a box above the queue whenever there is one.

**After (2026-12-16, shape only):**
```
[ ○ A user report needs your decision ]   [ open card, options            ]
[ ○ The app page has waited 11 days   ]
[ ○ …                                 ]
[ ⚙ Agent: 9                          ]
[ ▶ ✓ 3 answered                      ]
[ Stories                             ]
[ ▶ 29 of 48 checks worked                                                ]
‹ Previous  1 of 8  Next ›  [Accept & next]                [Start fixing] [⧉]
```

## Predecessor Sections Superseded

| Section | It said | Status | Replaced by |
|---------|---------|--------|-------------|
| P1755 Invariant 1 | "Exactly 1 card is created per failing check fingerprint (`fp`)." | Superseded (founder, 2026-12-16) | R1, R2. One decision line per fingerprint is kept. |
| P1755 Solution 2 | "Remove the filtering that hides non-founder-specific failure cards inside the collapsed secondary `AgentWork` accordion." | Superseded | R1. The agent card is a pager step with actions, not a closed fold. |
| P1755 Risks | "If 10 checks fail, the founder needs to see all 10 to decide to delegate or park them" (ACCEPT) | Superseded | R1 |
| P1755 Solution 3 | Clicking a non-passing checklist row opens its card | Superseded | R7. Those rows are gone. |
| P1605 Solution 2 | "A match within its expiry and threshold is left off the flow and counted in one line" | Superseded | R3, and R1 for the line |
| P1578 | An agent's failed send is never sent again unasked | Partially superseded (founder, 2026-12-16) | R4: one more try, then a new question |
| P1609 Solution 1-4 | The checklist states each problem's destination | Superseded | R7, R1 |
| P1471 R2, R4 (Accept tint, empty Start fixing), R5, Fit wording | Never built | Dropped from this spec | Task inbox note |

## Invariants

Carried forward:
- Passing checks never enter the deck (P1755).
- Decisions flow into the existing Start fixing dispatch (P1755).
- A check behind a broken connection keeps the connection's Fix, with no card of its own (P1755, P1609).
- A hide requires a recorded cause, verdict and expiry (P1605). "Did not look" is not "fixed": a check that did not run never satisfies a record (P1605). A hidden fault is not counted as fixed (P1605).
- Paging never writes; Accept writes at once (P1432). The decisions file is the only store for answers (P1432).
- A migration or deploy to the live site is never sent without the founder's answer (P1489).
- No inner scroll areas (P1399).

New:
- Every active, known, waiting or parked fault of the run is reachable on the page. The set of fingerprints on the page equals the set in the report.
- An unprovable "same" shows the card. It never hides it.
- A typed story is never left out of what Start fixing sends.

## What Stays the Same

Card content and its options (except R4), Park, Bring back, the custom answer, carried notes, read-only earlier runs, the Monitoring, Stats and Analytics bodies, how `/day` collects checks and files findings, the fix prompt's rules, and `decisions.jsonl` (no new line kinds, no rewrite).

## Surfaces in Scope

**In scope:** `tools/kanban/src/lib/day.ts`, `tools/kanban/scripts/day-loops.ts`, `tools/kanban/scripts/day-render.ts` (terminal card wording only), `tools/kanban/src/components/day/` (`DayPage`, `DailyReport`, `ListPane`, `ReflectionTab`, `checklist.ts`, `loops.ts`, `day.css`, a new agent card), and their tests.

**Out of scope:** the `/day` skill files and `~/.claude/scripts`, the Board, Focus, Content and Pipeline pages, any product (`src/`) code.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Evidence is written by a model, so the same problem in other words shows again | ACCEPT | It lands in the agent card. The failure is one extra row, never a hidden problem |
| A kind-key verdict repeats the same numbers for a different problem and still hides it | MITIGATE | All facts must match, and the record still expires |
| Agent failures go unseen in the agent card | MITIGATE | R4 brings the second failure to the founder |
| "Drop the check" needs an agent to edit a check | ACCEPT | It is sent as the founder's decision and hidden 90 days meanwhile |

**Non-Goals:** rewriting card copy, phone-specific chrome, changing which checks run.

## Acceptance Criteria

- [ ] 1. With 3 agent items and 2 founder items, the pager has 2 founder cards and 1 agent card, then the statements.
- [ ] 2. In the agent card, a note and a Park on a row each write exactly one decision line for that fault; Start fixing sends the untouched rows and the note, not the parked row.
- [ ] 3. Every fingerprint in a report is on the page exactly once as a founder card, a covered card, an agent row, known, waiting, parked or in an open spec. Asserted over a fixture with all seven.
- [ ] 4. Three founder cards with one cause and equal option ids are one pager step; one answer writes three decision lines. With different option ids they stay separate.
- [ ] 5. A kind-key verdict hides the fault when today's facts are all in the judged report's evidence, and shows it when one is new, when either evidence is missing, or when no earlier report carries it.
- [ ] 6. A thing-key verdict still hides its fault when the wording changes.
- [ ] 7. A verdict never hides a card whose recommendation is the founder's to make, except `wait` after the founder chose `wait`.
- [ ] 8. One failed try stays agent work and is sent again. Two tries in 30 days, including one that was fixed and came back, show the new question. Accept sends nothing and hides for 90 days; on day 91 it shows.
- [ ] 9. The list shows no answered row until "✓ N answered" is opened, except the open item.
- [ ] 10. The bottom bar has no "still", "rated", "unsaved" or "move" text, and is absent on Stats and Analytics.
- [ ] 11. A typed story is in the decisions file without Accept, and a Start fixing pressed right after typing includes it.
- [ ] 12. The bottom list has only passing checks. With a broken connection, its Fix is above the queue and works. A failing check with no card is shown above the queue.
- [ ] 13. An earlier report, written before this change, still renders, with the old rule for its sends.
- [ ] 14. The real 2026-12-16 report, rendered from a copy of the day data, is screenshotted at desktop and 375px and shown to the founder beside his two screenshots. A separate reviewer checks the screenshots against `.claude/rules/visual-qa.md`.
- [ ] 15. `npx vitest run` in `tools/kanban` and the Day e2e suite pass. Assertions changed are only those a row of the superseded table names.

## Falsifier

Two weeks of runs. The design failed if the founder cards per run do not fall below half of the issues shown today (baseline, 2026-12-02 to 12-16: 17 per run), or if the founder finds a real problem under "Known".

## Next Steps

Structural change to one page and one hide rule: spec review, then `/dev p1860` in a worktree.
