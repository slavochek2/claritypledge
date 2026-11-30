---
status: week
type: task
rank: 368
workstream: infrastructure
created_date: '2026-11-30'
tags: [day, monitoring, livekit, quota]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: sonnet
exec_effort: medium
driver: heuristic
related:
  - p1746
  - p1711
  - p1578
---

# P1747: `/day` warns before the call service's free monthly minutes run out

## Problem

> Founder framing, verbatim, 2026-11-30, choosing the free plan with an 80% warning: *"Yes, let's do this and we can add to slash day a check on this and put it also into monitoring tab in slash day."*

**Situation:** Calls (P1711) and meeting rooms (P1746) run on LiveKit Cloud's free plan. Its
monthly participant-minute allowance is a **hard cap**: once it is used up, new connections fail
instead of being charged (`docs/technical/metered-services.md`). Nothing shows the usage to the
founder today. P1711 shipped an in-product guard (refusing passes at a share of the minutes or
data), which stops calls but does not warn ahead of time.

**Complication:** P1746 allows meetings of up to 90 people, and a single full hour would use more
than the whole free allowance. If the minutes run out during the change-lead demo, nobody new can
join and anyone who drops cannot come back. The founder accepted that risk on the condition that it
is visible in advance.

**Question:** How does the daily run show LiveKit usage, and warn at 80% of the month's allowance?

## Appetite

Blast radius: low to medium. It adds one check to `/day`'s cp half and one source to the Monitoring
tab, and touches no product code. Reversibility: high (a skill-file edit plus one new parser script). Decision density: none.
The threshold (80%, said by the founder in the same conversation when choosing option 1, "stay free, with a usage warning" at 80%; deliberately not the Supabase check's 70) and placement (`/day` plus Monitoring) are founder-set.

## Solution

Mirror the existing Supabase free-plan quota check (`day-cp.md` step `cp.w2q`, check `cp.quota`,
P1578), which already reads a vendor usage page, parses it, records a check and feeds the
Monitoring tab:

1. **Read usage.** First answer Research Question 1. Prefer a vendor API or CLI if one exists, with
   the key read through the keyring helpers if it is a locked credential. Otherwise read the LiveKit
   Cloud dashboard's Usage page with the browser, as the Supabase step does.
2. **Parse** participant-minutes and downstream data transfer, each against its allowance, for
   the vendor's current billing period and its reset date, across the whole account (free
   allowances are shared by all free projects). Peak concurrent connections are shown if the page
   gives them, never warned on with a small parser script that has the same exit contract as
   `supabase-usage-parse.py` (0 ok, 1 problem, 2 not-run).
3. **Record** a `/day` check and a finding when either line is at or over **80%** (severity `low`), `high` at 100% or
   over. If the account is on a paid plan, the allowance read from the page is used, and
   overage is reported, not treated as a cut-off. Unreadable means `not-run`, never `ok`.
4. **Monitoring tab:** add LiveKit as a source, showing used versus allowance for the month and the
   reset date. Not read today shows as "not read today", never as fine.
5. Update the LiveKit registry row in `metered-services.md` (its guard column) to name this check.

Account usage figures stay private (`.private/`), as in the Supabase check.

## Research Questions

1. Does LiveKit Cloud expose project usage (participant-minutes this billing period) through an API
   or its CLI (`lk`), and with which credential? UNVERIFIED. The answer decides step 1's path.

## Decision Criteria

1. **API or browser?** Use the API/CLI if it returns this month's participant-minutes for the
   project without a new paid feature. Otherwise use the browser.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| The warning arrives but minutes still run out mid-event | ACCEPT | Founder's choice (2026-11-30): the warning informs a plan switch, it does not prevent the cut-off |
| The dashboard page layout changes and the parser reads nothing | MITIGATE | Unreadable is `not-run` and visible, as in the Supabase check |
| `/day` is skipped for days before a big event | ACCEPT | The founder runs `/day` daily. A large event is the moment to look |

**Non-Goals**
- Do NOT add an automatic plan upgrade or any spending.
- Do NOT add a per-call or in-app usage guard (product code); this is the operator's warning only.
- Do NOT publish usage figures in public files.

## Done-When

- [ ] Research Question 1 is answered in this spec, with the command or page used.
- [ ] A `/day` run records the LiveKit check with this month's used and allowance figures (kept private).
- [ ] The check fires at 80%: the parser fed a captured page or response edited to 80% (minutes, then data) exits 1 with a finding, and one at 50% exits 0 with none; output pasted.
- [ ] An unreadable page or response records `not-run`, not `ok` (exit code pasted).
- [ ] The Monitoring tab shows a LiveKit source with used versus allowance for both lines and the reset date, and "not read today" when absent.
- [ ] The `metered-services.md` LiveKit row's guard names this check.

## Related

- P1746 (meeting rooms up to 100 people, the reason this matters), P1711 (calls), P1578 (the
  Monitoring tab and the Supabase usage source this copies).
