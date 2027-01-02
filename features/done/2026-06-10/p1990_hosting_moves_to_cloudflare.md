---
status: all-done
type: task
rank: 492
workstream: infrastructure
created_date: '2027-01-02'
tags: [hosting, cloudflare, deploy, incident]
disclosure: public
pipeline_ran: [create-spec, inline, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
completed_at: 2027-01-02
---

# P1990: The site moves from Vercel to Cloudflare

## Problem

**Situation:** claritypledge.com is a static Vite build plus four small server functions (`api/`), hosted on Vercel's free plan.
**Complication:** Vercel paused the account on 2026-12-31 for exceeding a free-plan allowance, so every page answers 402. A paused free account does not resume by itself. `Vercel` is also a required check on `main`, so nothing can be pushed.
**Question:** How do we get the site back, on a host that cannot switch the whole account off for a month, with every step reversible?

> Founder framing, verbatim: *"ok lets do cloud flare"* and *"if needed direct changes etc.. make sure things are reversible"*

## Appetite

Blast radius: high (every page, link previews, the security headers, and email if the DNS copy is wrong). Reversibility: high up to the nameserver change, slow (hours to two days) after it. Decision density: low; the founder chose Cloudflare and approved installing `wrangler` on 2027-01-02.

## Invariants

- `vercel.json` stays the one source of redirects, rewrites and headers. Tests already assert the security policy against it (decisions 2026-10-01 [technical], P1385). The new host reads it; nobody keeps a second copy.
- Community invite links never appear in the repo or in `vercel.json` (decisions 2026-11-01 [technical]).
- The promote to `main` waits on the production host's own build of the same commit (P1885). The required check is swapped, never just removed.
- Every DNS record except the site's own exists at Cloudflare, with the same value, before the nameservers change.

## Solution

1. **One Worker in front of the static build** (`scripts/cloudflare/`). Cloudflare's own page handling is off (`html_handling` and `not_found_handling` are `none`), or it would turn page addresses into redirects. The Worker applies `vercel.json` in Vercel's order (redirects, headers by request path, files, rewrites) and runs the three existing `api/` handlers through a small adapter, so the handlers stay unchanged and Vercel stays usable as a fallback. A later header rule replaces an earlier one, redirects answer 307 or 308 and keep the visitor's query.
2. **Plain-file folders skip the Worker.** `assets`, `audio`, `banners`, `fonts`, `icons`, `sounds` and `support-videos` are served directly, which Cloudflare does not count and keeps serving at the daily limit. Everything else runs code: pages, `/api/*`, `sw.js`, the manifest, slide decks. The folders' headers come from a `_headers` file generated from `vercel.json` at build time. A file asked for on `www` in those folders is served, not redirected.
3. **Source maps are not published.** `.assetsignore` leaves them out; the Sentry upload during the build is unchanged.
4. **One build script** (`scripts/cloudflare/build.sh`): runs on Cloudflare only, installs with `--ignore-scripts` as today, names the release after the commit, and on branch builds drops the Sentry token and only injects (P1917).
5. **Test address first.** The Worker runs on its `workers.dev` address, marked noindex by the Worker. The founder opens it on a phone in Thailand before any DNS change. Sign-in, preview images and the edge functions point at the real domain, so they are checked after the switch.
6. **Push checks.** The required check becomes `Workers Builds: claritypledge`. Cloudflare uses that one name for branch and production builds, and `/push` promotes the same commit, so a green check never means "live". `check-prod-deploy.sh` says live only when the production page itself names the commit. The ruleset is saved, then `Vercel` is replaced, after Cloudflare's check has been seen passing and failing on a staging branch. The branch that carries the script changes lands with the swap.
7. **DNS.** Import the exported zone with proxying off, compare record by record, then the founder changes the nameservers. Once the zone is active: remove the imported apex, `www` and wildcard web records, attach the apex and `www` to the Worker, wait for the certificate, verify. The wildcard is replaced by named records for the hosts that are really used. Email Routing and bot blocking stay off.

The opening-size limit (P1587) runs inside the build, so it moves with it.

## Alternatives Considered

- **Pay for Vercel Pro:** restores the site at once, recurring cost. Rejected by the founder in favour of moving directly.
- **Firebase Hosting:** no nameserver change, but traffic is billed and credit coverage is unconfirmed. Fallback if Cloudflare is slow from Thailand.
- **Generate Cloudflare's own rule files only, no Worker on pages:** those files cannot match by visitor type or case-insensitively, so link previews and the noindex rules would break.

## Migration Plan

Build and verify locally → test address → founder phone check → connect GitHub, staging branch seen green and red → check swap and push (founder approves) → DNS import and comparison → nameserver change (founder) → zone active → attach apex and `www` → certificate → verify site, `www`, sign-in, link previews, email. No migration marked `requires-frontend` ships before the last step: until then nothing counts as live.

## Rollback Plan

| Stage reached | Way back |
|---|---|
| Test address only | Delete the Worker. Nothing public changed |
| Check swapped | Remove Cloudflare's check from the ruleset first, keep the nine GitHub checks, revert the script commit. Putting `Vercel` back blocks every push while that account is paused |
| A bad release | Return to the previous Worker version, which Cloudflare keeps |
| DNS or email wrong after the switch | Fix the record at Cloudflare, or put the previous two nameservers back. This rescues DNS, not the site: the old host is still paused. Caches can take up to two days |
| Cloudflare unsuitable | Keep DNS there and point the apex and `www` at a working host; minutes, not days |

The old zone stays untouched (whether the mail host keeps serving it after the change is unverified) and a dated export is kept privately.

## Data Integrity Check

Each record of the exported zone is queried at Cloudflare's nameservers before the change and must match, except the site's own address records and the wildcard.

## Cost Budget

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Worker requests | `page openings + app-update checks (1 per resume, at most 1/min; 1 per 30 min open) + 21 on a first visit (app shell and deck fonts) + crawler, short-link and report requests`; the other 201 files of a first visit = 0 | `active users x the left cell` | `pages opened by the smoke specs x 1` |
| Egress | not billed | not billed | not billed |
| Log lines | 0 on success; 1 per failed preview or short link | failures only | 0 |
| Worker CPU | `1 rule lookup + 1 handler` per request, measured before launch | as left | as left |
| Supabase | 1 read per crawler preview or short link; Cloudflare does not cache Worker answers, Vercel kept previews 5 min | `previews per hour x 1` | `previews opened x 1` |
| Build minutes | none | none | `pushes per month x 2 builds x about 2 minutes`, against 3,000 |

1. **Fits the plan limit today?** Yes so far: about 3,300 requests on 2027-01-02, the day of the move, mostly our own tests, against 100,000 a day. The formula: `daily visitors x requests per visitor + bot requests` against the limit. Bot traffic is unknown because the old host's request breakdown is unreadable, so the count is read again after the first week. Build minutes fit: a green staging build took 122 seconds (2027-01-02), and December had 156 pushes to `main`, so at two builds a push about 640 of the 3,000 minutes a month; retries and a production build's source-map upload come on top.
2. **At 10x?** Depends on that count. The named upgrade is Workers Paid ($5 a month).
3. **What the user sees at the limit:** page addresses answer Cloudflare's error 1027 until midnight UTC, while files keep working. It resets daily, not after 30 days.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A page or preview exceeds the free plan's CPU time per request | MITIGATE | Measure on the test address; rules compile once at start |
| Slow from Thailand | MITIGATE | Founder's phone check before DNS; Firebase is the fallback |
| A mail record is lost in the DNS copy | MITIGATE | Record-by-record comparison against the export |
| The mail host rotates its signing key after the move | MITIGATE | Compare published keys with the mail host's after the move; note the manual copy in the infra doc |
| Slide-deck videos and sounds: Cloudflare ignores partial-download requests | MITIGATE | Play one sound and one video on an iPhone at the test address |
| A bot flood uses the daily allowance | ACCEPT | Resets at midnight UTC; the paid plan is the way out |
| Cloudflare gives every branch build the Sentry upload token before the build script can drop it | ACCEPT | Only the founder's pushes start builds, limited to `staging/*`; the same commits reach production |
| A missing file in a direct folder answers 404 without the site's security headers | ACCEPT | An empty 404 has nothing to protect |
| One log record per request would pass the free plan's daily log limit | MITIGATE | Per-request records are off; only our own lines and errors are kept |
| Edge functions refuse the test address (origin allowlist) | ACCEPT | Production's origin is unchanged; those flows are checked after the switch |

**Non-Goals**
- Do NOT move ladischenski.com or the other sites on the Vercel account.
- Do NOT delete the Vercel project, its settings or the old DNS zone.
- Do NOT change what any page, redirect or header does. One exception, founder 2027-01-02: `/basket` and `/basketball` and their handler are deleted ("delete basketball"). The Android app's link list keeps both paths, so no app release is needed.

## Pre-deploy Checklist

- [x] Worker runtime secrets set: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `SENTRY_CSP_REPORT_URL` if wanted; still there after a second deploy
- [x] Build variables set by name, `SKIP_DEPENDENCY_INSTALL=1`, Node pinned to 22; the Sentry upload token is on the production build only. Cloudflare refuses a `staging/*` filter on branch builds (2027-01-02), so every pushed branch builds; only `staging/` branches are pushed here
- [x] Ruleset saved, then swapped with the founder's approval (2027-01-02: one check replaced, the other nine and every other setting unchanged)
- [x] DNS comparison clean (2027-01-02: 18 name and type pairs asked at both nameservers, 17 the same, and the apex differs as intended)
- [x] The host used by the Android test build (`app-test`) has a decision (founder, 2027-01-02): it moves to Cloudflare when Android testing next needs it. Until then it still points at the old host and answers 402; no member uses it

## Done-When

- [x] Redirects, rewrites and headers from `vercel.json` give the hand-written expected answers, every rule in the file compiles, and seven deliberate breaks of the Worker each fail the test (2027-01-02: 30 tests pass; each break failed 1 to 12 of them; restored, 30 pass)
- [x] On the test address: event preview for a crawler, app page for a person, short link with its utm kept, 404 for a missing script and for every source map, exactly one security policy on a story page (2027-01-02: all seen; 402 map addresses answered 404)
- [x] Files in the direct folders answer without the Worker's noindex mark on the test address, pages carry it (2027-01-02: one file from each of the seven folders, and three page addresses)
- [x] Worker CPU time: 99th percentile over 200 page and 200 preview requests is under 10 ms (2027-01-02, live site: 6 ms over the half hour that held 200 page requests and 350 sent as a crawler, of which 200 reached the preview code; no errors)
- [x] The founder opened the test address on a phone in Thailand and accepted the speed (2027-01-02: "works continue")
- [x] A commit whose build fails on Cloudflare cannot reach `main`: one staging branch built green, one without the build script ended red on the same check, and the ruleset requires that check (read back 2027-01-02). `[post-deploy]` the refusal itself is seen the first time a real build fails; no broken commit is pushed to provoke it
- [x] Every non-site DNS record matches at Cloudflare's nameservers, the mail signing keys equal the mail host's, and the apex and `www` answer over https (2027-01-02). `[post-deploy]` a Google and an email sign-in complete, and a mail to and from the ops address arrives

## Related

P1885 (promote waits on the build) · P1859 (is it live) · P1587 (opening size) · P1870 and P1917 (release name, preview builds) · P1385 (security policy tests) · P1738 (Android test host)
