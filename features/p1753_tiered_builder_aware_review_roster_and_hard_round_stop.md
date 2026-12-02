---
status: qa
type: task
rank: 372
workstream: infrastructure
created_date: '2026-12-01'
tags: [finish, review, reviewers, receipt, multi-harness]
disclosure: public
delivery_stage: ship
pipeline_ran: [create-spec, dev, ship]
drafted_by: gemini
exec_model: opus
exec_effort: high
driver: anomaly
spec_review_hash: 14509ed2eddb77c16df0173157fd2794b8aa38b22ab8231b498f2286dd034d96
spec_review_vendors: [gemini, openrouter]
---

# P1753: Tiered, builder-aware review roster, freshness-round diet, and hard round-5 snapshot stop

## Problem

**Situation:** Code and spec reviews are governed by `/finish` Step 4b (`.claude/commands/slava/build/finish/SKILL.md`), `/create-spec` § Spec Review (`.claude/commands/slava/build/create-spec.md`), and `scripts/review_receipt.py`. P1734 added a per-round tally (`.git/.review-tallies`) and P1743 added a 7-day round counter that prints `STOP: review round N` to stderr from round 10.

**Complication:** A 5-day snapshot of the local tally store (`2026-11-26` to `2026-12-01T08:53Z`, 110 reviewed rounds across 28 chains; full cohort query and account-derived figures kept in private notes) plus the P1744 incident (`docs/decisions.md` 2026-12-01) show four structural leaks that exhaust review capacity and force manual founder cancellations:

1. **Freshness-round fan-out burns most review calls.** 82 of 110 tallied rounds (75%) were freshness rounds, and 3 chains accounted for 68 of 110 rounds (62%: P1744 48, P1734 11, `chore-promote-groups` 9). Because Step 4b's Codex trigger includes *"more than one fix round"* (`finish/SKILL.md:236`) and its freshness rule re-runs every finder (`finish/SKILL.md:351–353`), sessions re-ran Gemini + GLM + Codex together on 59 of 80 code freshness rounds and re-ran Opus on 13 of 80 freshness rounds (catching 1 unique HIGH across those 13 Opus freshness runs; 39 of 40 unique Opus freshness catches were MEDIUM/LOW).
2. **The Codex code trigger never gates.** Step 4b triggers Codex on `>1 file OR >50 lines` on first rounds and `more than one fix round` on freshness rounds. Across all 16 tallied `/finish` first rounds, Codex was `not triggered` **0 times** (100% first-round trigger rate), and all 80 freshness rounds triggered Codex by design under the fix-round clause. Replacing both clauses with a deterministic path tier and freshness diet reserves Codex for stateful and high-stakes work where its HIGH-bug catch rate is highest.
3. **The round-10 stderr `STOP:` is bypassable by accident and has no harness-agnostic enforcement.** On `2026-11-30` (after P1743 had landed), P1744 ran 48 tallied rounds (50 total) because a filtered shell call hid `review_receipt.py snapshot`'s stderr (`docs/decisions.md` 2026-12-01). Harnesses without Claude Code's Stop hook (Codex CLI, DSH, ompi) have even less guardrail.
4. **The roster ignores builder provenance and pays a redundant Sonnet code-criteria tax.** Development now runs across Claude Code, Codex CLI, and Gemini Neon in DSH, yet the roster assumes a Claude builder: it does not avoid same-vendor duplication when Codex builds, does not record `builder` in P1734 tallies, and runs a Step 4 Sonnet `criteria` subagent on every `/finish code` even though external prompts already carry `criteria/code.md` (direct scan of `raised_by` in `.git/.review-tallies` across 110 rounds shows 3 verified MEDIUMs raised by `criteria`, all also raised by an external reviewer — 0 unique; caveat: `review_yield_report.py:182` treats `criteria` as a peer rather than a slot and tagging was not consistently enforced).

**Retrospective subset recall from `.git/.review-tallies` (excluding the 48-round P1744 outlier; observational on rounds where all listed reviewers ran, not a controlled per-tier experiment):**
- 20 three-external rounds (174 verified, 36 HIGH): Gemini alone 63.9% HIGH; **Gemini + GLM 69.4% HIGH** (GLM also caught 16 unique verified / 3 unique HIGH across 11 first-round spec reviews); Codex alone 83.3% HIGH; **Codex + Gemini 97.2% HIGH** (all 66 rounds incl. P1744: 97.1%).
- 14 four-reviewer rounds, all Claude-orchestrated (179 verified, 31 HIGH): Codex + Gemini + GLM (no Opus) caught **93.5% HIGH (29/31)**; Codex + Gemini + Opus caught **100% HIGH (31/31)**. Across all 21 Opus runs, Opus caught 3 unique HIGHs total — 2 on high-stakes first-round specs and 1 on `.claude/hooks/verify-before-stop.py`.

