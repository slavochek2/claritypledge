---
name: finish
description: "The end-of-build review standard (P1505): classifies what changed, runs criteria reviewers plus external reviewers by stakes (Gemini review model, the OpenRouter `glm` slot unless skipped, Codex, Opus), and writes the review receipt. Called by /dev and /fix; run standalone after any ad-hoc build, or when the Stop-hook review gate asks for it."
when_to_use: "Automatically inside /dev (step 9.5) and /fix (QA gate). Standalone: at the end of any build done outside /dev or /fix, and whenever the Stop-hook review gate (verify-before-stop.py) names files to review."
version: 1.3.2
---

# /finish

Smart review dispatcher. Classifies what changed, runs the right reviews, skips what already ran.

> **Principle:** The right review for the right change. One command, zero briefing.

## Usage

```bash
/finish              # Review all changes (auto-classify)
/finish code         # Code review only (for /dev and /fix auto-mode)
/finish <file>...    # Review exactly these files — what the P1505 Stop-hook gate asks for
```

**This skill is the founder's end-of-build review standard (P1505), in one place.** The lenses
live in `criteria/code.md`; who reviews is Step 4b; proof it ran is Step 6b. Nothing else
restates them — point here. The Stop hook (`.claude/hooks/verify-before-stop.py`) blocks a
"done" over edited code that has no receipt, so this runs whether or not `/dev` or `/fix` did.

---

## Codex execution

Apply this section only when Codex is the main agent.

Read the applicable repo rules and criteria files directly. Resolve
`criteria/` under `.claude/commands/slava/build/finish/` when running the
generated Codex skill. Use native reviewers in place of Step 4's Claude
Agent calls. Set `fork_turns: "none"` and pass only the scoped files and
brief. In standalone mode on shared main, establish the exact task paths
before Step 1. Use file-argument mode and establish a review base. For
uncommitted tracked edits use `git diff HEAD -- <paths>`, including staged
and unstaged changes. If task commits are already on main, use the known
pre-task base and path-filtered diff through the current files. Give both
review lanes the same patch and include complete new-file content. Compare
the scoped patch with the task-owned edits and commits to catch overlapping
changes. If scope, the base or ownership is ambiguous, ask before
submitting a review prompt.
If dispatch is unavailable, apply those criteria inline and report that
the criteria review was a self-review.

Run Step 4b in the main session. Use shell jobs and separate output files
for reviewer runs. Wait for each job and retain its exit status before
checking its output. Apply external routing and disclosure gates to every
payload. If Gemini delegation fails, await any in-flight Codex review and
reuse valid same-round Codex evidence. If Codex has not been attempted and
the payload is eligible, run the Step 4b Codex route once. Do not retry
Gemini or Codex in that round. If an Opus review is called for and
unavailable, record it as missing. A supplemental native review can run
under its actual identity.

Run the same snapshot, tally, stamp and receipt steps. The tally's
session-based enforcement depends on `CLAUDE_CODE_SESSION_ID`. In Codex,
inspect the record for the exact snapshot with
`review_receipt.py tally --show --snapshot <path>`. Before normal closeout,
require `status: reviewed` and confirm the evidence is recorded in that tally.
An empty or missing record blocks closeout even if the command exits zero.
Write the receipt successfully before appending a normal stamp, including
when `dev` runs Step 9.5a. On a HOLD, follow Step 4b's
exit-3 procedure and require the founder's explicit decision. Preserve founder approval
for waivers and for the questions Step 5 names. Apply approved fixes with `apply_patch` and run
command checks through `.codex/hooks/run-verified.sh`. Ask in chat and wait if no
question tool is available. The repo's Codex lifecycle Stop hook checks
verification after a tracked edit. It does not enforce Claude's review
receipt gate. Complete the receipt steps in the main session.

## Step 1: Gather Context

Run in parallel:

```bash
git diff --name-only                    # Unstaged changes
git diff --cached --name-only           # Staged changes
git diff main...HEAD --name-only        # All branch changes vs main
git branch --show-current               # Current branch
git log main..HEAD --oneline            # Branch commits
git ls-files --others --exclude-standard # New, untracked files (no diff shows them)
```

Union all file lists into `CHANGED_FILES`. **If files were passed as arguments, `CHANGED_FILES` is
exactly those files** — on the shared main checkout the diff also holds co-tenant work.

**If empty:** Report "Nothing to review — working tree clean, no commits ahead of main." → exit.

**If a P-number feature is detected** (from branch name or commits): read the feature spec for context to pass to reviewers.

---

## Step 2: Classify Changes

Apply path-pattern matching to `CHANGED_FILES`. Each file can trigger one or more review types:

