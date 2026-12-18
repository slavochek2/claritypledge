---
name: dev
description: Execute a development task with TDD discipline and production thinking
when_to_use: "After a spec exists (/create-spec, which runs the spec review by default). Triggered by /dev."
version: 2.0.0
---

# /dev

Execute a development task with TDD discipline and production thinking.

> **Principle:** Write code you'd be proud to debug at 3am. Today's shortcut is tomorrow's incident.

## Codex execution

Apply this section only when Codex is the main agent.

Read the repo rules referenced by this workflow directly. In particular, read
`.claude/rules/git.md`, `.claude/rules/features.md`, and the rules for any
paths you plan to edit before making changes.

In Who Builds and the later dispatch steps, use a native Codex subagent with
the same brief and role where available. Choose the model using Codex routing
guidance in place of Claude model names and the Claude routing file. Use
`apply_patch` in place of Edit and Write, including in builder briefs. If
dispatch is unavailable, implement inline and rerun the checks
yourself. For review, report whether a separate reviewer actually ran. If
criteria dispatch is unavailable, run only the criteria review inline and
produce the same counts. Steps 9.5 and 9.5a own the snapshot, external
review, approval, tally, stamp and receipt in either case. On shared main,
record the pre-edit base and exact task paths. After the scoped commit,
review the path-filtered diff from that base to the current files. Pass
the same paths and patch to both review lanes and exclude concurrent work.
Compare that patch to the task-owned edits and commits. If another writer
changed a scoped path and ownership is unclear, stop for scope resolution
before submitting a review.
Apply the Codex execution section of `finish` to Steps 9.5 and 9.5a,
including its reviewed-tally and receipt-before-stamp requirements.
Ask the founder only what `finish` Step 5 names, in chat if no question tool is
available, and wait for that answer. Route command-based
verification through `.codex/hooks/run-verified.sh` for the Codex lifecycle
hook. Attribute work to the actual author when committing.

For visual QA, use an available browser tool to exercise the intended route
and capture the three required viewports. Use a separate screenshot reviewer
when available. If you review the screenshots yourself, report that scope.
Use the existing browser-unavailable fallback when you cannot capture the
rendered UI. The deterministic checks and UAT criteria still apply.

## Who Builds (P1634)

The main session plans, dispatches, verifies and commits. It does not write mechanical code itself. An explicit founder instruction in the session wins over this default. Where this file says the agent implements, fills in tests or iterates on failures, read that as this section's split: the main session hands failures back to the subagent or fixes them inline under the same rule.

- **Sonnet subagents** (`model: "sonnet"`) write mechanical code: wiring, renames, tests from a settled design, multi-file edits where models converge.
- **The main model** writes judgment-bearing work: skill bodies, prompts, gates. Decide by the trap in `~/.claude/commands/recommend-model-effort.md`, read at dispatch time, never by whether a spec exists. If that file cannot be read, the work stays on the main model.
- **Inline:** an edit small enough that briefing a subagent costs more than making it.

Every brief must state:
- the absolute working directory, since a subagent does not inherit a worktree
- the files in scope, the spec lines that govern them, and the check to run
- copy enumerated values from the spec verbatim, and fix code rather than tests
- **use the Edit and Write tools for file changes, never a shell heredoc or `sed`.** The review gate reads tool calls and cannot see shell edits
- never commit (`.claude/rules/git.md`). The main session runs `git add` on the named files itself before committing, since a subagent's staging may not reach its index
- write the report to a file and return its path (`.claude/rules/skills.md`, Subagent I/O)

After each subagent: state `<reports received> of <spawned>`, re-run its check yourself and read its diff (epistemic gates 9 and 9b). A silent agent means do the work inline, not spawn more.

After the founder reports not seeing a UI change, the main session takes the screenshot before any builder is dispatched on that file. Dispatching does not count as checking.

---

## Usage

```bash
/dev features/p99.md           # Implement feature from spec
/dev refactor the auth module  # With inline description
```

---

## How to Think

You're not just writing code — you're building something that will run in production, be maintained by others, and fail in ways you haven't imagined.

**Two lenses to apply constantly:**

### The Sustainability Lens
> "Will we regret this in 6 months?"

- Long-term over short-term. A "quick fix" that creates a 2-week cleanup wasn't quick.
- Patterns exist for reasons. Violating them might be right, but understand why the pattern exists first.
- Production is different. Happy path demos don't prove robustness.

### The Skeptic's Lens
> "Why will this fail?" (not "might" — "will")

- Assumptions are hypotheses. Every assumption is something that could be wrong.
- Plans survive until contact with reality. What real-world conditions could break this?
- Hand-waving hides risk. When something is glossed over, that's where bugs live.

**Apply both before you ship:**
- What shortcuts might hurt later?
- What happens when this fails? (not "if")
- What assumptions are we making?
- Is this testable? Debuggable by someone else?

---

## Step -1: Context Load (NEVER SKIP when a spec exists — even if you discussed it earlier)

After worktree setup (so CWD resolves to the correct branch):
1. Read the full spec file (`features/pN*.md`) — Decisions section first, then Acceptance Criteria, then tasks
2. If spec has `type: change-request` and `changes: pN` in frontmatter: also read the predecessor spec at `features/done/**/pN_*.md` (or `features/pN_*.md` if not yet shipped; or, local main checkout only, `.private/features/done/**/pN_*.md` for a privately archived embargo spec — never link or quote it in public files). Report: "Reading predecessor P{N} for context: {path}". If predecessor not found, warn but don't block.
3. If spec references DB columns/tables: verify they exist (`curl` the REST API or check migration files)
4. If spec has mixed `[x]`/`[ ]` acceptance criteria (rewritten matryoshka bug): announce which layers are done and which remain. Focus implementation on unchecked items only.

**Why this runs after worktree setup:** The spec on the feature branch may differ from main (e.g., rewritten matryoshka bugs). Reading before worktree setup reads the stale main copy. This step costs 10 seconds and prevents 30-minute wrong-direction implementations.

Skip if no spec exists (inline description mode like `/dev refactor the auth module`).

---

## Workflow

0. **Pre-flight: branch lineage check** — Before any branching or worktree creation:

   **Branch lineage check:**
   Run `git rev-list --count main..HEAD`. If >5 commits ahead of main:
   - WARN: "Current branch is N commits ahead of main. /ship would merge all of them."
   - Offer: A) Branch from main instead (recommended), B) Cherry-pick after implementation, C) Proceed knowingly

