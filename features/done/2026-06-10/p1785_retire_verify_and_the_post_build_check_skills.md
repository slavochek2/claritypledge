---
status: all-done
type: task
rank: 386
workstream: process
created_date: '2026-12-04'
tags: [skills, verify, process, retirement]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
spec_review_hash: 775f14f802565ab85f54019b6640313a2d1e18a0e46c3e748915bf08dc3fb53c
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-04
---

# P1785: Retire /verify and the unused post-build check skills; a change no browser saw cannot ship

## Problem

**Situation:** `CLAUDE.md:15` (which `AGENTS.md` symlinks to) describes the route as `/dev` (stops at
the UAT gate), then `/ship`, plus "Run `/verify` for visual QA when the change is user-visible".
`docs/software-delivery-process.md` lists `/verify` as a standard phase, and the P1514 ruling
(2026-10-19) wrote the same route. In practice the founder runs `/dev` → `/ship` and tests
user-visible changes live. `/dev` runs Playwright E2E for the feature (`dev.md:284`, `:426`). At its
UAT gate it also screenshots the change and has a separate blind subagent review it
(`dev.md:786-830`).

Usage, measured 2026-12-04 (method and populations in Context):

| Signal | 1 Aug – 21 Oct | 22 Oct – 4 Dec |
|---|---|---|
| Claude Code sessions where an agent invoked `/verify` | 8 | 1 (P1529, 2026-11-15/16) |
| Closed specs whose `pipeline_ran` contains `verify` | P1418 (10-05), P1539 (10-21) | P1529 (11-16) |
| Founder typed `/verify` | last 2026-10-01 | 0 |
| `/sim`, `/critique-ux`, `/polish`, any of the three signals | 0 | 0 |
| For scale: sessions invoking `/dev` / `/ship` / `/finish` | — | 103 / 125 / 134 |

The one recent run was real UAT. On P1529 an agent ticked 11 criteria with evidence on TEST
(`da68b7828`, `9b8796991`). That is one run in six weeks, against 33 `/dev` sessions that edited
`src/app` `.tsx`/`.css`.

**Complication:** two failures, one cause.

1. **A step nobody takes is still named as the next step.** About 15 places name `/verify` as the
   next step: `/dev`'s handoff and its visual-QA fallbacks, `/finish`'s `uat` class, three places in
   `/ship`, the status rules, both `CLAUDE.md` files, the process doc and several other skills.
2. **A browser check that could not run disappears.** When `/dev`'s UAT gate cannot screenshot a
   change (Chrome unavailable, a signed-in or prod-only surface), the work is routed to `/verify`,
   which does not run.
   - Of the 33 UI-editing `/dev` sessions, 23 called a browser-screenshot tool. Up to 10 did not
     (an upper bound: script-driven screenshots are not counted).
   - Concrete case: decisions.md 2026-10-23 (P1551, "Open chat" removed from event pages) ends
     *"Signed-in browser check of the page is still owed (`/verify p1551` on prod after push)"*.
     P1551 closed that day with `pipeline_ran: [create-spec, dev]`, and there is no record the
     check was ever done.
   - The task inbox does not catch these either. It holds 375 open entries, 162 never reviewed;
     `/weekly` reviews 15 per run; and visual-defect notes INBOX-177/194/196 have been open since
     October.

**Question:** retire the step nobody takes, and make an unseen user-visible change unable to ship
instead of routing it to a place nobody reads.

> Founder, verbatim: "For a while we are now using a different process for use, I guess. I'm not
> sure we ever used Slash Verify since then. Do we need to retire the skill or do we need something
> else? ... Is it only patching Slash Verify or also other skills?"

## Appetite

- **Blast radius:** every future `/dev`, `/fix`, `/finish` and `/ship` run. The UAT/QA gates gain
  one holding condition, `spec_review_stamp.py` gains one hash exclusion, and the rest is
  agent-facing text plus code comments.
- **Reversibility:** `git revert`. Archived skills stay runnable as `/slava:archive:<name>`.
- **Decision density:** resolved. See Resolved Decisions; D1a is a derived rule flagged for
  founder confirmation.

## Resolved Decisions

- **D0 (founder, 2026-12-04): retire the three dormant siblings too.** "ok yes lets do", answering the
  option to retire `/verify` plus `/sim`, `/critique-ux` and `/polish`.