| Path pattern | Review key | Reviewer |
|---|---|---|
| `src/**`, `e2e/**`, `scripts/**/*.{ts,mjs,py,sh}` | `code` | Subagent with `criteria/code.md` |
| any `src/**/*.tsx` that is not a test, `src/**/*.css`, `index.html`, Tailwind or theme config | `uat` | Report only — the rendered check happens at `/dev`'s UAT gate or `/fix`'s QA gate |
| `.claude/commands/slava/**` | `skills` | Subagent with `criteria/skills.md` |
| `.claude/rules/**`, `CLAUDE.md` | `rules` | Subagent with `criteria/rules.md` |
| `supabase/migrations/**` | `migrations` | Subagent with `criteria/migrations.md` |
| `features/p*.md` (not in `done/`) | `specs` | Subagent with `criteria/specs.md` |
| `docs/**`, `features/**` (public prose) | `privacy` | Delegate to `/privacy` |
| `docs/decisions.md`, `docs/technical/**` | `docs` | Subagent with `criteria/docs.md` |

**If `/finish code` was invoked:** only run `code` type, skip all others.

Report briefly and proceed immediately — no confirmation prompt:

```
Reviewing 12 files — spawning 3 reviewers (code, skills, privacy). uat: report only (rendered at the UAT gate).
```

Do NOT ask "proceed?" — the user invoked `/finish`, that IS the proceed.

---

## Step 3: Detect Already-Ran Reviews

For each review type, check for existing artifacts. Skip reviews that already completed:

| Review key | Detection method |
|---|---|
| `privacy` | `.claude/.privacy-reviewed` OR `$(git rev-parse --git-common-dir)/.privacy-reviewed` stamp exists AND its SHA covers all watched-path commits since `git rev-list --count origin/main..HEAD -- WATCHED_PATHS` returns 0 uncovered commits |
| `code` | `scripts/finish-skip-check.sh <pN>` exits 0: a `{"type":"code",...}` entry for this `pN` whose **`sha` equals the current `HEAD`**, **and** a working tree and index with no change of any kind (modified, staged, deleted, renamed, new untracked file). Any other exit means the review runs. See the P1203 and P1662 notes below |
| `skills` | `$(git rev-parse --git-common-dir)/.finish-reviewed` has a `{"type":"skills","branch":"<current branch>",...}` entry newer than last commit |
| `rules` | `$(git rev-parse --git-common-dir)/.finish-reviewed` has a `{"type":"rules","branch":"<current branch>",...}` entry newer than last commit |
| `migrations` | `$(git rev-parse --git-common-dir)/.finish-reviewed` has a `{"type":"migrations","branch":"<current branch>",...}` entry newer than last commit |
| `docs` | `$(git rev-parse --git-common-dir)/.finish-reviewed` has a `{"type":"docs","branch":"<current branch>",...}` entry newer than last commit |
| `specs` | `$(git rev-parse --git-common-dir)/.finish-reviewed` has a `{"type":"specs","branch":"<current branch>",...}` entry newer than last commit |

> **P1203 — why `code` keys on `sha` and not on branch + recency.** On `main` the branch matches every
> entry, so "an entry for this branch, newer than the last commit" is satisfied by a **co-tenant's
> review of entirely unrelated work** from minutes ago — and `/finish` would then skip the code review
> altogether. Direct-to-main is routine, not exceptional. Keying on the reviewed `sha` catches a moved
> `HEAD`: the review is stale and must re-run. Entries predating P1203 carry no `sha`, so they never
> match and the review simply runs — the safe direction. Apply the same reasoning before extending this
> to the other review types; they are not fixed here because only `code` gates a ship.
>
> **P1662 — `sha` alone is not enough.** "Same `HEAD` ⟹ same tree" is false for uncommitted work, which
> `/finish` reviews: review, edit a file without committing, re-run, and a `sha`-only check skipped the
> review, so the edit shipped unreviewed. The skip now also requires a completely clean tree, which
> `scripts/finish-skip-check.sh` checks (canary: `scripts/test-p1662-finish-skip-check.sh`). A content
> receipt was tried and rejected in review: deleted files, a staged-versus-worktree split and unreadable
> files all passed it. The cost is deliberate: a re-run on a dirty tree always reviews again.

**File-argument mode never skips** (`/finish <file>...`, which the Stop-hook gate asks for): a
`.finish-reviewed` stamp is not a review receipt, so skipping would leave the gate blocking with
nothing written. Every row below applies only to the no-argument mode.

Report what was skipped: "Skipping privacy — stamp covers every watched-path commit."

---

## Step 4: Dispatch Reviews

### Subagent reviews (spawn in parallel — single message, multiple Agent calls)

