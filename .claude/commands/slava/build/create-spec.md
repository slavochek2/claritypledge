---
name: create-spec
description: File a spec with the 6-field skeleton (Problem, Appetite, Solution, Risks/Non-Goals, Done-When, optional Invariants) plus type-appropriate expansion modules, mining the preceding conversation for founder intent
when_to_use: "Starting any new work that needs tracking — features, infrastructure, refactors, research, migrations. Absorbs /create-prd and /quick-feature."
version: 2.1.1
---

# /create-spec

**File a structured spec from a problem description.** The 6-field skeleton — the sixth, Invariants, is optional — plus expansion modules appropriate to the work type.

> **Principle:** Every piece of non-trivial work gets a spec. The spec is a thinking tool, not a contract. Depth scales with blast radius, not work type.

**Announce at start:** "I'm using the create-spec skill to file a spec."

---

## Codex execution

Apply this section only when Codex is the main agent.

Read the linked repo rules directly, including `.claude/rules/features.md` and
`.claude/rules/git.md`, before drafting. Use Codex's native routing guidance in
`~/.agents/model-routing.md` and `~/.codex/model-routing.md` in place of the
Claude execution recommendation below. Omit optional
`drafted_by` when the actual drafter has no supported value. Omit `exec_model`
and `exec_effort` together if the native recommendation cannot be represented.
Give the actual recommendation in the handoff.

Edit with `apply_patch`. Use shell jobs with separate output files for the
Spec Review background Bash calls. Wait for each job and capture its exit
status before tallying. If Gemini fails, await any in-flight Codex review
and reuse valid same-round evidence. Run the listed `codex-review` route
only if Codex has yet to be attempted and the payload is eligible under
the routing and disclosure gates. Run the same snapshot,
tally and stamp commands. In Codex, confirm the exact snapshot's tally
with `review_receipt.py tally --show --snapshot <path>` before stamping.
Require `status: reviewed` in the record and confirm it includes every
successful output used as evidence. An empty record blocks the stamp.
Present founder decisions in chat if no question tool is available,
and wait for the answer at the same gate.
Apply the external routing and disclosure gates before sending each prompt.
If the roster calls for Opus and it is unavailable, record it as missing.
A separate native reviewer can supplement the review when available. Report
its actual identity and keep it out of the Opus tally entry.

## Worktree guard

Before creating any file: `git worktree list | head -1 | awk '{print $1}'`. Compare to `pwd`. If they differ you are in a worktree — **stop immediately**:

> "Specs must be created in w0 (main). Run `cd ~/Projects/public/claritypledge` first, then re-run this skill."

### Classification runs BEFORE the location guard (P1255)

Ask first: **must this spec never be published?** Yes if it describes a security defect
(live or already fixed), privacy-sensitive content, or anything similar. You decide; when
unsure, answer yes (default closed).

**If no** — the overwhelming majority — apply the guard above unchanged: stop and
redirect to w0.

**If yes**, do not stop. The spec is *embargoed*: it is authored branch-born, never
reaches `main`, and is archived privately (never published) once the fix is confirmed on prod.

1. `./scripts/next-p-number.sh` → `pN`.
2. `./scripts/git-ops.sh claim pN <slug>` → creates `feature/pN-<slug>` + worktree
   (or stay in the current worktree if it is already dedicated to this work).
3. Write the spec **inside that worktree** at `features/pN_<slug>.md` with
   `disclosure: embargo`, committed only on its feature branch. Derive the worktree root
   with `git rev-parse --show-toplevel` and prefix every path with it — a file written to
   the main-repo path from inside a worktree lands on the shared checkout
   (`.claude/rules/git.md`).
4. **No public placeholder.** Never create `features/pN_security-review-pending.md` or any
   stub: the P-number is held by the branch, the worktree lock and later the `.private`
   archive (`next-p-number.sh` reads all of them).
5. **Refuse `absorbs:` on an embargo spec** — a spec bound for private archive may not absorb
   another spec.
6. **Say so explicitly**, never silently: *"Filing pN as a branch-born embargoed spec on
   `feature/pN-<slug>` — it never reaches `main`; `git-ops.sh archive-spec pN` archives it
   privately once the fix is confirmed live on prod."*

**Why the guard is not simply removed.** It exists to prevent *accidental* stranding
([decisions.md](../../../../docs/decisions.md) 2026-03-02 [process]). Embargo is
*deliberate* stranding, with a name and an exit condition. Moving classification ahead of
the location check is the minimum that lets this skill make the routing call, without
weakening the guard for the 96%+ of specs it correctly protects.

Full field semantics, including what this does **not** cover:
[.claude/rules/features.md](../../../rules/features.md) — Disclosure.

---

## Quick Start

```
/create-spec "Add dark mode toggle to profile page"
/create-spec "Enforce TDD for all bug fixes by modifying /fix and /create-bug skills"
/create-spec "Research: what auth provider should we use for SSO?"
/create-spec features/p142_dark_mode.md   # Extend existing spec
/create-spec INBOX-<n>                    # Promote a task-inbox note into a spec — MOVES it (below)
```

