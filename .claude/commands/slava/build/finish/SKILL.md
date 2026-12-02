---
name: finish
description: "The end-of-build review standard (P1505): classifies what changed, runs criteria reviewers plus external reviewers by stakes (Gemini review model, GLM unless skipped, Codex, Opus), and writes the review receipt. Called by /dev and /fix; run standalone after any ad-hoc build, or when the Stop-hook review gate asks for it."
when_to_use: "Automatically inside /dev (step 9.5) and /fix (QA gate). Standalone: at the end of any build done outside /dev or /fix, and whenever the Stop-hook review gate (verify-before-stop.py) names files to review."
version: 1.3.0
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
when `dev` runs Step 9.5a. For a Round STOP waiver, follow Step 4b's
exit-3 procedure and require the founder's explicit decision. Preserve founder approval
for fixes or waivers. Apply approved fixes with `apply_patch` and run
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
| `src/app/**/*.tsx`, `src/app/**/*.css` | `uat` | Delegate to `/verify` |
| `.claude/commands/slava/**` | `skills` | Subagent with `criteria/skills.md` |
| `.claude/rules/**`, `CLAUDE.md` | `rules` | Subagent with `criteria/rules.md` |
| `supabase/migrations/**` | `migrations` | Subagent with `criteria/migrations.md` |
| `features/p*.md` (not in `done/`) | `specs` | Subagent with `criteria/specs.md` |
| `docs/**`, `features/**` (public prose) | `privacy` | Delegate to `/privacy` |
| `docs/decisions.md`, `docs/technical/**` | `docs` | Subagent with `criteria/docs.md` |

**If `/finish code` was invoked:** only run `code` type, skip all others.

Report briefly and proceed immediately — no confirmation prompt:

```
Reviewing 12 files — spawning 3 reviewers (code, skills, privacy). Skipping uat (scorecard exists).
```

Do NOT ask "proceed?" — the user invoked `/finish`, that IS the proceed.

---

## Step 3: Detect Already-Ran Reviews

For each review type, check for existing artifacts. Skip reviews that already completed:

| Review key | Detection method |
|---|---|
| `uat` | `features/uat/p{N}.md` exists with passing marks in Test Execution Log |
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

