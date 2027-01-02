---
status: week
type: task
rank: 492
workstream: infrastructure
created_date: '2027-01-02'
tags: [hosting, cloudflare, deploy, incident]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
---

# P1990: The site moves from Vercel to Cloudflare

## Problem

**Situation:** claritypledge.com is a static Vite build plus four small server functions (`api/`), hosted on Vercel's free plan.
**Complication:** Vercel paused the account on 2026-12-31 for exceeding a free-plan allowance, so every page answers 402. A paused free account does not resume by itself. `Vercel` is also a required check on `main`, so nothing can be pushed.
**Question:** How do we get the site back, on a host where page traffic cannot switch it off, with every step reversible?

> Founder framing, verbatim: *"ok lets do cloud flare"* and *"if needed direct changes etc.. make sure things are reversible"*

## Appetite

Blast radius: high (every page, link previews, the security headers, and email if the DNS copy is wrong). Reversibility: high up to the nameserver change, slow (hours to two days) after it. Decision density: low; the founder chose Cloudflare and approved installing `wrangler` on 2027-01-02.

## Invariants

- `vercel.json` stays the one source of redirects, rewrites and headers. Tests already assert the security policy against it (decisions 2026-10-01 [technical], P1385). The new host reads it; nobody keeps a second copy.
- Community invite links never appear in the repo or in `vercel.json`; they stay an environment value (`JOIN_BASKETBALL_URL`).
- The promote to `main` waits on the production host's own build of the same commit (P1885). The required check is swapped, never just removed.
- Every DNS record except the site's own exists at Cloudflare, with the same value, before the nameservers change.

## Solution

1. **One Worker in front of the static build.** It applies `vercel.json` in Vercel's order (redirects, headers by request path, files, rewrites) and runs the four existing `api/` handlers through a small adapter, so the handlers stay unchanged and Vercel stays usable as a fallback.
2. **Files that cannot need a rule skip the Worker.** `/assets/*`, icons and fonts are served directly, which Cloudflare does not count. Only page addresses and `/api/*` run code. Security headers for the directly served files come from a `_headers` file generated from `vercel.json` at build time.
3. **Source maps are not uploaded** with the site; the Sentry upload during the build is unchanged.
4. **Release name and preview mode** in the build also read Cloudflare's commit and branch variables.
5. **Test address first.** The Worker runs on its `workers.dev` address, marked noindex. The founder opens it on a phone in Thailand before any DNS change.
6. **Push checks.** The promote waiter and the "is it live" check learn Cloudflare's build result. The ruleset is saved, then `Vercel` is replaced by Cloudflare's check, after that check has been seen both passing and failing.
7. **DNS.** Import the exported zone, compare record by record, then the founder changes the nameservers. The wildcard is replaced by named records for the hosts that are really used.

The opening-size limit (P1587) runs inside the build, so it moves with it.

## Alternatives Considered

- **Pay for Vercel Pro:** restores the site at once, recurring cost. Rejected by the founder in favour of moving directly.
- **Firebase Hosting:** no nameserver change, but traffic is billed and credit coverage is unconfirmed. Fallback if Cloudflare is slow from Thailand.
- **Generate Cloudflare's own rule files only, no Worker on pages:** those files cannot match by visitor type or case-insensitively, so link previews and the noindex rules would break.

## Migration Plan

Build and verify locally → test address → founder phone check → Cloudflare builds from GitHub → check swap (founder approves) → push → DNS import and comparison → nameserver change (founder) → verify site, sign-in, link previews, email.

## Rollback Plan

- Before the nameserver change: delete the Worker; nothing public changed.
- After it: put the previous two nameservers back at the registrar. The old zone stays untouched and a dated export is kept privately. This returns the site to the paused host, which then also needs its plan upgraded.
- Ruleset: restore from the saved copy.

## Data Integrity Check

Each record of the exported zone is queried at Cloudflare's nameservers before the change and must match, except the site's own address records and the wildcard.

## Cost Budget

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Worker requests | `page openings + app-update checks (1 per resume, at most 1/min; 1 per 30 min open)`; files = 0 | `active users x the left cell` | `pages opened by the smoke specs x 1` |
| Egress | not billed | not billed | not billed |
| Log lines | 0 on success; 1 per failed preview or short link | failures only | 0 |
| Worker CPU | `1 rule lookup + 1 handler` per request, measured before launch | as left | as left |

1. **Fits the plan limit today?** Yes: page openings per day = `active users per day x openings per user`, compared with the daily free allowance in the registry row; files are outside it.
2. **At 10x?** Fits. Beyond that the named upgrade is Workers Paid.
3. **What the user sees at the limit:** page addresses answer 429 until midnight UTC, while files keep working. It resets daily, not after 30 days.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A page or preview exceeds the free plan's CPU time per request | MITIGATE | Measure on the test address; rules compile once at start |
| Slow from Thailand | MITIGATE | Founder's phone check before DNS; Firebase is the fallback |
| A mail record is lost in the DNS copy | MITIGATE | Record-by-record comparison against the export |
| The mail host rotates its signing key after the move | MITIGATE | Compare published keys with the mail host's after the move; note the manual copy in the infra doc |
| A bot flood uses the daily allowance | ACCEPT | Resets at midnight UTC; the paid plan is the way out |
| Edge functions refuse the test address (origin allowlist) | ACCEPT | Production's origin is unchanged; those flows are checked after the switch |

**Non-Goals**
- Do NOT move ladischenski.com or the other sites on the Vercel account.
- Do NOT delete the Vercel project, its settings or the old DNS zone.
- Do NOT change what any page, redirect or header does.

## Pre-deploy Checklist

- [ ] Worker variables set: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `JOIN_BASKETBALL_URL`, `SENTRY_CSP_REPORT_URL` if it is set today
- [ ] Build variables copied by name from the Vercel project
- [ ] Ruleset saved, then swapped with the founder's approval
- [ ] DNS comparison clean; the host used by the Android test build has a decision (named record or moved)

## Done-When

- [ ] Every redirect, rewrite and header rule in `vercel.json` gives the same answer through the Worker, proven by a test that derives its cases from the file and fails when one rule is broken on purpose
- [ ] The four server functions answer on the test address: event link preview for a crawler, normal page for a person, short link, invite link, report sink
- [ ] Opening a page on the test address makes no Worker request for files, seen in the Worker's own request count
- [ ] Worker CPU time for a page and for a preview is measured and under the free limit
- [ ] The founder opened the test address on a phone in Thailand and accepted the speed
- [ ] A commit whose build fails on Cloudflare is refused by the promote, seen once
- [ ] Every non-site DNS record matches at Cloudflare's nameservers. `[post-deploy]` after the nameserver change: the site answers 200, sign-in works, a mail arrives in and out

## Related

P1885 (promote waits on the build) · P1859 (is it live) · P1587 (opening size) · P1870 and P1917 (release name, preview builds) · P1385 (security policy tests) · P1738 (Android test host)