## Promoting an inbox note — `/create-spec INBOX-<n>` (P1317)

This skill is the **only** executor of a promotion. `/slava:maintain:prioritize` may *recommend* one
(it annotates the note); it never runs this. A note and a spec never both track one item, so
promotion is a **move**, in this order:

1. **Read the note** — `./scripts/inbox.sh show --store public <ID>` (`--store private` for an
   `INBOX-P` ID). Its text is the intent input for the normal workflow below; run the whole workflow,
   duplicate gate included.
2. **Write the spec first.** It must **not** contain any inbox ID token — not in the body, not in
   Related. An ID stops existing the moment the note is deleted, and an `INBOX-P` token would
   disclose that a private note existed. Say "Promoted from the task inbox, YYYY-MM-DD" if anything.
   For a **private** note, write the spec in roles and do not mention its origin at all.
3. **Then move the note** — `./scripts/inbox-promote.sh <ID> features/p{N}_{slug}.md`. It verifies the
   spec exists and carries no ID, deletes exactly that note, and verifies the ID is gone.
   - `PROMOTED: …` → done. For a public note, the store change sits in the main checkout's
     `docs/process-learnings.md`: commit it **together with the spec** through `git-ops.sh
     commit-to-main`, so neither lands without the other.
   - `PROMOTION INCOMPLETE: <spec> created, <note> still open (…)` (exit 1) → **stop and report that
     line verbatim.** The spec stands and the note is still open — the visible half-state, not a
     silent one. Do not delete the note by hand; fix the cause and re-run the helper.
4. **The commit message never carries the ID** of a promoted note, public or private.

## When to Use

✅ **Use for:** any feature, infrastructure change, refactor, research task or migration · anything needing a P-number · when a P-number is needed and no spec exists yet.

❌ **Don't:** bug fixes → `/create-bug` · redesigns of shipped features → `/change-request` · a typo or whitespace fix with zero behavioral impact → no spec.

---

## The Skeleton

Fields 1-5 regardless of work type — the minimum viable spec. Field 6, Invariants, is optional and absent by default.

### 1. Problem

What's broken, missing, or needed — and for whom.

**Account figures stay private (P1526).** Account usage, spend, cap and quota figures, billing or account ids, and any token shape (prefix, length) go in `.private/`; the public spec says "kept private". The pre-commit figure check only warns, so this is on the author.

**Complex/ambiguous — use SCQ:**
```
**Situation:** [what IS — grounded facts, ≤3 sentences]
**Complication:** [why NOW — what changed or what's failing]
**Question:** [what we're actually deciding/building]
```

**Simple/obvious — a flat statement is fine:** *"The export button on the results page doesn't work on Safari. Users see a blank download."*

**The test:** if someone reading only the Problem can't explain what needs doing and why, it isn't clear enough.

#### If the Problem names a fix, offer `/problemify` — never call it

A Problem that opens with its remedy ("X is 468 lines and half of it is redundant") has smuggled a solution in as the complaint. The barrier goes unstated and every downstream agent obeys the wrong problem.

**Offer only when BOTH hold:** (1) the Problem names a **fix** rather than a **barrier**, and (2) Appetite says blast radius is **high**, or decision density is **not low**. Then say one line and keep going:

> "The Problem here names a fix rather than a barrier, and blast radius is high — `/slava:think:problemify` would reframe it before this spec sets the premise. Say the word; otherwise I file as drafted."

**Never invoke it.** `/problemify` stops and waits for the user mid-run, so auto-calling it turns every filing into a two-round conversation. Offer, then proceed. Deliberately not wired into `/create-bug` — a bug starts from an observed symptom, so its problem is given rather than constructed. ([decisions.md](docs/decisions.md) 2026-08-26.)

### 2. Appetite

Not a time estimate. Three dimensions:

