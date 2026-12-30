---
status: in-progress
type: bug
severity: medium
rank: 491
workstream: infrastructure
created_date: '2026-12-30'
tags: [review-gate, stop-hook, receipts]
disclosure: public
delivery_stage: dev
pipeline_ran: [create-bug, fix]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
---

# P1984: A file reviewed in one work folder is asked for again in another

## Problem

A review receipt is stored under the worktree it was written in. When the same content sits in another worktree or on main, the receipt
check says "not reviewed", and the Stop hook blocks the session. During P1945 it named one file of another session's worktree after
almost every message, although exactly that content had been reviewed the day before.

> Founder, verbatim (2026-12-30), to the question whether this may be fixed: *"yes do all rest"*

The same fault was described the same day after P1973 ([decisions.md](../docs/decisions.md), 2026-12-30, "A file reviewed in a worktree
is asked for a second review when it lands on main unchanged"), as a proposal.

## Root Cause

`unreviewed()` in `scripts/review_receipt.py` looks up `<worktree>::<path>` only. The key is per worktree on purpose: another
worktree's version of a file must not void a review here.

## Appetite

- **Blast radius:** the review gate of every session.
- **Reversibility:** high, one script.
- **Decision density:** none open; the founder approved the change.

## Solution

A file also counts as reviewed when the newest record of its path in any worktree is a review of exactly this content. The key stays per
worktree.

The proposal allowed this only for a checkout with no record of the file at all. That leaves the case above blocked: that worktree held
older reviews of the same path. "The newest record anywhere" is as strict about old content put back, and covers both.

## Invariants

- Content nobody reviewed never passes.
- Old content put back after a newer review, here or in another worktree, is asked for again.
- A founder's waiver counts only in the worktree it was given for.
- Content a round read and found a serious bug in is never borrowed, whichever came first, the bug or the review. A bug found in borrowed content
  also takes back the receipt it was borrowed from.
- A checkout never borrows content it moved on from, nor anything older than its own latest record of that file. Once a serious bug was found
  in a file there, that file needs its own review there, as before.
- Another worktree's different version does not void a review here.
- A founder's skip is recorded for a borrowed file too, so it holds after the lender's next review.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Two worktrees review different versions of a file in turn, so the older one is asked for again on main | ACCEPT | The behaviour before this change |
| Content whose bug was later disproved stays unborrowable | ACCEPT | It is asked for once more; rare |
| Worktrees on an old branch run their own old copy of the script | ACCEPT | They ask once too often, as before, until they update |

**Non-Goals**

- Do NOT change what a review needs, or how a receipt is written.
- Do NOT accept content because it equals a commit.

## Acceptance Criteria

- [x] The same content reviewed in another worktree passes the check and the Stop hook (`scripts/test-p1505-review-gate.sh`)
- [x] Each invariant has a test (same file; the bug that takes a borrowed pass back: `scripts/test-p1766-stop-rule.sh`)
- [x] The new checks fail on the code before the change, and on the first version of it where the review found a gap (run 2026-12-30)
- [x] The file that kept raising the alarm passes: `review_receipt.py check` on it exits 0 (2026-12-30)

## Related

- [P1505](done/2026-06-10/p1505_end_of_build_review_standard.md), [P1766](done/2026-06-10/p1766_review_rounds_stop_by_evidence.md): the gate and the rule that takes a receipt back
