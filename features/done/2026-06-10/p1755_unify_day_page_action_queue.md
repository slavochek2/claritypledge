---
status: all-done
superseded_by: p1860
type: story
rank: 374
workstream: kanban
created_date: '2026-12-01'
tags: [day-page, daily-report, issues, checklist, decision-queue]
disclosure: public
pipeline_ran: [create-spec, dev]
drafted_by: gemini
exec_model: sonnet
exec_effort: medium
driver: anomaly
spec_review_hash: 1819369ee0539fe0c3c4204d6268e868768c9038ba3f573a0e92a02553a5baf3
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-01
---

# P1755: Elevate all failing health checks into first-class decision cards on the Day page

## Problem

**Situation:** The Day page (`http://localhost:9050/day`, rendered by `DailyReport.tsx`) displays two panels:
1. The **top card pager (`.d-issues` / `IssueCard`)**, displaying prioritized cards with decision radio options (`Give to the agent`, `Park: stop asking until I bring it back`, or custom options), which feed directly into the bottom bar's `Start fixing` action.
2. The **bottom checklist (`Checklist.tsx`)**, which lists diagnostic outcomes (`34 clean · 6 found problems · 4 failed to run`) but provides no direct decision or fix controls.

**Complication:** Currently, checks reporting `problem`, `not-run`, or `unproven` that lack an explicit founder-decision configuration are classified into the secondary `agent.items` list or left as passive checklist rows. The founder observes a split: the checklist ("Screen 1" / diagnostic status) shows critical operational failures (e.g. broken tests, unmonitored services, scraper sync failures) without actionable choices, while the card deck ("Screen 2" / decision pager) shows only a few routine housekeeping items (e.g. uncommitted files or parked worktrees). The founder's decision capacity is constrained because the failures that matter are not presented as actionable cards.

> Founder framing, verbatim: "Inside the daily report, there is the... I call it 1, and then there is this, and then I call it 2. Screen 1 is not actionable, there are no actions for me to choose from, and screen 1 for me is just I want to succeed and so what didn't succeed and that means my decisions needs to go up, don't you think?"

## Appetite

- **Blast radius:** Low to Medium — touches `tools/kanban/src/lib/day.ts`, `tools/kanban/src/components/day/DailyReport.tsx`, and `tools/kanban/scripts/day-render.ts`. No database migrations, no external API changes.
- **Reversibility:** High — pure frontend React and rendering script logic; git revertable.
- **Decision density:** Low — UX pattern is standard: every non-passing check gets a standard 2-option card (`Give to the agent` [recommended] vs `Park: stop asking until I bring it back`).

## Invariants

- Exactly 1 card is created per failing check fingerprint (`fp`). No arbitrary check bundling that breaks fingerprint persistence or `~/.claude-day` decision stores.
- Every card in the main deck MUST present explicit options (`Give to the agent` as the recommended pre-selection, and `Park: stop asking until I bring it back`).
- Decisions made on these cards must cleanly flow into the existing `Start fixing` dispatch mechanism.
- Passing checks (`status: ok`) MUST NEVER be promoted to the card deck.
- Checks already covered by a broken connection keep their connection's `Fix` control (`Reconnect first`) rather than duplicating into per-check cards (preserving P1609 / `day-loops` behavior).

## Solution

1. **Card Generation in `day-render.ts` and `day.ts`:**
   - Modify the issue extraction logic in `day-render.ts` (and client-side fallback in `day.ts`) so that all checks evaluated with `status === 'problem'`, `'not-run'`, or `'unproven'` are included in the primary `issues` array.
   - For any check issue that does not define custom options, attach the canonical options:
     - `label: "Give to the agent"` (`recommended: true`)
     - `label: "Park: stop asking until I bring it back"`
2. **Pager Inclusion in `DailyReport.tsx`:**
   - Update `DailyReport.tsx` so that `p.issues` includes all promoted check issues in the main card pager.
   - Remove the filtering that hides non-founder-specific failure cards inside the collapsed secondary `AgentWork` accordion.
3. **Checklist Click-to-Jump:**
   - In `Checklist.tsx`, verify that clicking any non-passing check row triggers `onJump(fp)` to immediately open that specific check's card in the card viewer with its options selected.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Large number of failure cards increases pager length | ACCEPT | If 10 checks fail, the founder needs to see all 10 to decide to delegate or park them |
| Decision state loss across runs | MITIGATE | Preserve the stable `check:<check-id>` or finding fingerprint so `~/.claude-day` decisions remain keyed correctly |

**Non-Goals:**
- Do NOT alter any CLI runner scripts in `~/.claude/scripts/` (e.g. `day-gates.sh`, `day-step.sh`).
- Do NOT add a client-side "Re-run" button or background job runner; action execution remains delegated via `Start fixing`.
- Do NOT remove or alter the structure of passing rows in the bottom checklist.

## Acceptance Criteria

- [x] Every check in `/day` reporting `problem`, `not-run`, or `unproven` appears in the main Cards pager (`.d-issues`).
- [x] Every promoted failure card displays `Give to the agent` (pre-selected by default) and `Park: stop asking until I bring it back`.
- [x] Clicking any non-passing check in the bottom checklist (`Checklist.tsx`) opens its corresponding card in the main deck via `onJump(fp)`.
- [x] Unit tests in `tools/kanban/src/components/day/__tests__/` or `tools/kanban/server/__tests__/day.test.ts` assert that problem/not-run checks are mapped into the primary actionable issues list.

## Known Limitations

- Legacy hand-crafted report JSON with `needs_yes: true` and Park-only `options` shows `Give to the agent` via the `toView` fallback (still blocked from auto-dispatch by `isAgentWork`'s `needs_yes` guard; `day-render.ts` emits `PROD_OPTIONS` for all newly rendered reports).
- Rapidly failing a `Park` save and then succeeding on a different card's write before clicking `Start fixing` clears the single-slot `inFlightWrite` guard (the failed `Park` write still displays its `"Not saved"` toast).