For each review type that needs a subagent (**skip the `code` criteria subagent when Step 4b external reviewers run** — `review_receipt.py plan` returns `code_criteria_subagent: "skip"` because external prompts already carry `criteria/code.md`; **preserve** non-code criteria subagents `migrations`, `skills`, `rules`, `docs`, `specs` on mixed changesets):
1. **Read the criteria file:** `.claude/commands/slava/build/finish/criteria/{type}.md`
2. **Read the changed files** (or their diffs if files are large)
3. **If feature spec exists:** read it for context
4. **If `docs/decisions.md` [technical] entries exist:** extract them for the code reviewer
5. **Spawn subagent** with all content inlined:

```
Agent(
  description="{type} review",
  subagent_type="general-purpose",
  model="sonnet",
  prompt="You are reviewing {type} changes for ClarityPledge.

[CRITERIA FILE CONTENT INLINED]

## Changed Files
[FILE CONTENTS OR DIFFS INLINED]

## Feature Context (if available)
[SPEC SUMMARY]

## Prior Technical Decisions (for code review)
[decisions.md [technical] entries]

Find all specific issues (expect 3-15 for typical changes). If genuinely clean, state what you checked and why no issues were found."
)
```

**For `specs`, also pass the founder's messages** since the spec's last commit, for the "Founder asks" check. In a session that holds them, use the conversation. Otherwise:
```bash
# The commit before the last one, so an amendment just committed is still covered. A spec with one commit uses that date; with none, there is no bound.
SINCE="$(git log -2 --format=%cs -- <spec> | tail -1)"
~/.agents/bin/hist '.' --project "$(git rev-parse --path-format=absolute --git-common-dir | xargs dirname)" --role user --since "${SINCE:-2000-01-01}" --jsonl
```
The `'.'` query is required: with none, `hist` prints its usage and no messages. The role `user` also holds task notifications, skill prompts and cross-session messages (`Another Claude session sent…`), and `--project` reaches beyond this feature: keep only the founder's own words about it.

### Step 4b: External reviewers by stakes (P1505 — always, in addition to the subagents above)

Founder ruling 2026-10-16: start with the cheapest, add as stakes rise, and keep the bar for Codex
low. Under-reviewing costs the founder's attention later, and that costs more than reviews do.

**The main session runs this step, never a subagent.** It needs several background Bash calls and,
for Opus, an `Agent` (or `claude -p --model opus` in non-Claude harnesses).

**0. Plan, capture tree state, and snapshot first.**
1. Before **every** snapshot, capture `REVIEWED_SHA` and `REVIEWED_CLEAN` **independently** (never gated on `snapshot &&`, so they remain available for a founder waiver):
   ```bash
   echo "REVIEWED_SHA=$(git rev-parse HEAD) REVIEWED_CLEAN=$(scripts/finish-skip-check.sh --tree-state)"
   ```
   Keep both printed values literally (a shell variable does not survive to a later tool call, P1662).
2. Ask the single authoritative planner for the roster (P1753):
   ```bash
   python3 scripts/review_receipt.py plan --kind finish [--round first|freshness] \
     [--after <previous snapshot>] [--high-finders <csv>] [--builder <id>] --json -- <CHANGED_FILES>
   ```
   Pass `--builder` from build-session provenance when known; omit to auto-detect (`CODEX_*` → `DSH_*` → `CLAUDE_CODE_SESSION_ID` → `unknown`).
3. Take the snapshot:
   ```bash
   python3 scripts/review_receipt.py snapshot [--after-hold "<founder's answer>"] -- <CHANGED_FILES>
   ```
   **Hard prerequisite:** `snapshot` MUST exit `0` and print a non-empty path before launching any reviewer. The receipt records exactly what the reviewers saw, and nothing written later.

**When a job is finished (P1766).** The tool decides from the recorded rounds, not the founder. `tally` and `resolve`
print a `VERDICT:` line; do what it says. A job's rounds are the reviewed `/finish` rounds since the last receipt that
share a code file in this worktree, whatever the session or branch. `review round N on these files (7 days)` is
information only.

| Verdict | Do |
|---|---|
| `REOPENED:` line | A bug came in after the receipt. Fix or disprove it, then review again until `FINISH`. |
| `CONTINUE` | Fix or resolve what it names, then one more round (Freshness, below). A clean round still needs a second clean one. |
| `FINISH` | Two clean rounds in a row and no serious bug open. Write down the small findings of this round, do not fix them, and go to Step 6. |
| `INCOMPLETE` | Neither Gemini nor Codex ran. Follow Failures below; it counts neither way. |
| `HOLD` | Round 10 and not clean. The next `snapshot` exits `3` and writes nothing. Launch no reviewer and do **not** run `tally --abandoned`. Ask the founder one product question: **cut that part, or delay?** Say which part and which bug. On their answer, act on it and pass `--after-hold "<their answer>"` once, on the next snapshot: ten more rounds. Never invent an answer. An unattended batch leaves the item and takes the next one. If the founder says to ship as it is, that is a waiver: tally any open round, run `review_receipt.py waive --reason "founder: ..." -- <files>`, write the stamp with `clean` false and `"waived":"founder"` as its last field, and skip Step 6b. |