Report what was skipped: "Skipping uat — UAT scorecard p621.md exists (5/5 passing)."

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
1. Capture `REVIEWED_SHA` and `REVIEWED_CLEAN` **independently** (never gated on `snapshot &&`, so they remain available on a Round STOP waiver):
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
   python3 scripts/review_receipt.py snapshot [--continued-to M] -- <CHANGED_FILES>
   ```
   **Hard prerequisite:** `snapshot` MUST exit `0` and print a non-empty path before launching any reviewer. The receipt records exactly what the reviewers saw, and nothing written later.

**Round STOP (P1743, P1753).** `snapshot` prints `review round N on these files (7 days)` to stderr. From **round 5** on (unless covered by `--continued-to M`), `snapshot` writes **nothing** (no `snap_dir`, no snapshot file, no session-index entry), prints nothing to stdout, emits `STOP: review round N on these files — ask the founder before running reviewers` to stderr, and **exits `3`**. On exit `3` (or any `STOP:` line; `STOP held until ...` is not a stop):
1. Launch none of this step's reviewers (Gemini, GLM, Codex, Opus). Do **not** run `tally --abandoned` for the refused round — exit `3` wrote no snapshot to abandon.
2. Ask the founder, giving the round count and the open findings, with three choices, before any findings
   question. Open findings are this conversation's verified ones not yet fixed; for rounds from an earlier
   session, `python3 scripts/review_receipt.py tally --show --last 10` lists recent tallies with their triage
   states but no fixed/unfixed state and rounds from other work mixed in, so name those as "recorded, status
   unknown".
   Only the founder's answer in this session picks one; never choose it yourself. Until the answer, the calling skill
   pauses: no fix, stamp, receipt or status change runs, and a Stop-hook block is answered by saying the founder's
   answer is pending, not by another snapshot.
   - **continue:** take a new snapshot with `snapshot --continued-to M -- <files>`, where M is **the smallest multiple
     of 5 that is at least N + 5** (`N=5 → 10`, `N=9 → 15`, `N=10 → 15`, `N=12 → 20`); stderr then says
     `STOP held until round M (founder continued)`. Pass the same `--continued-to M` on **every** later snapshot of
     this loop, or the next one stops again. A freshness tally's `--after` names the last snapshot that was
     reviewed, never an abandoned one; with no reviewed round yet, leave `--after` out.
     M lives only in this conversation: after a new session, or a compaction that lost it, the next STOP asks again;
   - **ship as is** with known limitations: the edits since the last reviewed round stay unreviewed, and no further
     fix, findings question, re-review or `write` runs. Instead:
     - check for and resolve any *earlier* interrupted untallied snapshot (if `waive` reports one), then record the
       founder's word for every file this review covers (all the files of this work, not only the fix round's):
       `python3 scripts/review_receipt.py waive --reason "founder: ship as is at review round N" -- <files>`.
       The waiver stands in for the Step 6b receipt;
     - write the `.finish-reviewed` stamp (Step 6, `/dev` 9.5a, `/fix` 1a) with the independently captured
       `REVIEWED_SHA`, `clean` false, and `"waived":"founder at round N"` as its last field, so it never reads as a
       full review;
     - for a spec review there is no waiver: the spec keeps whatever stamp it has, and this answer is the founder
       instruction that lets `/dev` and `/fix` skip their step 0.5 spec re-review in this session;
   - **stop** the work: no stamp, receipt or status change; name it in the Handoff line.

An unattended batch stops this item and moves to the next one. Criteria subagents are not counted. A
`review round count unavailable (...)` line means counting failed: go on, and report the line.

**Roster summary (owned by `scripts/review_receipt.py plan` — always run `plan`, never hand-compute):**

| Reviewer | Runs when (`plan --json` `run` list) | How |
|---|---|---|
| Gemini (review model) | **every run** (Round 1 and freshness) | write a prompt file (`criteria/code.md` + diffs), then run `~/.agents/bin/delegate-gemini --model "$(sed -n 's/^REVIEW_GEMINI_MODEL=//p' ~/.agents/model-defaults.env)" --file <prompt file>` |
| GLM (extra reviewer, advisory) | Round 1 on all tiers when disclosure is `allowed`; freshness only if in `--high-finders` and `allowed` | same prompt file as Gemini: `~/.agents/bin/ask-model openrouter --timeout 600 --prompt-file <prompt file>` (`OPENROUTER_MODEL` in `~/.agents/model-defaults.env`) |
| Codex | Round 1 on Tier 2/3 (non-Codex builder), or promoted on Tier 1/2/3 when GLM is `skipped-embargo`/`skipped-unknown`; freshness only if in `--high-finders`; or Gemini-failure evidence fallback | `~/.agents/bin/codex-review --prompt-file <prompt file>` (same prompt; Codex also reads the repo) |
| Opus adversary | Round 1 on Tier 3 (sensitive paths: migrations, functions, auth/session/RLS, hooks, settings, gates, receipt/stamp scripts); **never auto-re-runs on freshness** | Claude Code: `Agent(model="opus")` writing its report to a file. Non-Claude harnesses: `claude -p --model opus` if available and authenticated, else record `opus=missing (unavailable)` or `opus=failed (...)` without blocking |
The model ids live only in `~/.agents/model-defaults.env` (`REVIEW_GEMINI_MODEL`, watched by
`model-watch`; `OPENROUTER_MODEL` for GLM). Never write one into this file.

**GLM skip conditions (P1630). GLM goes to a third-party host, so this check fails closed.** Skip GLM,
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
path does not force Codex: that would send private content to one more vendor. Report it as `GLM skipped (embargo)`,
or name the other reason.

Known limit: on `main` there is no spec to read, so code already shipped from an embargoed branch and awaiting
`archive-spec` carries no marker. Do not run `/finish` on such code from `main`.

**GLM triage happens before the founder sees anything.** About half of its extra findings do not
reproduce. Check each finding with what the claim calls for: a reproduction, a failing test, or a
concrete counterexample in the source or schema (epistemic gate 9). A finding that fails the check is
dropped and counted. One that matters but cannot be checked locally, such as a production-only race,
reaches Step 5 labelled `unverified`, never silently dropped. A subagent may do a check, but none is
required. In Step 5 an `unverified` finding is flagged for the founder's decision and is never part of `all HIGH`.

**No single reviewer's "no defects" is clearance, from any reviewer.** A receipt records that an
independent review of this content ran, not that the code is clean.

- **Prompt:** every snapshotted file must be in the review input. Use the diff for tracked files, and the **full
  content** for new or untracked ones, since `git diff` shows nothing for them. The UI lenses go in only when UI files changed (`src/app/**/*.tsx`, `*.css`).
  - Text-only reviewers judge layout and the first-time walk from the code.
  - The rendered half (screenshots, `.claude/rules/visual-qa.md`) belongs to the main session or `/verify`.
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
  - If neither Gemini nor Codex produced a valid run, `write` will refuse, even with a good GLM run. Stop and tell the
    founder. Only the founder can decide to waive (`review_receipt.py waive`); never waive on your own.
  - GLM has no second route. A non-zero exit, a MISMATCH, a 404 from zero-retention routing, an empty file or
    a credential-scan exit 2 all mean it did not run: no re-run, report it missing. It never blocks and never
    counts as clean. Never edit the payload to get past the scan.
  - Otherwise report it as missing. Never count it as clean.
- **Count:** state `<received> of <spawned>`, naming any reviewer that is missing. Opus counts here but is not receipt
  evidence, because the receipt needs a Gemini or Codex `ask-model` output (GLM alone is refused). A receipt written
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
    `skipped (<reason>)` or `not triggered`. Every `ok` Gemini, GLM or Codex needs its output as
    `--evidence`; Opus has no `ask-model` file, so its `ok` stands alone. A prompt file lost since is still
    named; its size is recorded as unknown.
  - `defects.json` is one array, one entry per **distinct** defect after merging duplicates across
    reviewers: `{"summary": "...", "file": "src/x.ts", "line": 12, "state": "verified|unverified|dropped",
    "raised_by": {"gemini": "HIGH", "glm": "LOW"}}`. `raised_by` names every reviewer that raised it, with the
    severity that reviewer gave, and `"criteria": "<severity>"` when a criteria subagent from Step 4 raised it
    too, since uniqueness counts every reviewer in the round. The defect's severity is the highest one triage
    upheld: it defaults to the highest given, so when triage rejects that rating add `"severity": "<the upheld
    one>"`. Leave out of the defects file any defect already recorded in the `--after` round; the tally does not
    deduplicate across rounds.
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
  `Reviewers: Gemini ok (2 findings, 1 verified, 0 unverified) · GLM ok (5 findings, 2 verified, 0 unverified) · Codex skipped (one file) · Opus not triggered · 2 of 2 received`.
  Every `ok` reviewer carries `N findings, M verified, K unverified`; anything else was dropped. A failed run reads
  `GLM failed (exit 3)`, a missing one `Codex missing (out of quota)`, a skip `GLM skipped (embargo)`. Whoever ran
  Step 4b prints it: a `/finish code` subagent does not know the outcomes.