**Question:** How do we replace the flat always-on roster and advisory round-10 stderr warning with a single, harness-agnostic, builder-aware review planner and mechanical round-5 stop that cuts unnecessary Codex and Claude review calls without losing HIGH-defect coverage?

> Founder framing, verbatim: *"We are always running all reviewers at the same time, so the guidance doesn't work... if there is something that we can do more smartly, or there are some tasks where I'm like, oh, that's not really not so complex. Gemini alone is fine, or Gemini plus GLM maybe... what guarantees that it will actually stop?"*

## Appetite

Blast radius: **high** — changes `scripts/review_receipt.py` (which gates "done" in every session, P1505), `scripts/review_yield_report.py`, `.claude/rules/model-effort.md`, and the shared build/spec skills (`.claude/commands/slava/build/{finish/SKILL.md,create-spec.md,dev.md,fix.md}` and their `.agents/skills/` mirrors). Reversibility: **high** (git revert; tally records remain backward-compatible JSONL). Decision density: **zero open** — founder approved all five calls on `2026-12-01` (round-5 hard stop, skip Step 4 Sonnet code-criteria subagent when externals run, auto-detected `builder` in tallies, keep reviewer effort at `low`, do not add Sonnet as a Tier 1/2 reviewer).

## Invariants

- **Receipt floor and evidence fallback unchanged (P1630, P1735, P1752):** `review_receipt.py write` and `spec_review_stamp.py write` still require at least one valid `gemini` or `codex` `ask-model` output. GLM alone never clears a receipt or stamp. If Gemini fails on a planned `gemini + glm` round, `codex-review` runs once as the evidence-floor fallback (including for Codex-built work, where clearing the floor outweighs same-vendor avoidance).
- **GLM fail-closed disclosure rule unchanged (P1630):** GLM never receives embargoed specs, unknown-disclosure branches, `.private/` paths, or private-repo paths. On Tier 1 or Tier 2, a GLM skip for embargo or unknown disclosure promotes a second reviewer (`codex`, even when Codex built — same-vendor cross-check beats single-vendor Gemini on embargoed work). A skip *only* for `.private/` or a private repo does **not** promote Codex (per P1630), and when both `.private/` and unknown disclosure apply on the same payload, `.private/` precedence wins (never sends private paths to one more vendor).
- **Never wait for a reviewer's quota reset and never read another harness's quota to pick the roster (P1634, `~/.agents/model-routing.md`).** An out-of-quota reviewer is recorded `missing (quota)` and the work continues.
- **No single reviewer's "no defects" is clearance (P1630), and Gemini alone is never the planned Round 1 roster** for non-skipped work (except when peers fail/skip for private paths or quota).
- **Gemini review model stays Carbon (`REVIEW_GEMINI_MODEL` in `~/.agents/model-defaults.env`, decisions 2026-11-19); default effort for all reviewers stays `low` (`model-defaults.env`).** Gemini Neon is never used as a reviewer.
- **No runtime prose self-identification (`~/.agents/model-routing.md`):** builder/harness identity comes strictly from environment/config metadata or an explicit handoff flag (never from asking the LLM).
- **One authoritative implementation, no duplicate policy copy (`docs/CHARTER.md`, P1713):** `scripts/review_receipt.py plan` owns the Tier × Round × Builder classification logic; `/finish` and `/create-spec` keep short reference tables and call `plan`. Do NOT create a separate `~/.agents/review-policy.md` copy.
- **Two explicit ruling reversals recorded here:**
  1. **Hard exit-3 stop at round 5:** reverses the `2026-12-01` rejected-alternative ("Making the STOP a non-zero exit") and lowers `STOP_ROUND` from 10 (P1743) to 5, while preserving founder-approved continuation via `--continued-to M`.
  2. **Freshness-round diet (`--high-finders` only, no auto-Opus):** reverses `finish/SKILL.md:351–353` ("the reviewer that found the fixed issue re-runs too" for every severity) in favor of re-running only external finders of fixed **HIGH** defects (excluding `opus` and `criteria`, subject to GLM disclosure rules), across all tiers including Tier 1. Fixes of MEDIUM/LOW-only findings re-verify with Gemini Carbon alone (satisfying the receipt floor).