- **Clean** = Gemini or Codex ran, and no serious bug counts. A serious bug (HIGH) counts when you reproduced it, or
  unverified on a Tier 3 file. A HIGH in a document (a `.md` outside dot-directories, except `CLAUDE.md`, `AGENTS.md`,
  `GEMINI.md`, `SKILL.md`) that was in the snapshot never counts.
- **Close a serious bug** with `python3 scripts/review_receipt.py resolve --snapshot <its round> --id <id from tally>
  --as fixed|disproved --how "<20+ characters>"`. `fixed` after the fix is made (refused while nothing changed); `disproved` when the claim was wrong,
  which also makes that round clean. An open one blocks `write`.
- **The same file had a serious bug three rounds in a row** (`NOTICE:`): **remove before redesign.** Did the founder ask
  for this part? Does something else already protect against it? Would a person hit it in normal use? If it is an
  extra that is already covered, remove it and tell the founder in one line. If it was asked for, build it a simpler
  way. Ask first only when users would notice (P1758: ten rounds on an extra the server already covered).
- **Documents get one review.** Put changed prose in the first snapshot only; leave it out of later ones. It needs no receipt; a change to documents only
  ends after its one review, with no `VERDICT:` line and no Step 6b. Every later snapshot
  holds **every code file of the job**, not only the fixed ones.

**Roster summary (owned by `scripts/review_receipt.py plan` — always run `plan`, never hand-compute):**

| Reviewer | Runs when (`plan --json` `run` list) | How |
|---|---|---|
| Gemini (review model) | **every run** (Round 1 and freshness) | write a prompt file (`criteria/code.md` + diffs), then run `~/.agents/bin/delegate-gemini --model "$(sed -n 's/^REVIEW_GEMINI_MODEL=//p' ~/.agents/model-defaults.env)" --file <prompt file>` |
| OpenRouter reviewer (key `glm`, advisory) | Round 1 on all tiers when disclosure is `allowed`; freshness only if in `--high-finders` and `allowed` | same prompt file as Gemini: `~/.agents/bin/ask-model openrouter --timeout 600 --prompt-file <prompt file>` (`OPENROUTER_MODEL` in `~/.agents/model-defaults.env`) |
| Codex | Round 1 on Tier 2/3 (non-Codex builder), or promoted on Tier 1/2/3 when the OpenRouter reviewer is `skipped-embargo`/`skipped-unknown`; freshness only if in `--high-finders`; or Gemini-failure evidence fallback. Then the run budget may remove it (below) | `~/.agents/bin/codex-review --prompt-file <prompt file>` (same prompt; Codex also reads the repo) |
| Opus adversary | Round 1 on Tier 3 (sensitive paths: migrations, functions, auth/session/RLS, hooks, settings, gates, receipt/stamp scripts); **never auto-re-runs on freshness** | Claude Code: `Agent(model="opus")` writing its report to a file. Non-Claude harnesses: `claude -p --model opus` if available and authenticated, else record `opus=missing (unavailable)` or `opus=failed (...)` without blocking |
**Codex run budget (P1808).** `plan` applies it last, after the roster and the P1766 promotion, and
reports it in its top-level `codex_budget` object (`verdict`, `reason`, and the run counts when it read
the ledger). `day-full` removes Codex only on Tier 1 or 2, only when the OpenRouter reviewer also runs, and never when
`codex` is in `--high-finders` (Codex re-checking its own HIGH); outcome `skipped (codex daily budget)`.
`week-full` removes it on every round; outcome `skipped (codex weekly budget)`. Pass the outcome to
`tally` as `plan` gives it, like any other `skipped (...)`. The Gemini-failure fallback is not budgeted.

The model ids live only in `~/.agents/model-defaults.env` (`REVIEW_GEMINI_MODEL`, watched by
`model-watch`; `OPENROUTER_MODEL` for the OpenRouter reviewer). Never write one into this file.

**`glm` is a key, not the model.** It is the OpenRouter reviewer, whichever model `OPENROUTER_MODEL` names (not a
GLM since 2026-12-24). Keep the key in `tally`, receipts and defects files: scripts and past records use it. In
anything a person reads, name the model that served the run, as the report line (below) does, never "GLM".