- **Freshness (P1753 freshness-round diet):** a fix applied after the snapshot is unreviewed code, and `write` will refuse it.
  - Re-plan with `review_receipt.py plan --kind finish --round freshness --after <previous snapshot> --high-finders <comma-list of external HIGH finders> -- <changed files>` (pass `non_run_outcomes` from `plan` straight into `tally`), re-snapshot (following Round STOP on exit `3`), re-review, and tally with `--after` the previous reviewed snapshot.
  - Only external finders of fixed **HIGH** defects re-run alongside Gemini Carbon (`opus` and `criteria` never auto-re-run; GLM disclosure rules still apply). Fixes of MEDIUM/LOW-only findings re-verify with Gemini Carbon alone (satisfying the P1630 receipt floor; if Gemini fails, `codex-review` runs once as the evidence-floor fallback).
  - Stopping rule (decisions.md 2026-10-14 [process], "Overnight autonomous batch — when to stop review rounds"):
    fix every finding a reviewer reproduces on a shape this repo actually produces, or one that falsely blocks
    a legitimate workflow. Record exotic shapes as "Known limitations" in the spec. "Zero findings" is not
    the bar for parser-shaped gates; "no realistic open finding" is.

### Delegated reviews

- **`uat`:** Report "UAT needed — run `/verify` after fixing any issues from this review."
- **`privacy`:** Invoke `/privacy` directly (it handles its own scanning and `.privacy-reviewed` stamp).

---

## Step 5: Present Findings and Apply Approved Fixes

After all subagents complete:

1. **Present concisely.** For each issue found, one line:
   - What was wrong (the issue)
   - Why it matters (what would happen without the fix)
   - What the fix would do

2. **Ask for decision:**
   "Fix issues before closing? (all HIGH / select / skip)"
   - `all HIGH` — apply fixes for every HIGH issue; leave MEDIUM for user review.
   - `select` — user picks which issues to fix by number.
   - `skip` — no fixes applied; findings recorded in stamp with `issues_fixed: 0`.

3. **Apply only what user approved.** Never auto-apply without explicit consent — this is the user's decision point.

4. **Flag ambiguous issues separately.** If a fix could change behavior beyond the stated issue (e.g., tightens a validator in a way that might reject prior-valid input), present it as "Flagged — needs your decision because [reason]" and do NOT include it in `all HIGH` bulk-apply.

**Example output:**
```
/finish — 4 issues found.

HIGH:
1. Stale `/review-all` ref in dev.md:459 — would route to archived skill. Fix: update to `/finish`.
2. Missing null check in story-card.tsx:67 — would crash on deleted points. Fix: add optional chaining.

MEDIUM:
3. Third-party names in p581:72 — PII risk in public repo. Fix: anonymize.
4. Unreleased pricing in p599:33 — competitive exposure. Fix: replace with [FOUNDER DECISION].

Fix issues before closing? (all HIGH / select / skip)
```

After user decision, apply approved fixes and proceed to Step 6.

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

