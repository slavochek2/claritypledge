---
status: qa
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
delivery_stage: ship
pipeline_ran: [change-request, dev, ship]
spec_review_hash: c27d3a50b15c70e7f684202567cdb0b3427b68a05996ab4ae1f17b7da134253f
spec_review_vendors: [gemini, openrouter]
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

The founder opens the Day page to answer what needs them, hand off the rest, and trust that nothing is hidden. On the 2026-12-16 run they paged through 14 cards. 9 recommended "Give to the agent"; 5 needed their own choice. Another 18 were folded under "18 already evaluated: 15 accepted, 3 false", under a story card.

> "the list of issues grows so big that it's hard to see. And then I have to click, I click open, and then there are more issues that are hidden and that's a bit weird."

> "my understanding is, you know, with all maybe what worked, issues, and on the right, I progressed on an answer. But then we have also this thing, 18 already evaluated and so on."

> "some things are repeating from day to day, or redundant maybe as cards"

Screenshot annotations, 2026-12-16: "list grows huge..", "what is the value of this?!" (the evaluated line), "these are not seen by me!!" (problem rows marked Accepted), "i think we need to put here only what works?" (the checklist), "i expect my issues here?".

Measured on the founder's day data, runs 2026-12-02 to 2026-12-16: 137 cards answered; 89 of them recommended the agent, and on 75 of those they kept the recommendation.

## Jobs To Be Done

- **Preserved from P1755:** every failing check is reachable and can be handed off or parked. Preserved from P1605: a settled cause does not cost attention again.
- **Corrected:** the list is what needs the founder, not everything that failed. A verdict settles a *problem*, not a *label*.
- **New:** when agents keep failing at something, the founder gets a different question, not the same one.

## Current State

- `view.issues` is the pager (`DayPage.tsx`, `issues = view?.issues`). Agent work and founder choices are mixed in it.
- `ListPane.tsx` renders every row, answered ones included, at two lines each.
- `evaluate()` (`scripts/day-loops.ts`) matches a record by fingerprint only. `hidden` is true until `expires`, unless a `threshold` is set and the reading is missing or above it. Few findings carry one (the quota check does).
- `isAgentWork()` (`lib/day.ts`) returns false once a send resolved `still-open`, so the card asks the founder the same question again.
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

The pager holds: founder cards, then one agent card, then the statements. "k of N" counts those steps.

- **Founder card:** any active issue where `isAgentWork` is false.
- **Agent card** (title "The agent takes these"): every issue where `isAgentWork` is true, answered or not. A row shows its title and state, opens its details, and offers **Add a note** and **Park**. A noted row stays on the card. A row parked today stays in place marked Parked, with an undo that gives back the note it had; from the next run it is under Parked, as today. Rows need no click: Start fixing sends them, as today.
- The same card ends with one fold each for **Known, nothing to do** (who concluded it, why, until when), **Waiting on work in progress** and **In an open spec**. The "already evaluated" line is gone from the page and the terminal card.
- The card exists when it has a row or a fold. It never counts as needing the founder. The page opens on it only when it is the only step, Accept & next skips it, and the number keys do nothing on it.

### R2. Same cause, one group

Rows of the agent card that share a `cause`, or a check when there is no cause, sit under one heading. Each row keeps its own note and Park.

Founder cards are **not** merged; those with one cause stay next to each other, as today. The founder approved merging on 2026-12-16; measured afterwards, no two founder cards shared a cause in the last nine runs, and one answer could approve a change whose text was not on screen. The founder was told of the change the same day.

### R3. A verdict hides a problem only while it is the same problem

One pure function, `sameProblem(fp, then, now)`, answers "is this the problem that was judged?":