- **Blast radius** — what breaks if we get this wrong? (one component / one flow / all future work)
- **Reversibility** — how hard to undo? (git revert / migration rollback / can't undo)
- **Decision density** — how many founder decisions are needed? (zero / a few / many)

*"High blast radius (touches auth flow for all users). Medium reversibility (migration + code, but feature-flaggable). Low decision density — UX decided in P400."*

### 3. Solution / Approach

What we intend to build or investigate, at appropriate abstraction. **Implementation work:** "Solution" — concrete enough to evaluate, abstract enough to leave room for the implementing agent's judgment. **Research:** "Approach" — what to investigate and how; the solution is the deliverable, not the input.

**Don't prescribe implementation details** unless they are architectural decisions. File paths, function names and build sequences are the implementing agent's call in `/dev`.

### 4. Risks / Non-Goals

**The highest-leverage section for AI agent implementation.**

**Risks:** what could go wrong. **Label every entry `MITIGATE | ACCEPT | DEFER`** — required by `features.md:217-221`. Without the label the next agent treats every listed risk as a requirement and builds mitigations for risks you had already decided to accept. `MITIGATE` — name what we're doing. `ACCEPT` — say why it's tolerable. `DEFER` — name what unblocks it.

| Risk | Label | Note |
|---|---|---|
| Large exports slow the browser | MITIGATE | Cap at 1000 rows, stream beyond |
| Shared corporate IPs hit the limit | ACCEPT | 100/min is generous; monitor first |

**Non-Goals:** framed as agent constraints — "Do NOT change the auth flow", "Do NOT add new database tables", "Do NOT refactor adjacent code". Agents expand scope; explicit "do not" constraints prevent this better than detailed positive requirements.

### 5. Done-When

Measurable completion signals, checkbox format `- [ ]`, each verifiable without reading the code. Observable outcomes, not implementation steps. Include regression tests where applicable.

**Done-When vs Acceptance Criteria — different questions, and which one a spec carries depends on the skill that filed it. Do not merge them.**

- **`## Done-When`** — *this piece of work is finished when.* This skill's completion field. Covers infrastructure, research and migrations, where there is no user to observe anything.
- **`## Acceptance Criteria`** — *a person using the product can observe this.* The field `/create-bug` and `/change-request` emit **instead of** Done-When, and a Feature expansion module here.

Measured across `features/` (2026-08-26): change-request specs carry AC and no Done-When without exception, as do most bug specs; most `task` specs carry Done-When and no AC; `story` specs split across all four combinations. **Neither field is universal, AC is not feature-only — the filing skill decides.**

**Both are named by the `qa` hard gate** (`features.md:24`): every box in whichever section exists must be `[x]` before `status: qa`. A spec may carry both — user-observable outcomes in AC, the rest in Done-When, never restating one in the other. Never add a section you do not intend to fill.

#### A criterion that can only be checked after deploying is a CLAUSE, never its own box

`ship-gates.sh` gate 2.5 refuses to merge while any box is unticked — and it is right to.
So a standalone `- [ ] [post-deploy] …` box is unsatisfiable by construction: it cannot be
ticked before the deploy, and the deploy cannot happen until it is ticked. The spec deadlocks,
and the only ways out are both bad — tick something untrue, or route around the gate.

**Write it the way the repo already does** (`features/done/2026-04-22/p877_profiles_directory_pii_exposure_anon_key.md`):
tick the box for what was verified *as far as it can be* pre-deploy, then name the post-deploy
re-check as a trailing clause on the same line.

```markdown
- [x] Anon read of the restricted column errors rather than returning rows — verified on **test**
      (curl + canary). `[post-deploy]` re-verify on prod once the migration applies.
```

The box means *this work is done and verified to the limit of what is checkable here*, not
*this has been observed in production*. Almost everything has a pre-deploy half worth stating:
a header change has its static diff and its canary; a migration has its test-environment run.
**If a criterion genuinely has no pre-deploy half at all, it is a deploy step — put it in
`## Pre-deploy Checklist`, which gate 3.5 owns, not in a completion section.**

Found on P1216 (2026-09-03), which wrote three standalone `[post-deploy]` boxes and deadlocked
its own ship. The P877 pattern already existed and was not written down anywhere a spec author
would look. See [decisions.md](../../../../docs/decisions.md) 2026-09-03 [process].

### 6. Invariants — optional, additive-only

Properties that must remain true **whatever the implementation does**. Omit entirely when there are none; nothing gates on its absence.

**This is not Non-Goals.** A non-goal says *don't touch that area*; an invariant says *this property must hold no matter what you touch* — it constrains the areas you DO touch. "Do NOT change the auth flow" is a non-goal. "Any code path reaching the recorder must fail closed if consent is absent" is an invariant.

Write one when the work sits on a constraint that was expensive to learn: a blocking gate with an incident behind it, an ordering requirement, a fail-closed property, a contract with another file. Mirrors `create-bug.md:189`, which calls it *a sacred section — it persists across all future rewrites*: later specs may add to it; **removing an entry requires explicit user approval, never agent judgment.**

Most specs have none. A copy tweak with an Invariants section is the ceremony this field exists to avoid.

---

## Expansion Modules

Add modules appropriate to the work type. **All optional** — if a module would be filled with "N/A", don't add it.

### Feature expansions
`## UX Notes` (states: happy path, error, empty, loading) · `## Acceptance Criteria` (business-level, checkbox, per `.claude/rules/spec-sections.md`) · `## UI Contract` (exact strings, colors, measurements).

### Infrastructure / Refactor expansions
`## Alternatives Considered` · `## Rollback Strategy`.

### Research / Investigation / Measurement expansions
`## Research Questions` (numbered, specific) · `## Decision Criteria` (**pre-registered** — see below; the one that changes the answer) · `## Time Box` · `## Deliverable` (decision doc, prototype, recommendation).

### Migration expansions
`## Migration Plan` (execution order) · `## Rollback Plan` · `## Data Integrity Check`.

### Any spec introducing a new external API key, edge function, or third-party service secret

`## Pre-deploy Checklist` — **MUST**, per `features.md:231-255`. A new key, token, **edge function** or service credential does not reach prod by being mentioned in the Solution. List where the value is set, in which environment, and who sets it.

**Nothing enforces its presence.** `ship-gates.sh` gate 3.5 checks that a checklist which *exists* has no unticked boxes, and prints `PASS: no pre-deploy checklist` when the section is absent. Omitting it ships clean — writing the section is on you.

### Any spec whose Solution touches a metered service

`## Cost Budget` — **MUST**. The signal ("When this applies"), the budget table, the rules and the severities are owned by `docs/technical/metered-services.md`; read it and fill its table. When the signal does not apply (copy, CSS, pure-local refactor), the section is absent.

### Pre-registered decision criteria

For research, evaluation, comparison and measurement specs, write what would settle the question *before* the investigation runs:

```markdown
## Decision Criteria

1. **Which auth provider?** → Pick the one that supports SAML *and* has a self-serve tier under
   500 users. If both qualify, pick on migration cost off Supabase Auth. If neither, we stay put.
2. **Is the retention drop real?** → Real if week-2 return rate differs by >5pp across two
   consecutive cohorts of n≥40. Below that we do not act on it.
```

`Time Box` is a **budget**, not a criterion — when to stop looking, not what counts as an answer. Without pre-registered criteria a recommendation matches whatever the researcher found first, and every finding looks like it settles the question because the bar was set after seeing it.

---

## Work Type Detection

Detect from the description. Don't ask — classify and state it.

| Signal in description | Work type | Expansions |
|----------------------|-----------|-----------|
| "add", "new", "enable", "allow users to" | Feature | UX Notes, Acceptance Criteria, UI Contract |
| "refactor", "restructure", "extract", "move to" | Refactor | Alternatives Considered |
| "skill", "process", "hook", "rule", ".claude/" | Infrastructure | Alternatives Considered, Rollback Strategy |
| "research", "investigate", "evaluate", "compare" | Research | Research Questions, Decision Criteria, Time Box, Deliverable |
| "migrate", "upgrade", "move data", "schema change" | Migration | Migration Plan, Rollback Plan, Data Integrity Check |
| The Solution matches "When this applies" in `docs/technical/metered-services.md` (any work type) | Metered service | Cost Budget (added on top of the type above) |

**State it:** "Classifying as: infrastructure (modifies skill files). Adding: Alternatives Considered, Rollback Strategy." If genuinely ambiguous, ask one question: "Is this a [type A] or [type B]? The expansions differ."

---

## Intent capture — read the conversation, not just the argument string

**The argument string is a filename, not the spec.** By the time `/create-spec` runs the real content usually exists in the conversation above — what was wrong, the constraint named, the option rejected and why, the sentence describing success. A spec written from the one-line description alone discards all of it, and the founder re-types it.

Before structuring, scan the preceding conversation for:

- **The founder's own framing of the goal** — quote it **verbatim** in Problem, attributed: `> "I want the thing to stop asking me which model every single time."` Your paraphrase is a lossy re-encoding of the only authoritative sentence in the spec.
- **Rejected options and the reason** → `## Alternatives Considered`.
- **Named constraints** ("don't touch the gate", "must still work offline") → `## Invariants` or Non-Goals, whichever they actually are.
- **Decisions already made** — do not re-ask. Record them.
- **Anything the founder was uncertain about** → `## Open Questions`, in their words.
- **A universal quantifier over places in the founder's framing** ("everywhere", "anywhere", "every page", "all the X pages" — not over time or people: "every single time", "all users") → name the set it ranges over; if the sentence admits more than one (the pages Back appears on *and* the pages Back returns you to), list each. The Solution covers every member by name. A member the founder did not exclude in the conversation may be dropped only as `[FOUNDER DECISION: scope]` — never as a Non-Goal or a "best-effort" sub-bullet. Check each set against every surface or entry point the spec itself names. (P1364: "people can go back from everywhere, anywhere" — Back went on every detail page, but return-to-position covered only feed and `/stake` ("other pages get best-effort") while the spec's Alternatives named five entry points.)

