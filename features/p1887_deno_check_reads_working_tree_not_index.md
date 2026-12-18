---
status: week
type: bug
rank: 437
severity: medium
workstream: infra
date_reported: 2026-12-19
created_date: 2026-12-19
drafted_by: opus
exec_model: opus
exec_effort: high
tags: [edge-functions, pre-commit, deno, supply-chain]
disclosure: public
delivery_stage: create-bug
pipeline_ran: [create-bug]
---

# P1887: The pre-commit Deno check reads the working tree, so a broken staged map or lock can pass

## Summary

The P1563 Deno type check in `scripts/pre-commit-checks.sh` runs `deno check --frozen --config <fn>/deno.json` against files on disk. The deploy builds from the commit. So a corrupt `supabase/functions/deno.lock`, or a shared `deno.json` that drops an alias, can be staged while a valid copy sits on disk, and the commit passes. Found by Codex in P1886's third review round. It is the same disk-versus-index class P1886 fixed for per-function `deno.json`.

## Root Cause

`pre-commit-checks.sh` builds `DENO_CHECK=(deno check --frozen --config "$DENO_CFG" "$f")` (about line 2925) with `DENO_CFG` and `$f` as working-tree paths. Deno reads the files from disk, never the index.

## Reproduction Steps

From Codex's P1886 round-3 report (not re-run in this filing session):

1. In a throwaway repo with the real functions tree committed, run `printf 'broken\n' > supabase/functions/deno.lock && git add supabase/functions/deno.lock`.
2. Restore the valid copy on disk only: `git show HEAD:supabase/functions/deno.lock > supabase/functions/deno.lock`.
3. Run the Deno check the hook runs: it passes. The staged lock is the one that deploys, and `deno check --frozen` refuses it once it is on disk (`git show :supabase/functions/deno.lock > supabase/functions/deno.lock`).

The same happens for a shared `deno.json` staged without an alias a function imports (TS2307 on the staged bytes, pass on the disk copy).

**Reproduction rate:** reported by the reviewer in a fixture; UNVERIFIED in this session.

## Expected Behavior

The pre-commit Deno check judges the bytes being committed.

## Actual Behavior

It judges the bytes on disk, which can differ from what is staged.

## Affected Files

- `scripts/pre-commit-checks.sh`, the P1563 Deno type check block (~2905-2945)

## Severity

**Medium.** It needs a partial stage (staged content differs from disk). `/push` step 7 still refuses a deploy that cannot bundle.

## Fix Approach

Run the Deno check against a checkout of the index (for example `git checkout-index --prefix=<tmp>/` of `supabase/functions`, then check there). Measure the extra time first: the check already downloads and type-checks every function when shared files change.

## Acceptance Criteria

- [ ] A commit staging a corrupt `supabase/functions/deno.lock` while disk holds a valid one is refused, and so is one staging a shared map that drops a used alias
- [ ] A commit whose staged and disk copies match behaves as today