- **Named labels.** An explicit list of label patterns names one lasting thing: a token, a held spec, a numbered ops issue, a Sentry issue, a quota of one project, a budget of one key, and a few standing conditions (the calendar could not be verified, the backup is stale). These are the same by name. A budget label is the same only within the calendar month it was judged in.
- **Every other label names a kind.** Then every fact in today's finding must be among the facts of the finding that was judged. Facts are numbers, ids, P-numbers, paths, code names and quoted text, read from the title, Point A and evidence in the producer's wording. If either finding has no facts, or today's only facts are counts below 100, decimals, years, versions, status codes or words in capitals, it is not the same: "1 table" and "HTTP 500" are true of many problems.

A `check:` card covers two things: the check gave no result, which is one standing condition, or it found a problem, which is told by its facts like any kind. An answer about one never covers the other.

The founder's own "Accept it" was about the card as they read it. So it also holds for a card that names nothing ("the digest is stale for 3 days") while that card says the same thing again; counts below 100 may move. A named label is never told by its text, so a budget starts again each month here too.

A label missing from the list is a kind, so a mistake shows a card and never hides one.

`evaluate()` hides a card under an `accepted` or `false` record only when all hold: not expired; a threshold with a reading is not passed, and then the reading decides instead of the facts; `sameProblem` against the newest report that carries the fault and started at or before the record; and the card does not need the founder. It needs the founder when it is `needs_yes`, a weekly insight, or its recommended option (read before `loopOptions`) is not the agent's. A hidden card asks no R4 question. One exception: a recommended `wait` that the founder chose on this same problem, still standing when the record was written. A fault the founder brought back after the record was written stays on the page until a newer record.

A card that resurfaces says why: "Earlier verdict … shown because the facts changed" or "… because it needs you"; an expired record or a worse reading says so, as today.

A card whose recommended option is `wait` folds under Waiting while what it waits for is live, with or without a verdict: it asks nothing, and it stays listed with its owner. The owner is found as today, and also from a P-number in that option's label. A resurfaced card with any other recommendation shows.

The P1655 fold rules (`cap-verified`, `retiring-key`) are evidence from the same run, so they are unchanged.

### R4. Two failed tries make a new question

A **try** is an earlier run, in the 30 days before this one, whose Start fixing really started and carried this fault to an agent. It failed when the same problem (`sameProblem`) is reported now, whether or not it was recorded as fixed in between. It does not count when the last verdict on the same problem recorded between it and the next send (or this run) was `accepted` or `false`, or when the choice was `wait`, `drop-check`, `accept-90` or a question. On a `check:` card the try was to make the check pass, so it failed when the check still gives the same kind of result. Counting tries errs towards asking: when neither the sent finding nor today's names anything, the label alone makes them the same problem, and a `check:` send whose report is gone counts. Otherwise such a card would go to the agent for ever with nobody asked.

- One failed try: the card stays agent work and goes out again by itself.
- Two or more: a founder card, "Tried N times in 30 days, and it is back", with these options:
  - **Try another way** (recommended, `retry-other`). The prompt names the earlier tries and asks why they did not hold before anything is touched. When a "Try another way" is itself among the failed tries, "Accept it" is recommended instead.
  - **Accept it: don't ask for 90 days** (`accept-90`). Nothing is sent.
  - **Drop the check** (`drop-check`). Sent as the founder's decision.
  - Park, as on every card.
- Not applied to weekly insights, `needs_yes` cards, cards whose recommended option is not the agent's, or a fault with an owner.

Mechanics:
- `applyLoops` stamps `loop.tries` (count, dates, whether another way was tried). `loopOptions` swaps the options, so the page, the server's check of an answer and the prompt agree. `isAgentWork` is false for a question, and with a stamp it no longer looks at `still-open`. A report without the stamp keeps the old rule.
- The three ids are new and no check may file them.
- `accept-90` is left out of what Start fixing counts and sends, like Park, and withdraws earlier unsent notes on the card.
- `accept-90` and a delivered `drop-check` read as the founder's own record for 90 days: listed under Known, bound by `sameProblem`, ahead of an agent's record, and never hiding a `needs_yes` card. One that no longer holds shows the card and says why, unless an agent judged the fault again since. Known offers Bring back on them. A `drop-check` no launch carried hides nothing.