If the conversation is empty (a cold `/create-spec "…"`), say so in one clause and work from the description. Do not invent context. `/change-request` Step 3 is the working precedent.

---

## Workflow

1. **Worktree guard** — confirm you're on main (w0).
2. **Pipeline stamp** — set `delivery_stage` and `pipeline_ran` (below).
3. **Intent capture** — mine the preceding conversation (above).
4. **Detect type** — classify and state it.
5. **Duplicate gate** — BLOCKING, before any file is written. Both greps, both verdicts (below).
6. **P-number** — `./scripts/next-p-number.sh`.
7. **Rank** — `./scripts/next-rank.sh {status}` (per-column, never global).
8. **Structure** — skeleton + expansion modules for the type.
9. **Problem framing check** — if the Problem names a fix and blast radius is high or decision density is not low, offer `/problemify` in one line and continue. Never blocking, never invoked.
10. **Execution recommendation** — stamp `exec_model` / `exec_effort` (below).
11. **Self-review** — quality gates.
12. **Create file** — `features/p{N}_{slug}.md`.
13. **Spec review** — run the "Spec Review" section below, now. It is part of filing, not an offer.
14. **Report** — path, type, next step, execution call.

### Pipeline stamp (P659)

Before any other work (after worktree guard): set `delivery_stage: create-spec` and append `create-spec` to the inline `pipeline_ran` list (`[existing, items, create-spec]`; create as `[create-spec]` if absent). Since this skill creates the file, both go in the initial frontmatter.

