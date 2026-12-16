---
status: all-done
type: bug
rank: 375
severity: high
workstream: infrastructure
created_date: '2026-12-16'
tags: [performance, deploy, p1587]
disclosure: public
pipeline_ran: [create-bug, fix, ship]
drafted_by: opus
driver: anomaly
completed_at: 2026-12-16
---

# P1856: The app size limit stops every production deploy

## Problem

P1587 added a build check that fails when the code every opening downloads passes 460 KB compressed. The first two
production deploys that carried it failed at 465.2 and 466.0 KB, so nothing merged after P1587 went live (P1811 and
P1812 included). Every preview of the same commits passed. The live site stayed up on the previous build.

## Root Cause

Only production has `VITE_SENTRY_DSN`. Without it the bundler dropped the error-reporting start-up code from the main
file, about 48 KB compressed. The limit was set from builds without it (400.3 KB recorded for P1587), so it was never
compared with what production ships. Proven by building the same commit both ways: 416.7 KB without, 464.7 KB with.

## Solution

- The limit is 480 KB (founder, 2026-12-16). The target stays 450 KB; getting there is P1854's work.
- `src/main.tsx` keeps the error-reporting code in every build, so previews and local builds measure what production
  ships. Without a DSN it does nothing.

## Acceptance Criteria

- [x] A build without the DSN and one with it measure the same: 464.7 KB and 464.8 KB, both under the limit.
      `[post-deploy]` the production deploy succeeds and claritypledge.com serves the new main file.
- [x] A build over the limit still fails: exit 1 with the limit set to 450 KB and no DSN.
- [x] A test fails if the error-reporting code can be dropped from a build again
      (`src/tests/p1587-installed-launch.test.ts`).

## Known limitation

A future bundler that evaluates the array lookup in `src/main.tsx` could drop the code again while the test stays green.

## Related

P1587 · P1854 · [decisions.md](../../../docs/decisions.md) 2026-12-15 (P1587, correction 2026-12-16)
