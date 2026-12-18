---
status: all-done
type: task
rank: 50
workstream: infrastructure
created_date: '2026-12-18'
tags: [privacy, push, git-ops, gates]
disclosure: public
pipeline_ran: [create-spec, fix]
drafted_by: opus
exec_model: opus
exec_effort: low
driver: anomaly
completed_at: 2026-12-18
---

# P1877: Run the allowlist co-commit guard locally before the staging push

## Problem

> **Founder framing, verbatim:** "now this push doesn't work again. Is there something to fix to be sustainably so it works all the time?"

The required `audit-privacy` check re-scans a push with the allowlists as they are on `origin/main`
(privacy-scan.yml, "Allowlist co-commit guard"). An allowlist entry added in the same push as the
text it covers is refused. Nothing local ran that check, so the refusal surfaced only after a staging
push and a full CI run. On 2026-12-18 the P1521 tests added a `.privacy-email-allowlist` entry with
the test addresses it covered: two red runs on `staging/doc-b8105979d`, push blocked.

## Appetite

Small: one script and one call in each of `push-docs` and `ship-to-prod`.

## Solution

`scripts/check-allowlist-cocommit.sh <base> <tip>` mirrors the CI step: skip when neither
allowlist changed; otherwise scan `<base>..<tip>` in a throwaway repository that borrows this one's
objects, with the scanner taken from `<base>` and both allowlists replaced by their `<base>` copies.
It is not a linked worktree: there the scanner finds `.private/`, which CI does not have, and refuses
ranges CI accepts. `push-docs` and `ship-to-prod` call it as step 1a, before `main.lock` and the
staging push. Exit 1 (the server would refuse) and 3 (could not check) both stop the push, with
different messages. If the script or `origin/main` is missing, the push warns and goes on.

## Risks / Non-Goals

- Not a replacement for the server check, which stays the boundary (P919).
- It costs a few seconds, and only when an allowlist changed in the range.
- It does not move the check to commit time. A commit can still co-commit an entry and its text;
  it is now caught at push time in seconds instead of after CI.

## Done-When

- [x] The refused range (b0e059b15..b8105979d) exits 1 locally, matching CI runs 50205052416 and 50205152403 (`scripts/test-p1877-allowlist-cocommit.sh`: ok, rc=1)
- [x] An allowlist change with no newly covered text passes (a2f70fc39: rc=0), and a range without an allowlist change is not triggered (rc=0)
- [x] A mutant that skips the base-allowlist swap lets the refused range through (built by the test on each run)
- [x] `bash -n scripts/git-ops.sh` passes; both push paths call the guard before `main.lock`
- [x] An unknown base SHA or a crashed scanner exits 3, never 0 or 1; the scan does not see `.private/`
- [x] Both push paths stop on 1 and 3 with different messages, and warn when the guard cannot run
