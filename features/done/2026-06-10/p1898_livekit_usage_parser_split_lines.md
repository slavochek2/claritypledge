---
status: all-done
type: bug
rank: 444
severity: medium
workstream: infrastructure
date_reported: '2026-12-22'
date_resolved: '2026-12-22'
root_cause: A Billing amount split over lines was read from the number line only
resolution: The unit is taken from the next line, an amount with no unit is never read, and an unreadable Additional row makes the total unknown
created_date: '2026-12-22'
drafted_by: sonnet
exec_model: sonnet
exec_effort: medium
tags: [day, monitoring, livekit, quota]
disclosure: public
pipeline_ran: [create-bug, reproduce, fix, ship]
reproduce_artifact:
  test_file: scripts/test-p1747-livekit-usage-parse.sh
  root_cause: "A Billing row amount split over lines was read from the number line only; an unreadable Additional row was skipped silently"
  confidence: high
  surfaces_in_scope: [split-data-rows, split-minutes-unit, unreadable-additional-row]
  surfaces_deferred: []
  reproduced_at: 2026-12-22
completed_at: 2026-12-22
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

- An amount with no unit is never read, for data or for minutes.
- The overall verdict for a total that may be too low is never `ok`. If the part that was read is already over the warning line, the answer stays `problem`.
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

When a row's number stands alone, on the row line or the line below, join it with a unit word found on the next line. Drop the `min` default for Billing rows. Treat an `Additional` row that cannot be read as a gap in that metric's total.

When the total is unknown and nothing read is over the warning line, the parser prints only the `USAGE:` line. The Monitoring card is built from the figure lines, and would otherwise show the low total as fine beside a `not-run` check.

The `/day` step `cp.w2l` needs no change: the command, exit codes and status mapping are the same.

## Acceptance Criteria

- [x] A fixture with the split layout in `scripts/fixtures/p1747/` fails before the fix and passes after it (`billing-split.txt`: exit 2 `not-run` before, exit 0 `ok` after)
- [x] A split `Additional ... data transfer` row above zero is added to the total (`billing-split-additional.txt`: 38 plus 6 reads 44 of 50)
- [x] A bare data number with no unit still reads `not-run`
- [x] `scripts/test-p1747-livekit-usage-parse.sh` passes (198 passed, 0 failed)
- [x] A minutes number with no readable unit reads `not-run`, and one with `hr` below it is read as hours
- [x] An unreadable `Additional` row makes the total unknown, also when its page repeats another project's figures
- [x] An unknown total under the warning line prints only the `USAGE:` line
- [x] The `/day` step `cp.w2l` was checked and needs no change

## Known Limits

- The ratio-style Usage page branch does not join split amounts. `/day` reads the Billing page only, and a split ratio reads `not-run`.
- When another metric is already over the line, a metric with an unreadable `Additional` row still shows its included figure; the `USAGE:` line says the real total may be higher.
- A minutes number followed by a word that is not a unit reads `not-run`. So does a unit printed on one line with its price, or an amount below a row line that carries other text.