- **D1 (founder, 2026-12-04): hold until checked.** Asked what should happen when a change users see
  was not looked at in a browser, the founder chose *"Hold until checked"* over a to-do-list reminder
  or a one-time mention. The release waits until the founder, or an agent with a browser, looks and
  confirms. Accepted cost, as put to the founder: roughly 1 in 3 visual releases waits for a look.
- **D1a (derived from D1, flagged for founder confirmation): the founder alone may release a
  prod-only unseen state.**
  - Some changed states cannot be reached before deploy: a prod-only data or integration state no
    local or TEST setup reproduces. Under D1 alone, a spec carrying one could never ship.
  - Only the founder may tick such a box without a pre-deploy look. The tick reads
    `— founder: ship unseen, [post-deploy] look on prod`, and an agent writes it only on the
    founder's explicit instruction in the session.
- **D2 (founder, 2026-12-04): retire `/verify` despite the P1529 run.** Told of the 16 Nov run, the
  founder chose *"Retire it"*. Under D1, any session with a browser can discharge an owed check.

## Invariants

- **A spec-carrying user-visible change cannot reach `qa` or ship until a look is recorded.** Being
  recorded means either an owed box ticked with evidence of the named state, or a D1a founder waiver.
  - This modifies the 2026-03-02 [process] property ("detection before handoff"): an automated pass
    becomes a recorded look by the founder or an agent.
  - The guarantee is **a recorded look, not a proven one.** Gate 2.5 counts box state and cannot
    see evidence. This is the same trust model as every completion box in the repo; nothing new is
    built to check it.
- **What `/dev`'s visual QA checks does not change.** It still screenshots at the same viewports, runs
  the blind subagent against the same checklist, and keeps the p955-gate. Design-quality findings
  stay surfaced and non-blocking, and a defect still FAILing after the one retry is still reported.
  Only an *unseen* surface changes outcome: today the skill says "run `/verify`"; after this, it
  records an owed box.
- **The `qa` hard gate, gate 2.5, `admin-close.sh` and the P920 stamp contract are not modified.**
  D1 rides on them as they stand.
- **The always-on layer may not point into `archive/`.** `scripts/validate-command-refs.py` must exit 0.
  A history line deliberately kept in `CLAUDE.md` or `.claude/rules/` gets a `KNOWN_RETIRED` entry
  (`validate-command-refs.py:112`), as P1514 did.

## Solution

1. **Archive** `/verify`, `/sim`, `/critique-ux`, `/polish` per `.claude/rules/skills.md`
   § Archiving a Skill.
   - Each gets a one-sentence `archived_reason` naming P1785 and what happens instead.
   - `/verify`'s archived body also gets a short note: P1117's dead prod-detection clause is
     unfixed, and the skill is unmaintained. (Its old stage/qa clash is already fixed:
     `verify/SKILL.md:480` tests `pipeline_ran`.)
   - The `.agents/skills/` mirrors follow via `scripts/sync-agent-skills.sh` (it prunes orphans).
   - `verify` moves from `features.md`'s valid `delivery_stage` values to its legacy read-only list.
     The kanban keeps it, as it keeps P1514's archived stages.

