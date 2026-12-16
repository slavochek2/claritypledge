---
status: week
type: task
rank: 405
workstream: infrastructure
created_date: '2026-12-11'
tags: [email, newsletter, mail-health, founder-setup]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: sonnet
exec_effort: medium
driver: heuristic
---

# P1829: Mail health and the email setup left open on P1815

## Problem

P1815 (email preferences) shipped its Settings switches, the stop page and the "Your events" wording.
The founder chose to ship what was done and move the rest here: the daily mail-health check has
never run on GitHub, the newsletter switch has no Ghost key, and several founder-owned setup steps
and decisions are open.

> Founder framing, verbatim: *"i don't see anything with newsletters but do we need it or we just ship it as this"*

## Appetite

Low blast radius: founder setup and post-deploy checks; the code is already on main from P1815.
Reversible (keys and DNS can be changed). Decision density: three founder decisions (below).

## Solution

Carry the items below to done. Most are founder actions; the agent verifies each one afterwards.

[FOUNDER DECISION: the reminders' tier, the newsletter subdomain, and the terms wording.]

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Newsletter switch stays hidden until the Ghost key is set | ACCEPT | By design: no key means no switch, no error |
| Mail-health alert path unproven until the workflow runs | MITIGATE | Force one bad value after the secret is set and confirm the alert issue opens |

Non-Goals: do NOT change P1815's Settings or stop-page behaviour here.

## Done-When

- [ ] The daily mail-health workflow runs on GitHub with the statistics secret, prints one line per
      subdomain, and a forced bad value opens the ops alert issue; `/day` shows the latest run.
- [ ] /emails/stop with a valid ticket, on prod: both kinds checked, chats unchecked, "Stop the
      checked emails" shows the done message.
- [ ] Newsletter switch turned off and on with the founder's own account, seen on Ghost's member page.
- [ ] Founder decisions above recorded in this spec.

## Pre-deploy Checklist

- [ ] Ghost custom integration "App newsletter switch" created; its Admin key set as
      `GHOST_ADMIN_API_KEY` on prod (and TEST to test) through the keyring (set by the founder).
- [ ] The email plan allows the sending domains needed; DNS for each new subdomain added and verified.
- [ ] If newsletters move: Ghost's mail settings point to the new subdomain.
- [ ] Repair two outdated mail tests (found by P1850): `p1178-reproduce`'s second test expects a signature that now waits for an emailed link (P1487); the deployed part of `p1225_mail_rate_limits` reads a terms row no longer written there (P1768).
- [ ] Decide the provider's limit of 100 emails a day, shared by TEST and production (P1850, found 2026-12-16).
- [ ] The daily check gets its numbers through [P1850](p1850_mail_counts_function_and_test_address_guard.md); no provider key is created.
- [ ] Terms version bumped on prod.

## Related

- P1815 (predecessor; these items were moved from its Pre-deploy Checklist and Acceptance Criteria at ship).