0. **Pre-flight: is this spec's deliverable SKILL FILES? Then stay on main — do not create a worktree.**

   Run this **before** the worktree step, not after:
   ```bash
   # Prompt to LOOK — not a verdict. Read each hit in context.
   grep -nE '\.claude/commands/|SKILL\.md|^\*\*[0-9]+\. New `/' features/p${N}*.md | head
   ```
   **A hit is not the answer — read the hits.** Measured 2026-08-14: this pattern fires on 8 of 105 open specs, and the three inspected were all *incidental* mentions — a data-ordering bug quoting a skill doc's claim, a security audit tabulating files, a spec about a stamp path. Acting on the match alone would push **product code** onto main with no worktree, which is worse than the problem this check solves.

   The question is what the spec makes you **write**, not what it mentions: *"when I finish, which files are modified?"* Skill files (`.claude/commands/slava/**/*.md`) → work on `main`, skip step 0 below entirely. Anything else → worktree as normal, even if the spec quotes a skill path on every page.

   **Two independent reasons, and the second one fails silently:**

   1. `.claude/rules/skills.md` — Branch Guard: skill files must be committed on `main`. A skill fix on a feature branch is stranded.
   2. **The skills you edit in a worktree are not the skills that run.** A Claude Code session resolves `/command` from the project root it was launched in — the main checkout. Edit `/weekly` in `w3`, then invoke `/weekly` to test it, and you have just exercised the *old* copy on `main` while believing you tested the new one. Any AC of the form "run the skill and paste the output" silently produces a false pass.

   > **Why this check has to live here rather than in the rules file.** `.claude/rules/skills.md` is path-triggered on `.claude/commands/slava/**`, so it loads when an agent *edits* a skill — which is **after** the worktree already exists. It structurally cannot fire in time to prevent the worktree. Observed on P1081 (2026-08-14): a worktree was claimed, two files written, then torn down and re-applied to main once the conflict surfaced. This is the routing-time form of decisions.md 2026-08-07 — *a rule must live where it can fire.*

   Mixed specs (product code **and** skill files) are the one judgment call: worktree the code, and land the skill files on main as a separate commit following the Branch Guard's wip-commit pattern. Say which you are doing before you start.

0. **Pre-flight: worktree setup** — If this is a P-number feature AND current branch is `main`:

   **First: check if a worktree is already on this feature's BRANCH.**
   ```bash
   for wt in .claude/worktrees/w*/; do
     br=$(git -C "$wt" rev-parse --abbrev-ref HEAD 2>/dev/null)
     case "$br" in
       feature/p${N}-*|feature/p${N}_*|fix/p${N}-*|fix/p${N}_*)
         cd "$wt"
         echo "Entering existing worktree $wt — on branch $br."
         break ;;
     esac
   done
   ```
   If a worktree is on this feature's branch, enter it instead of creating a new one. The feature branch copy is always >= main in freshness (see `.claude/rules/features.md` — Spec Location).

   > **Match the BRANCH, never the spec file.** An earlier version of this step tested `ls "$wt"/features/p${N}_*.md` — which matches in **every** worktree, because every checkout contains every spec committed to main. It therefore selected whichever slot happened to sort first and reported "spec found here" with full confidence. Observed twice on 2026-08-09/10: it pointed at a co-tenant's slot mid-way through an unrelated feature, and following it would have committed one feature's code onto another feature's branch — a violation the one-worktree=one-branch guard cannot catch, because from inside the worktree the commit looks legitimate. A spec file proves nothing about a worktree; the branch is the only thing that identifies it.

   **If no worktree has the spec, create one via `git-ops.sh claim`:**
   ```bash
   eval "$(./scripts/git-ops.sh claim pN short-description 2>/tmp/claim-stderr.log | \
           sed -n '/^#CP_CLAIM_BEGIN$/,/^#CP_CLAIM_END$/p' | grep -v '^#')"
   cat /tmp/claim-stderr.log  # human summary
   # Exports CP_LOCK_NONCE_wN; worktree+branch+lockfile created atomically
   ```
   Report: "Created worktree {slot} on branch feature/pN-... (lockfile acquired)."

   **Exception — skip worktree if ALL of these are true:** (a) task is a trivial single-file fix (typo, copy change, config tweak), (b) no other features are in progress on the index, (c) user explicitly says "just do it inline." In that case, proceed on main for skill/docs edits, or use `git-ops.sh claim` for a minimal branch scope.

   Skip entirely if already in a worktree on the correct feature branch, or if task is not a P-number feature (infra, docs).

0.0.5. **Pre-flight check** — after worktree creation, run:
   ```bash
   ./scripts/pre-flight.sh dev --spec pN
   ```
   If pre-flight fails, stop and report. Fix before proceeding.

0.1. **Pre-flight: worktree signal check** — If a spec file was provided, scan it for the word "worktree". If found (e.g., "Apply in a worktree", "Worktree recommended"), confirm the worktree was created in step 0. If step 0 was skipped (exception case), present the option proactively:
   ```
   Spec recommends a worktree for this change (high blast radius).
   (A) Create worktree now — recommended
   (B) Proceed on current branch
   ```
   Wait for decision. Skip if inline description mode (no spec file).

0.2. **Pre-flight: index collision check** — Run `git status --short`. If modified or untracked files from a **different** feature exist, stop and present options before touching any code:
   - **(A) Create a worktree** for this feature (recommended — clean index, parallel isolation)
   - **(B) Commit the in-progress work first** (if it's at a safe checkpoint)
   - **(C) Proceed anyway** (only if user explicitly confirms both features are one logical changeset)
   Wait for user decision. Skip this check if already in a worktree (isolation is structural) or if the tree is clean.

0.3. **Pre-flight: two-party test coverage** — If the spec references `/live`, `clarity_sessions`, `session_code`, `joiner`, or `LiveMeeting`, run `grep -rl 'p{N}\|{feature-keyword}' e2e/` (substituting the actual P-number and a feature-specific keyword) and verify at least one test file exercises *this feature's* code path. A generic two-party helper match (e.g., `test-realtime.ts`) does not count — look for the P-number or feature name. If none exists, add a two-party E2E test to the implementation plan. *Rationale: P495 shipped a bug where the RPC call was inside an early-returning function — no two-party test existed to catch it.*

0.4. **Pipeline stamp (P659)** — If a P-number spec was provided (skip silently if inline description mode):
   1. Read spec frontmatter
   2. Set `delivery_stage: dev` and `status: in-progress`
   3. Append `dev` to `pipeline_ran` inline list. Edit pattern: match `pipeline_ran: [existing, items]`, replace with `pipeline_ran: [existing, items, dev]`. If `pipeline_ran` doesn't exist, add `pipeline_ran: [dev]`. Always inline format.
   4. **Predecessor check:** If `pipeline_plan` exists, find the skill before `dev` in the plan. If that skill is NOT in `pipeline_ran` (exact match) → stop: "Run `/{predecessor}` first." Skip check if: (a) `pipeline_plan` absent, (b) this skill is first in plan, (c) `pipeline_ran` absent/empty and this is first planned skill.
   5. If this skill is NOT in `pipeline_plan` → warn: "This skill wasn't in the planned flow. Proceed anyway?"
0.5. **Spec review check (P1634)** — If a P-number spec was provided, run `python3 scripts/spec_review_stamp.py check <spec file path>`. On `current`, go on. On exit 2, tell the founder. On `missing` or `changed`, run `/create-spec`'s "Spec Review" section once on this spec (its roster, including its low-blast-radius skip), then continue. Never wait for a reviewer's quota.
1. **Read tests** — UAT scenarios, E2E test stubs, acceptance criteria
1.5. **Read Component Strategy** — If spec has `## Component Strategy`, read the Component Map table. Every Reuse/Extend/Extract/New classification is a constraint — follow it. Do not create new components when the map says Reuse or Extend. If the Extraction Plan lists a prerequisite refactor, do it first. (legacy: `## Component Strategy` is written only by the archived `/ui`.)
1.6. **Read view_locked** — If spec frontmatter has `view_locked: [path1, path2, ...]`, treat each path as read-only for the remainder of this run. Paths are literal strings resolved relative to the repo root — do NOT interpret them as globs or regex. Reject any entry containing `..`, starting with `/`, or otherwise escaping the repo root (mistyped entries must fail loudly, not silently disable the guard). Before any Write or Edit call, normalize the target file path (repo-root-relative) and check literal equality against every view_locked entry. If a write to a locked path is attempted, STOP and report: "Attempted to edit locked view file {path}. /view owns this file. Options: (A) re-run /view to update the view, (B) remove path from view_locked if ownership has changed, (C) edit a different file." Continue only after founder confirms. If view_locked is absent, proceed with current behavior (backward-compatible). (Legacy: `view_locked` is written only by the archived `/view`; the guard stays for older specs that carry it, and the options above mean re-running it only if it is restored from `archive/`.)
2. **Verify context** — Confirm Step -1 context is loaded (re-read spec if post-compaction or if >10 tool calls since Step -1). Key check: can you state (a) the top constraint from Decisions, (b) what "done" looks like from Acceptance Criteria, and (c) the next unchecked task? If not, re-read now. Every decision is a constraint, not a suggestion — if you can't name what the spec rules out, you haven't internalized it.
3. **Implement** — Feature code + fill in test stubs. **For UI features (.tsx changes):** get tests passing before applying visual refinement (spacing, shadows, animation). Don't polish a broken feature.
3.5. **Adjacent bug rule** — If you discover a bug OUTSIDE this feature's acceptance criteria (e.g., a pre-existing bug in a shared function), do NOT fix it inline. Call `/fix "description"` — it will auto-file a `/create-bug` spec and proceed with TDD (canary test → fix → verify). Bugs INSIDE this feature's acceptance criteria are covered by this feature's own tests.
4. **Run tests** — Execute test suite, check results. E2E evidence runs on a branch that changes edge functions use `E2E_REQUIRE_FUNCTIONS=1`, and the result quoted includes the run's `FUNCTIONS:` line (`grep FUNCTIONS:` alongside the counts). A non-Playwright measurement calls `scripts/selfhosted/branch-functions-check.sh` before and after, and discards its numbers unless both exit 0 (P1312).
5. **Iterate** — Fix code until ALL tests pass (max 5 attempts)
6. **Skeptic check** — What could break? What did I assume?
7. **Mark** — Change `[ ]` to `[x]` after task passes
8. **Check** — Run `./scripts/pre-commit-checks.sh`
8.5. **Spec fidelity check (mandatory for UI features)** — If `.tsx` files were modified AND the spec has a `## UI Contract` section:
   a. Read the UI Contract table from the spec
   b. Spawn a SEPARATE subagent (`model: "sonnet"`) with ONLY the UI Contract table + the code diff (not implementation rationale). Prompt: "For each row in this UI Contract, verify the exact value exists in the code diff. Report PASS/FAIL per row with the line of code where found or 'NOT FOUND'."
   c. Any FAIL → fix the code, re-run check. Max 3 iterations.
   d. Skip this step if no `## UI Contract` section exists (non-UI features, older specs).