**Predecessor check:** if `pipeline_plan` exists, find the skill before `create-spec` in it. If that skill is not in `pipeline_ran` (exact string match) → stop: "Run `/{predecessor}` first." Skip when `pipeline_plan` is absent, when this skill is first in the plan, or when `pipeline_ran` is absent/empty and this is the first planned skill. If this skill is **not** in `pipeline_plan` → warn: "This skill wasn't in the planned flow. Proceed anyway?"

---

## Duplicate gate — BLOCKING, runs before the file is written

> **A gate, not a courtesy search.** No spec file is created until this has run and its output has been shown. Running it after the file exists converts a free check into a retraction.

Search **three** surfaces. `decisions.md` is the one that gets skipped and the one that most often holds the answer — a defect is frequently recorded there, with a spec already filed and referenced, long before it is rediscovered:

```bash
# Use the DEFECT'S OWN VOCABULARY, not your framing of it. Two or three distinct phrasings.
grep -ril "{key concept}" features/ 2>/dev/null | head -10          # open + done specs
scripts/search-decisions.sh "{key concept}" 10                     # prior decisions, public AND private logs (P1438)
grep -ril "{key concept}" src/ scripts/ 2>/dev/null | head -10      # already handled in code
```

**Search terms are where this fails.** Grep the mechanism and the symptom, not the name you just invented — a search for the label you would give the new spec finds the new spec's absence and nothing else. If the defect is "the tool skipped a file", search `skipping`, the exact output string, the function name — not "drift" or "audit".

**State a verdict out loud before writing anything:**

- `DUPLICATE: pN` — stop. Do not create a file. Add the new evidence to the existing spec and say so. A second spec for one defect splits its evidence and hides its real age.
- `RELATED: pN` — proceed, and reference it in the new spec's Related section.
- `NONE — searched: "<t1>", "<t2>", "<t3>"` — proceed. Name the terms; "I looked" is not a result.

### The `decisions.md` grep does TWO jobs. Run it twice.

The verdict above answers *does a spec for this already exist*. It does **not** answer *has a ruling already been made that constrains this work* — and `.claude/rules/features.md` § Before Drafting requires harvesting those rulings into the new spec. Same axis (grep the **subject**, not the P-number), different question, different report.

Job 2 widens the term list to the **concrete nouns the work will touch** — the file, table, column, script, function or service names in your own draft Solution. Read the draft, list its proper nouns, grep each. Do **not** grep decision vocabulary (`MUST`, `never`, `rejected`): against a file this size those return noise, not rulings.

```bash
scripts/search-decisions.sh "{subject terms}" 10              # job 1 — duplicate verdict
scripts/search-decisions.sh "{nouns from your Solution}" 20    # job 2 — rulings
```

**Both logs, every time (P1438).** `scripts/search-decisions.sh` searches `docs/decisions.md` and the private `.private/docs/decisions.md` (rulings whose reasons name people). Patterns are ERE, case-insensitive (escape parentheses; `a|b` for alternatives); exit 2 means the search failed (bad pattern, unreadable log) — fix the pattern, never read it as "no rulings". Its first line says whether the private log was searched — **copy that line into your report verbatim**; `PRIVATE LOG: NOT AVAILABLE` means private rulings are unknown, not absent. A `private:` hit is a real ruling: route it into the spec as `private ruling YYYY-MM-DD` with a name-free one-line summary — **never quote private text into the spec**, which is public.

Report job 2 separately — **`RULINGS: <n> found — <one line each>`** or **`RULINGS: none — searched "<terms>"`** — and route anything found into `## Invariants` or `## Risks`, cited by date. Observed 2026-08-26: the run that filed P1158 searched subject terms, returned `NONE`, and harvested no rulings. One grep reporting one verdict is how that happens.

**Rulings also live in open specs, not only in the log.** For every spec named by a `RELATED: pN` verdict above, and every spec your draft lists under Related, read its decision sections (`## Decisions`, `## Decisions already made`, a `Dn` table, `## Invariants`) and the founder-dated lines in its Solution. A ruling made while that work is still open is in neither `features/done/INDEX.md` nor, often, `decisions.md`. Route each one that constrains this work into `## Invariants` or `## Risks`, cited as `pN Dn` or `pN YYYY-MM-DD` (log rulings above are cited by date), and count it in the `RULINGS:` line. Observed 2026-10-28: P1559 listed P1496 under Related, whose Solution already ruled "no separate ledger page; a chat's ⋮ → Clarity Ledger lists that chat's items, each opening Details" (P1503 D19). The spec did not carry it, and its prototype built the separate page the founder then found "disconnected".

