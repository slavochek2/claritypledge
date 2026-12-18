---
status: all-done
type: task
rank: 437
workstream: foundation
created_date: '2026-12-18'
tags: [push, ci, deploy, bundle]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
spec_review_hash: 5927f98cb2169d60b677742d6df322a3d73e56f285b4ff88391c2e8b9b6e2257
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-18
---

# P1885: The promote to main waits on Vercel's build of the same commit

## Problem

> Founder, verbatim: "we continue to have problems with push … we fixed, now we fixed again and this is the third time, how do we avoid fixing the fourth time … are we adding complexity without making it more reliable"

**Situation:** `/push` (`git-ops.sh push-docs`) pushes local `main` to a `staging/*` branch, waits for every required check in main's ruleset, then promotes the same SHA to `main`. Vercel builds every pushed branch and reports the result on the commit as a **commit status** with context `Vercel`. The build fails when the code every opening downloads passes 480 KB gzip (P1587, `src/pwa/entry-size-budget.ts`).

**Complication:** On 2026-12-18 `/push` landed `58bf6781a`. Vercel built the staging branch at 13:33Z and reported `failure` (481.6 KB) at 13:34Z. The promote went ahead about 25 minutes later, Vercel's production build failed the same way, and the live site kept the previous version. This is the fourth production build in four days that failed on this budget after it was already on `main` (2026-12-15 P1856, 2026-12-16 twice, 2026-12-18). The waiter (`scripts/lib-required-checks.sh`, `evaluate_check_context`) reads only **check-runs**. `Vercel` is a status and is not in the ruleset, so nothing waited on it. No GitHub workflow runs `vite build`.

**Why the earlier fixes did not hold:** each one added a check *beside* the promote. P1859 reports a failed production build *after* landing, and P1877 added a local guard. The gate itself never waited on the one signal that decides whether production updates. So every fix moved where the failure showed up and the failure still happened. Since the 2026-12-16 ruling, previews measure what production ships, so the staging build's own status is the right oracle: same builder, same budget, already running, no new process.

**Question:** Make the promote, server-side, refuse a SHA whose Vercel build failed. Then get the current entry back under budget so production can update.

## Appetite

