---
name: ship
description: "Ship an approved feature to production. Merges feature/pN → main → closes spec (status: all-done, moves to features/done/). Push is a separate step."
when_to_use: When a feature is approved for production and lives on a feature branch.
version: 1.2.1
---

# /ship

Ship an approved feature to production.

```
/ship p422
/ship p425
```

---

## Pipeline Stamp (P659)

Before any other work in this skill:
1. Read spec frontmatter
2. Set `delivery_stage: ship`
3. Append `ship` to `pipeline_ran` inline list. Edit pattern: match `pipeline_ran: [existing, items]`, replace with `pipeline_ran: [existing, items, ship]`. If `pipeline_ran` doesn't exist, add `pipeline_ran: [ship]`. Always inline format.
4. **Predecessor check:** If `pipeline_plan` exists, find the skill before `ship` in the plan. If that skill is NOT in `pipeline_ran` (exact match) → stop: "Run `/{predecessor}` first." Skip check if: (a) `pipeline_plan` absent, (b) this skill is first in plan, (c) `pipeline_ran` absent/empty and this is first planned skill, (d) **`ship` is not in `pipeline_plan`** → there is no "skill before `ship`" to look up, so skip the check and fall through to step 5. (`/ship` is deliberately absent from `/pick-flow`'s command list; 26 of 35 plans omit it. Do not add it there — that would resolve the predecessor to whichever skill sits before it and hard-stop the ship path whenever that skill was skipped or `/park` was used.)
5. If this skill is NOT in `pipeline_plan` → warn: "This skill wasn't in the planned flow. Proceed anyway?"

---

## What it does

### Gate Phase — silent unless something's wrong

Run all gates, collect results. Only prompt the user on failures. The happy path is zero prompts.

1. **Find the branch** — looks for `feature/pN*` or `feature/pN-*`

**1b. Multi-P same-branch detection** — for multi-P invocations (`/ship p798 p799`): resolve branches for all P-numbers before running individual gates. If any two P-numbers resolve to the **same branch**, add this line to each of their gate reports:
   `⚠ Shares branch feature/pXXX-... with pN (co-located specs are REPORTED, never auto-closed — P1250)`

   If P-numbers resolve to **different branches**, no note needed — the per-P branch name in the gate report already shows independence.

**1a. Divergence check** — run `git rev-list --count feature/pN-*..main` (behind). Record: "Branch is N commits behind main — cherry-pick handles this regardless; a gap of 100+ may indicate a stale worktree worth checking." **Do not stop; proceed regardless of behind-count.** git-ops.sh ship cherry-picks feature commits onto main's current HEAD — divergence depth is irrelevant; conflicts are caught per-commit at apply time, not by a pre-check. **Special case:** if the branch tip SHA already appears in `git log --oneline main`, reply 'spec-only' to run spec closure + branch cleanup only (steps 5-7), skipping the cherry-pick. Step 5 (spec closure) is mandatory on every path.

2. **Verify clean state** — run `git status --short` on the feature branch.
- Clean: record `✓ Clean worktree` — proceed silently.
- Dirty: **STOP** — list uncommitted files, ask: "Commit them before merging, or discard? (commit / discard / abort)". Do not proceed to merge with a dirty worktree — uncommitted review fixes will be silently lost.

2.5–3.65. **Run ship gates** — execute the mechanical gate check:
   ```bash
   ./scripts/ship-gates.sh pN
   ```
   The script is the **sole source of gate truth** — it runs gate 1.5 (**disclosure**, P1255: report-only. For `disclosure: embargo` it says the code merges and the spec does not — `git-ops.sh` withholds the spec seed, the close `git mv` and the branch/worktree teardown, and `./scripts/git-ops.sh archive-spec pN` (run from the main checkout once the fix is confirmed on prod) commits it to the private `.private/features/done/` archive; the spec is never published. It deliberately never blocks the merge: a pre-merge block would deadlock against step 3.7 below, which mandates merge-first-then-migrate, so the prod stamp it would wait for cannot exist yet), gates 2.5 (**completion criteria**: every `## Acceptance Criteria` / `## Done-When` checkbox ticked, plus `dev` or `fix` in `pipeline_ran`), 2.7 / 2.7b (code-review artifact), **3.5 (pre-deploy checklist)**, and **3.65 (deferrals)**, reading the spec branch-authoritatively. **Gate 2.5 does not read `status:`** — since P1169 it reads the artifact rather than a label a skill wrote about the artifact. A spec at `in-progress` with everything ticked ships; a spec at `qa` with an unticked box does not. **Relay its stdout verbatim as the gate report — never re-type your own `✓` lines** (a hand-composed report can claim a gate passed that never ran; that was the whole point of folding these in).
   - Exit 0: paste the script output, proceed silently.
   - Exit non-zero: **hard stop** — paste the failing `[GATE …] FAIL:` lines, "Fix listed issues. Do NOT proceed." Do NOT ask y/n. Do NOT proceed. For gate 3.5, "fix" = apply the infra step and tick the box in the spec (the ticked box is the acknowledgement) or mark the item N/A. For gate 2.5, an unticked `- [ ] Browser check owed:` box is cleared only by looking at the state it names and ticking it with what you saw (`/dev` Feature UAT Gate step 3b); never tick one to pass the gate, and never tick one whose look showed a defect.

**When the founder asked to ship and a gate stops it, the request stays open.** "Ship it" is an instruction to get it live, so a stop is your work, not an ending:
   - Do every open item a session can do now: run the check, take the screenshots, measure the cost, update the branch.
   - For an item that needs the founder's words or approval (policy text, copy, pricing), **write the draft** and show it. Never report it only as "missing".
   - For an item only the founder can do (a real phone call, a live look), give the link and the two or three steps.
   - Then ask once, in plain words, for everything that is left, and continue `/ship` when the answer comes.
   - **Never say or imply the session can be closed while the work is not live.** Asked "can I close?", answer "No, <name> is not live yet: it needs <one thing>". If the founder closes anyway, commit, write a hold whose reason names the feature in plain words and that one thing, and say it will be on the Day page under "Built, not live" (`scripts/built-not-live.py`).
   - Live means on prod: merged to local main and waiting for a push is also "not live yet", so say which.
   *(P1632, 2026-12-09: the founder wrote "ship" twice, the privacy text was never drafted, the session answered "Can you close this session? Yes", and the finished feature sat unseen for a week.)*

3. **Run pre-commit checks** — `./scripts/pre-commit-checks.sh`
   - Pass → record `✓ Pre-commit checks passed` — proceed silently.
   - Fail → **STOP** — show output, fix issues.

3.5. **Pre-deploy checklist** — now enforced mechanically by `ship-gates.sh` gate 3.5 (step 2.5–3.65 above): any unticked `- [ ]` item under a `Pre-deploy Checklist` heading is a hard FAIL. No separate y/n ask — the ticked box (or an N/A prose section) is the auditable acknowledgement. This is a stricter, un-self-attestable replacement for the old verbal confirm.

3.6. **Deploy manifest check** — run `./scripts/check-deploy-manifest.sh --env prod`.
   - No drift → record `✓ No deploy drift` — proceed silently.
   - Drift detected → **STOP**. Route by drift type + branch location:
     - **Migration drift while on a worktree feature branch** (the common case — `/dev` defaults to worktrees): do NOT migrate before merge (`stamp-deploy-manifest.sh` refuses to run from a worktree, and migrating from main pre-merge dirties main's manifest → a guaranteed cherry-pick conflict). Route merge-first: continue through the merge (step 3.7), and **do not migrate prod here at all** — `/push` owns it (P1211): its step 2.5 runs `check-schema-ready.sh` against prod's ledger and applies exactly the migrations the pushed SHA carries (`migrate.sh --only`), step 6 applies coupled ones after the deploy, and `git-ops.sh push-docs` / `ship-to-prod` plus the `schema-ready` required check refuse any push whose migrations are not on prod. *(Corrected 2026-09-21, P1211: this bullet used to say "push stays held, so there is no code-without-schema window" — that was prose for an agent to follow, and no script enforced it; on 2026-09-18 a `/push` in another session shipped a client ~10 min ahead of its migrations.)*
     - **Function drift, or migration drift NOT on a worktree:** show output + fix commands. Ask: "Deploy these before merging? (y = run the fix commands now / n = stop, I'll handle it manually)". On "y", run the suggested commands, re-run check to confirm. Do NOT merge with drift.
   - **Manifest stamp ordering:** the migrate run that applies the migration stamps `supabase/deploy-manifest.json`. For the worktree merge-first path above, that stamp lands on **main** — commit it via `git-ops.sh commit-to-main` after the merge. For a non-worktree migrate-before-merge, commit the stamp on the **feature branch** (NOT directly on main) so it rides the merge — stamping main pre-merge creates a predictable manifest conflict.

3.65. **Deferrals** — now scanned mechanically by `ship-gates.sh` gate 3.65 (step 2.5–3.65 above): every deferral phrase should trace to a P-number (named inline, or a *new* spec filed in the branch commits — the feature's own pN is excluded). This is a **WARN, not a block** — natural-language deferral-detection has irreducible false positives, so blocking a merge on it is wrong. The value is that the scan always runs and is always in the gate report; you judge whether a flagged phrase is a real scope-drop. The grep (with the `/usr/bin/grep` ugrep-safety fix) lives in the script — do not re-run it by hand.

**Gate report** — the gate report is the **verbatim stdout of `ship-gates.sh`** plus the two agent-run checks that remain outside it (clean worktree, pre-commit, deploy drift). Do not re-type `✓` lines for anything the script covered — paste what it printed. Example on a clean run:
```
/ship pN — all gates passed.
  ✓ Clean worktree
  [GATE 1.5] PASS: pN is disclosure: public — publishes normally.
  [GATE 2.5] PASS: all completion items ticked (Acceptance Criteria + Done-When), implementation run recorded (from branch feature/pN-...)
  [GATE 2.7] PASS: code review artifact present (N code entries)
  [GATE 3.5] PASS: no pre-deploy checklist
  [GATE 3.65] PASS: no deferral phrases
  ✓ Pre-commit checks passed
  ✓ No deploy drift
  ✓ 3 commits behind main (cherry-pick handles it)
Cherry-picking...
```

### Merge Phase

**3.66. Clash check.** Run `./scripts/git-ops.sh ship-check pN` and paste its list.
- No clashes: continue.
- Only the manifest or `docs/decisions.md`: continue, and say ship may still stop.
- Any other file: recommend rebasing or squashing the branch onto main (do not merge main in), then running the full unit tests once on it. Ask: "Update the branch first, or ship anyway?"
- Check could not run: say so and continue.

Run `git-ops.sh ship` in the background, since it can take many minutes.

3.7. **Ship via git-ops.sh** — assert main-repo root, then invoke the journaled ship subcommand:
   ```bash
   # Ensure we're at the main repo root — gates 1–3.65 may have run from inside the worktree
   REPO_ROOT=$(git rev-parse --show-toplevel)
   if [[ "$REPO_ROOT" == *".claude/worktrees/"* ]]; then
     cd ~/Projects/public/claritypledge
   fi
   ./scripts/git-ops.sh ship pN
   ```
   This handles atomically: cherry-pick all feature commits → close spec (move to `features/done/`, update frontmatter) → delete branch + worktree → print "Ready to push."

   **On conflict:** `git-ops.sh ship` prints instructions. Resolve in the main worktree, `git add` the resolution, then:
   ```bash
   ./scripts/git-ops.sh ship pN --resume
   ```
   **Do not run `git cherry-pick --continue` yourself.** `--resume` runs it for you when `CHERRY_PICK_HEAD` is still set; a manual `--continue` clears that and forces the slower `--mark-landed` verify-then-record recovery path on the next `--resume` (still safe, just an extra step — see decisions.md 2026-06-28 [process] P972).

3.8. **Co-located specs are reported, never closed (P1250).** `git-ops.sh ship` prints, after the
   cherry-pick, any spec its branch commits *edited*:

   ```
   ship: these specs were EDITED by feature/pN-... and were NOT closed:
     pM  [status: qa]  features/pM_....md
     Editing a spec is not delivering it. If one of these is genuinely done,
     close it by name:  ./scripts/git-ops.sh ship pNNNN
   ```

   **Read that list and act on it** — each named spec is either genuinely delivered (run `/ship pM`,
   which puts it through its own gates) or it was merely touched in passing (leave it). Phase 2b
   used to guess. Audited over its whole history (P1250's done spec, §Audit, 2026-09-07): of the
   17 specs it closed this way, **10 were not delivered** and 7 were — so the new rule costs 7
   manual closes and prevents 10 silent wrong ones.

4. **Run fix-kanban** — Invoke `/slava:maintain:fix-kanban`

5. **Ready to push** — print:
   ```
   Ship complete. Ready to push: run /push
   (it applies any migrations this carries to prod first, then drives the staging hop;
    Cloudflare auto-deploys when main moves)
   ```
   A landing that changes edge-function inputs starts the TEST functions deploy in the background (P1612); relay its "started in the background" line and, afterwards, run `scripts/selfhosted/deploy-drift.sh` to confirm TEST caught up.
   *(Corrected 2026-09-21, P1211 / Codex review #15: this used to print `git push origin main`. A direct push to `main` is refused by the required status checks — nothing runs them on a SHA pushed straight to `main` — and it skips the schema gate entirely.)*

6. **Post-push prod-health watch (P866)** — when `e2e/prod-health-smoke.spec.ts` exists. After "Ready to push", the user runs `/push` (never auto-pushed by `/ship`). Once the user **confirms the push** (this skill never auto-detects it — it asks):

   a. **Wait for the new deploy to be READY.** `/push` step 5.5 already waits for it: smoke once that reports live. Without its result, run `./scripts/check-prod-deploy.sh --sha <pushed sha> --wait 900` in the background; exit 0 means the page serves that commit. On exit 1 (the build failed) or 2 (not live yet, or unknown) do not smoke: it would test the old version. Say which, and go by `/push` step 5.5.

   b. **Smoke the prod alias** (public routes — no per-deployment URL, no protection bypass):
      ```bash
      PROD_SMOKE_URL=https://claritypledge.com npm run smoke:prod
      ```

   c. **On public-smoke pass:** print `Prod health smoke passed.` Then run the **authenticated DB smoke (P889)** — the public smoke never signs in, so prod-config auth regressions (stale baked `VITE_SUPABASE_*`, prod/test schema skew) pass it silently:
      ```bash
      node scripts/prod-smoke-test.mjs
      ```
      Exercises login → profile read → story INSERT/SELECT/DELETE → anon-access checks via the persistent smoke account (writes + deletes one test story on prod per run — accepted; it already runs daily via `/day`). On pass: print `Authenticated prod smoke passed.` Then continue to the questions below. On fail: **any non-zero exit is a FAIL** → treat exactly as a public-smoke failure → step d. Never a silent skip. Sole exception: `scripts/prod-smoke-test.mjs` does not exist on this checkout — say so explicitly and continue public-smoke-only with a warning (this inner fallback is independent of the outer `e2e/prod-health-smoke.spec.ts` fallback below).

   d. **On fail (either smoke):** surface the failing routes/errors inline (already redacted by the spec), then offer three options — **never auto-act; every option is a prod change → explicit OK:**
      - **(A) Instant rollback** — Cloudflare dashboard → Workers & Pages → claritypledge → Deployments → previous version → "..." → Rollback. It puts the old version back without a build. **It does not hold:** the next build of `main`, whatever it carries, deploys over it, so nothing is pushed until the bad commit is reverted on `main`. Say that when offering this. Use when the error is clearly a regression from this deploy.
      - **(B) Fix forward** — start a `/fix` session. Use when it's a known issue with a quick fix.
      - **(C) Triage as benign** — add the pattern to `PROD_HEALTH_ALLOWLIST` in `e2e/helpers/prod-health.ts`, commit, push. Use when it's known-benign vendor noise not yet allowlisted.

   **Then ask:** "Capture learnings with /kdd? (y/n)"

   **If `e2e/prod-health-smoke.spec.ts` does NOT exist** (older checkout): skip the entire watch — both smokes — and tell the founder to smoke-check the changed pages on prod by hand, then ask "Capture learnings with /kdd? (y/n)".

---

## Usage

```bash
/ship p422                    # ship feature/p422-* branch
/ship p422 p425               # ship multiple features at once (sequential)
```

---

## Safety checks

- Refuses if you're not on `main` after merge (something went wrong)
- Refuses if pre-commit checks fail — fix first, then retry

---

## If you're on main (no feature branch)

**Run `/ship pN` anyway.** `git-ops.sh ship` has carried a direct-to-main closure path since P920
(2026-06-10): when no `feature/pN-*` or `fix/pN-*` branch exists, it resolves the spec on main and
closes it there — `git mv` to the sprint folder, frontmatter rewrite, doc-link re-base, one commit —
skipping the cherry-pick entirely. It refuses unless a `pN ready for QA`-class stamp commit proves
the implementation actually landed, so it cannot close a spec whose work was never done.

**Exception — administrative closure (P1444).** A spec with nothing to gate (`type: comment`, a
dated `withdrawn:`, or a `retracted` tag) closes with gates 2.5/2.7 and the stamp skipped, when
`ship-gates.sh` prints `[GATE ADMIN] ELIGIBLE: pN`: the label is already on origin/main, no
`feature/pN-*`/`fix/pN-*` branch is ahead of main, main's history holds no implementation evidence
for pN, and the close moves only the spec (and its UAT pair). Every refusal names its reason. No
stamp is ever written for such a spec — it would record work that did not happen.

This matters because `/dev` step 0 *deliberately* routes skill-file specs to main with no branch
(a skill edited on a branch is not the skill that runs). Before P1169 this section told you to skip
`/ship` for exactly that work — so nothing set a terminal status and nothing moved the file. Four
specs stranded that way, one of them for eight days.

`/ship` is not "the branch merger". It is the thing that closes a spec. Branch or no branch.

---

## After shipping

- The spec is closed by /ship step 5 — /dev leaves it at `status: qa` / `delivery_stage: dev`, NOT done. If the spec is still in `features/` after /ship completes, step 5 failed — investigate before continuing.
- Step 6 runs the post-push prod-health watch (P866 + P889): waits for the new deploy to be READY, smokes the public routes against prod, then runs the authenticated DB smoke (`scripts/prod-smoke-test.mjs`), and on failure of either offers rollback / fix-forward / triage — never auto-acting.
- **Push requires explicit user action.** `/ship` prints "Ready to push" and stops. The user runs `/push` when ready (P1211: never a raw `git push origin main` — GH013, and it skips the schema gate). Cloudflare auto-deploys on push.
- **Prod migrate is NOT pre-approved** — `./scripts/migrate.sh --env prod` has its own blast radius (schema changes, RLS). Always gate it separately. The script enforces the three P887 gates structurally: it prints the full pending-migration list and refuses to apply without ack (interactive `y` or `--yes`); a pending migration carrying `-- requires-frontend: <sha>` hard-blocks the apply — `--yes` does not bypass — until that commit is an ancestor of `origin/main`; and after any successful prod apply it auto-runs the prod smoke test, exiting non-zero on failure (possible schema-ahead-of-client breakage, P886 class). Authoring side: pre-commit requires a `requires-frontend` or `client-safe` annotation on new migrations containing client-breaking shapes.

---

## Related

- `/dev` — implements the feature and creates the branch
- `/status` — see what branches are in flight