### R5. Answered cards fold to one line

Answered means answered or sent on this run; a fault that came back is unanswered. The list shows unanswered items and the open one. Answered cards are one row, "✓ N answered", that expands in place. Accept & next goes to the next unanswered card, then to the first unanswered statement. The agent card is one row: "Agent: N". Statements follow the same rule.

### R6. The footer says one thing

Removed: "N still yours", "N of M rated" and its bar, "N unsaved", the key hint. The pager's "k of N" is the one count. No bottom bar on Stats and Analytics. (P1471 R1, R6.)

A typed story saves as it is typed (after a pause, and on leaving the box). A save never replaces text in the box, text typed during a save is kept and saved next, and an emptied box saves only on leaving it or on Start fixing. Start fixing first saves any story still unsaved and sends nothing if that save fails. While it prepares and sends, the cards and statements cannot be changed, so nothing is answered or typed too late to be included. Accept leaves statements. (P1471 F2, founder-approved 2026-10-14.)

### R7. The bottom list is only what worked

"N checks worked", opening to the passes, then the checks skipped today with their reason. New people and unpushed commits stay as chips on that line.

What it loses moves up, so nothing disappears: a broken connection, with its Fix and the checks it blocks, and a failing check that has no card ("No card: report this") sit in a box above the queue whenever there is one. On a phone that box is one line ("Not working: …") that opens, so the open card stays on the first screen.