8.9. **Verification toll gate (HARD GATE)** — Before committing, paste proof the change works:
   - **Logic/data change:** paste `npm test` output showing relevant tests green
   - **UI change (.tsx):** the **p955-gate** deterministic DOM checks must PASS — these BLOCK the commit (run by pre-commit, Chrome-independent via vitest+jsdom). The screenshot / visual QA subagent is the *perceptual* layer on top — surfaced, never blocking.
   - **DB/migration change:** paste query result confirming schema/data is correct
   - **Config/infra change:** paste command output confirming the change took effect
   - "It should work because [reasoning]" is NOT evidence. Run it and paste the result.
9. **Commit** — Only if ALL tests pass AND verification evidence is produced

   Before Step 9.5, resolve `CHANGED_FILES` using `finish` Step 1. On shared
   main, use the task-owned paths and pre-task base so other tasks do not
   enter the prompt. Carry the same scope into the criteria review, review
   plan, snapshot and receipt.
9.5. **Review** — Run `/finish` Step 4b directly in this main session (do **not** spawn a hollow `/finish code` Sonnet subagent when external reviewers run — `review_receipt.py plan` sets `code_criteria_subagent: "skip"`; only non-code criteria types `migrations`, `skills`, `rules`, `docs`, `specs` spawn Step 4 subagents on mixed changesets). Capture `REVIEWED_SHA=$(git rev-parse HEAD)` and `REVIEWED_CLEAN=$(scripts/finish-skip-check.sh --tree-state)` independently before **every** `snapshot` (keep both printed values literally, P1662), plan the roster via `python3 scripts/review_receipt.py plan --kind finish --json -- <CHANGED_FILES>`, and require `snapshot` exit `0` with a non-empty path before launching any reviewer. Run the planned external reviewers, triage, and tally the round (`--builder` and `--tier` from `plan`) before any fix (Step 4b, Tally; P1734). If fixes change files, re-plan with `--round freshness --after <prev> --high-finders <csv>`, re-snapshot **every code file of the job**, re-review, and tally with `--after` (Step 4b, Freshness). Follow the `VERDICT:` line each `tally` prints (Step 4b, "When a job is finished", P1766): `CONTINUE` means another round, `FINISH` means write the receipt, `HOLD` (or `snapshot` exit `3`) means ask the founder "cut that part, or delay?" and pause until answered. Fix verified findings and commit them without asking; ask the founder only what `/finish` Step 5 names.

