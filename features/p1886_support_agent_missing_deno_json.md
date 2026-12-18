---
status: in-progress
type: bug
rank: 436
severity: high
workstream: infra
date_reported: 2026-12-18
created_date: 2026-12-18
drafted_by: opus
exec_model: opus
exec_effort: high
tags: [edge-functions, deploy, deno, support-agent]
disclosure: public
delivery_stage: fix
pipeline_ran: [create-bug, fix]
date_resolved: 2026-12-19
root_cause: support-agent (P1555) shipped without the per-function deno.json every sibling carries; the hosted bundler does not fall back to the shared map, and the pre-commit deno check did, so the gap passed locally
resolution: added supabase/functions/support-agent/deno.json (byte-identical to siblings); scripts/check-fn-deno-json.sh, run by pre-commit, refuses any function folder whose standard deno.json is not in the index (scripts/test-p1886-fn-deno-json.sh)
spec_review_hash: f1ecf42b8f412049ba48542b459448c4d1e90f79d5a708148935edf63ccb9655
spec_review_vendors: [gemini, openrouter]
---

# P1886: support-agent cannot deploy: its function folder has no deno.json

## Summary

`/push` step 7 (P1732) could not deploy `support-agent` to prod on 2026-12-18 at bf6d9c944. Supabase refused to bundle `supabase/functions/support-agent/index.ts:10` with `Relative import path "@supabase/supabase-js" not prefixed`. Filed from INBOX-594.

## Root Cause

Every function imports `@supabase/supabase-js` without a prefix, and each folder resolves that name through its own `deno.json`, which points `importMap` at the shared `supabase/functions/deno.json`. All 37 other function folders carry a byte-identical copy (`md5 -q */deno.json | sort | uniq -c` → `37 a14bca16…`). `support-agent`, added by P1555 (5b215f8f7), has none. The prod deploy (`supabase functions deploy`, bundled server-side when Docker is not running) failed on it; the local Docker bundler (`edge-runtime bundle`, image v1.74.3) bundles support-agent with or without the file, so it finds the parent map and does not reproduce this.

`scripts/test-p1563-edge-lock.sh` check 1 enforces exactly this rule and fails on the tree, but no gate runs it. The gate that does run, the pre-commit Deno check (`scripts/pre-commit-checks.sh`, P1563), falls back to the shared `supabase/functions/deno.json` when a function has none, so it passed on the setup the deploy rejects.

## Reproduction Steps

1. On main at bf6d9c944 or later, before this fix: `ls supabase/functions/support-agent/` shows no `deno.json`.
2. Deploy the function to any Supabase project: `supabase functions deploy support-agent --project-ref <ref>`.
3. Observe: the bundle fails with `Relative import path "@supabase/supabase-js" not prefixed`.

**Reproduction rate:** observed once, in the prod deploy log (INBOX-594). Steps 2-3 were not re-run: the server-side bundler is reachable only by deploying to a hosted project, and hosted TEST needs a founder decision (`docs/technical/hosted-test-parity.md`).

## Expected Behavior

`support-agent` bundles and deploys like its siblings, and a function folder with no `deno.json` is refused at commit time rather than at deploy time.

## Actual Behavior

The deploy fails, so prod runs no `support-agent` or an older one, and `/day` reports it as stale.

## Affected Files

- `supabase/functions/support-agent/` — missing `deno.json`
- `scripts/pre-commit-checks.sh:2921-2922` — the fallback that hides the gap locally

## Severity

**High.** One function cannot be deployed at all, and the gap is invisible until a prod deploy.

## Fix Approach

1. Add `supabase/functions/support-agent/deno.json`, byte-identical to its siblings.
2. `scripts/check-fn-deno-json.sh`: every folder directly under `supabase/functions/` not starting with `_` (the check-1 set) must have, **in the git index**, a `deno.json` with `importMap: ../deno.json` and `lock: ../deno.lock`, and the shared `deno.json` and `deno.lock` must be in the index too. The index, because the deploy builds from the commit: a map on disk but never staged must fail. One python pass over `git cat-file --batch`, about 0.1 s, so `pre-commit-checks.sh` runs it on every commit, using the copy next to the hook. Every commit, because the hook's `STAGED_FILES` leaves deletions out and a commit that only deletes a map must fail too.
3. Deploy to TEST and call it; `/push` step 7 then deploys it to prod.

A sweep of all function folders on 2026-12-18 (`scripts/check-fn-deno-json.sh` run in the main checkout) names only `supabase/functions/support-agent(missing)`.

**Known limits.** The check is local: `--no-verify` or a commit made elsewhere skips it, and `/push` step 7 is then still where it fails, loudly. No pre-deploy test reaches the server-side bundler; the third criterion's prod clause is the only proof of the deploy itself.

## Reproduction (in lieu of /reproduce)

Canary, before the fix: the check-1 rule of `scripts/test-p1563-edge-lock.sh`, run over the real tree, named `support-agent` and exited 1; `scripts/check-fn-deno-json.sh` run in the main checkout before this branch ships prints `supabase/functions/support-agent(missing)`, exit 1. The prod failure itself is the INBOX-594 deploy log line quoted in the Summary.

## Acceptance Criteria

- [x] support-agent deploys to TEST and answers from the function rather than a boot error. Evidence: `scripts/selfhosted/deploy-functions.sh support-agent` exit 0, `probe: support-agent answered 200`; POST with the TEST anon key returned 401 `{"error":"Unauthorized"}`, the function's own body (`_shared/user-call-gates.ts:26`), past its env check. TEST is self-hosted, so this does not exercise the hosted bundler; the third item does.
- [x] Pre-commit refuses a commit whose index lacks a function's standard `deno.json` or the shared map (not staged, deleted, malformed or non-standard), with a non-zero exit, and passes on the current tree. Evidence: `scripts/test-p1886-fn-deno-json.sh` runs the real `scripts/check-fn-deno-json.sh` on throwaway git repos holding the real functions tree, and runs the real hook block on a deletion-only commit: 16/16 pass. Controls: the main checkout exits 1 naming support-agent; a mutant hook gated on `STAGED_FILES` gives `errors=0` on the deletion-only commit, which the test refuses.
- [x] support-agent resolves its imports through its own map: `deno check --frozen --config supabase/functions/support-agent/deno.json supabase/functions/support-agent/index.ts` exit 0; `deno test` on `supabase/functions/support-agent/handler.test.ts` 11 passed (both would also pass via the fallback, so they rule out a broken map, not the bug). [post-deploy] `/push` step 7 deploys `support-agent` to prod, and prod lists it at the pushed version.