2. **Owed browser check = an unticked box on the spec (D1).**
   - **Trigger.** At `/dev`'s UAT gate and `/fix`'s QA gate: any user-visible surface or state the
     change touched that the visual step did not screenshot.
     - The visual step's own trigger widens from "`*.tsx` changed" (`dev.md:793`, `fix.md:678`) to
       "a user-visible file changed": any non-test `src/**/*.tsx`, any `src/**/*.css`, `index.html`,
       Tailwind/theme config. This makes CSS-only changes reach it and keeps shared components
       outside `src/app/` in. (Corrected in the end-of-build review: the first draft said
       `src/app/**/*.{tsx,css}`, which dropped 31 shared `.tsx` files the old trigger covered.)
       A change to comments, types or tests only is not user-visible.
     - Unseen surfaces: Chrome unavailable, or a signed-in, two-party or prod-only state the session
       cannot reach.
     - **Not triggers:** a design-quality FAIL, or a defect still FAILing after the retry. Those
       surfaces were seen, and their existing handling stays, minus the `/verify` mention.
   - **The box.** One per unseen state, written in the spec's `## Done-When` (or
     `## Acceptance Criteria` when the spec has no Done-When):
     `- [ ] Browser check owed: <route> in <state> — <what to look at>`.
     The owed box is committed to the ref that ships:
     - on a feature branch, committed on that branch;
     - on `main` (a step-0 route), through `git-ops.sh commit-to-main`.
   - **Hold.** `status` stays short of `qa`, and no `ready for QA` stamp is written. The handoff
     (`dev.md:271`, `:588`, `:856`; `fix.md` step 7) says *"held for a browser look"*, lists each
     owed box, and says `/ship` will refuse until they are ticked.
   - **`/fix` ordering.** Today `/fix` sets `qa` and commits the stamp (steps 2-3) before its
     screenshot step (step 5). After this:
     - the visual step runs **before** step 2;
     - the step 0.5 completeness check covers both completion sections, not only Acceptance
       Criteria, so an owed box counts as a Pre-ship item and stops the `qa` write.
   - **`/fix` manifest.** The deferrals manifest gains one fixed line:
     `- Owed browser checks (boxes on this spec, not deferrals): <n>`. These are exempt from the
     `Unnamed deferrals` loop-back.
   - **Discharge.** The founder (a live look), or any session driving a browser, does four things:
     1. looks at **the named state**;
     2. ticks the box with evidence of that state: a screenshot path or a one-line observation;
     3. commits the tick to the shipping ref;
     4. completes the gate's remaining steps: `qa`, then the `chore: pN ready for QA — {title}`
        stamp commit that P920 closure requires (`dev.md` UAT gate steps 4-5; `fix.md` steps 2-3).
   - **Prod-only states.**
     - If the same state is reachable on local or TEST, the box covers that, and the prod re-check
       is a trailing `[post-deploy]` clause on the same, ticked line (`create-spec` rule).
     - If it is not reachable, only a D1a founder waiver ticks it.
     - An unticked box with a trailing clause still blocks: verified by a `--spec-file` probe in
       spec review round 2.
   - **Spec-review hash.** `spec_review_stamp.py` `_body_hash` ignores `Browser check owed:` box
     lines, so adding or ticking one does not force a fresh spec review on a later `/dev` or `/fix`.
   - **`/finish`.** It runs before the UAT gate (`dev.md:240` vs `:271`), so it neither files nor
     owns anything here. Its `uat` class says the rendered check happens at the UAT/QA gate.
   - **Scope limit, stated, not mitigated.** Spec-less `/dev` (inline description mode, `dev.md:863`)
     and `flow: inline` work have no spec box to hold. In those cases the handoff names any unseen
     surface. This is the same scope gate 2.5 already has.
   - **Inbox.** The task inbox is not used for owed checks.