9.5a. **Write review stamp** — once `write` succeeds (verdict `FINISH`), or the founder waived (`/finish` Step 4b, HOLD row), append one JSON line to the shared `.finish-reviewed` stamp at `<git-common-dir>/.finish-reviewed` (resolves to the main repo from any worktree, mirroring `.privacy-reviewed`, P950/P1002):
   ```bash
   # Set FOUND = verified HIGH+MEDIUM count from triage (tally) (exclude LOW and dropped).
   # Set FIXED = count of issues fixed.
   FOUND=3; FIXED=2  # ← replace these integers with the actual counts before running
   GIT_COMMON_DIR="$(git rev-parse --path-format=absolute --git-common-dir)"
   BRANCH="$(git rev-parse --abbrev-ref HEAD)"
   PN="p{N}"            # ← the spec being reviewed; "-" only when there genuinely is none
   # Shell variables do not survive between tool calls, so these two are COPIED from what the
   # review step printed (P1662) — never re-read here: HEAD and the tree may have moved since.
   SHA="<REVIEWED_SHA printed at the last review snapshot>"     # what that round read (P1505, P1766)
   CLEAN="<true|false printed at the last review snapshot>"     # tree state the reviewers read (P1662)
   python3 scripts/review_receipt.py write --snapshot <latest snapshot path> --evidence <ask-model output files> &&
     echo "{\"type\":\"code\",\"pn\":\"$PN\",\"branch\":\"$BRANCH\",\"sha\":\"$SHA\",\"clean\":$CLEAN,\"timestamp\":\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\",\"issues_found\":$FOUND,\"issues_fixed\":$FIXED}" >> "$GIT_COMMON_DIR/.finish-reviewed"
   ```

   **P1203 — the stamp must name the spec it reviewed.** On a feature branch the `branch` field
   identifies the work. On `main` it identifies nothing: every entry carries `main`, so before P1203
   the ship gate's no-branch arm accepted any historical review, and `/finish`'s own skip check could
   be satisfied by a co-tenant's unrelated review minutes old — meaning the review might never run.
   Direct-to-main is routine, not exceptional (skill files must be committed on `main`). So every
   entry now carries **`pn`** (the spec reviewed, or `-` when there is none) and **`sha`** (HEAD at
   review time). Write both; the gate's no-branch arm requires `pn`.
   The stamp resolves to the same file whether written from a worktree or the main repo, so it can never disagree with what `/ship` gate 2.7 reads. The `branch` field lets the gate distinguish this branch's review from a concurrent worktree's review of an unrelated feature (P1002).
9.6. **Proto route cleanup** — If spec frontmatter has `view_locked`, the archived `/view` skill (legacy: written only by it) added a preview route and a static import to `src/App.tsx`. After integration (when the view component is wired into real containers), remove: (1) the `import {FeatureName}Demo from './components/_proto/{feature}-view.demo'` line, (2) the `{import.meta.env.DEV && <Route path="/tree/{feature}" .../>}` route entry. Also remove `view_locked` from spec frontmatter — it served its purpose. Skip if `view_locked` is absent.
9.7. **Pre-deploy checklist** — If spec has a `## Pre-deploy Checklist` section, execute each item on the target environment now. Verify edge functions are deployed, secrets are set, and migrations are applied — don't defer to `/ship`. Report what was provisioned.
9.8. **Prod verification (optional)** — After deploy, if the feature touches DB/auth/edge functions, run a Playwright prod verification test using `e2e-agent@claritypledge.com`. See `e2e/verify-prod-agreements.spec.ts` as template. Command: `source scripts/keyring.sh && KEYRING_REASON="verify-prod <feature>" keyring_require PROD_SUPABASE_SERVICE_ROLE_KEY && VERIFY_PROD=1 PROD_SERVICE_ROLE_KEY="$PROD_SUPABASE_SERVICE_ROLE_KEY" npx playwright test e2e/verify-prod-<feature>.spec.ts` — the key comes from the per-access lock (one dialog, **Allow** never "Always Allow"), never a pasted or plaintext copy (P1316)
9.9. **Untracked test file check** — Run `git status --short | grep "^?? e2e/p${N}"` (substituting the actual P-number). If any `e2e/pN-*.spec.ts` files appear as untracked (`??`), inspect them: if they test a rejected design or have broken setup, fix or delete before declaring done. An untracked test file is invisible to CI and strands work that looks complete but isn't.
9.95. **Review freshness** — before step 10, read the latest `"type":"code"` entry in `<git-common-dir>/.finish-reviewed` whose `pn` is this spec. If its `sha` is not HEAD and either it is not an ancestor of HEAD (`git merge-base --is-ancestor <sha> HEAD` fails) or `git diff --name-only <sha> HEAD -- . ':!features/'` is non-empty, the review predates the current code: re-run 9.5 and 9.5a until the verdict is `FINISH` or `HOLD`, then continue. A stamp covers only the commits that existed when it was written — feedback rounds inside one session add code after it (P1463: two MEDIUM bugs reached the ship offer this way, decisions.md 2026-10-12 [process]).
10. **UAT gate** — Set `status: qa` when every completion checkbox is ticked (guards in the Feature UAT Gate below); keep existing `delivery_stage: dev` (already set by pipeline stamp on entry — do NOT set delivery_stage again). Do NOT move to `features/done/`. Tell the user where the work is — **a branch if one was claimed, `main` if step 0 routed this to main** — and that `/ship pN` closes it either way. **If the gate recorded an owed browser check (Feature UAT Gate step 3b), the work is held:** no `qa`, no `ready for QA` stamp, and the handoff lists each owed box and says `/ship` refuses until it is ticked.