**A hit in `decisions.md` outranks an empty `features/` result.** Entries routinely name a filed P-number that may sit unimplemented for weeks — its absence from your `features/` grep usually means your terms were wrong, not that it does not exist.

If existing code already handles the concept, flag it: "This may be an inline extension of existing code at [path]. Proceed with spec or handle inline?" Let the user decide.

**Why blocking:** P1154 was diagnosed, written and committed while P1042 had been open at `severity: high` since 2026-08-10 specifying the same fix in more detail. The dedupe grep ran during `/kdd`, after the commit. See [decisions.md](docs/decisions.md) 2026-08-24 "File-first, grep-second".

---

## Frontmatter

```yaml
---
status: week
type: story | task | comment    # story=user-facing, task=technical, comment=research/notes
rank: {calculated}
workstream: {infer or omit}
created_date: '{YYYY-MM-DD}'
tags: [{2-4 relevant tags}]
disclosure: public              # public | embargo — embargo = must never be published: security defect (live or fixed), privacy-sensitive content (see .claude/rules/features.md)
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: {model writing this draft: opus|sonnet|gemini|human}  # write-once, never updated
exec_model: opus | sonnet | haiku | gemini      # recommended model to IMPLEMENT this — see below
exec_effort: low | medium | high | xhigh
driver: heuristic | anomaly    # OPTIONAL — omit if genuinely unclear
---
```

**Type mapping:** Feature → `story` · Infrastructure, refactor, migration → `task` · Research, investigation → `comment`. **Do NOT add at creation:** `completed_at`, `date_resolved`, `flow`.

### `exec_model` / `exec_effort` — the execution recommendation

**Who should DO the work**, distinct from `drafted_by` (who wrote the spec). Answers the "which model and effort?" question inside the artifact, at the moment the work-type classification that determines it has just been computed. Put the reason in the handoff line, not the frontmatter: `Execution: sonnet, medium — mechanical multi-file edit, spec is prescriptive.`

**`~/.claude/commands/recommend-model-effort.md` owns the routing logic — do not restate its lanes here or in the spec.** Read it, apply it, stamp the result. Contract and enforcement status: `features.md:134-138` — a snapshot, never gated, re-run rather than trusted on an old spec. **The trap:** a detailed spec does not mean mechanical work. Route on whether the work is *mechanical* (wiring, renames, convergent edits) or *judgment-bearing* (ambiguity, novel trade-offs, being wrong costs a day) — never on how thick the spec is.