3. **Repoint every reference** to the route that runs: `/dev` (E2E, visual QA, owed boxes) →
   founder live look → `/ship` (prod-health watch). Each census hit (Done-When) gets a written
   disposition. Known set:
   - **`dev.md`:**
     - :271, :588 and :856: handoffs, which branch on owed boxes.
     - :793: the visual-step trigger widens.
     - :826-828: Chrome unavailable becomes an owed box; defect-after-retry and design-quality
       lose only the `/verify` mention.
     - :842: "mirroring `/verify` step 6a" becomes a citation of the `features.md` hard gate.
     - :869: the Related `critique-ux` line.
   - **`fix.md`:** steps 0.5, 2-3, 5, 6 and 7, as in Solution 2.
   - **`finish/SKILL.md`:** :103, :304, :386, :500.
   - **`ship.md`:**
     - :162-165: drop the `/verify` question. The prod-health watch commands stay as is.
     - :167: the older-checkout fallback becomes "skip the watch; tell the founder to smoke-check the
       changed pages", with no skill offered.
     - :214 and :223: summary and Related lines.
   - **`.claude/rules/features.md`:**
     - :75: the writer list, including "the three skills above".
     - :189: the example `pipeline_plan`.
     - :197: valid values.
     - The status-transition table: add the missing "`/dev` completes (UAT gate) → `qa`" row, which
       `dev.md:833` describes ("`/dev` and `/fix` land features here"), and remove the "`/verify`
       passes → `qa`" row.
     - The "When filed from `/sim`" block: kept as legacy history plus a `KNOWN_RETIRED` entry, or
       removed.
   - **`CLAUDE.md:15` and `src/app/pages/CLAUDE.md:25`.** Both `AGENTS.md` files are symlinks to
     these. `/slava:maintain:claude-md` runs first, as required.
   - **`docs/software-delivery-process.md`:** the Verify row, the :26 optional-helpers line naming
     `/critique-ux`, and the Post-Ship Visual QA Loop. History records this retirement.
   - **`docs/technical/synthetic-usability-testing.md`:**
     - It **keeps its path**, because two published articles (`content/articles/a2_…`,
       `content/blog/ai-agent-orchestration-three-setups.md`) link to it on GitHub.
     - It gets a retired banner pointing here, and its `.claude/commands/slava/build/sim.md` path
       (:116) is repointed to `archive/`.
     - The body is left as history.
   - **`docs/technical/live-session-testing.md:173`.** It points to "Step 5a-TWO-PARTY" in `/verify`,
     which has not existed since the 2026-03-30 rewrite (`7ead20b47`). Repoint it to the two-party
     section of `docs/technical/e2e-testing-guide.md` and the `e2e/helpers/test-session.ts` helpers.
   - **`docs/technical/e2e-testing-guide.md:943`, `status.md`, `park.md`, `screenshot-debug.md`,
     `upgrade-oath.md`, `maintain/postmortem/SKILL.md:119`:** reword.
   - **Code comments only, no behavior change:**
     - `src/app/pages/clarity-live-page.tsx:2914` and `:3825`: the `skipMicCheck` justification.
       e2e still uses the parameter.
     - `scripts/setup-verify-{agent,partner,listener}.ts` headers. The accounts stay.
     - `e2e/save-auth.ts:13`.
   - **Left alone:** `docs/decisions.md` history, `features/done/`, `features/uat/`, published `content/`.
   - **Routing per `dev.md` step 0 (:141-150).** Skill, rule and doc files land on `main` through
     `git-ops.sh commit-to-main`. The code changes (`src/`, `scripts/`, `e2e/`,
     `spec_review_stamp.py`) go in a worktree, shipped as a separate commit.