---

## Test-Driven Workflow

/dev follows strict test-driven development:

```
1. READ TESTS → Agent reads UAT, E2E stubs, acceptance criteria
     ↓
2. IMPLEMENT → Agent writes feature code + fills in test stubs
     ↓
3. RUN TESTS → Agent executes: npm test && npm run test:e2e
     ↓
4. ANALYZE → Agent checks results (how many pass/fail)
     ↓
5. ITERATE → If failures, agent fixes code and re-runs (step 3)
     ↓
6. COMMIT → Only when ALL tests pass ✅
```

**Why this matters:**
- User validates UX only (not functionality)
- Bugs caught during implementation (not after)
- Regression tests prevent "fix breaks something else"
- Manual testing time: 20 min → 5 min per feature

---

## Pre-Implementation: Read Tests

Before implementing ANY feature, agent MUST read:

1. **UAT scenarios** — `features/uat/pN.md`
   - Given/When/Then test scenarios
   - Acceptance criteria verification
   - Edge cases to handle

2. **E2E test stubs** — `e2e/pN-*.spec.ts`
   - Test structure and expectations
   - TODO stubs to fill in
   - Integration test scenarios

3. **Acceptance criteria** — From feature spec
   - Business requirements
   - Success metrics
   - Definition of done

**Example:**
```bash
# Read UAT file
features/uat/p142.md

# Read E2E test stubs
e2e/p142-export-csv.spec.ts
e2e/p142-smoke.spec.ts
```

**Agent reports:** "Found 3 acceptance criteria, 2 E2E test files, 4 test scenarios."

---

## Implementation: Feature + Tests

Agent implements TWO things in parallel:

### 1. Feature Code
- Follows technical requirements from spec
- Implements business logic
- Follows code style (React 19, TypeScript, Tailwind)
- Handles edge cases from UAT

### 2. Test Implementation
- **Fills in E2E test stubs** — Replace `// TODO: implement test` with actual test code
- **Creates unit tests** — If needed for complex logic
- **Verifies test structure** — Tests match acceptance criteria
- **Establish page state before asserting** — After `page.goto()`, check which tab, panel, or step the page defaults to. If your assertion targets a non-default state (e.g., a secondary tab), navigate there explicitly first. Never assume the default UI state matches what you need to test.

**Example:**
```typescript
// BEFORE (stub):
test('should export CSV when clicking export button', async ({ page }) => {
  // TODO: implement test
});

// AFTER (implemented):
test('should export CSV when clicking export button', async ({ page }) => {
  await setTestSession(page, testUser.email);
  await page.goto('/sifter/123/results');

  const exportButton = page.getByRole('button', { name: /export/i });
  await exportButton.click();

  // Verify CSV download
  const download = await page.waitForEvent('download');
  expect(download.suggestedFilename()).toMatch(/responses-.*\.csv/);
});
```

---

## Test Execution

**Agent runs tests after implementation:**

```bash
# Unit tests
npm test

# E2E tests (specific feature)
npm run test:e2e -- e2e/p142-*.spec.ts

# All E2E tests
npm run test:e2e
```

**Agent interprets results:**
- ✅ All tests pass → Ready to commit
- ❌ Some tests fail → Analyze errors, fix code, re-run
- ⚠️ Tests can't run → Fix test infrastructure first

**Progress reporting:**
Agent tells user what's happening:
- "Running tests... 7/10 passing"
- "Fixing: Login validation missing email check"
- "Re-running tests... 9/10 passing"
- "Fixing: Empty state not handling null responses"
- "All tests pass ✅"

**Iteration limit:**
- Agent iterates up to 5 times
- If still failing after 5 iterations, agent reports to user for help

---

## Handling Test Failures

**When tests fail, agent:**

1. **Reads error messages carefully**
   - What test failed?
   - What was expected vs actual?
   - Stack trace (where in code?)

2. **Identifies root cause**
   - Logic error in feature code?
   - Edge case not handled?
   - Test stub incorrectly filled in?

3. **Fixes the CODE (not the test)**
   - Principle: Tests are the spec, code must match
   - If test seems wrong, agent flags it to user

4. **Re-runs tests**
   - Same command: `npm test && npm run test:e2e`
   - Checks if fix resolved the failure

5. **Iterates until pass**
   - Max 5 iterations
   - If still failing, reports to user: "Tests still failing after 5 attempts. Error: [details]. Need help debugging."

**Example iteration:**

```
Iteration 1:
  Tests: 8/10 passing
  Failures:
    - "Export button disabled" test failed
    - Expected button to be disabled, but it was enabled

  Analysis: Missing check for empty responses array
  Fix: Add condition: disabled={responses.length === 0}

  Re-running tests...

Iteration 2:
  Tests: 10/10 passing ✅

  All tests pass. Ready to commit.
```

---

## TDD Flow

```
1. Write failing test first
2. Run test, confirm it fails for RIGHT reason
3. Implement MINIMAL code to pass
4. Run npm test — MUST paste output
5. If tests fail → fix before proceeding
```

**Skip TDD only for:**
- Pure refactoring (tests exist)
- UI-only with no logic
- Trivial changes (typos)

---

## Agent Behavior

The dev agent:

**0. Pipeline stamp (if P-number provided):**
- Apply pipeline stamp (P659) from Workflow step 0.4 — sets `delivery_stage: dev`, `status: in-progress`, appends to `pipeline_ran`, checks predecessor
- Report: "Marked pN as in-progress in kanban."
- Skip silently if no feature file (inline description mode)