**`driver:`** — `heuristic` (planned work following the programme's model sequence) or `anomaly` (reactive, after something broke or was refuted). Read by `/slava:maintain:programme-health` as a ratio. **Never enforced** — omit rather than guess; a fabricated ratio is worse than a thin one. Full contract: `features.md:102-112`.

---

## Quality Gates (Self-Review)

Before creating the file, verify. **Every gate checks something the sections above do not already say** — a checklist that restates its own headings measures nothing.

- [ ] **`[FOUNDER DECISION: ...]` on every founder call** — CTA text, pricing, tone, naming, value propositions. A spec that invents product copy otherwise passes clean. *Zero* founder decisions is a claim: confirm it's true rather than an omission.
- [ ] **No claim about existing code, schema or shipped specs that you did not run a command against.** Absence claims are the highest-risk and cheapest to check — grep them. Unverifiable → write UNVERIFIED, never fact.
- [ ] **Nothing invented to fill a section.** If a risk, non-goal or criterion exists because the template asked, delete it — a throwaway constraint on every spec trains the next agent to skim the real ones.
- [ ] **Done-When items observable without reading the code**; for feature specs, Acceptance Criteria observable by a *person using the product*.
- [ ] **A Solution that touches a metered service carries `## Cost Budget` with arithmetic in every number** (`docs/technical/metered-services.md` defines the signal and the table).
- [ ] **Risks carry `MITIGATE | ACCEPT | DEFER`.**
- [ ] **Both `decisions.md` verdicts in the output** — `DUPLICATE|RELATED|NONE` *and* `RULINGS:`, each naming its terms, plus the helper's `PRIVATE LOG:` line verbatim.
- [ ] **Frontmatter carries every field `.claude/rules/features.md` requires** — check against that file, not from memory.
- [ ] **P-number from the script**, path is `features/p{N}_{slug}.md`.
- [ ] **No account figures or token shapes in the public text** — usage/spend/cap/quota numbers, billing or account ids, token prefixes or lengths. They live in `.private/`; the spec says "kept private".

**If any gate fails:** fix before writing the file.

**No gate fires on a missing optional section.** Invariants, Decision Criteria, Alternatives Considered and the rest are absent-by-default; never add a check that turns an optional field into ceremony on a two-line spec. The `/problemify` offer is likewise not a gate.

---

## Example: a spec with real ambiguity

Deliberately hard: contested scope, a live invariant, a decision the agent must refuse to make. Frontmatter carries **every** required field — models copy examples over prose.

```markdown
---
status: week
type: task
rank: 71.0
workstream: infrastructure
created_date: '2026-08-26'
tags: [auth, sessions, security]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
---

# P812: Session expiry is enforced client-side only

## Problem

**Situation:** `useSession` clears local state after 24h of inactivity and redirects to /login.
**Complication:** The Supabase JWT itself is valid for 7 days. A user who never opens the app —
or anyone holding a copied token — retains API access for six days after the UI says logged out.
Surfaced when a founder's own token from the previous week still returned rows via curl.
**Question:** Do we shorten the token lifetime, add server-side revocation, or both?

> Founder framing, verbatim: "I don't want to discover that logging out doesn't actually log you out."

## Appetite

Blast radius: high — every authenticated request. Reversibility: medium. Decision density: one
real founder call (re-auth frequency users will tolerate).

## Invariants

- Any path that treats a request as authenticated MUST consult server-side state, not only the
  token's own claims. Client-side expiry is a UX affordance; it is not a security boundary.
- Revocation must fail **closed** — an unreachable revocation store denies, never allows.

## Solution

Shorten the access-token lifetime and add refresh-token revocation on logout.

[FOUNDER DECISION: how often may a normally-active user be forced to re-authenticate? This sets
the token lifetime and is a product-feel call, not a technical one. Options discussed: 1h with
silent refresh, 24h, 7d unchanged.]

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Shorter lifetime increases refresh traffic | ACCEPT | Refresh is cheap; measure before tuning |
| Revocation store becomes an availability dependency | MITIGATE | Fail closed, with a health check |
| Existing sessions invalidated on deploy | DEFER | Needs the founder decision above first |

**Non-Goals**
- Do NOT add device management or a session list — separate product surface.
- Do NOT change RLS policies; this is token lifetime and revocation only.

## Done-When

- [ ] A token from a logged-out session is rejected by the REST API, verified by curl
- [ ] Revocation store unreachable → requests are denied, verified by simulating the outage
- [ ] Founder decision on re-auth frequency recorded in the spec

## Open Questions

1. Does anything outside the app hold long-lived tokens (scripts, cron, the kanban)? Not assessed.
```

---

## Spec Review (P1634)

Runs at the end of this skill with no typed request. `/dev` and `/fix` run this same section on entry when the stamp is missing or stale. The roster lives only here.

**Do not stop to ask before running it.** Asking is the failure this section exists to end. The founder's global fan-out limit (3+ agents need an ok) does not apply: Gemini, the OpenRouter reviewer and Codex are wrapper runs, and the roster spawns at most one agent. A spec being small, fictional or throwaway is not a reason to skip; only the table below is. An embargoed spec still gets its reviewers, minus the OpenRouter reviewer.

**Roster (owned by `scripts/review_receipt.py plan --kind spec` — run `plan` first, never hand-compute):**

| Spec tier (from `plan`) | Round 1 reviewers | Freshness re-review (`--round freshness`) |
|---|---|---|
| `skip` (`--appetite-blast low`, no Tier 3 trigger) | None — report `Spec review skipped (low blast radius)` | n/a |
| Tier 1 (`--appetite-blast normal`, no Tier 3 trigger) | Gemini + OpenRouter reviewer *(if it is `skipped-embargo`/`skipped-unknown` → add Codex)* | Gemini + eligible HIGH finders. With no HIGH finders, the spec planner adds the OpenRouter reviewer when allowed. |
| Tier 3 (`--appetite-blast high`, `--reverses-ruling`, `--privacy-seals`, or Tier 3 target path) | Gemini + OpenRouter reviewer + Codex + Opus *(Codex skipped if `codex` builder unless the OpenRouter reviewer is `skipped-embargo`/`skipped-unknown`)* | Same freshness rule as Tier 1. Opus never auto-re-runs. |

An explicit founder instruction in the session overrides this table.

0. **Plan & Snapshot (P1734, P1753):** run `python3 scripts/review_receipt.py plan --kind spec [--round first|freshness] [--after <prev>] [--appetite-blast low|normal|high] [--reverses-ruling] [--privacy-seals] [--high-finders <csv>] [--builder <id>] --json -- <spec>`. If `tier == "skip"`, report `Spec review skipped (low blast radius)` and take no snapshot. Otherwise run `python3 scripts/review_receipt.py snapshot -- <spec>` before any reviewer starts and require exit `0` with a non-empty path. The step 6 re-review takes a new snapshot. A spec is a document: its review is never held and never counts rounds (P1766).
1. **Prompt:** write one prompt file holding the spec, the code it makes claims about, and a hostile-reviewer brief (false claims, untestable Done-When, contradictions). `<spec>` here and below is the resolved file path, never a bare `pN`.
2. **OpenRouter reviewer gate (key `glm`; in anything a person reads, name the model that served the run, never "GLM"):** `plan` already runs `spec_review_stamp.py`'s `glm-allowed` check and emits `glm_state` and `non_run_outcomes`. The `/finish` Step 4b skip conditions also apply to every extra file added to the prompt: if one is under `.private/`, outside this repo, or from an embargoed spec, leave it out of the OpenRouter reviewer's copy.
3. **Run** each reviewer in `plan`'s `run` list as its own background Bash call, output to a scratchpad file:
   - Gemini: `~/.agents/bin/delegate-gemini --model "$(sed -n 's/^REVIEW_GEMINI_MODEL=//p' ~/.agents/model-defaults.env)" --file <prompt>` (if Gemini fails, run `codex-review` once as the P1630 evidence-floor fallback)
   - OpenRouter reviewer: `~/.agents/bin/ask-model openrouter --timeout 600 --prompt-file <prompt>`
   - Codex: `~/.agents/bin/codex-review --prompt-file <prompt>`
   - Opus: in Claude Code, an `Agent` with `model: "opus"` writing its report to a file; in non-Claude harnesses, `claude -p --model opus` if available and authenticated, else record `opus=missing (unavailable)` or `opus=failed (...)` without blocking.
4. **Never wait for a quota reset,** unless the founder says so for specific work. A reviewer that ran and errored is recorded `failed (<reason>)`, one that never ran `missing (<reason>)`, and the work continues. Never read a reviewer's quota to choose the roster. A Codex that `plan` lists as `skipped (codex daily budget)` or `skipped (codex weekly budget)` was held back by our own run budget (P1808, `codex_budget` in the plan says why), not by a quota reading: pass it to `tally` as `plan` gives it, like any other `skipped (...)` (`--reviewer codex='skipped (codex daily budget)'`). The Gemini-failed `codex-review` fallback is not budgeted.
5. **Verify before folding (epistemic gate 9):** check every load-bearing claim by command, then fold in what holds. Count what was dropped.
5a. **Tally, before folding anything in:** `python3 scripts/review_receipt.py tally --snapshot <path from 0.> --kind spec --builder <builder from plan> --tier <tier from plan> --prompt-file <prompt> --reviewer gemini=... --reviewer glm=... --reviewer codex=... --reviewer opus=... --evidence <each successful output> --failed-run <each failed one> --defects <defects.json>` (or `--no-defects`). The outcomes, the defects file and `--abandoned` work exactly as in `/finish` Step 4b; `file` in a defect is the spec or the file the claim is about. A re-review after founder answers is a new snapshot, planned with `--round freshness --after <last reviewed snapshot>` and tallied with `--after <last reviewed snapshot>`.
6. **Founder questions:** if the review raises any, ask and write no stamp. Fold in the answers, run one freshness re-review (`plan --kind spec --round freshness --after <prev>`, adding `--high-finders <csv>` for external reviewers that found fixed HIGH issues), then continue. Fold what that re-review verifies. A further founder question stops the work until answered, with no third round.
7. **Stamp, last:** `python3 scripts/spec_review_stamp.py write <spec> --snapshot <the round's snapshot> --evidence <gemini output> --evidence <OpenRouter output>`, one `--evidence` per `ask-model` output file of the round that `--snapshot` names (an earlier round's output belongs to that round's snapshot). `--snapshot` is required in an agent session (P1734): the stamp refuses unless that snapshot holds the spec and its reviewed tally recorded every valid evidence file. The stamp still hashes the body as it is now, after the folds. An Opus report is not evidence, so name it only in the report line. `write` records the body hash and the vendors, and refuses without a valid Gemini or Codex run. On that refusal, write no stamp, tell the founder at once and do not build. Only the founder can decide to go ahead.
8. **Report** the line the tally printed, in the `/finish` Step 4b form: `Reviewers: Gemini ok (3 findings, 2 verified, 0 unverified) · <served model> ok (5 findings, 2 verified, 0 unverified) · Codex not triggered · Opus not triggered · 2 of 2 received`.

The stamp covers the body, with checkbox state ignored, so pipeline fields and ticked boxes do not trigger a re-review. Any other body change does, once. A low-blast-radius skip writes no stamp, so `/dev` and `/fix` re-read the table on entry and skip again, which also catches a spec that has since grown. `check` exiting 2 means an unreadable spec: tell the founder rather than treating it as `missing`.

---

## After File Creation

```
Created: features/p{N}_{slug}.md
Type: {work type}
Execution: {exec_model}, {exec_effort} — {one clause of why}
Spec review: {the Reviewers: line, or why it was skipped}
Next step: /dev
```

The execution line belongs in the report, not only in the frontmatter — it is the answer to the question that otherwise gets asked by hand on the next turn. Then: "Hit the Refresh button in the kanban to see the new card (http://localhost:9050 → Refresh)."

---

## Related Skills

- `/slava:think:problemify` — reframe a Problem that named a fix. **Offered, never called** (above).
- Multi-model spec review — the Spec Review section above (decisions.md 2026-10-16 [process]); replaces the archived `/challenge-prd` and `/spec-review` (P1514)
- `/create-bug` — symptom-first bug spec · `/change-request` — predecessor-linked redesign spec
- `/dev` — implementation, ending in the `/finish` review (P1505); there is no separate design, test-generation or decomposition pipeline (`/ux`, `/ui`, `/generate-tests`, `/decompose` archived 2026-10-20, P1514)
