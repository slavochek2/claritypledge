---
status: all-done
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
pipeline_ran: [create-bug, fix, ship]
date_resolved: 2026-12-19
root_cause: support-agent (P1555) shipped without the per-function deno.json every sibling carries; the hosted bundler does not fall back to the shared map, and the pre-commit deno check did, so the gap passed locally
resolution: added supabase/functions/support-agent/deno.json (byte-identical to siblings); scripts/check-fn-deno-json.sh, run by pre-commit, refuses any function folder whose standard deno.json is not in the index (scripts/test-p1886-fn-deno-json.sh)
spec_review_hash: 0da0addb195642fe941dce3b0f4072216b83c2cb473210cf7cdb0868937a4645
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-18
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
2. `scripts/check-fn-deno-json.sh` reads the **git index**, because the deploy builds from the commit and a map on disk but never staged must fail. Every folder directly under `supabase/functions/` whose name starts with neither `_` nor `.` must have a `deno.json` equal to `{"importMap": "../deno.json", "lock": "../deno.lock"}`, with no extra keys (with `imports` or `scopes` present, Deno ignores `importMap`). The shared `deno.json` and `deno.lock` must exist; their content is the P1563 Deno check's job, which reads the working tree rather than the index (filed as P1887). It runs as one python pass over `git cat-file --batch` in about 0.1 s, so `pre-commit-checks.sh` runs it on every commit, deletion-only commits included, from the copy next to the hook. A problem the commit introduces (absent at HEAD) refuses the commit. A problem the branch already had at HEAD only warns, with the remedy "rebase onto main". Without that, every commit in w8 and w12, two live branches cut before this fix, would be refused once the fix lands on main. `scripts/test-p1563-edge-lock.sh` check 1 now calls the same script.
3. Deploy to TEST and call it; `/push` step 7 then deploys it to prod.

A sweep on 2026-12-19 (`scripts/check-fn-deno-json.sh` run in the main checkout) names only `supabase/functions/support-agent(missing deno.json)`. The same run in every worktree flags only w8 and w12, both as inherited.

**Known limits.** Merges, cherry-picks and rebases do not run pre-commit (true of every gate here), and `git commit --amend` compares against the commit being amended, so a map dropped with `--no-verify` and then carried in that way becomes HEAD and only warns. On a branch whose HEAD already lacks a map, a change that leaves that same problem only warns (one that turns it into a different problem refuses). Neither can break prod once main is clean: changes reach main by cherry-pick, and `/push` step 7 still refuses a broken deploy. A per-function `deno.jsonc` is reported as missing; none exists, and whether the hosted bundler reads one is untested. A function folder committed as a symlink is not checked, and a `deno.json` symlink whose target is literally the standard JSON text passes; an ordinary symlinked `deno.json` is refused. Without `python3` the check cannot run and the hook only warns. The canary does not drive a real `git commit` through the symlinked hook; review ran those paths by hand. The check is local: `--no-verify` or a commit made elsewhere skips it, and `/push` step 7 is then still where it fails, loudly. No pre-deploy test reaches the server-side bundler; the third criterion's prod clause is the only proof of the deploy itself.

## Reproduction (in lieu of /reproduce)

Canary, before the fix: the check-1 rule of `scripts/test-p1563-edge-lock.sh`, run over the real tree, named `support-agent` and exited 1. The commit that created the bug is covered by the canary case "new folder without a map (the P1555 shape): refused". The prod failure itself is the INBOX-594 deploy log line quoted in the Summary.

## Acceptance Criteria

- [x] support-agent deploys to TEST and answers from the function rather than a boot error. Evidence: `scripts/selfhosted/deploy-functions.sh support-agent` exit 0, `probe: support-agent answered 200`; POST with the TEST anon key returned 401 `{"error":"Unauthorized"}`, the function's own body (`_shared/user-call-gates.ts:26`), past its env check. TEST is self-hosted, so this does not exercise the hosted bundler; the third item does.
- [x] Pre-commit refuses a commit that leaves a function folder without its standard `deno.json` in the index, or the shared map or lock missing (left out of the index, deleted, malformed, non-standard or carrying extra keys), and passes on the current tree. A problem inherited from HEAD warns instead. Evidence: `scripts/test-p1886-fn-deno-json.sh` runs the real `scripts/check-fn-deno-json.sh` on throwaway git repos holding the real functions tree from the index, and the real hook block under `set -e`: 33 passed, 0 failed. Run by hand this session the way the hook runs it (`GIT_INDEX_FILE` exported to a scratch repo's index), it left that index unchanged. Through a symlinked hook, the real resolution loop finds the script and a deletion-only commit gets `errors=1`. Controls: removing the HEAD comparison fails 3 cases; turning the hook's exit 3 into an error fails 1; removing the canary's git-env `unset` changes the caller's index and fails 6; the previous `cat-file` reader names 7 folders after a non-blob entry, which the canary refuses.
- [x] support-agent resolves its imports through its own map: `deno check --frozen --config supabase/functions/support-agent/deno.json supabase/functions/support-agent/index.ts` exit 0; `deno test` on `supabase/functions/support-agent/handler.test.ts` 11 passed (both would also pass via the fallback, so they rule out a broken map, not the bug). [post-deploy] `/push` step 7 deploys `support-agent` to prod, and prod lists it at the pushed version. *Verified 2026-12-19: step 7 at ae63cd807 printed `1 deployed, 0 not`; the prod record names support-agent; a POST to prod returned the function's own 401 `{"error":"Unauthorized"}` and OPTIONS 200.*