**OpenRouter reviewer skip conditions (P1630). It goes to a third-party host, so this check fails closed.** Skip it,
and report why, when any of these holds:
- **Any file on a checkout other than `main`, detached HEAD included.** Resolve the branch from each file's own
  worktree, not the session's. Collect **every** P-number in the branch name, in `git log main..HEAD`, and in any
  `features/p*.md` in `git diff main...HEAD`, whatever the branch prefix or name shape. Skip unless each of those
  specs says `disclosure: public` in both its committed copy (`git show HEAD:<spec path>`) and its working copy.
  Look for each spec under `features/`, including `features/done/` and `features/archive/`. Also skip when no
  P-number or no spec can be found.
- **Any `features/p*.md` in `CHANGED_FILES`, or included in the prompt,** unless it says `disclosure: public` in both its
  committed copy and its working copy.
- **Any changed path under `.private/`, or outside this public repo** (`/finish <file>` can name a file in a
  private repo, and git never lists `.private/`).
- **The prompt file would carry anything else from `.private/` or from an embargoed spec.** Build the prompt only
  from the criteria text and `CHANGED_FILES`, and check any other file you add against this list first.

**A skip for embargo or unknown disclosure means Codex runs whatever the size**, since an unknown value may be an
embargo and the highest-stakes work must not get the smallest roster. A skip only for a `.private/` or private-repo
path does not force Codex: that would send private content to one more vendor. Report it as `OpenRouter reviewer skipped (embargo)`,
or name the other reason.

Known limit: on `main` there is no spec to read, so code already shipped from an embargoed branch and awaiting
`archive-spec` carries no marker. Do not run `/finish` on such code from `main`.

**OpenRouter reviewer triage happens before the founder sees anything.** About half of its extra findings do not
reproduce. Check each finding with what the claim calls for: a reproduction, a failing test, or a
concrete counterexample in the source or schema (epistemic gate 9). A finding that fails the check is
dropped and counted. One that matters but cannot be checked locally, such as a production-only race,
reaches Step 5 labelled `unverified`, never silently dropped. A subagent may do a check, but none is
required. **Check every claim a reviewer rated HIGH; `unverified` is for what you tried and could not settle**, never for
what you did not try. Realism: if nobody can hit it in normal use, record it lower and say so in `why`; security and
lost data are never lowered for being rare.

**No single reviewer's "no defects" is clearance, from any reviewer.** A receipt records that an
independent review of this content ran, not that the code is clean.

