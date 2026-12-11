---
status: all-done
type: task
rank: 342
workstream: growth
created_date: '2026-12-09'
tags: [pricing, costs, metered, report]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: sonnet
exec_effort: medium
driver: heuristic
completed_at: 2026-12-11
---

# P1823: A monthly report of what each user actually costs

## Problem

**Situation:** P1794's pricing rests on estimates (its Cost Budget): $0.005 per microphone-minute of transcription, a fraction of a cent per Mirror reply, calls priced at LiveKit's paid plan. The margin target is variable cost of at most about 30% of the $29 price, and the yearly plan already sits at about 35% to 38% on those estimates.

**Complication:** No one has measured what a real user costs. P1794 accepted the yearly margin "for now" and named this report as what decides whether yearly allowances drop. P1822 (enforcement) must not set limits on estimates alone.

> Founder brief, 2026-12-09: *"File the limits-and-upgrade-prompts spec and the monthly cost report as follow-ups."* P1794 Done-When: *"a Sonnet subagent collecting Gemini and LiveKit usage, so measured costs replace the Cost Budget estimates before limits are enforced."*

**Question:** Once a month, what did transcription, Mirror replies and calls cost in total and per active user, split free and paying, and how does that compare with P1794's estimates?

## Appetite

- **Blast radius:** low. A read-only report; it changes no product behaviour.
- **Reversibility:** high.
- **Decision density:** one founder decision (where the report goes).

## Solution

1. **A monthly run** (a Sonnet subagent, as P1794 says) that reads usage it can already reach: transcription and Mirror usage from the app's own records, Gemini spend per key through `/slava:util:ai-keys`, and LiveKit minutes through the existing `/day` reader (`scripts/livekit-usage-parse.py`; no API exists on the free plan, decisions.md 2026-12-01).
2. **Per-user figures:** total cost divided by active users, and the heaviest users' cost, split free and paying once P1822's plan record exists (all users before then).
3. **Comparison with P1794's Cost Budget:** each estimated unit cost against the actual one, and the paying user's cost as a share of the monthly price and of the yearly price per month (P1794 Cost Budget), flagging any share above 30%.
4. **Output:** a file in the private usage folder (`.private/docs/usage/cost-report-YYYY-MM.md`), run and relayed by `/monthly` step 2.7. Founder decision 2026-12-11 (chose the recommended option over the /day report and an email). Figures stay private (account usage and spend never go in a public file).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| LiveKit's billing page changes and the reader fails | ACCEPT | The `/day` reader fails closed; the report says calls are unknown rather than zero |
| Per-user cost is noisy at today's handful of users | ACCEPT | Report the counts beside the averages; no decision rests on one month |

**Non-Goals**
- Do NOT change prices or limits; the founder decides from the report.
- Do NOT add new usage tracking to the product; read what exists, and name any gap.

## Done-When

- [x] One month's report exists with total and per-active-user cost for transcription, Mirror replies and calls, each figure showing its arithmetic. Evidence: November 2026 report written 2026-12-11 by `scripts/monthly-cost-report.py` to the private usage folder; calls were unreadable for November, so total and per-user print as a labelled floor ("at least"), per the next items.
- [x] The report compares each of P1794's estimated unit costs with the measured one. Evidence: transcription per minute (chat voice bill / recorded minutes), Mirror reply each, calls at the Ship rate; Clarify drafts measured for the first time (P1794 had it UNVERIFIED). `scripts/test-p1823-cost-report.sh` 16/16.
- [x] Any data the report could not read is named in the report, not left out. Evidence: a live run with a broken query printed "Database not read: ..." and UNKNOWN figures; the test proves an unread source never prints as zero.
- [x] The founder decision on where it goes is recorded here (Solution 4).

## Gaps found (read what exists, name the gap)

- Live-room transcription records no audio length, per user or in total: only its bill is known, so it has no measured per-minute rate and cannot be split per user.
- The live transcription key is also used by agent tooling, so its bill overstates.
- LiveKit gives one account total, no split per user; past months can be read only if the Billing page's Statements show them.
- Credits currently cover the Gemini bills; the report uses gross cost (what is owed once credits end).

## Cost Budget

The run makes no metered calls of its own beyond one Sonnet subagent pass a month and the reads above (the Gemini spend check and the LiveKit page read are free). Estimate: one subagent pass a month; any measured figure goes in `.private/`.

## Related

- P1794 (pricing page and its Cost Budget), P1822 (plan record and enforcement), P1747 (LiveKit usage reader), P1742 (cheaper transcription).
- decisions.md 2026-12-01 (LiveKit usage read from the billing page; no free-plan API). `docs/technical/metered-services.md`.