- **Failure modes (P1662, P1743):** An unreadable or missing input path in `snapshot` or `plan` fails closed (exit 1). Inside `_count_rounds`, corrupt or unreadable individual snapshot/index files are skipped silently by design (P1743 undercount behavior), while an unexpected scan error prints `review round count unavailable (...)` and proceeds; any computed count `n >= STOP_ROUND` without covering `--continued-to M` refuses with exit 3.
- **Net reduction in metered reviewer calls:** This spec adds zero new vendor endpoints, models, or effort increases; it reduces external calls on Tier 1 and freshness rounds.

## Solution

Four bounded slices, in order. Slices 1–3 (`scripts/review_receipt.py`, `scripts/review_yield_report.py`, and their test suites) are independent of open spec P1752; **Slice 4 (skill files and `.agents/skills/` sync) lands after P1752 ships** (or rebases onto P1752's merged commit) so the shared skill files do not collide.

### 1. Hard round-5 stop in `review_receipt.py snapshot`
- Lower `STOP_ROUND` in `scripts/review_receipt.py` from `10` to `5`.
- Serialize round counting and snapshot publication under an `flock` lock file per common git store (locking in deterministic sorted store order when a snapshot spans multiple repos, preventing concurrent round-4 callers from racing past round 5).
- Compute the snapshot blob and basename *before* writing anything to disk, then run `_count_rounds(...)` **before** calling `os.makedirs(snap_dir)`, writing the snapshot JSON file, or appending to the session index.
- **Cross-harness chain counting:** When `CLAUDE_CODE_SESSION_ID` is unset, `_count_rounds` uses `DSH_SESSION_ID` or `CODEX_THREAD_ID` (if set) as a read/index chain key for transitive subset counting across harnesses (keeping P1734's tally-enforcement session check scoped to `CLAUDE_CODE_SESSION_ID` so existing P1734/P1505 suites remain unchanged).
- **On `n >= STOP_ROUND` and (`continued_to is None` or `n >= continued_to`):**
  - Write **nothing** (no `os.makedirs`, no snapshot file, no session-index entry — so no new untallied snapshot is created).
  - Print the exact P1743 2-line stderr format:
    1. `review round N on these files (7 days)`
    2. `STOP: review round N on these files — ask the founder before running reviewers`
  - Print **nothing** to stdout, and **exit 3** (distinct from exit 1 missing/unreadable/non-repo input and exit 2 usage error).
- **Continuation (`--continued-to M`):**
  - Parser in `cmd_snapshot` validates only `M > STOP_ROUND` (exit 2 otherwise, plus exit 2 on duplicate `--continued-to`).
  - When `n >= STOP_ROUND` and `n < M`: write snapshot and index, print `review round N on these files (7 days)` and `STOP held until round M (founder continued)` to stderr, print snapshot path to stdout, and exit 0. When `n < STOP_ROUND` and a valid `M` is passed, do not emit the held line.
  - Skill prose (`finish/SKILL.md:212–214`, `create-spec.md`) computes `M` as **the smallest multiple of 5 that is `>= N + 5`** (`N=5 → 10`, `N=9 → 15`, `N=10 → 15`, `N=12 → 20`), guaranteeing up to 5 rounds per founder approval.
- **Scan error fallback:** If `_count_rounds` raises an unexpected exception, emit `review round count unavailable (...)` on stderr, proceed to publish the snapshot, and exit 0 so a corrupt store cannot deadlock work.

### 2. Deterministic roster planner: `review_receipt.py plan`
Add a read-only subcommand to `scripts/review_receipt.py`:
```bash
python3 scripts/review_receipt.py plan --kind finish|spec \
  [--round first|freshness] [--after <prev-snapshot>] \
  [--appetite-blast low|normal|high] [--reverses-ruling] [--privacy-seals] \
  [--glm-state allowed|skipped-embargo|skipped-unknown|skipped-private] \
  [--high-finders <comma-list>] [--builder <id>] [--json] -- <files>...
```
- **Defaults & exit codes:** `--round` defaults to `first`. Exit `0` on valid plan; exit `1` on missing, unreadable, or non-repo `<files>` (mirroring `snapshot` fail-closed input checks); exit `2` on invalid flags, invalid `--kind`/`--round`/`--appetite-blast`/`--glm-state`, unknown `--high-finders` entries (must be members of `SLOTS` + `criteria`), invalid `--builder` (`^[a-z0-9][a-z0-9_-]{0,31}$`), or `--after` pointing to an invalid/non-reviewed snapshot.
- **Builder detection (when `--builder` is omitted):** check most-specific harness markers first so nested shells do not inherit an outer `CLAUDE_CODE_SESSION_ID` or `DSH_SESSION_ID`:
  1. `CODEX_THREAD_ID` or `CODEX_SANDBOX` set → `codex`
  2. `DSH_SESSION_ID` or `DSH_PROFILE` set → read `~/.dsh/profiles/$DSH_PROFILE/cordis.patch.yml` using stdlib regex (no `yaml` import) for `agent-default-model:` and map family (`gemini` → `dsh-gemini`, `deepseek` → `dsh-deepseek`, etc.); if missing/unreadable → `dsh`
  3. `CLAUDE_CODE_SESSION_ID` set → `claude`
  4. Otherwise → `unknown` (routes via the default/Claude-built column; never downgrades safety).
  - Skills pass `--builder` from build-session provenance when known (e.g., if a Claude session reviews Codex-built work), falling back to auto-detection.
- **Pure path-based tier classification (100% deterministic, zero diff-line or git-base heuristics; highest tier across `<files>` wins; on `--round freshness` with `--after <prev-snapshot>`, tier is `max(current_files_tier, prev_snapshot_tier)` so a fix round touching only a new test file cannot silently drop Tier 3):**
  - **Tier 3 (High-Stakes):**
    - Any file matches the sensitive path list: `supabase/migrations/**`, `supabase/functions/**`, `**/auth*`, `**/*session*`, `**/*rls*`, `.claude/hooks/**`, `.claude/settings.json`, `scripts/git-ops.sh`, `scripts/ship-gates.sh`, `scripts/pre-commit-checks.sh`, `scripts/review_receipt.py`, `scripts/spec_review_stamp.py`, `scripts/finish-skip-check.sh`, `scripts/*gate*.sh`; OR
    - `--kind spec` with `--appetite-blast high`, `--reverses-ruling`, `--privacy-seals`, or a spec whose frontmatter/target paths list a Tier 3 path.
  - **Tier 1 (Routine):**
    - For `--kind spec`: `--appetite-blast low` with no Tier 3 trigger → **Skip** (`Spec review skipped (low blast radius)`, unchanged); `--appetite-blast normal` with no Tier 3 trigger → **Tier 1**.
    - For `--kind finish`: **every** file in `<files>` matches the pure routine allowlist: `**/*.css`, `docs/**`, `features/**`, `src/tests/**/*.test.{ts,tsx}`, `e2e/**/*.spec.ts` (excluding test helpers, fixtures, config, and harnesses such as `e2e/helpers/**`, `playwright.config.ts`, `vitest.config.*`), and matches no Tier 3 path.
  - **Tier 2 (Stateful / Logic):** everything else — all `src/**` application code, `scripts/**`, `.claude/commands/**`, `.agents/skills/**`, `.claude/rules/**`, test helpers/configs, and mixed changesets containing any non-routine file.
- **GLM disclosure resolution (single source of truth):**
  - When `--glm-state` is passed explicitly, `plan` is a pure function of its flags (enabling hermetic testing of every cell).
  - When `--glm-state` is omitted: for `--kind spec`, `plan` invokes `spec_review_stamp.py`'s existing `glm-allowed` logic directly (shared import, zero duplication); for `--kind finish`, `plan` runs one shared Python implementation of the P1630 check (`.private/` or outside-repo → `skipped-private` [highest precedence]; otherwise branch/spec disclosure check → `allowed` / `skipped-embargo` / `skipped-unknown`). Skills still apply the P1630 check to any extra prompt attachment before sending to GLM.
- **Roster table (Tier × Round × Builder):**

  | Tier | Round 1 (default / `claude` / `dsh*` / `unknown` builder) | Round 1 (`codex` builder) | Freshness rounds (`--round freshness`, all builders) |
  |---|---|---|---|
  | **Tier 1 — Routine** | `gemini`, `glm` *(if `skipped-embargo`/`skipped-unknown` → add `codex`)* | `gemini`, `glm` *(if `skipped-embargo`/`skipped-unknown` → add `codex`)* | `gemini` + external `--high-finders` *(excluding `opus`/`criteria`; subject to GLM disclosure)* |
  | **Tier 2 — Stateful / Logic** | `gemini`, `codex` *(+ `glm` if `allowed`)* | `gemini`, `glm` *(if `skipped-embargo`/`skipped-unknown` → add `codex`)* | `gemini` + external `--high-finders` *(excluding `opus`/`criteria`; subject to GLM disclosure)* |
  | **Tier 3 — High-Stakes** | `gemini`, `codex`, `opus` *(+ `glm` if `allowed`)* | `gemini`, `opus` *(+ `glm` if `allowed`; if `skipped-embargo`/`skipped-unknown` → add `codex` so non-Claude harnesses never drop to single-vendor)* | `gemini` + external `--high-finders` *(**`opus` never auto-re-runs**; subject to GLM disclosure)* |

  - **Opus in non-Claude harnesses:** When `plan` includes `opus` and the active harness is not Claude Code (no native `Agent(model="opus")`), the skill invokes `claude -p --model opus` if available on `PATH` and authenticated; if unavailable or failing, it records `opus=missing (unavailable)` or `opus=failed (...)` without blocking (matching P1752's adapter).
  - **Freshness table note (`--kind spec` vs. `--kind finish`):** for `--kind finish --round freshness` with empty `--high-finders`, `plan` runs `gemini` alone; for `--kind spec --round freshness` with empty `--high-finders` (re-review after founder answers), `plan` runs `gemini` + `glm` when `--glm-state` is `allowed` (and `gemini` alone when GLM is skipped), never auto-re-running Opus.
- **Deterministic tally labels & criteria decision:**
  - `plan --json` outputs `tier`, `builder`, `round`, `run` (list of reviewers to launch), `non_run_outcomes` (exact `OUTCOME_RE`-valid strings for every slot not in `run`: `not triggered`, `skipped (same-vendor builder)`, `skipped (embargo)`, `skipped (unknown disclosure)`, `skipped (private path)`, `skipped (freshness diet)`), and `code_criteria_subagent: "skip"` (scoped **strictly** to the `code` criteria type — non-code types `migrations`, `skills`, `rules`, `docs`, `specs` still run their Step 4 criteria subagents on mixed changesets).

### 3. Record `builder` in P1734 tallies and yield report
- Extend `review_receipt.py tally` with optional `--builder <id>` (validated by the same `^[a-z0-9][a-z0-9_-]{0,31}$` regex; auto-detected via the shared helper when omitted).
- **Preserve on amend:** in `_amend_refusal` / `cmd_tally`, an amendment preserves `prior.get("builder")` when `--builder` is omitted, and **refuses** (exit 1) if an explicit `--builder` disagrees with `prior.get("builder")`, so a late result tallied from another shell cannot move the round to a different builder bucket. Pre-P1753 records without `"builder"` remain valid and display under `unknown`.
- Extend `scripts/review_yield_report.py` with a **By builder** split (runs and verified-unique catches per reviewer grouped by canonical builder family: `claude`, `codex`, `dsh-*`, `unknown`).

### 4. Update skills and generated multi-harness mirrors (after P1752)
- Update `.claude/commands/slava/build/finish/SKILL.md`:
  - **Step 4b.0 & Round STOP:** capture `REVIEWED_SHA` and `REVIEWED_CLEAN` independently (never gated on `snapshot &&`). Make `snapshot` exit 0 with a non-empty path a hard prerequisite before launching any reviewer. On exit 3, remove `tally --abandoned` for the refused round (nothing was written); on "ship as is", check for and resolve any *earlier* interrupted untallied snapshot before running `review_receipt.py waive`, and write the waived `.finish-reviewed` stamp using the independently captured `REVIEWED_SHA` / `REVIEWED_CLEAN`. Update `--continued-to M` stepping from multiples of 10 (`N + 10`) to multiples of 5 (`N + 5`).
  - **Step 4b roster:** **delete** the old Codex trigger (`>1 file OR >50 lines OR >30 min`) and replace it with `python3 scripts/review_receipt.py plan --kind finish ...` (keeping only a short human summary pointing to `plan`). Update the Freshness paragraph to reflect the `--high-finders`-only reversal (no auto-Opus) and to pass `--builder` from `plan` into `tally`.
  - **Step 4 criteria subagent:** skip the `code` criteria subagent when external reviewers run (preserving `migrations`, `skills`, `rules`, `docs`, `specs` criteria subagents on mixed changesets); drop the dead all-externals-failed criteria fallback (the P1630 floor stops the turn anyway).
- Update `.claude/commands/slava/build/create-spec.md` (§ Spec Review): call `review_receipt.py plan --kind spec ...`, apply the exit-3 Round STOP (removing `tally --abandoned` for exit-3 refusals while preserving spec-only continuation), and pass `--builder` into `tally`.
- Update `.claude/commands/slava/build/dev.md` (`9.5`) and `.claude/commands/slava/build/fix.md` (`QA gate 1`): stop spawning a hollow `/finish code` Sonnet subagent when external reviewers run in the parent; derive `.finish-reviewed` `issues_found` / `issues_fixed` counts from verified triage (`tally`); enforce `snapshot` exit 0 before launching any reviewer.
- Update `.claude/rules/model-effort.md` (via the `/slava:maintain:claude-md` gate): replace its existing *"Reviewer rosters are already chosen"* bullet **in place** so skill-driven reviews point to `/create-spec` and `/finish` while ad-hoc code/spec reviews in Claude sessions (and any harness loading `.claude/rules/`) run `python3 scripts/review_receipt.py plan ...` and `snapshot`. Non-Claude harnesses that do not load `.claude/rules/` remain covered by the synced `.agents/skills/` copies and the mechanical `snapshot` exit-3 gate.
- Run `bash scripts/sync-agent-skills.sh` and verify `bash scripts/sync-agent-skills.sh --check` reports zero drift across `.agents/skills/`.

## Alternatives Considered

| Option | Verdict | Why |
|---|---|---|
| A. Pure path-based Tier × Round × Builder `review_receipt.py plan` + freshness diet + hard exit-3 round-5 stop | **Chosen** | Closes all four proven leaks in one deterministic, harness-agnostic script with zero diff-baseline ambiguity, zero quota probes, and zero duplicate policy files. |
| B. Path + single-file `<=50` line "non-stateful UI/copy" Tier 1 heuristic | Rejected | Spec review (4 of 4 reviewers) showed diff-line base is ambiguous across committed/staged/untracked/main states and path+lines cannot distinguish copy edits from stateful React edits in the same `.tsx` file. Pure path allowlist is fail-closed and deterministic. |
| C. Live quota-aware dynamic router | Rejected | Violates `~/.agents/model-routing.md` ("never read another harness's quota"), risks ping-pong deadlocks (P1634 Alt B), and makes review rigor depend on day of week rather than change risk. |
| D. Add Sonnet 5.5 as a default Tier 1/2 reviewer | Rejected | Checked Anthropic pricing (`2026-12-01`): Sonnet 5.5 ($2/$10 per MTok) is 2× below Opus 5.5 ($4/$20), not 3–5×, and draws from the same Claude capacity pool; Gemini Carbon + GLM covers Tier 1 without Claude, and Gemini Carbon + Codex covers Tier 2. |
| E. Sequential escalating review (Gemini + GLM first; Codex only if they find HIGHs) | Rejected | Retrospective tallies show Codex catches ~30% of HIGHs that both Gemini and GLM miss, so stopping early on a clean Gemini + GLM pass creates false passes; running Codex anyway saves zero Codex calls while adding a sequential wait barrier. |
| F. Separate `~/.agents/review-policy.md` global doc | Rejected | Duplicates repo-specific sensitive paths already owned by `finish/SKILL.md` and `review_receipt.py`, violating `docs/CHARTER.md` ("one fact, one home"). |
| G. Bundle diff-only fix-round prompts (`INBOX-429`) or `/ship` scriptification here | Deferred | Excluding P1744, median freshness prompts are already 28.7 KB (`INBOX-429` stays deferred); `/ship` & `/kdd` token savings are a separate concern. |
| H. Keep stderr-only warning at round 10 (status quo) | Rejected | P1744 bypassed it via a filtered shell call and burned 48 rounds; Codex, DSH, and ompi have no Claude Stop hook to catch runaway loops. |

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Hard exit 3 on `snapshot` breaks existing callers or P1743 tests expecting exit 0 + `STOP:` | MITIGATE | Update `scripts/test-p1743-round-counter.sh` and skill STOP flows in the same change; serialize count+write under `flock`; test closed stderr, concurrent contenders, and waive-after-exit-3. |
| Pure path-based Tier 1 is narrower (ordinary `src/*.tsx` edits go to Tier 2, not Tier 1) | ACCEPT | Safer direction (no stateful bug silently routed to Tier 1); CSS, docs, specs, and pure test files still get Tier 1, and freshness-round diet delivers the largest Codex/Opus savings. |
| Reversing the unconditional finder-re-run rule misses a bad fix of a MEDIUM finding | ACCEPT | Verified by Gemini Carbon on the freshness round; HIGH finders (except Opus) still re-run on every tier; tracked by the 30-day falsifier below. |
| Skipping Step 4 Sonnet `code` criteria subagent loses catches externals missed | ACCEPT | `criteria/code.md` is already inlined in external prompts; non-code criteria subagents still run on mixed changesets; tracked by the 30-day falsifier. |
| Conflict with open P1752 edits on shared skill files and `.agents/skills/` | MITIGATE | Slices 1–3 land independently; Slice 4 lands strictly after P1752 merges (or rebases onto it), verified by `scripts/sync-agent-skills.sh --check`. |
| An agent passes a fabricated `--continued-to` to bypass round 5 | ACCEPT | Same local trust boundary as `review_receipt.py` generally (accident prevention, not adversarial security); closes the P1744 accidental-filter failure across all harnesses. |
| Known limitation: DSH/Codex sessions without `CLAUDE_CODE_SESSION_ID` are not Stop-hook-enforced in Claude | ACCEPT | `snapshot` exit 3 and cross-harness chain counting still stop runaway loops mechanically in every harness. |

**Non-Goals**
- Do NOT create `~/.agents/review-policy.md` or edit `~/.agents/model-routing.md`.
- Do NOT add a Claude-only PreToolUse hook to enforce ad-hoc review calls (revisit harness-agnostic enforcement in `~/.agents/bin/ask-model` only if the 30-day check shows ad-hoc bypasses persist).
- Do NOT read live quotas (Claude, Codex, OpenRouter, Gemini) to choose the roster.
- Do NOT change `REVIEW_GEMINI_MODEL`, `OPENROUTER_MODEL`, `CODEX_MODEL`, or any `*_EFFORT=low` defaults in `~/.agents/model-defaults.env`.
- Do NOT implement diff-only delta prompts (`INBOX-429`) or `/ship` / `/kdd` skill delegation.
- Do NOT weaken P1630's receipt floor or GLM's fail-closed embargo/private skip rules.

## Done-When

- [x] `review_receipt.py snapshot` refuses with **exit 3**, empty stdout, no `snap_dir` creation, no snapshot file written, no session-index write, and the exact 2-line stderr (`review round N on these files (7 days)` + `STOP: review round N on these files — ask the founder before running reviewers`) at round 5 and any round `>= 5` not covered by `--continued-to M`. Passing `--continued-to 10` exits 0 at rounds 5–9 and refuses with exit 3 at round 10; `M <= 5` exits 2; concurrent contenders at round 4 serialize under `flock` so only one publishes and the second exits 3; closed/broken stderr at round 5 still exits 3 with empty stdout; `waive` after exit 3 succeeds cleanly on clean history and refuses cleanly when an *earlier* untallied snapshot exists; non-Claude chain IDs (`DSH_SESSION_ID`, `CODEX_THREAD_ID`) count rolling file subsets; unreadable input paths refuse with exit 1 before counting. Verified by updated failing-first tests in `scripts/test-p1743-round-counter.sh` (output pasted).
- [x] `review_receipt.py plan` deterministically classifies Tier 1 (pure allowlist + normal specs), Tier 2 (`src/**`, `scripts/**`, skill prose, test helpers), Tier 3 (sensitive paths, `scripts/*gate*.sh`, `finish-skip-check.sh`, high-blast / `--reverses-ruling` / `--privacy-seals` specs), and low-blast spec skips; resolves `--glm-state` (explicit or shared `spec_review_stamp.py`/P1630 check, with `.private/` taking precedence over unknown disclosure); applies builder detection (`CODEX_*` → `DSH_*` via stdlib regex → `CLAUDE_CODE_SESSION_ID` → `unknown`, including nested `CODEX_THREAD_ID + DSH_SESSION_ID` and `DSH_SESSION_ID + CLAUDE_CODE_SESSION_ID` cases); applies Round 1 vs. freshness (`--high-finders` validated against `SLOTS ∪ {criteria}`, with `opus` and `criteria` accepted as inputs but excluded from `run`; `--kind finish --round freshness` with empty finders runs `gemini` alone while `--kind spec --round freshness` with empty finders runs `gemini + glm` when `allowed`; `--after` max-tier preservation; GLM disclosure preserved); emits exact `OUTCOME_RE`-valid `non_run_outcomes` and `code_criteria_subagent: "skip"`; exits `0`/`1`/`2` per contract. Verified by a new hermetic test suite `scripts/test-p1753-review-plan.sh` covering every matrix cell and negative case (output pasted).
- [x] `review_receipt.py tally` records validated `builder` (explicit or auto-detected), preserves original `builder` on amend (refusing conflicting `--builder`), and reads pre-P1753 tallies cleanly; `scripts/review_yield_report.py` prints the `By builder` split on hermetic fixtures (output pasted), plus a read-only compatibility check on the local shared `.review-tallies` store when present (pass/redacted summary only, no raw store dump).
- [x] After P1752 lands (Slice 4): `.claude/commands/slava/build/finish/SKILL.md`, `.claude/commands/slava/build/create-spec.md`, `.claude/commands/slava/build/dev.md`, and `.claude/commands/slava/build/fix.md` remove Step 4b's old Codex `>1 file / >50 lines / >30 min` trigger, wire `review_receipt.py plan`, update `--continued-to M` stepping to multiples of 5 (`>= N + 5`), rewrite the exit-3 STOP / ship-as-is SHA capture (removing `tally --abandoned` on exit 3), drop the hollow `/finish code` subagent spawn in `/dev` and `/fix`, preserve non-code criteria subagents on mixed changesets, and keep Gemini-failure → `codex-review` evidence fallback; `.claude/rules/model-effort.md` replaces its existing *"Reviewer rosters are already chosen"* bullet in place via `/slava:maintain:claude-md` (post-edit diff pasted). `bash scripts/sync-agent-skills.sh --check` exits 0 with zero drift (diff + check output pasted).
- [x] All existing review-gate suites pass in full: `scripts/test-p1743-round-counter.sh`, `scripts/test-p1734-tally.sh`, `scripts/test-p1734-yield-report.sh`, `scripts/test-p1505-review-gate.sh`, `scripts/test-p1634-spec-review-stamp.sh`, and `scripts/test-p1664-receipt-unreadable.sh` (counts pasted).
- [x] A task-inbox item (`due: month`, via `/note`) is filed with a concrete 30-day falsifier against a frozen private baseline: measure Codex + Opus calls per chain and post-ship bug escapes (from `/create-bug` specs and `/postmortem` reports referencing changes shipped under P1753); **falsifier:** if any post-ship HIGH bug escapes on a Tier 1 path or on a MEDIUM-only freshness fix within 30 days, revert that relaxation and tighten the allowlist/freshness rule. (Filed `INBOX-445`.)

## Rollback Strategy

Revert the commit(s). Verified against `_amend_refusal` (`scripts/review_receipt.py:588–615`) and `load_records` (`scripts/review_yield_report.py:48–75`): pre-P1753 readers ignore unknown JSON keys (`builder`), `snapshot` reverts to `STOP_ROUND = 10` stderr-only warning, and skill files revert to the prior Step 4b and Spec Review rosters.

## Related

- [P1505](done/2026-06-10/p1505_end_of_build_review_standard.md) — end-of-build review standard and Stop-hook gate
- [P1630](done/2026-06-10/p1630_glm_extra_reviewer_in_finish_and_receipt_floor.md) — GLM extra reviewer, fail-closed disclosure skips, and Gemini/Codex receipt floor
- [P1634](done/2026-06-10/p1634_default_build_and_review_roster.md) — default spec review, never-wait quota ruling, no quota-threshold swapping
- [P1734](done/2026-06-10/p1734_reviewer_yield_ledger.md) — per-round reviewer yield tally and monthly report
- [P1735](p1735_first_review_round_not_one_vendor.md) — single-vendor first-round visibility (open)
- [P1743](done/2026-06-10/p1743_fix_round_reviews_send_only_what_changed.md) — 7-day round counter and STOP warning (`INBOX-429` deferred delta prompts)
- `P1752` (`features/p1752_codex_build_skill_adaptation.md`) — Codex execution adaptation for build skills (open, uncommitted on main at filing time; shares skill files; Slice 4 sequences after P1752)
