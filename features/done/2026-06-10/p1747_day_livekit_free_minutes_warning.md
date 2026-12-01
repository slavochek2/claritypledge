---
status: all-done
type: task
rank: 368
workstream: infrastructure
created_date: '2026-11-30'
tags: [day, monitoring, livekit, quota]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: sonnet
exec_effort: medium
driver: heuristic
related:
  - p1746
  - p1711
  - p1578
spec_review_hash: 98a9ad638ca61f86c4cee94d60ed5d44faa971ca9e1c629002ba571a4099ec7c
spec_review_vendors: [codex, gemini, openrouter]
completed_at: 2026-12-01
---

# P1747: `/day` warns before the call service's free monthly minutes run out

## Problem

> Founder framing, verbatim, 2026-11-30, choosing the free plan with an 80% warning: *"Yes, let's do this and we can add to slash day a check on this and put it also into monitoring tab in slash day."*

**Situation:** Calls (P1711) and meeting rooms (P1746) run on LiveKit Cloud's free Build plan. Its
calendar-month participant-minute and downstream-data allowances are **hard caps**: once used up,
new connections fail instead of being charged (`docs/technical/metered-services.md`). Nothing shows
the usage to the founder today. P1711 shipped founder-only under a 2026-11-30 waiver without its
designed monthly pass-refusal guard (tracked in P1750 / INBOX-433), and even once that guard ships
it only stops calls at 90% rather than warning ahead of time.

**Complication:** P1746 caps event meetings at 90 people (out of LiveKit's 100-connection account
limit), and a single full hour would use more than the whole free allowance. If the minutes run out
during the change-lead demo, nobody new can join and anyone who drops cannot come back. The founder
accepted that risk on the condition that it is visible in advance.

**Question:** How does the daily run show LiveKit usage, and warn at 80% of the month's allowance?

## Appetite

Blast radius: low to medium. It touches no customer-facing product code (`src/`), and adds one `/day`
check + step (`scripts/day-cp-checks.tsv`, `scripts/day-cp-steps.tsv`, `.claude/commands/slava/maintain/day-cp.md`),
one parser script (`scripts/livekit-usage-parse.py`), the Step 9d handoff in `~/.claude/commands/day.md`,
one Monitoring source + P1629 check-reconciliation guard in `tools/kanban/` (`day.ts`, `day-render.ts`,
`freePlan.ts`, `MonitoringTab.tsx`), and the LiveKit guard note in `docs/technical/metered-services.md`.
Reversibility: high (all local ops/kanban tooling, no schema or prod changes). Decision density: none.
The threshold (80%, said by the founder in the same conversation when choosing option 1, "stay free,
with a usage warning" at 80%; deliberately not the Supabase check's 70) and placement (`/day` plus
Monitoring) are founder-set.

## Solution

Mirror the existing Supabase free-plan quota check (`day-cp.md` step `cp.w2q`, check `cp.quota`,
P1578, P1629), which already reads a vendor usage page, parses it, records a check and feeds the
Monitoring tab:

1. **Read usage (browser path — RQ1 verified below).** Read the LiveKit Cloud dashboard's
   **Billing** page (`https://cloud.livekit.io/projects/p_/billing` — redirects to the signed-in
   project's Billing page with the `<Month YYYY> Usage` table; verified 2026-12-01 that
   `/settings/quotas` only displays static concurrency caps) through Claude in Chrome in a dedicated
   attest step `cp.w2l` (registered in `scripts/day-cp-steps.tsv`), writing the parser output
   (`--units`) to `/tmp/day-livekit-usage.txt` (refreshed per pass via `usage_of_this_pass` in
   `~/.claude/commands/day.md` Step 9d). Never type credentials or sign in for the founder.