Blast radius: medium-high. Every push to `main` goes through the changed waiter and ruleset, and a wrong verdict either blocks all pushes (fail closed, visible) or lets a failed build through (today's state). Reversibility: high. Removing `Vercel` from the ruleset and reverting one function restores today's behaviour. Decision density: zero. The founder delegated the design ("up to you, I don't want to be involved"), and raising the budget is explicitly *not* chosen.

## Solution

**Order matters (review finding):** main is over budget right now, so steps 1 and 2 land and Vercel's build of main goes green *before* step 3 changes the ruleset. Otherwise every push, docs included, is refused.

1. **The entry goes back under 480 KB.** `prepareOrgAutoJoin` (`src/auth/org-auto-join.ts`) loads `moveLocalPrepPartsToAccount` with a dynamic import inside its existing async body, wrapped so a failed load never blocks the join. The callee already catches its own errors (`prep-local-parts.ts` `try/catch`), so the wrap covers only the new failure: the chunk itself not loading. Measured with a local production-equivalent build: 478.6 KB before, 473.3 KB with the import gone. Local builds read about 3 KB under Vercel's, so the judge is Vercel's own logged size. The limit stays where it is. Because this file sits on the email sign-in path, the P1086 real-email run (`REAL_MAIL=1`) comes before the push.
2. **The waiter reads commit statuses too.** When a required context has no check-run on the SHA, `evaluate_check_context` reads that context from the **combined** status endpoint (`commits/<sha>/status?per_page=100`, the newest status per context, which is what GitHub enforces). `success` passes, `failure`/`error` fail, and `pending` or absent waits. **No push-epoch staleness rule for statuses:** a build verdict is a function of the commit, so an older status on the same SHA is still valid, and a re-push that Vercel does not rebuild must not wait forever. Check-runs keep priority and their evaluation is unchanged. `REQUIRED_CHECKS_FALLBACK` is synced to the live ruleset (9 checks plus `Vercel`; it lists 3 today).
3. **`Vercel` becomes a required status check** in `main-privacy-gate`, **pinned to the Vercel app (integration_id 8329)** so a token-posted status cannot satisfy it. The other nine checks are kept exactly as they are (all pinned to 15368). `push-docs` and `ship-to-prod` derive their wait-list from the ruleset (P1290), so they wait on it with no list to edit, and GitHub refuses (GH013) a push to main whose SHA lacks a green Vercel status. Rollback: remove that one entry with the same API call, and drop `Vercel` from the fallback list in the same change.
4. **`/push` text:** step 5 says a red `Vercel` means the build of this exact commit failed, and gives `npx vercel inspect <url> --logs`. Step 5.5 keeps its after-landing check, because a production-only failure is still possible.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Vercel never reports a build, so every push times out | MITIGATE | Docs-only commits do get built (verified on `b8105979d`); the timeout names `Vercel`; one API call removes the rule |
| A transient Vercel failure (`error`) blocks a push | ACCEPT | Visible and retryable; a silently stale production is today's state |
| A production-only env difference passes the preview and fails production | MITIGATE | Step 5.5 stays; previews carry the Sentry code since 2026-12-16 |
| A second build of the same SHA posts `pending` between the waiter's green and the promote, so GitHub refuses with GH013 | ACCEPT | Needs a second branch push of the same SHA in that window; the refusal is loud and the re-run passes |
| Vercel build quota | ACCEPT | No new builds: Vercel already builds every staging branch and every main push today |
| The server-side pin is enforced for commit statuses | ACCEPT, UNVERIFIED | Seen positively only (the real push); a negative test would mean pushing a red SHA at main |
| The waiter matches a check-run by name, not by app, while the ruleset is pinned to 8329 | ACCEPT | No check-run named `Vercel` exists today; GitHub's own gate still enforces the pin |
| `gh` errors in the poll read as "absent" and wait out the timeout | DEFER | Pre-existing for check-runs; not changed here |

**Non-Goals**
- Do NOT raise `ENTRY_GZIP_LIMIT_BYTES`. That is a founder decision (decisions.md 2026-12-15/16).
- Do NOT add a GitHub workflow that runs `vite build`. It would be a second builder that can disagree with Vercel's.
- Do NOT change how check-runs are evaluated.
- Do NOT change the auth flow beyond the one dynamic import, and do NOT touch `src/auth/index.ts`.
- Do NOT restructure `push-docs` or `/push` beyond the step 5 and 5.5 text.

## Invariants

- The promote to `main` never happens while any ruleset-required context is red, pending or missing on the SHA (P1290 fail-closed). An empty wait-list still refuses.
- A check-run, when present, decides its context. A status is read only when no check-run with that name exists.
- A failure in moving local prep parts never blocks an org join (P1076 contract in `org-auto-join.ts`).

## Done-When

- [x] Tests feed the waiter a `Vercel` commit status with no check-run: `failure` refuses, `error` refuses, `success` promotes, `pending` then `success` waits then promotes, absent then `success` waits then promotes, and an old `success` older than the push epoch still promotes. Control: the `success` case times out against the unchanged `lib-required-checks.sh`. — `scripts/test-p1885-vercel-status-gate.sh` 19 passed, 0 failed (also: an old or same-second red holds, a fresh red refuses, a status never answers a non-allowlisted context); the unchanged library fails 14 of 19; a `/statuses` mutant fails 11; a `<` mutant fails the same-second case. `[post-deploy]` a real `/push` after the ruleset change logs `waiting for [..., Vercel]`, promotes only after `Vercel` is green, and step 5.5 reports live.
- [x] A check-run and a status with the same name: the check-run decides. — canary Part 2.
- [x] The existing `scripts/test-p1290-required-checks-poll.sh` cases still pass unchanged. — 59 passed, 0 failed (one expectation updated to the 10-item fallback).
- [x] Vercel's own build of the fix commit reports the entry under 480 KB, with the logged size recorded here. — pre-deploy half: local production-equivalent build 474.0 KB (was 478.6; local reads about 3 KB under Vercel). `[post-deploy]` record Vercel's logged size of the pushed SHA.
- [x] The P1086 real-email sign-in run passes on TEST with the change, and the org-join unit tests pass, including a failed dynamic load that still joins. — `REAL_MAIL=1 e2e/real-mail-sign-in.spec.ts` 1 passed; `src/tests/p1885-org-auto-join-lazy.test.ts` 4 passed (incl. a module that never arrives); `p1549-join-gate.test.tsx` 15 passed; `e2e/p1076-org-invite-link.spec.ts` passed. `e2e/p1549-join-learning.spec.ts` fails the same 6 tests on unchanged `main` (pre-existing, not this change).
- [x] A test compares `REQUIRED_CHECKS_FALLBACK` with the live ruleset's contexts (the fallback may lead by `Vercel` only until step 3 lands). — `scripts/test-p1885-fallback-matches-ruleset.sh`: exit 0 with `ALLOW_VERCEL_LEAD=1`, exit 1 without it today, exit 1 on a stale 2-item control. `[post-deploy]` `gh api repos/:owner/:repo/rules/branches/main` lists `Vercel` pinned to 8329 alongside the nine existing checks, and the test passes without the flag.

## Related

P1859 (after-landing production check) · P1290 (wait-list derived from the ruleset) · P1587 (entry-size budget) · P1854 (page speed beyond opening) · P919 (server-side push authorization) · decisions.md 2026-12-16 (previews measure what production ships)
