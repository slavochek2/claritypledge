---
status: all-done
type: task
rank: 389
created_date: '2026-12-04'
tags: [alerts, ci, monitoring, selfhosted]
disclosure: public
intent: cold-start
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: sonnet
exec_effort: medium
completed_at: 2026-12-04
---

# P1791: Producer-freshness tolerances match what GitHub cron actually delivers

Filed by a subagent from the lead session's brief; the founder's own words were not available to it, hence `intent: cold-start`.

## Problem

`scripts/alert-escalator.mjs` mails "[cp-ops] N stalled producer(s)" to ops@ whenever a producer workflow's newest run is older than its `max_age_hours` in `.github/alert-registry.json` (3h hourly, 8h 6-hourly, 25h daily). Those tolerances assume GitHub fires cron on time. It does not, so the mail is noise and the self-hosted TEST server is in practice checked about once a day.

**Cause (measured 2026-12-04, `gh run list`, 30 days):** nothing in the workflows suppresses runs. Every `selfhosted-health.yml` run in history (118) is `schedule/success`; none cancelled or skipped; workflow state `active`; no job-level `if`; the concurrency group does not cancel. GitHub delivers this repo's scheduled runs best-effort, for every producer, whatever the cron:

| workflow | cron | runs/30d | longest gap |
|---|---|---|---|
| selfhosted-health | hourly | 90 | 26.7h |
| prod-health-smoke, csp-smoke | 6-hourly | 70-72 | 29.0h |
| auth-canary, edge-smoke, cron-health | 6-hourly | 59 | 28.7-28.9h |
| check-deploy-drift, backup-staleness, db-backup | daily | 29 | 31.0-31.5h |
| stranded-signups | daily | 29 | 32.5h |

The hourly job never ran more than 5 times a day since it was added (2026-10-28) and has run once a day since 2026-12-01. Daily jobs start up to ~12h late (drift ran 2026-11-25 16:57 for `0 6`), not 40-70 min. Every tolerance in the registry, not only the three noticed, is under what GitHub delivers.

## Appetite

Small: registry values, one test, one workflow comment.

## Solution

1. Every `workflow-last-run` tolerance becomes 36h: measured worst gap (32.5h) plus margin. The registry `_note` records why the number is not the cron cadence.
2. `scripts/test-alert-escalator.mjs` pins it: every registry entry (read from the registry, not listed) must exceed 32.5h; a 31h-old run of every producer is not stalled; a 40h-old one still alerts.
3. `selfhosted-health.yml` keeps its hourly cron (more requested slots measurably yield more deliveries: 90 vs 29 runs/30d), with a comment saying it is not hourly in practice.

**[FOUNDER DECISION: production monitors too.]** Review round 1 (2026-12-04): the five production checks (auth-canary, prod-health-smoke, edge-smoke, csp-smoke, cron-health) are also delivered about once a day by GitHub, so their 8h tolerance only ever fired on healthy runs; 36h removes that false alarm but does not make production checks run more often. Whether production needs a reliable trigger is the founder's call, same options as below.

**[FOUNDER DECISION: is daily-ish monitoring of the TEST server enough?]** If not, hourly needs a trigger outside GitHub cron. Options, none built here:
- A. Cloud Scheduler job (pattern already used: `tx-job-janitor`, `transcribe-room-sweep`) calling GitHub `workflow_dispatch`. Needs a new GitHub token stored in GCP: a new credential and failure mode.
- B. A timer on another always-on host calling the same dispatch. Same token cost, plus a host to watch.
- C. Accept ~daily (this spec). Zero new runtime units.
Recommendation: C for a TEST server; revisit if a TEST outage goes unnoticed for a day and costs work.

## Risks / Non-Goals

- ACCEPT: A producer that truly stops is now detected after 36h instead of 3-25h. The earlier detection was never real: it fired on healthy producers, so it was ignored.
- DEFER: If GitHub delivery degrades further (December already shows 1/day for the hourly job), 36h will false-alarm again; the test constant is the number to re-measure.
- Non-Goal: No change to escalator code or to the issue-age checks.

## Done-When

- [x] Every `max_age_hours` in `.github/alert-registry.json` is 36, with the measured reason in `_note`.
- [x] `node scripts/test-alert-escalator.mjs` exits 0, and exits non-zero when one tolerance is set back to 3h.
- [x] `bash scripts/test-escalator-exit-codes.sh` exits 0.
- Post-push check (not a ship gate; cannot be observed before the push, filed in docs/process-learnings.md): after ship and push, the next `alert-escalator.yml` run sends no "stalled producer" mail while every producer has run within 36h.


## Evidence (2026-12-04)

- Registry: all 10 `workflow-last-run` entries read 36 (python dump in the main session).
- `node scripts/test-alert-escalator.mjs`: 33 passed, 0 failed; with one tolerance at 3h it exits 1 (2 P1791 tests fail); with one at 999h it fails the new 48h upper bound (32 passed, 1 failed).
- `bash scripts/test-escalator-exit-codes.sh`: exit 0.
- Review: /finish two rounds, verdict FINISH (Gemini ok both rounds, GLM ok round 1, Codex failed/missing on usage limit).