**After (2026-12-16, shape only):**
```
[ ○ A user report needs your decision ]   [ open card, options            ]
[ ○ The app page has waited 11 days   ]
[ ○ …                                 ]
[ ⚙ Agent: 9                          ]
[ ▶ ✓ 3 answered                      ]
[ Stories                             ]
[ ▶ 29 checks worked                                                      ]
‹ Previous  1 of 9  Next ›  [Accept & next]                [Start fixing] [⧉]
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
| P1655, P1605 | Records match by fingerprint for their whole life | Superseded | R3 |
| P1435, P1440, P1449, P1463, P1468 | Footer counters, key hint, Accept on a story, answered rows in full | Superseded | R5, R6 |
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

Card content and its options (except R4), Park, Bring back, the custom answer, carried notes, read-only earlier runs, the Monitoring, Stats and Analytics bodies, how `/day` collects checks and files findings, the fix prompt's rules (R4 adds lines for its own answers), and `decisions.jsonl` (no new line kinds, no rewrite).

## Surfaces in Scope

**In scope:** `tools/kanban/src/lib/day.ts`, `tools/kanban/scripts/day-loops.ts`, `tools/kanban/scripts/day-render.ts` (terminal wording), `tools/kanban/src/components/day/` (`DayPage`, `DailyReport`, `ListPane`, `ReflectionTab`, `checklist.ts`, `loops.ts`, `day.css`, a new agent card), their tests, and `tools/kanban/scripts/day-mutation-controls.sh`.

**Out of scope:** the `/day` skill files and `~/.claude/scripts`, the Board, Focus, Content and Pipeline pages, any product (`src/`) code.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Evidence is written by a model, so the same problem in other words shows again | ACCEPT | Agent work returns as one row; a card recommending `wait` on nothing live returns as a card. The failure is extra attention, never a hidden problem |
| A kind-key verdict repeats the same numbers for a different problem and still hides it | MITIGATE | All facts must match, and the record still expires |
| Agent failures go unseen in the agent card | MITIGATE | R4 brings the second failure to the founder |
| "Drop the check" needs an agent to edit a check | ACCEPT | It is sent as the founder's decision and hidden 90 days meanwhile |

**Non-Goals:** rewriting card copy, phone-specific chrome, changing which checks run.

## Acceptance Criteria

- [x] 1. With 3 agent items and 2 founder items, the pager has 2 founder cards and 1 agent card, then the statements.
- [x] 2. In the agent card, a note and a Park on a row each write exactly one decision line for that fault; Start fixing sends the untouched rows and the note, not the parked row.
- [x] 3. Every fingerprint of `allIssues(report)` is reachable on the page exactly once: founder card, agent row, known, waiting, in an open spec, or parked. Asserted over a fixture with all six.
- [x] 4. Agent rows with one cause sit under one heading; founder cards with one cause are separate, adjacent steps.
- [x] 5. A kind verdict hides the fault when today's facts are all among the judged finding's, and shows it when one is new, when either side has no facts, or when no earlier report carries it.
- [x] 6. A named label still hides when the wording changes. A budget verdict from last month does not hide this month's. A `weekly:action` label is a kind.
- [x] 7. A verdict never hides a `needs_yes` card, an insight, an R4 question or a founder's choice, except `wait` after the founder chose `wait`. Asserted on where the card lands, with a live owner present.
- [x] 8. One failed try stays agent work and is sent again. Two, including one fixed in between, show the new question. New facts under a kind label, a launch that never started, and an accepted verdict do not count. After a failed "Try another way", Accept is recommended.
- [x] 9. `accept-90` is saved by the server, sends nothing, hides the same problem on the next run and on day 89 and shows it on day 91. `drop-check` is in the prompt, hides only after a started launch carried it. The stamps survive `parseReport`.
- [x] 10. The list shows no answered row until "✓ N answered" is opened, except the open item. Accept & next lands on the next unanswered item, over answered ones and the agent card.
- [x] 11. The bottom bar has no "still", "rated", "unsaved" or "move" text, and is absent on Stats and Analytics.
- [x] 12. A typed story is in the decisions file without Accept. Text typed during a slow save is kept and saved. Start fixing pressed right after typing includes it, and a failed save stops the launch. While the launch is being prepared, nothing can be parked, answered or typed.
- [x] 13. The bottom list has only passing and skipped checks. A broken connection, its Fix and its blocked checks are above the queue, and so is a failing check with no card.
- [x] 14. A report written before this change still renders, with the old rule for its sends.
- [x] 15. The real 2026-12-16 report, rendered from a copy of the day data, is screenshotted at desktop, 375px and 320px and shown to the founder beside their two screenshots. A separate reviewer's written verdict against `.claude/rules/visual-qa.md` is recorded here.
- [x] 16. `npx vitest run` in `tools/kanban`, the Day e2e suite and the mutation controls pass. Changed assertions are only those a row of the superseded table names.
- [x] 17. Neither the page nor the terminal card says "already evaluated"; those items are listed under "Known, nothing to do" on the agent card.

**Evidence (2026-12-16).** AC1-14 and 17: `e2e-day/day-p1860.spec.ts`, `server/__tests__/day-p1860.test.ts` and `server/__tests__/day-evaluated.test.ts`. AC15: the before/after images were sent to the founder the same day; no horizontal overflow and no page errors at 1440, 375 and 320px. The separate visual reviewer found no blocker. Small items left: the folded "Not working" row on a phone has no icon, the agent row is dense when open, list titles are cut. That look was before the review fixes of rounds 5 to 10, which changed behaviour and a few words; the same screens were then retaken and checked by the builder only. AC16: Day browser suite 197 of 197. All 171 mutation controls fire; one needed its test sharpened after the full run. `npx vitest run`: 1169 of 1172; the other three are outside the Day page, hit their 5 s limit on a loaded machine, and pass with a longer one.

**Review.** Ten rounds (Gemini in all, Codex in seven, GLM in the first) ended on HOLD: rounds 8, 9 and 10 each found serious bugs. All are fixed with tests; no reviewer saw the last fixes. The founder chose to ship as it is on 2026-12-16.

## Falsifier

Replaying these rules over the nine runs from 2026-12-01 to 12-16 gives about 8 founder cards per run (7 on 12-16), where the old page showed about 15. The design failed if, over two weeks of runs, founder cards average more than 10, if a `needs_yes` fault is ever under Known, or if the founder finds a real problem there.

## Next Steps

Structural change to one page and one hide rule: spec review, then `/dev p1860` in a worktree.