- **Prompt:** every snapshotted file must be in the review input. Use the diff for tracked files, and the **full
  content** for new or untracked ones, since `git diff` shows nothing for them. The UI lenses go in only when a user-visible file changed (the `uat` row's paths above).
  - Text-only reviewers judge layout and the first-time walk from the code.
  - The rendered half (screenshots, `.claude/rules/visual-qa.md`) belongs to the main session, at `/dev`'s UAT gate or `/fix`'s QA gate (P1785).
- **Launch:** start each external reviewer as its **own** `run_in_background` Bash call, writing its output to a
  file under the scratchpad. When it finishes, require `[ -s <file> ]` and an `ASK-MODEL:` first line
  with `exit=0`.
- **Failures:** a non-zero exit, a model MISMATCH, an empty file, or a missing `REVIEW_GEMINI_MODEL` key all
  mean **that review did not run**, whatever else the output says.
  - In Claude Code, re-run it once by a different route (for example without `--model`, falling back to the default
    `GEMINI_MODEL`, and say so). On exit 4 or 5 (a `MAX_TOKENS` stop is exit 5), re-run **without
    `--model` and with `ASK_MODEL_GEMINI_MODEL` unset**: only a run whose model came from
    `model-defaults.env` retries by itself on `GEMINI_FALLBACK_MODEL`, and a named model never falls back.
  - In Claude Code, if `delegate-gemini` exits 2 (its credential-shape scan refused the payload), or Gemini still has no valid
    output after that re-run, run `codex-review` as the evidence reviewer instead, whatever the size. Never edit the
    payload to get past the scan.
  - If neither Gemini nor Codex produced a valid run, `write` will refuse, even with a good OpenRouter run. Stop and tell the
    founder. Only the founder can decide to waive (`review_receipt.py waive`); never waive on your own.
  - The OpenRouter reviewer has no second route. A non-zero exit, a MISMATCH, a 404 from zero-retention routing, an empty file or
    a credential-scan exit 2 all mean it did not run: no re-run, report it missing. It never blocks and never
    counts as clean. Never edit the payload to get past the scan.
  - Otherwise report it as missing. Never count it as clean.
  - A reviewer that still fails after its one re-run is recorded as failed and the work continues. How to record it is
    never a question for the founder: findings read from a failed run go in the defects file under that reviewer, and its outcome says `failed`.
- **Count:** state `<received> of <spawned>`, naming any reviewer that is missing. Opus counts here but is not receipt
  evidence, because the receipt needs a Gemini or Codex `ask-model` output (OpenRouter alone is refused). A receipt written
  with a reviewer missing must say so in the report.
- **Tally (P1734) — at triage, before any fix.** Once every finding has a state, record the round. This is
  what the yield report reads, and `write`, the `waive` CLI and the spec stamp refuse while this session's
  snapshot has none:
  ```bash
  python3 scripts/review_receipt.py tally --snapshot <path from 0.> --kind finish [--after <previous snapshot>] \
    --builder <builder from plan> --tier <tier from plan> --prompt-file <prompt file> \
    --reviewer gemini=ok --reviewer glm='skipped (freshness diet)' --reviewer codex='not triggered' --reviewer opus='not triggered' \
    --evidence <each successful ask-model output> --failed-run <each failed one that has an ASK-MODEL header> \
    --defects <defects.json>        # or --no-defects when nobody found anything
  ```
  - One outcome per reviewer, always all four: `ok`, `failed (<reason>)` (it ran and errored),
    `missing (<reason>)` (it never ran or its output is gone: out of quota, not launched, output lost),
    `skipped (<reason>)` or `not triggered`. Every `ok` Gemini, OpenRouter or Codex needs its output as
    `--evidence`; Opus has no `ask-model` file, so its `ok` stands alone. A prompt file lost since is still
    named; its size is recorded as unknown.
  - `defects.json` is one array, one entry per **distinct** defect after merging duplicates across
    reviewers: `{"summary": "...", "file": "src/x.ts", "line": 12, "state": "verified|unverified|dropped",
    "raised_by": {"gemini": "HIGH", "glm": "LOW"}, "why": "..."}`. `why` (20+ characters) is required whenever any
    reviewer gave HIGH, in every state: verified, how you reproduced it, how a person hits it and what they lose;
    unverified, what you tried; dropped or lowered, the disproof or why nobody hits it (P1766). Use the repo path
    of the file in `file`. `raised_by` names every reviewer that raised it, with the
    severity that reviewer gave, and `"criteria": "<severity>"` when a criteria subagent from Step 4 raised it
    too, since uniqueness counts every reviewer in the round. The defect's severity is the highest one triage
    upheld: it defaults to the highest given, so when triage rejects that rating add `"severity": "<the upheld
    one>"`. Leave out of the defects file any defect already recorded in the `--after` round; the tally does not
    deduplicate across rounds. Leave out only a defect that is **still open** there (it stays open until
    `resolve`). One seen again after it was resolved, or confirmed after it was unverified or lowered, is recorded again.
  - The tally keeps a copy of each defect file as the reviewers saw it, for the monthly re-check.
  - A freshness round passes `--after <the previous snapshot>`, which needs a reviewed tally.
  - A round is recorded once. A snapshot taken by mistake, before any reviewer ran, is closed with
    `tally --abandoned <path> --reason <text>`; the report counts these. A reviewed tally of the same
    snapshot may still supersede an abandoned or waived record if the review did run.
  - When both floor vendors failed, tally the round with those outcomes **before** telling the founder, so
    their failures reach the availability numbers. A founder waiver after that is recorded beside the round.
    If the founder says retry instead, or a reviewer's result lands after the tally (Opus included),
    re-tally the same snapshot with the new output and every outcome and defect it already recorded:
    that amends the round, and a new output then backs the receipt with no further run. Recorded runs are
    carried forward, so a retry that overwrote its failed output file passes only the new one. An outcome
    may become `ok`, keep its kind with a reworded reason (a second Opus failure is recorded that way), or
    go from `missing` to `failed` with the failed run (`--failed-run` for a file-backed reviewer); Opus becomes `ok` only after `failed` or
    `missing`, never after `not triggered`. A recorded defect keeps its state, severity
    and raisers, except that a reviewer that just became `ok` may join it (and lift its severity) or raise
    a new one. The kind and `--after` stay the same. Anything else, or a re-tally that adds nothing, is
    refused.
  - `tally --show --snapshot <path>` prints what was recorded.
- **Report line:** the tally prints it; paste that line, so nobody has to ask:
  `Reviewers: Gemini ok (2 findings, 1 verified, 0 unverified) · <served model> ok (5 findings, 2 verified, 0 unverified) · Codex skipped (one file) · Opus not triggered · 2 of 2 received`.
  Every `ok` reviewer carries `N findings, M verified, K unverified`; anything else was dropped. A failed run reads
  `OpenRouter reviewer failed (exit 3)`, a missing one `Codex missing (out of quota)`, a skip `OpenRouter reviewer skipped (embargo)`. Whoever ran
  Step 4b prints it: a `/finish code` subagent does not know the outcomes.
  Paste it unchanged: the script names an `ok` OpenRouter run by the model that served it.
- **Freshness (P1753 freshness-round diet):** a fix applied after the snapshot is unreviewed code, and `write` will refuse it.
  - Re-plan with `review_receipt.py plan --kind finish --round freshness --after <previous snapshot> --high-finders <comma-list of external HIGH finders> -- <changed files>` (pass `non_run_outcomes` from `plan` straight into `tally`), re-snapshot (on exit `3`, the HOLD row above), re-review, and tally with `--after` the previous reviewed snapshot.
  - Only external finders of fixed **HIGH** defects re-run alongside Gemini Carbon (`opus` and `criteria` never auto-re-run; the OpenRouter disclosure rules still apply). `plan` also adds Codex on Tier 2 and 3 when the previous round had none, so two clean rounds are not one reviewer twice, unless the run budget then removes it (Codex run budget, above). Otherwise fixes of MEDIUM/LOW-only findings re-verify with Gemini Carbon alone (satisfying the P1630 receipt floor; if Gemini fails, `codex-review` runs once as the evidence-floor fallback).
  - When to stop is the verdict table above (P1766). Record an exotic shape this repo never produces as a "Known
    limitation" in the spec, with its `why`; do not fix it.

### Delegated reviews

- **`uat`:** Report "Rendered check happens at the UAT/QA gate — an unseen surface becomes an owed browser check on the spec there." `/finish` runs before that gate, so it files nothing and owns nothing here.
- **`privacy`:** Invoke `/privacy` directly (it handles its own scanning and `.privacy-reviewed` stamp).

---

## Step 5: Present Findings and Apply Approved Fixes

After all subagents complete:

1. **Present concisely.** For each issue found, one line:
   - What was wrong (the issue)
   - Why it matters (what would happen without the fix)
   - What the fix would do

2. **Fix without asking.** Fix every verified HIGH, and the MEDIUMs worth fixing while the job is not finished (a fix
   means one more round). Write the rest down with one line on why. Commit fixes as usual.
   **Before the next round, check each fix against what is already decided.** For every file and component the fix
   touched, grep `docs/decisions.md` and `features/` (including `features/done/`) for its name, and state in one line
   per hit that the fix keeps what that entry or acceptance criterion says. A review fix that breaks an earlier rule is
   the next round's HIGH (P1776: three fixes in a row each broke a rule already written down).

3. **Ask the founder only when** a fix would change behaviour they agreed to, a removal would be noticed by users, or the
   verdict is HOLD. Present it as "Needs your decision because [reason]" with a recommendation. Continue with the rest.

**Example output:**
```
/finish: 4 issues found.

Fixed:
1. Stale `/review-all` ref in dev.md:459, would route to an archived skill.
2. Missing null check in story-card.tsx:67, would crash on deleted points.

Written down:
3. Long label wraps at 320px in the admin table. Admin only, readable.

Needs your decision:
4. The stricter check would reject drafts that were valid before. I recommend keeping the old one.
```

### Manifest drift check (supabase changes detected)

After applying fixes, if the branch touches `supabase/migrations/` or `supabase/functions/`, run:

```bash
if git diff --name-only main..HEAD | grep -qE '^supabase/(migrations|functions)/'; then
  if ! ./scripts/check-deploy-manifest.sh --env prod 2>/dev/null; then
    echo "⚠ Prod manifest drift detected — run before /ship:"
    echo "  ./scripts/migrate.sh --env prod     (if migrations pending)"
    echo "  supabase functions deploy ...       (if edge functions pending)"
    echo "This won't block /ship, but you'll hit the same gate there."
  fi
fi
```

**Non-blocking** — `/finish` continues regardless of drift. Surfaces the warning while the work is fresh; the hard gate remains at `/ship` step 3.6. Do NOT write anything to `.finish-reviewed` for this check.

---

## Step 6: Write Artifact

**Subagent mode — skip this step and Step 6b.** When `/finish` is dispatched as a subagent by `/dev` (step 9.5) or `/fix` (QA gate step 1), the caller writes the stamp and the receipt itself in step 9.5a / 1a. Subagents cannot reliably run this step — only standalone `/finish` invocations reach Step 6.

After findings are fixed or set aside and the verdict is `FINISH`, write the receipt, and only if that succeeds the shared stamp at `<git-common-dir>/.finish-reviewed` (resolves to the main repo from any worktree, mirroring `.privacy-reviewed`, P950/P1002):

```bash
GIT_COMMON_DIR="$(git rev-parse --path-format=absolute --git-common-dir)"
BRANCH="$(git rev-parse --abbrev-ref HEAD)"
# Copied from what the Step 4b snapshot printed: shell variables do not survive between tool
# calls, and HEAD or the tree may have moved since the review (P1505, P1662).
SHA="<REVIEWED_SHA printed at the last Step 4b snapshot>"
CLEAN="<true|false printed at the last Step 4b snapshot>"
PN="p{N}"   # the spec reviewed; "-" only when there genuinely is none
python3 scripts/review_receipt.py write --snapshot <path from Step 4b.0> --evidence <each ask-model output file from this round> &&
  echo "{\"type\":\"code\",\"pn\":\"$PN\",\"branch\":\"$BRANCH\",\"sha\":\"$SHA\",\"clean\":$CLEAN,\"timestamp\":\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\",\"issues_found\":2,\"issues_fixed\":2}" >> "$GIT_COMMON_DIR/.finish-reviewed"
```

**Write the JSON compactly — no space after the colons.** The ship gate now tolerates `"type": "code"` as well, but three writers and one reader sharing an unspecified literal is what produced the defect: a real review of `feature/p1197-navtrace` (4 issues found, 3 fixed) failed gate 2.7 for months purely because its entry was written with spaces. Match this template exactly.

JSON-lines format — one line per review type, each carrying the `pn` it reviewed (P1203), the `sha` that was HEAD at review time, and the `branch` it was reviewed on (the file is shared across every worktree, so `branch` lets gate 2.7 distinguish this branch's review from a concurrent worktree's review of an unrelated feature — P1002). **`sha` is not read by gate 2.7's matching logic at all** — gate 2.7 matches on `branch` (feature-branch arm) or `pn` (no-branch arm) only. `sha` is consumed by two separate freshness checks: this skill's own Step 3 skip-detection (`sha == HEAD` plus a clean tree, via `scripts/finish-skip-check.sh`, P1662), and gate 2.7b's warn-only staleness check, which on the no-branch path compares the entry's `sha` against current `HEAD` via `git merge-base --is-ancestor` (added alongside this note — the no-branch arm previously had no staleness signal at all). Append (don't overwrite) so partial runs are preserved.

### Step 6b: Review receipt (P1505; written by whoever ran Step 4b)

The `write` in the Step 6 block. Pass **every** `ask-model` output file from this review of these files, the OpenRouter reviewer's and any failed one included, and none from unrelated work: `write` checks the vendor, not what the run reviewed. `write` filters
out failed and stale files itself and records the vendors of the valid ones in the receipt's `vendors` field.
That field does not say who was attempted, skipped or failed, and never names Opus; the report line does that.

`write` refuses in these cases. Each one means the review did not cover the code as it is now:
- no evidence file is a successful `ask-model` run written after the snapshot
- no valid evidence file comes from `gemini` or `codex` (`openrouter` and `local` count only alongside one)
- a file changed after the snapshot
- (P1734) a snapshot this session took of these files has no tally, the snapshot's tally is `abandoned`, or a
  valid evidence file was not recorded in its tally. Run the `tally` from Step 4b; no reviewer re-runs.
- (P1766) the job is not finished: fewer than two clean rounds in a row on every code file, a serious bug is open, a
  newer round exists, or the round was tallied as `spec`. The refusal names which.

Fix the review, never the evidence. If the founder says to skip review, `review_receipt.py waive` also refuses
until the session's round is tallied (failed and missing outcomes are valid). The Stop hook's own waiver never
refuses: it waives, then records a `waived` tally itself. The receipt is what clears the Stop-hook gate.

**A main session that ran the review rounds by hand, outside `/dev` and `/fix`, also runs Step 6.** The receipt clears the Stop hook only; `/ship` gate 2.7 reads the `.finish-reviewed` stamp, and nothing else writes it on this path (P1586 was blocked at ship until it was written by hand).

**Every finding ends in one of two states:**
- FIXED
- listed to the founder with one line on why it was set aside

Never absorb one silently. This is decisions.md 2026-10-05 [process], a proposed rule that this skill adopts.

---

## Notes

- **Parallel = fast.** All subagent reviews run simultaneously.
- **Fixes need no approval (P1766).** `/finish` fixes verified findings and asks the founder only what Step 5 names. `/dev` and `/fix` do the same.
- **Partial results OK.** If one subagent times out, fix what was found and note what was skipped.
- **Re-run is cheap.** `/finish` with no arguments skips already-reviewed types (checks `.finish-reviewed`). File-argument mode never skips.

## Related Skills

- `/privacy` — PII scan (delegated by /finish for public doc changes)
- `/dev` — Implementation pipeline (calls `/finish code` at step 9.5)
- `/fix` — Bug fix pipeline (calls `/finish code` at QA gate)
- `/ship` — Shipping gate (checks `.finish-reviewed` exists)
