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
resolution: added supabase/functions/support-agent/deno.json (byte-identical to siblings); pre-commit now refuses a staged function without the standard deno.json (scripts/test-p1886-fn-deno-json.sh)
---

# P1886: support-agent cannot deploy: its function folder has no deno.json

## Summary

`/push` step 7 (P1732) could not deploy `support-agent` to prod on 2026-12-18 at bf6d9c944. Supabase refused to bundle `supabase/functions/support-agent/index.ts:10` with `Relative import path "@supabase/supabase-js" not prefixed`. Filed from INBOX-594.

## Root Cause

Every function imports `@supabase/supabase-js` without a prefix, and each folder resolves that name through its own `deno.json`, which points `importMap` at the shared `supabase/functions/deno.json`. All 37 other function folders carry a byte-identical copy (one md5 across all 37). `support-agent`, added by P1555 (5b215f8f7), has none. Supabase's bundler does not fall back to the parent folder's `deno.json`, so it cannot resolve the bare name.

Nothing local caught it. The pre-commit Deno check (`scripts/pre-commit-checks.sh:2921-2922`, P1563) falls back to the shared `supabase/functions/deno.json` when a function has no `deno.json` of its own, so `deno check` passes locally on exactly the setup that the deploy rejects.

## Reproduction Steps

1. On main at bf6d9c944 or later, before this fix: `ls supabase/functions/support-agent/` shows no `deno.json`.
2. Deploy the function to any Supabase project: `supabase functions deploy support-agent --project-ref <ref>`.
3. Observe: the bundle fails with `Relative import path "@supabase/supabase-js" not prefixed`.

**Reproduction rate:** 100%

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
2. Add a pre-commit guard: every `supabase/functions/<fn>/index.ts` (excluding `_shared`) must have a sibling `deno.json`. Prove the guard fails without the file and passes with it.
3. Deploy to TEST and call it; then let `/push` step 7 deploy it to prod.

A sweep of all function folders on 2026-12-18 found `support-agent` to be the only one without the file.

## Reproduction (in lieu of /reproduce)

Canary, before the fix: the `scripts/test-p1563-edge-lock.sh` check-1 loop over the real tree printed `MISSING: support-agent`, exit 1. The prod failure itself is the INBOX-594 deploy log line quoted in the Summary.

## Acceptance Criteria

- [x] `supabase functions deploy support-agent` to TEST succeeds, and a request to the TEST endpoint returns a response from the function rather than a boot error. Evidence: `scripts/selfhosted/deploy-functions.sh support-agent` exit 0, `probe: support-agent answered 200`; POST with the TEST anon key returned 401 `{"error":"Unauthorized"}`, the function's own body (`_shared/user-call-gates.ts:26`), past its env check. TEST is self-hosted, so this does not exercise the hosted bundler; the third item does.
- [x] Pre-commit refuses a function folder that has `index.ts` but no `deno.json` (failure shown with a non-zero exit), and passes with the current tree. Evidence: `scripts/test-p1886-fn-deno-json.sh` runs the guard block extracted from the real `pre-commit-checks.sh` on a copy of the real tree: present → 0, support-agent's removed → non-zero naming it, wrong map → non-zero; exit 0 overall.
- [x] support-agent resolves its imports through its own map: `deno check --frozen --config supabase/functions/support-agent/deno.json supabase/functions/support-agent/index.ts` exit 0; `deno test` 11 passed. [post-deploy] `/push` step 7 deploys `support-agent` to prod, and prod lists it at the pushed version.