2. **Parse (`scripts/livekit-usage-parse.py`).** Parse the two required calendar-month metered lines
   — **WebRTC participant minutes** and **Downstream data transfer** — each against its allowance,
   for the current calendar month (LiveKit's published billing period for allowances) across the
   whole account (free allowances are shared by all free projects).
   - **Threshold:** default `--warn-pct 80` (env `LIVEKIT_WARN_PCT`, default `80`).
   - **Exit contract:** `0` ok (both required lines present and strictly below `--warn-pct`), `1`
     problem (at least one required line at or above `--warn-pct`), `2` not-run (unreadable/wrong
     page, or a required line is missing while no read line is at or above `--warn-pct`). A partial
     read where one required line is missing **never** exits `0`: if the other required line is
     already `>= warn-pct`, exit `1` (`problem`, naming the missing line in the detail so an active
     overrun is never masked); otherwise exit `2` (`not-run`, naming the missing line).
   - **Structured output (redirect-safe, mirroring `supabase-usage-parse.py`):**
     - `ROW <label> <used> <limit> <pct> <over|under> <ok|low|high>` (exact-ratio decision, truncated
       display `pct`, severity `low` at `>= warn-pct` and `< 100%`, `high` at `>= 100%` on a free
       plan, `low` at `>= 100%` on a paid plan with overage wording).
     - `UNITS <label> <used_unit> <limit_unit>` (when `--units` is passed).
     - `INFO Peak_Concurrent_Connections <used> <limit>` (optional, emitted when the page shows peak
       concurrent connections; displayed in Monitoring, **never** affects exit code or findings).
     - `PLAN <free|paid|unknown>` (detected from page plan text when shown, defaulting to `free` for
       Build / 5,000-minute hard-cap allowances).
     - `RESET <YYYY-MM-DD> <page|calendar-month>` (parsed from the page if shown; otherwise derived
       from LiveKit's published rule — 1st of the next calendar month UTC — and labelled
       `calendar-month`).
     - `USAGE: <ok|problem|not-run> <plain detail>` (on a paid plan at `>= 100%`, explicitly notes
       billed overage rather than a hard-cap cut-off).
3. **Record check & findings (`cp.livekit`, step `cp.w2l`).**
   - Manifest row in `scripts/day-cp-checks.tsv`: `cp.livekit`, step `cp.w2l`, label `LiveKit monthly usage`,
     group `Calls`, severity ceiling `high`, connection `livekit`, `needs_yes` = `yes` (plan switch
     costs money and is always a founder decision, honoring the Non-Goal).
   - Record `"$DAY_STEP" check cp.livekit <ok|problem|not-run> --detail "<USAGE detail>" --step cp.w2l`
     only after writing `/tmp/day-livekit-usage.txt`.
   - File one private finding (`--store private`, `--reading <used>`) per `ROW` ending `over`, with
     `--fault-key livekit:<metric-slug>` and severity from the parser (`low` at 80–99%, `high` at
     `>= 100%` on free plan; `low` with overage wording on paid plan).
   - Emit `conn livekit: ok` or `conn livekit: not-connected — <why>` in the REPORT block (mapped in
     `~/.claude/commands/day.md` Step 9d to `"LiveKit dashboard"` with sign-in URL `cloud.livekit.io`).
   - **P1629 reconciliation guard (`tools/kanban/scripts/day-render.ts`):** if `monitoring` is present
     but `monitoring.livekit` was not collected with both required metrics for this pass, downgrade
     `cp.livekit` (`ok` or `problem`) to `not-run` (preserving agent detail) so the check and
     Monitoring card can never contradict each other.
4. **Monitoring tab (`tools/kanban/`):** add LiveKit as a Monitoring source (`monitoring.livekit`),
   built in `~/.claude/commands/day.md` Step 9d from `/tmp/day-livekit-usage.txt` (via
   `usage_of_this_pass`), showing used versus allowance for both lines, the reset date, plan note
   (free hard cap vs paid overage), optional peak concurrent connections (informational only), and
   `"not read today"` when absent or unread — never as fine.
5. **Registry update:** update the LiveKit Cloud Build plan row's Guard column (and note P1711's
   waived guard status accurately) plus the Ship plan row's Guard column in
   `docs/technical/metered-services.md` to name `cp.livekit` (P1747).

Account usage figures stay private (`.private/docs/usage/` for saved notes, `/tmp/day-livekit-usage.txt`
for the current local `/day` pass — never in public files or public spec evidence).

## Research Questions