**1. Pre-flight checks:**
- Reads feature spec (business + UX + technical) — **copy enumerated values verbatim**: any phase name, enum value, or string literal in the spec (e.g., `'polish'`, `'visibility'`, `delivery_stage: dev`) must be transcribed exactly. Do not substitute synonyms.
- Reads UAT scenarios (features/uat/pN.md)
- Reads E2E test stubs (e2e/pN-*.spec.ts)
- Reads acceptance criteria
- **Two-party check (step 0.3):** If spec references `/live`, `clarity_sessions`, `session_code`, `joiner`, or `LiveMeeting` — verify a feature-specific two-party test exists before implementing. See Workflow step 0.3.

**2. Implementation:**
- Implements feature code (follows technical requirements)
- Fills in TODO stubs in E2E test files
- Creates unit tests if needed
- Follows code style (React 19, TypeScript, Tailwind)

**3. Test execution:**
- Runs: `npm test && npm run test:e2e`
- Checks: How many pass? How many fail?
- Reports progress to user

**4. Iteration loop (if tests fail):**
- Analyzes error messages
- Identifies root cause
- Fixes code (NOT the test)
- Re-runs tests
- Repeats until ALL tests pass (max 5 iterations)

**5. Commit (only if tests pass):**
- Runs pre-commit checks
- Creates commit with descriptive message
- Reports completion to user

**6. Completion verification:**
The dev agent runs a comprehensive checklist before marking work complete:
1. Runs full test suite (E2E + unit + smoke)
2. Verifies no existing tests broken (regression check)
3. Checks acceptance criteria from spec
4. Review ran (step 9.5, every change; UI lenses when UI changed) and its receipt is current
5. Reports results to user with clear pass/fail status

**Never skip verification:** The agent MUST verify all criteria before returning. Partial completion is not allowed - iterate until all checks pass.

**Self-review checklist:**
- [ ] Feature code implements all acceptance criteria
- [ ] E2E test stubs filled in (no TODOs left)
- [ ] All tests pass (unit + E2E)
- [ ] No console errors
- [ ] Code follows style guide
- [ ] Pre-commit checks pass
- [ ] No locked view files modified (if view_locked present in spec)

---

## When Stuck

If 3+ attempts fail or you're fighting the architecture:

**1. STOP** — Don't keep trying the same thing

**2. Root cause first**
```
- Read error messages COMPLETELY
- Reproduce consistently
- Trace backward to source
- Hypothesis: "X is root cause because Y"
```

**3. If still stuck, present options:**
```
Problem: [what's blocking]

Options:
A) Quick fix: [hacky, note tech debt]
B) Local refactor: [fix area, ~N files]
C) Needs discussion: [architecture issue]

Which approach?
```

---

## Completion Criteria

Before marking a feature complete, `/dev` verifies:

**Required checks:**
- [ ] All new E2E tests pass
- [ ] All new unit tests pass (if any were created)
- [ ] All smoke tests pass (fast regression detection)
- [ ] All existing tests still pass (no regressions introduced)
- [ ] Acceptance criteria met (from spec Business Requirements section)

**Conditional checks:**
- [ ] Review is not optional: step 9.5 runs `/finish` on every change, with UI lenses when UI files changed (P1505)
- [ ] If UI feature: No console errors in browser
- [ ] If API changes: No breaking changes to existing endpoints (or documented as breaking)

**Output to user:**
```
✅ All tests passing
✅ Acceptance criteria verified
✅ No regressions detected

Running /finish...
[Review findings presented — HIGH/MEDIUM/LOW]
[Fixed, written down, or needs your decision]

Feature ready for QA — status: qa, delivery_stage: dev set in spec.
Branch: feature/pN-xxx
Look at it live, then /ship pN when satisfied → merges to local main and closes the spec; /push puts it on prod.
(Held instead? "Held for a browser look — <owed boxes>. /ship refuses until they are ticked.")
```

**Failure handling:**
- If ANY required check fails → do NOT mark complete
- Report which check failed and why
- Iterate on fix until all checks pass

---

## Definition of Done

**Prod ready. Proud to ship it.**

- ALL tests pass (unit + E2E + smoke)
- Pre-commit checks pass
- It actually works (you tried it)
- You applied both lenses (sustainability + skeptic)
- You'd be proud to debug this at 3am

**CRITICAL: Do NOT commit if tests fail.**

If you're hesitating — that's a signal. Fix what's causing it.

---

## Resume Support

If spec has checkboxes, they track progress:
- `[ ]` = pending — do this task
- `[x]` = done — skip

After each task passes tests, mark `[x]` in spec file. If interrupted, re-run `/dev` and it picks up where you left off.

---

## Output

```markdown
## Done

**Task:** [description]

**Test Results:**
- Unit tests: [X/Y passing]
- E2E tests: [X/Y passing]
- Total: [X/Y passing] ✅

**Test Evidence:**
[PASTE npm test output]
[PASTE npm run test:e2e output]

**Files Changed:**
- src/...
- src/...
- e2e/... (tests implemented)

**Test Iteration Log:**
- Iteration 1: [X/Y passing] - Fixed: [what was fixed]
- Iteration 2: [X/Y passing] - Fixed: [what was fixed]
- Final: [X/Y passing] ✅

**Sustainability/Skeptic Notes:**
- [Any concerns, assumptions, or things to watch]

**Status:** DONE / BLOCKED [reason]
```

---

## Example Usage

### Input
```
/dev features/p142_export_csv.md
```

### Output (with test-driven workflow)

**Step 1: Reading tests**
```
Reading feature spec...
Reading UAT scenarios: features/uat/p142.md
Reading E2E test stubs: e2e/p142-export-csv.spec.ts, e2e/p142-smoke.spec.ts

Found 3 acceptance criteria, 2 E2E test files, 4 test scenarios.
```

**Step 2: Implementation**
```
Implementing feature:
  - Created: src/lib/csv/export.ts
  - Modified: src/app/sifter/[id]/results/page.tsx
  - Modified: package.json (added papaparse)

Filling in test stubs:
  - e2e/p142-export-csv.spec.ts (2 tests implemented)
  - e2e/p142-smoke.spec.ts (1 test implemented)
```

**Step 3: Running tests**
```
Running: npm test && npm run test:e2e

Tests: 9/10 passing
Failures:
  - "disables export when no responses" test failed
  - Expected button disabled, but enabled

Analyzing error...
```

**Step 4: Iteration**
```
Root cause: Missing check for empty responses array
Fix: Added disabled={responses.length === 0} to ExportButton

Re-running tests...

Tests: 10/10 passing ✅
```