4. **Withdraw the specs this decides.** Add `withdrawn: '2026-12-04'` to the frontmatter of each,
   plus a body line naming P1785. That value parses: `admin_classify` returns `rc=0`, and the
   controls `yes`/`soon` return `rc=1`. They close through administrative closure
   (`scripts/lib/admin-close.sh`, P1444), not `absorbed_by`.
   - **P1120** (`/polish` input never existed): decided by retirement.
   - **P1121** (`/sim` has no caller): decided by founder override of its measure-first rule. Its
     M1/M2 were not run.
   - **P1117** (a dead clause in `/verify`'s prod detection): its finding is true. It is withdrawn
     because the skill is archived, not because it was wrong.
   - **Commit subjects in this work must not name p1117, p1120 or p1121.** Admin-close rule 4 refuses
     a pN named in the subject of a commit touching non-`features/` paths. Name them in commit
     bodies only.
   - Rule 7 requires the field on `origin/main` first, so each close is a separate `/ship pN` after
     this work is pushed.

5. **Do the owed P1551 check now.** P1551 is closed, so the check cannot be a box on it.
   - Look at a prod event page **as its host or an RSVPed member** (the founder's own browser
     session). Only those viewers ever saw "Open chat" (P1512 decision 31;
     `src/tests/p1512-event-open-chat.test.tsx:128-140`). Confirm it is gone, and paste the evidence.
   - If no such event page exists on prod, check the same viewer state on TEST and say so.

6. **Record the decision** in `docs/decisions.md` before ship. It must state:
   - that it **overrides**, by founder decision on cost and attention grounds, the 2026-08-19
     [process] ruling and the P1120/P1121 "measure first" rules, without refuting them (`/sim`'s
     value was never scored);
   - that it **modifies** 2026-03-02: a recorded look replaces an automated pass;
   - that it **reverses** the route sentence of 2026-10-19 (P1514);
   - **D0, D1, D1a and D2.**

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Visual releases wait for a look (up to ~1 in 3 UI builds) | ACCEPT | Founder D1, costed when asked. |
| A tick without a real look passes gate 2.5 | ACCEPT | Same trust model as every completion box; stated in Invariants. The box names the state, so a false tick is a visible lie. |
| A prod-only state deadlocks ship | MITIGATE | D1a founder-only waiver. Flagged for founder confirmation. |
| A spec held below `qa` looks like "in flight" on the kanban | ACCEPT | The handoff says "held for a browser look". The board is advisory (features.md:77). |
| Spec-less or inline UI work ships unseen | ACCEPT | Stated scope limit; the handoff names unseen surfaces. |
| `/sim`'s blocking Tier-A severity is lost; its value was never measured | ACCEPT | Founder override (D0), recorded as an override. Runnable from `archive/`. |
| An explicitly requested archived `/verify` run hits P1117 or writes the legacy stage | ACCEPT | The body note names it; runs only on request. |
| The census misses a reference | MITIGATE | Three greps (Done-When): slash and colon forms, bare file paths, bare stage tokens, across all in-repo trees. The disposition is judgment and is written down. |

**Non-Goals**
- Do NOT retire `/screenshot-debug`, `/generate-uat`, `/grill-me`, `/goalify`, `/spec-compact`,
  `/ascii-flows`, `/park`, `/refactor`, `/revert-feature`, `/upgrade-oath` or `/ship-prod`.
- Do NOT change what `/dev`'s visual QA checks, the p955-gate, `ship-gates.sh`, `admin-close.sh`,
  `git-ops.sh`, the prod-health watch, or the kanban.
- Do NOT build an evidence-checking gate for owed boxes.
- Do NOT triage existing inbox entries (INBOX-177/194/196 and others).
- Do NOT edit `docs/decisions.md` history, `features/done/`, `features/uat/`, or published `content/`.
- Do NOT delete any skill file. Archive only.

## Done-When

- [x] `/verify`, `/sim`, `/critique-ux`, `/polish` are under `.claude/commands/slava/archive/`, each
      with a one-sentence `archived_reason` naming P1785, and none is left under `.agents/skills/`.
      `ls` output pasted.
- [x] Gate behavior with a fixture. Run `bash scripts/ship-gates.sh p99999 --spec-file <fixture>
      --only 2.5` on a fixture carrying `pipeline_ran: [create-spec, dev]`:
      - FAILs with an owed box unticked;
      - FAILs with it unticked plus a trailing `[post-deploy]` clause;
      - PASSes once it is ticked with evidence, and once it carries a D1a waiver.
      All four outputs pasted.
- [x] Skill path walked on a throwaway spec in a worktree, never shipped. An agent follows the edited
      `/dev` UAT gate and, separately, the `/fix` QA gate with the browser pre-check reported as
      failed. Paste for each:
      - the committed owed box, and that the `qa` write and `ready for QA` stamp were withheld;
      - the `/fix` manifest line;
      - the handoff text;
      - after discharge: the tick commit, `qa`, and the stamp commit.
- [x] `spec_review_stamp.py hash` is identical before and after adding and after ticking a
      `Browser check owed:` line, and changes when any other body line changes. Four outputs pasted.
- [x] `/finish`'s `uat` class no longer delegates to `/verify` and files nothing. Quote the new line.
- [x] `/ship` mentions `/verify` nowhere, and the prod-health watch's commands and order are unchanged.
      Paste the `git diff` of `ship.md`.
- [x] `features.md`:
      - the transition table has a `/dev` → `qa` row and no `/verify` row;
      - `verify` sits in the legacy read-only values;
      - the `pipeline_plan` example no longer names it.
      Before/after pasted.
- [x] `python3 scripts/validate-command-refs.py` exits 0. Output, exit code, and any new
      `KNOWN_RETIRED` entries pasted.
- [x] Census pasted, every hit dispositioned. Run over `.claude/commands/slava/` (excluding
      `archive/`), `.claude/rules/`, `.claude/hooks/`, every `CLAUDE.md`, root `*.md`, `docs/`
      (excluding `decisions.md`), open `features/p*.md`, `scripts/`, `src/`, `e2e/`, `tools/` (source,
      not `dist/`) and `.github/`:
      1. `grep -rnE '(/|:)(verify|sim|polish|critique-ux)\b'`
      2. `grep -rnE '\b(verify/SKILL|sim|polish|critique-ux)\.md\b'`
      3. `grep -nwE 'verify|sim|polish|critique-ux' .claude/rules/features.md`
      Expected keeps: `e2e/verify-prod-*`, the hook names, `/auth/verify` URLs, kanban legacy
      stage lists, withdrawn specs.
- [x] `live-session-testing.md:173` points to the e2e guide's two-party section, and
      `synthetic-usability-testing.md` is at its old path with a retired banner and an archive path.
      Both pasted.
- [x] `docs/software-delivery-process.md` describes the route above, and its History records this.
- [x] P1117, P1120 and P1121 carry `withdrawn: '2026-12-04'` and a body line naming P1785. No commit
      subject in this work names them (`git log --format=%s` pasted).
      `[post-deploy]` close each with `/ship pN` once `origin/main` has the field.
- [x] P1551 owed check done, as host or RSVPed member: a prod screenshot path or observation showing
      no "Open chat", or the TEST fallback with the reason. Pasted here.
- [x] The `docs/decisions.md` entry exists, carrying the override, the modification, the reversal,
      and D0–D2 with D1a. Its heading line pasted.
- [x] `./scripts/pre-commit-checks.sh` passes. Paste its exit code and the "P955 UI-gate strictness
      canary" line, which shows the canary ran rather than "skipped".

## Evidence (`/dev`, 2026-12-04)

Commits: `c195d32cd` (skills and docs), `4d008e35d` and `b51252ac7` (review rounds 1-2, skills) on
`main`; `c6c96a77e`, `dca63bfa4`, `01cae851a` on `feature/p1785-retire-verify-code` (stamp code).

1. **Archive.** `ls`: `archive/critique-ux.md`, `archive/polish.md`, `archive/sim.md`,
   `archive/verify/SKILL.md`, each with an `archived_reason` naming P1785. `.agents/skills/` holds none of
   the four (`ls .agents/skills | grep -xE 'verify|sim|critique-ux|polish'` gives nothing).
2. **Gate 2.5 fixtures** (`pipeline_ran: [create-spec, dev]`; a = unticked owed box, b = unticked plus a
   trailing `[post-deploy]` clause, c = ticked with evidence, d = D1a waiver):
   ```
   == fixture a
   [GATE 2.5] FAIL: 1 unticked completion item(s) across 1 completion section(s) (from --spec-file (a.md))
   exit=1
   == fixture b
   [GATE 2.5] FAIL: 1 unticked completion item(s) across 1 completion section(s) (from --spec-file (b.md))
   exit=1
   == fixture c
   [GATE 2.5] PASS: all completion items ticked across 1 section(s), implementation run recorded (from --spec-file (c.md))
   exit=0
   == fixture d
   [GATE 2.5] PASS: all completion items ticked across 1 section(s), implementation run recorded (from --spec-file (d.md))
   exit=0
   ```
3. **Skill path walk** in a throwaway local clone (never shipped), shared `Button` class change, browser
   pre-check reported failed. Both gates committed the owed box, withheld `qa` and the stamp, still ran
   kanban, manifest and handoff, and set `qa` plus the stamp only after discharge; `delivery_stage`
   stayed `dev` and `fix` respectively.
   - `/dev` handoff: "Held for a browser look — on walk/p99998 at http://localhost:5001/. Owed: … `/ship
     p99998` refuses until each is ticked with what you saw; the session that ticks the last one sets `qa`
     and writes the stamp."
   - `/fix` manifest line: "Owed browser checks (boxes on this spec, not deferrals): 1"; handoff: "Fix
     held for a browser look on walk/p99998. Owed: …"
   - Commits after discharge: `/dev`: owed box, tick with evidence, `chore: p99998 ready for QA — walk
     fixture`. `/fix`: same three, after a `delivery_stage fix` commit.
4. **Hash** (final code, on this spec):
   ```
   before  0634c31016c10062fa0119f3740cfaa6b9000b35fc65fd63065a5f863074d97d
   added   0634c31016c10062fa0119f3740cfaa6b9000b35fc65fd63065a5f863074d97d
   ticked  0634c31016c10062fa0119f3740cfaa6b9000b35fc65fd63065a5f863074d97d
   other   1b0b0f6b9ce1a304f9421d38355c9587811c60bad6d3dc1a0218a10c48c6088d
   ```
   The stamped `spec_review_hash` (`775f14f8…`) no longer matches: the end-of-build review corrected
   this spec's trigger paragraph (Solution 2). The code gives `775f14f8…` on the pre-correction text, so
   the change is the spec edit, not the code. A later `/dev` or `/fix` on this spec re-reviews it.
5. **`/finish` `uat` line:** "Rendered check happens at the UAT/QA gate — an unseen surface becomes an
   owed browser check on the spec there." `/finish` runs before that gate, so it files nothing.
6. **`ship.md`:** the `/verify` question, its invocation, the Related line and the predecessor-note
   mention are gone; the older-checkout fallback tells the founder to smoke-check the change by hand; the
   prod-health watch's commands and order are untouched (only its summary line dropped `/verify`).
   `grep -c verify .claude/commands/slava/build/ship.md` gives 0.
7. **`features.md`:** the table has `/dev completes (UAT gate) → qa` and no `/verify` row; `verify`
   sits in the legacy read-only `delivery_stage` list; the `pipeline_plan` example is
   `[create-spec, dev]`.
8. **`validate-command-refs.py`:** "✓ Command refs: 127 references in 20 instruction files resolve, 23
   annotated-as-retired", exit 0. New `KNOWN_RETIRED`: `.claude/rules/features.md:/sim` (the legacy
   `source: sim` frontmatter note).
9. **Census** (three greps over the stated scope; control: 55 `/auth/verify` hits found). Every hit is an
   expected keep or dispositioned: history notes (`dev.md` P440 paragraph, `postmortem` before-date
   note, `software-delivery-process.md` History, the retired `synthetic-usability-testing.md` body),
   the `features.md` legacy `/sim` block (KNOWN_RETIRED), test provenance headers
   (`e2e/p852-verify`, `p1057-verify`, `p1204-verify`), `e2e/save-auth.ts:13` (reworded on the branch),
   unrelated words (`/auth/verify`, db-backup's `/tmp/verify.sql.gz`, "verify your email" copy), this
   spec, and one open inbox note (`docs/process-learnings.md:2371`, left: another session holds
   uncommitted edits to that file).
10. **Docs:** `live-session-testing.md:173` points to the e2e guide's Two-Party section and
    `e2e/helpers/test-session.ts`; `synthetic-usability-testing.md` stays at its path with the retired
    banner and `.claude/commands/slava/archive/sim.md`.
11. **Process doc:** `docs/software-delivery-process.md` has the Look row, "## After a Feature Ships",
    and a P1785 History sentence.
12. **Withdrawals:** P1117, P1120, P1121 carry `withdrawn: '2026-12-04'` and a "Withdrawn 2026-12-04 by
    P1785" line. `git log --format=%s` since the spec commit: no subject names p1117, p1120 or p1121.
    `[post-deploy]` close each with `/ship pN` once `origin/main` has the field.
13. **P1551 owed check — done on prod, signed in as host** of the upcoming hike event: the page reads
    "You're hosting this event", and no "Open chat" control exists (DOM check: `openChat: false`;
    only nav "Chats" links). Screenshot: a local scratch file, not committed.
14. **decisions.md:** `## 2026-12-04 [process]: Retire /verify and the unused post-build check skills;
    a change no browser saw holds the ship (P1785)`.
15. **Pre-commit:** passed on every commit of this work (exit 0; `>>> P955 UI-gate strictness
    canary... ✓`).
16. **End-of-build review:** three rounds, verdict FINISH, receipt written. Round 1: Gemini, GLM, Opus
    ok, Codex failed (usage limit), 3 of 4; 2 HIGH fixed. Rounds 2-3: Gemini ok, Codex failed (usage
    limit), 1 of 2 each.

## Known Limitations (set aside at the review's FINISH round)

The review's last round found these; FINISH rules record them rather than fix them. Follow-up candidates:

- `spec_review_stamp.py`: a fenced block with a blank line, pasted under an owed box, is partly hashed;
  a line opening with three backticks and closing on the same line confuses the fence state; an
  indented heading right after an owed box is skipped. All fail closed (a spurious spec re-review).
- `fix.md` step 7 has no "Cannot mark as ready" branch for a non-owed unticked item (`dev.md` has
  one), and names a `fix/` branch.
- `dev.md` no-spec mode reaches step 7, whose templates assume a spec.
- Older, not from P1785 (seen in the skill walk): `fix.md` 0b reads "No output = gate not passed" for
  the clean case, and `fix.md` step 2 lacks `/dev`'s `locked_at` and status guards.

## Alternatives Considered

- **Owed checks to the task inbox** (this spec's first draft). Rejected by founder D1, on measured
  evidence: 375 open entries, 162 never reviewed, 15 reviewed per week, visual notes open since
  October.
- **Mention owed checks in the handoff only.** Rejected (D1). This is today's behavior, and it lost
  the P1551 check.
- **`absorbed_by` for P1120/P1121** (first draft). Rejected: gate 2.5 still requires every box of an
  absorbed spec ticked (`ship-gates.sh:192-245`), and their M1/M2 boxes are not being done.
  Withdrawal is the administrative path.
- **An evidence-checking gate for owed boxes.** Rejected: no founder ask, a new gate, and it would
  still trust whatever evidence text an agent writes.
- **Keep `/verify` as the tool that clears owed boxes.** Rejected (D2). It ran once in six weeks,
  and any session with a browser can discharge a box.
- **Keep `/verify` active but off the route.** Rejected for the same reason. `/view` was briefly
  kept that way on 2026-10-19 and retired the next day.
- **Make `/verify` mandatory before `/ship`.** P601 proposed it and was rejected unimplemented. D1
  holds only the builds that actually went unseen.
- **Measure first (P1121 M1/M2).** Overridden by founder decision (D0), on the P1514 precedent of
  retiring on a no-recent-use bar. Recorded as an override; `/sim`'s value remains unmeasured.

## Rollback Strategy

`git revert` the implementation commits: the skills return from `archive/`, the mirrors regenerate,
the references come back, and the gates stop adding owed boxes. A withdrawn spec can be un-withdrawn
only before its closing ship; afterwards it is reopened with a new spec.

## Context

**Measurement method (2026-12-04, this session):**
- **Agent invocations:** `"name":"Skill","input":{"skill":"…"}` counted per session across 9,669
  Claude Code transcripts under `~/.claude/projects/*claritypledge*` modified since 2026-08-01.
  Each call is dated by the nearest preceding `"timestamp"`. The same probe reports `ship`, `dev` and
  `finish` in the hundreds, which is the control.
- **Founder-typed:** `<command-name>` tags via `~/.agents/bin/hist` across all harnesses.
- **Spec stamps:** `pipeline_ran` parsed over `features/**/p*.md`, dated by `completed_at`. The first
  draft dated by `created_date` and missed P1529.
- **`/dev` populations:**
  - **103:** sessions with a `Skill(dev)` call dated on or after 2026-10-22.
  - **106:** top-level transcripts that contain any `dev` call and whose latest timestamp is on or
    after that date. This includes sessions that called `/dev` earlier and continued.
  - **UI coverage, within the 106:** 33 called Edit/Write on `src/app/**/*.{tsx,css}`; 23 of those
    called a browser-screenshot tool.
- **Not covered:** agent-invoked counts in the Codex, OMP, DSH and Gemini stores. Codex and OMP were
  text-searched; they mention `/verify` only in the `/dev` handoff line and the P1551 note.

**Spec review:**
- **Round 1 (Tier 3):** Gemini, GLM, Codex and Opus, 4 of 4 received. 36 distinct defects, 2 dropped
  with disproof. The founder answered D1 and D2.
- **Round 2 (freshness):** Gemini and GLM ok; Codex failed (exit 126), and its findings were verified
  by command and folded; Opus skipped by the freshness diet. 2 of 3 received. 32 defects, 6 dropped
  with disproof.

**Related:** P1120, P1121, P1117 (withdrawn here) · P1514 (precedent) · P1551 (the owed check) ·
P1444 (administrative closure) · P920 (no-branch closure stamp) · P1216 (post-deploy clause rule) ·
decisions.md 2026-03-02, 2026-03-16, 2026-04-05, 2026-08-19, 2026-10-19, 2026-10-23