1. Does LiveKit Cloud expose project/account usage (participant-minutes, downstream data transfer,
   allowances, and reset date this calendar month) through an API or its CLI (`lk`), and with which
   credential?
   **ANSWERED (2026-12-01 — browser path required):**
   - **LiveKit Cloud API (`https://beta-api.livekit.cloud/v0/openapi`, fetched 2026-12-01, 83 paths):**
     Zero quota, billing, allowance, or monthly usage endpoints (`Project` returns only `id`, `name`,
     `workspaceId`, `createdAt`, `webhooks`; zero `Quota`/`Billing` schemas).
   - **Legacy Analytics API (`https://docs.livekit.io/deploy/admin/analytics-api.md`):** Explicitly
     restricted to **Scale plan or higher** (`"Analytics API is only available to LiveKit Cloud
     customers with a Scale plan or higher"`) and lists sessions rather than monthly allowances.
   - **LiveKit CLI (`lk`, `https://docs.livekit.io/reference/developer-tools/livekit-cli.md`):**
     No billing/quota/usage command; `lk analytics session list/get` wraps per-session observability
     via `--user-auth`.
   - **Billing period & reset rule (`https://docs.livekit.io/deploy/admin/quotas-and-limits.md` + live dashboard check 2026-12-01):**
     *"Included allowances reset on the first day of each calendar month and don't roll over."*
     Live check on 2026-12-01 showed `/settings/quotas` (**Usage and limits**) lists static concurrency/rate limits only; monthly WebRTC participant minutes and downstream data transfer (including `Additional ...` overage rows) live on **`https://cloud.livekit.io/projects/p_/billing`** (**Billing**).

## Decision Criteria

1. **API or browser?** Use an API/CLI only if it returns account-wide monthly participant-minutes,
   downstream data transfer, and their allowances without a new paid feature. Otherwise use the
   browser. *(Decided by RQ1 above: browser path.)*

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| The warning arrives but minutes still run out mid-event | ACCEPT | Founder's choice (2026-11-30): the warning informs a plan switch, it does not prevent the cut-off |
| The dashboard page layout changes and the parser reads nothing (or only one line) | MITIGATE | Missing both lines or missing one while the other is `< 80%` exits `2` (`not-run`); missing one while the other is `>= 80%` preserves exit `1` (`problem`) and names the missing line |
| `/day` is skipped for days before a big event | ACCEPT | The founder runs `/day` daily. A large event is the moment to look |

**Non-Goals**
- Do NOT add an automatic plan upgrade or any spending.
- Do NOT add a per-call or in-app usage guard (product code); this is the operator's warning only.
- Do NOT publish real account usage figures in public files (use synthetic figures in fixtures and public evidence).

## Done-When

- [x] Research Question 1 is answered in this spec, with the verified API/CLI check and the dashboard page URL used.
- [x] A `/day` run (or `cp.w2l` live check + Step 9d render) records `cp.livekit` with this calendar month's used and allowance figures (kept private; never pasted into public files).
- [x] Threshold & severity rules verified on synthetic fixtures (matching the dashboard page structure, zero real account figures): 50% exits `0` (`ok`), 79.9% exits `0`, 80% minutes exits `1` (`low`), 80% downstream data exits `1` (`low`), 100% free plan exits `1` (`high`), 100% paid plan exits `1` (`low` with overage wording), and high peak concurrency never triggers exit `1`; output pasted.
- [x] Unreadable page, wrong page, and partial page (missing one required metric while the other is under 80%) exit `2` (`not-run`), and a partial page with the present metric at 80% exits `1` (`problem`, naming the missing metric); `day-render.ts` downgrades `cp.livekit` to `not-run` when current-pass Monitoring figures are absent; output pasted.
- [x] The Monitoring tab shows a LiveKit source with used versus allowance for both lines, optional peak concurrency (non-warning), and the reset date, and shows `"not read today"` when absent (unit + render tests pass).
- [x] The `docs/technical/metered-services.md` LiveKit rows' guard columns name `cp.livekit` (P1747) and accurately reflect P1711's guard status.

## Related

- P1746 (meeting rooms up to 90 people out of LiveKit's 100-connection account limit, the reason
  this matters), P1711 (calls), P1578 & P1629 (the Monitoring tab, Supabase usage source, and
  check-to-Monitoring reconciliation guard this copies).