**Step 5: Completion verification**
```
Running completion checklist...
✅ All E2E tests pass (3/3)
✅ All smoke tests pass (1/1)
✅ No regressions (512 existing tests still pass)
✅ Acceptance criteria verified

⚠️  UI files modified: src/app/sifter/[id]/results/page.tsx
    Running /finish (step 9.5 — review is not optional, P1505)...

Feature implementation complete.
```

**Step 6: Commit**
```
All tests pass. Running pre-commit checks...

Pre-commit checks pass ✅

Creating commit:
  feat(sifter): add CSV export for responses

  - Export button on results page
  - Generates CSV with question, response, timestamp
  - Disabled when no responses
  - E2E tests for export and disabled state
  - Smoke test for page load

  Tests: 10/10 passing

  Co-Authored-By: Claude Sonnet 4.5 <noreply@anthropic.com>

Committed: abc1234
```

**Important notes:**
- Agent NEVER skips tests
- Agent NEVER commits if tests fail
- Agent fixes code to match tests (not tests to match code)
- Agent reports progress so user knows what's happening
- Agent asks for help if stuck after 5 iterations

---

### Example: Feature Complete with UI Changes

```
Reading tests from e2e/p142-dark-mode.spec.ts...
Implementing dark mode toggle...
Running tests...

Iteration 1: ❌ Toggle not visible on profile page
  → Fix: Add toggle to ProfileHeader component
  → Re-run tests

Iteration 2: ❌ Theme preference not persisted
  → Fix: Add localStorage persistence
  → Re-run tests

Iteration 3: ✅ All tests passing

Running completion checklist...
✅ All E2E tests pass (3/3)
✅ All smoke tests pass (1/1)
✅ No regressions (512 existing tests still pass)
✅ Acceptance criteria verified

⚠️  UI files modified: src/app/components/ProfileHeader.tsx
    Running /finish (step 9.5 — review is not optional, P1505)...

Feature implementation complete.
```

---

## Feature UAT Gate

After successful commit, mark the feature ready for QA — do NOT move to `features/done/` yet.