**After a Round STOP answer (P1743):** on "ship as is", write the stamp the Round STOP paragraph gives (the STOP
snapshot's REVIEWED_SHA, `clean` false, `waived` as the last field) and skip Step 6b, since the waiver stands in for
it, and write no other stamp in this step (for a spec review, write no stamp at all: the spec keeps its last one); on "stop", skip this step and Step 6b and
end the work. "continue" changes nothing here.

**Subagent mode — skip this step and Step 6b.** When `/finish` is dispatched as a subagent by `/dev` (step 9.5) or `/fix` (QA gate step 1), the caller writes the stamp and the receipt itself in step 9.5a / 1a. Subagents cannot reliably run this step — only standalone `/finish` invocations reach Step 6.

After review completes, write the shared stamp at `<git-common-dir>/.finish-reviewed` (resolves to the main repo from any worktree, mirroring `.privacy-reviewed`, P950/P1002):

```bash
GIT_COMMON_DIR="$(git rev-parse --path-format=absolute --git-common-dir)"
BRANCH="$(git rev-parse --abbrev-ref HEAD)"
# Copied from what the Step 4b snapshot printed: shell variables do not survive between tool
# calls, and HEAD or the tree may have moved since the review (P1505, P1662).
SHA="<REVIEWED_SHA printed at the Step 4b snapshot>"
CLEAN="<true|false printed at the Step 4b snapshot>"
PN="p{N}"   # the spec reviewed; "-" only when there genuinely is none
echo "{\"type\":\"code\",\"pn\":\"$PN\",\"branch\":\"$BRANCH\",\"sha\":\"$SHA\",\"clean\":$CLEAN,\"timestamp\":\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\",\"issues_found\":2,\"issues_fixed\":2}" >> "$GIT_COMMON_DIR/.finish-reviewed"
```

**Write the JSON compactly — no space after the colons.** The ship gate now tolerates `"type": "code"` as well, but three writers and one reader sharing an unspecified literal is what produced the defect: a real review of `feature/p1197-navtrace` (4 issues found, 3 fixed) failed gate 2.7 for months purely because its entry was written with spaces. Match this template exactly.

JSON-lines format — one line per review type, each carrying the `pn` it reviewed (P1203), the `sha` that was HEAD at review time, and the `branch` it was reviewed on (the file is shared across every worktree, so `branch` lets gate 2.7 distinguish this branch's review from a concurrent worktree's review of an unrelated feature — P1002). **`sha` is not read by gate 2.7's matching logic at all** — gate 2.7 matches on `branch` (feature-branch arm) or `pn` (no-branch arm) only. `sha` is consumed by two separate freshness checks: this skill's own Step 3 skip-detection (`sha == HEAD` plus a clean tree, via `scripts/finish-skip-check.sh`, P1662), and gate 2.7b's warn-only staleness check, which on the no-branch path compares the entry's `sha` against current `HEAD` via `git merge-base --is-ancestor` (added alongside this note — the no-branch arm previously had no staleness signal at all). Append (don't overwrite) so partial runs are preserved.

### Step 6b: Review receipt (P1505; written by whoever ran Step 4b)

After findings are fixed or set aside, and after any re-review of fixes:

```bash
python3 scripts/review_receipt.py write --snapshot <path from Step 4b.0> --evidence <each ask-model output file from this round>
```

Pass **every** `ask-model` output file from this review of these files, GLM's and any failed one included, and none from unrelated work: `write` checks the vendor, not what the run reviewed. `write` filters
out failed and stale files itself and records the vendors of the valid ones in the receipt's `vendors` field.
That field does not say who was attempted, skipped or failed, and never names Opus; the report line does that.

`write` refuses in these cases. Each one means the review did not cover the code as it is now:
- no evidence file is a successful `ask-model` run written after the snapshot
- no valid evidence file comes from `gemini` or `codex` (`openrouter` and `local` count only alongside one)
- a file changed after the snapshot
- (P1734) a snapshot this session took of these files has no tally, the snapshot's tally is `abandoned`, or a
  valid evidence file was not recorded in its tally. Run the `tally` from Step 4b; no reviewer re-runs.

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
- **User-approved fixes.** `/finish` presents findings and asks before applying. This matches how `/dev` and `/fix` use it (they inherit the same approval gate).
- **Partial results OK.** If one subagent times out, fix what was found and note what was skipped.
- **Re-run is cheap.** `/finish` with no arguments skips already-reviewed types (checks `.finish-reviewed`). File-argument mode never skips.

## Related Skills

- `/verify` — Live UAT via Playwright/Chrome (delegated by /finish for UI changes)
- `/privacy` — PII scan (delegated by /finish for public doc changes)
- `/dev` — Implementation pipeline (calls `/finish code` at step 9.5)
- `/fix` — Bug fix pipeline (calls `/finish code` at QA gate)
- `/ship` — Shipping gate (checks `.finish-reviewed` exists)
