---
status: week
type: bug
rank: 444
severity: medium
workstream: infrastructure
date_reported: '2026-12-22'
created_date: '2026-12-22'
drafted_by: sonnet
exec_model: sonnet
exec_effort: medium
tags: [day, monitoring, livekit, quota]
disclosure: public
delivery_stage: create-bug
pipeline_ran: [create-bug]
---

# P1898: The daily LiveKit usage check reads not-run when the page text splits amounts over lines

## Summary

`scripts/livekit-usage-parse.py` (P1747) cannot read the live LiveKit Cloud Billing page when the browser's page text puts each table amount on several lines: the number, then the unit, then the price. Seen 2026-12-22 on both free projects. Filed from INBOX-606.

## Root Cause

A Billing row whose amount is on a later line is read from the next non-empty line only. That line holds a bare number. A minutes row defaults a bare number to `min`, so it parses. A data row has no default, so it is dropped, and the unit on the line after is never read.

The same code has two related gaps, both reproduced with made-up numbers on 2026-12-22:

- A split minutes row whose unit is `hr` is read as minutes, so usage is under-reported 60 times and the check says `ok`.
- An `Additional ...` overage row whose amount cannot be read is skipped with no trace, so the total can be too low and the check says `ok`.

## Invariants

- A data amount with no unit is never assumed to be GB or any other unit.
- A total that may be too low is never reported as `ok`. If the part that was read is already over the warning line, the answer stays `problem`.
- The repo is public: fixtures and this spec carry made-up figures only.

## Reproduction Steps

1. Save a page text where each amount is split, for example `4` on one line and `GB` on the next.
2. Run `python3 scripts/livekit-usage-parse.py --today 2026-12-22 <file>`.
3. Observe exit 2 and `USAGE: not-run partial LiveKit read (missing Downstream data transfer)`.

**Reproduction rate:** 100%

## Expected Behavior

The split layout reads the same as one row per line, including `Additional` rows.

## Actual Behavior

`not-run`. With several projects the message is `the shared total is unknown: the page of <project id> is missing Downstream data transfer`.

## Affected Files

- `scripts/livekit-usage-parse.py`: `parse_page`, the Billing row branch and the `Additional` fold.
- `scripts/test-p1747-livekit-usage-parse.sh` and `scripts/fixtures/p1747/`.

## Severity

**Medium.** The check fails closed, so nothing false is shown in the reported case, but the founder gets no usage warning until it is fixed.

## Fix Approach

When the line after a row is a bare number, join it with a unit word found on the line after that, before any default unit applies. Treat an `Additional` row that cannot be read as a gap in that metric's total.

## Acceptance Criteria

- [ ] A fixture with the split layout in `scripts/fixtures/p1747/` fails before the fix and passes after it
- [ ] A split `Additional ... data transfer` row above zero is added to the total
- [ ] A bare data number with no unit still reads `not-run`
- [ ] `scripts/test-p1747-livekit-usage-parse.sh` passes