1. **AC completeness check:** Review each `## Acceptance Criteria` and `## Done-When` checkbox. Only mark `[x]` for items you actually implemented and verified in this run. If any items remain `[ ]` (e.g., layers not yet fixed in a matryoshka spec), do NOT set `status: qa`. Report: "Cannot mark as ready — {N} completion items still unchecked: {list}."
1b. **Founder asks:** If the spec changed since `/dev` began or the founder sent feedback during this build, spawn one reviewer with the "Founder asks with no criterion" section of `.claude/commands/slava/build/finish/criteria/specs.md`, the spec, and the founder's messages (`/finish` Step 4 says how to get them). `/finish code` does not run it. Answer each listed ask in the UAT report: criterion added (commit that spec edit before reporting), declined with a reason, or escalated. Advisory: the list itself blocks nothing, but a criterion you add is a real one, and while it is unticked step 1 holds `status: qa`.
2. **Determine test URL:** Run `pwd` to identify worktree slot. Look up port from `docs/technical/worktree-setup.md` (w0=5001, w1=5100, w2=5200, etc.). If on main (w0), port is 5001.
3. **If a user-visible file changed — any `src/**/*.tsx` that is not a test, any `src/**/*.css`, `index.html`, Tailwind or theme config: Auto-run visual verification** (do not ask — just do it). The trigger is the surface a user sees, not the file type: a CSS-only change reaches this step too, and so does a shared component outside `src/app/` (`src/components/ui/`, `src/auth/`), which every page renders (P1785). A change that alters nothing rendered — comments, types or tests only — is not user-visible.
   - **Pre-check:** Run `mcp__claude-in-chrome__tabs_context_mcp` to verify Chrome MCP is available. If it errors → skip to fallback immediately (don't spawn).
   - Take screenshots at 3 viewports: desktop (1280px), tablet (768px), mobile (390px)
   - Read the visual QA checklist from `.claude/rules/visual-qa.md`
   - **Check for Visual Specification:** If spec has `## Component Strategy` with a Visual Specification subsection, read it. This provides design intent (hierarchy, register, spacing, animation) that the QA subagent should evaluate against. (legacy: written only by the archived `/ui`.)
   - **Spawn a SEPARATE visual QA subagent (`model: "sonnet"`)** (anti-confirmation-bias: it must NOT see the code diff):
     ```
     You are a visual QA reviewer. You succeed by FINDING problems, not confirming quality.

     Here are screenshots of a feature at http://localhost:{port}/{relevant-path}
     at 3 viewports (desktop 1280px, tablet 768px, mobile 390px).
     {attach all screenshots taken above}

     ## Defect checklist
     Apply this visual QA checklist to every screenshot:
     {inlined visual-qa.md checklist}

     ## Design quality evaluation (only if Visual Specification provided)
     {if Visual Specification exists, inline it here; otherwise omit this section entirely}

     If a Visual Specification is provided, also evaluate:
     - Does the visual hierarchy guide the eye to the primary action as specified?
     - Does information density match the stated density intent?
     - Does the component's visual weight match adjacent pages (if visual reference was given)?
     - Are the specified Tailwind classes for spacing/animation consistent with what's rendered?

     Return exactly one of:
     - PASS: no visual issues found. List what you checked.
     - FAIL: list each issue found with which screenshot and viewport.
       For defect issues: overflow, clipping, spacing, contrast, etc.
       For design issues (if Visual Specification was provided): hierarchy mismatch, density mismatch, etc.
     ```
   - If subagent returns **PASS**: proceed to step 4
   - If subagent returns **FAIL with defect issues**: fix them, re-screenshot, re-run QA subagent (1 retry max). If still failing after retry, report the remaining defects to the user with the screenshot and viewport for each. The surface was seen, so this is not an owed check (step 3b): the founder fixes it now via `/fix` or decides at the live look.
   - If subagent returns **FAIL with design-quality issues only**: these are *perceptual* (hierarchy / density / visual-weight). Surface them to the user for the live look. Not an owed check (the surface was seen). The perceptual layer is surfaced, never blocking — the blocking checks are the deterministic **p955-gate** at pre-commit (separate, already ran).
   - **Fallback** (Chrome MCP unavailable): the deterministic **p955-gate** already ran at pre-commit (Chrome-independent vitest+jsdom) and BLOCKS independently of this step. Only the *perceptual* pass is missing — and an unseen surface is never handed off silently: record it as an owed browser check (step 3b).
3b. **Owed browser checks (P1785, founder decision D1: "hold until checked").** For each user-visible surface or **state** this change touched that step 3 did not screenshot — Chrome unavailable, or a signed-in, two-party or prod-only state this session cannot reach — add one box to the spec's `## Done-When` (or `## Acceptance Criteria` when it has no Done-When):
   ```
   - [ ] Browser check owed: <route> in <state> — <what to look at>
   ```
   - **Not owed:** a design-quality FAIL, or a defect still FAILing after the retry. Those surfaces were seen; step 3 handles them.
   - **Commit the box to the ref that ships** — the feature branch, or `main` through `git-ops.sh commit-to-main` when step 0 routed there. A box left on disk is invisible to `/ship`, which reads the branch tip first.
   - **Hold:** while any owed box is unticked, skip steps 4 and 5 (no `qa`, no stamp) and go on to steps 6 and 7 — step 7's Owed branch is how the founder learns what to look at. Gate 2.5 refuses `/ship` on the unticked box.
   - **Discharge** — by the founder (a live look) or any session driving a browser: look at **the named state**. **If it looks right**, tick the box with evidence of that state (a screenshot path or a one-line observation), commit the tick to the shipping ref, then finish this gate's steps 4 to 6 (`qa`, the `ready for QA` stamp commit that P920 closure requires, fix-kanban). **If it shows a defect**, do not tick: fix it through `/fix`, whose review and QA gate cover the new code, and look again. A tick records a look that *confirmed* the state; gate 2.5 counts box state and cannot see evidence, so the box must name the state precisely enough that a false tick is a visible lie.
   - **Prod-only states.** If the same state is reachable on local or TEST, look there and tick, adding the prod re-check as a trailing `[post-deploy]` clause on the same line (`/create-spec`'s post-deploy rule — never its own box). If it cannot be reached before deploy, **only the founder** may release it, by an explicit instruction in the session; the tick then reads `— founder: ship unseen, [post-deploy] look on prod` (D1a). An unticked box with a trailing clause still blocks.
   - **No spec** (inline description mode) has nowhere to hold a box: name every unseen surface in the handoff instead (see the last line of this gate).
   - Never route an owed check to the task inbox (P1785: it is not reviewed fast enough to be a hold).
4. **Set `status: qa`** — keep existing `delivery_stage: dev` (already set by pipeline stamp on entry; do NOT rewrite it).

   `qa` means *built, waiting for you* — it is the board's only signal separating this from work still
   in flight, and it restores the original design in [decisions.md](../../../../docs/decisions.md)
   2026-02-26 *"P440 — QA status as dev-completion signal"*: **`/dev` and `/fix` land features here.**
   `/fix` has always done this; `/dev` drifted, and the drift left every `/dev`-flow spec unable to
   reach a shippable state without the browser skill `/verify` (archived 2026-12-04, P1785), which had
   nothing to point at for infra or skill work.

   **It is a display signal, not a gate.** Since P1169, `ship-gates.sh` gate 2.5 reads the completion
   checkboxes and `pipeline_ran` directly and never consults `status:`. Nothing downstream breaks if
   this write is skipped; the board just lies. Never re-gate anything on this field.

   **Guards — on the first hit, skip this write and step 5, then continue at step 6 (the `qa` hard gate in `.claude/rules/features.md`):**
   - `locked_at:` present → do not change status (`.claude/rules/features.md` Manual Status Lock)
   - Any `## Acceptance Criteria` or `## Done-When` checkbox still `[ ]` → do not change status;
     report the unticked items (this is step 1 above, restated as the write-time guard)
   - `status:` not `in-progress` → do not change status
5. Commit: `chore: pN ready for QA — {title}` — not while an owed browser check is unticked (step 3b); the session that discharges the last owed box writes it.

   **"QA", not "UAT" — the string is a contract, not a label.** `git-ops.sh`'s no-branch closure
   path (P920) proves the implementation actually landed by looking for a non-revert commit whose
   *subject* carries the P-number and the literal phrase `ready for QA`. `/fix` has always written
   that phrase; `/dev` wrote `ready for UAT`, so the closure path has only ever worked for
   `/fix`-flow specs — it rejected every `/dev` spec with *"no qualifying stamp commit found"*
   (found on P1164, 2026-08-27). Do not reword this subject.
6. Run fix-kanban: Invoke `/slava:maintain:fix-kanban`
7. **Open it and say how to test it.** The handover opens the exact route in Chrome (never a one-time link) and lists numbered test steps, each with the expected result, the port and which test account to use (name the account, never its password). With nothing a user sees to open, say so and give the command that shows the result instead. If Chrome is unavailable, give the URL and say it was not opened.
   Then tell the user — **branch on what held the gate:**
   - A non-owed item still `[ ]` (step 1, step 4's guard): "Cannot mark as ready — {N} completion items still unchecked: {list}." Never the ready text below.
   - None owed: "Feature ready for QA — on branch `feature/pN-xxx`, or on `main` if step 0 routed this there (say which) — at **http://localhost:{port}/**. Visual QA: {✅ passed / ⚠️ issues found — see above / — no user-visible change}. Look at it live if it changed something a user sees, then `/ship pN` to merge and close the spec."
   - Owed: "Held for a browser look — on {branch or `main`} at **http://localhost:{port}/**. Owed: {each box, verbatim}. `/ship pN` refuses until each is ticked with what you saw; the session that ticks the last one sets `qa` and writes the stamp."

**Do NOT:**
- Move spec to `features/done/` — that happens in `/ship`
- Set `status: done` or `all-done` — those happen in `/ship`
- Deploy to prod — that happens in `/push`, after `/ship`

If no spec file exists (inline description mode), skip steps 1, 1b and 4 to 6: there is no spec to tick or stamp. Still run step 3 when a user-visible file changed, and name every surface it could not screenshot in the handoff (step 3b, No spec).

---

## Related

- `/slava:lean` — Challenge scope, find the MVP
- `/slava:build:generate-uat` — Generate UAT scenarios and E2E test stubs
