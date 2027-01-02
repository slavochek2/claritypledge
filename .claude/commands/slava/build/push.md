---
name: push
description: "Commit this session's work, write the privacy stamp, and drive the staging hop to origin/main. Completes the push autonomously when ~/.push-enabled is set; otherwise stops and asks the user to run push-on."
when_to_use: "When you're on main with uncommitted changes and/or commits ahead of origin and you just want them pushed. Triggered by /push, 'push', 'commit and push', 'push it'. NOT for feature branches (use /ship). Ends by deploying any prod edge function that is stale at the pushed tip (step 7, P1732) and saying whether production really updated (P1859). Also builds an owed Android app version, puts it in internal testing and asks once before it goes to everyone (step 7.5, P1925)."
version: 7.7.1
---

# /push

Push local `main` work to `origin/main` without making you steer every gate.

```
/push
/push "commit message for outstanding changes"
```

**Why this skill exists:** pushing to main in this repo has three gates that previously each became a stop-and-ask (commit-or-not, run-privacy, branch-protection staging-hop). This skill absorbs all three: it commits your work, writes the privacy stamp, and drives `scripts/git-ops.sh push-docs` through the staging branch and the required-status-check CI poll (plural since P1290 — the list is read from main's ruleset at run time, never hardcoded). Whether it can also land the final push depends on one human flag — read the next section before doing anything else.

## One human flag decides whether you can finish

**Whether the agent can complete the push depends entirely on `~/.push-enabled`.** It is a single flag controlling two checks — not two independent walls:

| Check | Where | Behavior |
|---|---|---|
| PreToolUse hook | `~/.claude/hooks/block-prod-deploy.sh` → `flag_allows()` | Text-matches the push command — `git push`, and since 2026-09-11 also `git-ops.sh push-docs` / `ship-to-prod` — and blocks unless the flag is present **and unexpired**. **It refuses any push from a subagent, even with the flag set** (`agent_id` in the hook input): the flag authorizes the main session only (decisions.md 2026-09-11 [process]). So a missing or lapsed flag now stops step 5 at the hook; step 4's own check is still what saves you a wasted staging push. The real boundary is the server-side check (P919), not this local hook. |
| Layer 3 — prod TTY confirm | `scripts/pre-push-checks.sh` (`.git/hooks/pre-push` is a **symlink** to it) | Prompts `Ship to production? (y/N)` and reads `/dev/tty`. Only guards `remote_ref == refs/heads/main`. |

**The waiver is explicit and it is real:** in `scripts/pre-push-checks.sh` it runs *before* Layer 3 and short-circuits it — but only for a flag that is present **and unexpired** (the `_exp_s` check at the `PUSH_FLAG` block). Grep for `PUSH_FLAG` rather than trusting a line number here; this region has moved twice.

So with the flag set, **you can and should complete the push yourself** — from the main session. A subagent cannot, flag or not; never delegate any part of `/push` that pushes, and run its privacy review inline or as a `general-purpose` agent, never a `fork`. With the flag unset, you cannot — no env var substitutes.

**What the flag does NOT waive — stated precisely:**
- **Layer 1 (PII content scan, `:44-68`)** — runs on every ref, unconditionally. This is the one that is always enforced.
- **Layer 2 (privacy-stamp gate, `:74-168`)** — runs above the waiver, but `:76` `continue`s on any ref that isn't `refs/heads/main`. So `push-docs`' own `staging/doc-*` push skips it; the stamp is enforced on the main push.

The flag waives only the human "are you sure" — never Layer 1.

**Never create the flag yourself** — global CLAUDE.md: *"authorization the agent can forge is not authorization."* Ask the user to run `push-on`. One word for them, versus handing them a push procedure.

**The expiry is ENFORCED — an expired flag grants nothing.** `push-on` writes a UTC-Z timestamp *into* `~/.push-enabled`, and **both** consumers check it (`block-prod-deploy.sh` `push_flag_valid()`; `pre-push-checks.sh` at the waiver). Both **fail closed** on anything ambiguous — missing, empty, legacy contentless, unparseable, past expiry, or claiming more than 2h of remaining life.

The presence of the file therefore proves nothing. Use `push-status`, or check it properly:

```bash
push-status     # ⚠️ PUSH ENABLED — 24 min left  |  🔒 EXPIRED  |  🔒 Push disabled
```

Do **not** treat `[[ -f ~/.push-enabled ]]` or a bare `cat` as ACTIVE — a stale flag looks identical to a live one and will fail at the confirm *after* you have already pushed a staging branch and burned a CI run.

*(History: the pre-2026-08-05 `push-enable` alias backgrounded its cleanup without disowning it, so the expiry died with the terminal — observed live, a "30-minute" flag still granting pushes 3h23m later. Fixed twice over: `push-on` uses zsh `&!` so the cleanup survives its parent shell, **and** the consumers no longer trust the file's mere existence. A revocation that depends on a background job surviving is one that silently fails open.)*

`PUSH_DOCS_ASSUME_YES=1` is unrelated to all of the above. A `VAR=1 cmd` prefix **is** inherited by every child process including `git push` and the hooks — but no hook reads this variable. It gates exactly one branch — the `PUSH_DOCS_ASSUME_YES` test in `cmd_push_docs`'s promote step.

> **History — read this before you assert anything about the gates.** v1.0.0 promised "no confirmation prompt" (ignored the TTY gate). v2.0.0 claimed the flag "does not enable an agent push" (inverted the waiver). v3.0.0 claimed `PUSH_DOCS_ASSUME_YES` "is never exported into the git push" (false — it is inherited; the conclusion was right, the mechanism invented) and that Layer 2 is "always enforced" (it skips non-main refs). v3.1.0 then shipped a recovery check (`--is-ancestor <sha> origin/main`) that **can never return true in the abort case it was written for**, so orphaned staging branches would have read "unsafe to delete" forever. **Four versions, four sets of false claims — including two consecutive attempts to fix the problem — every one produced by inferring from an observed symptom instead of reading the source.** Cite `file:line` you have actually opened, or don't make the claim. The only thing that has ever caught these is a hostile reviewer told to assume a false claim exists. **v5.1.0 continues the pattern and is recorded here by the session that wrote it:** while fixing `cmd_push_docs` on 2026-09-04 the author asserted that co-tenant commits could reach production unscanned (false — the server-side `main-privacy-gate` ruleset refuses them; the cost was always a wasted run, never a leak), aimed the first fix at the promote when the defect was at the staging push, and declared an `errexit` bug in his own new code that mutation testing then refused to reproduce. Three retractions in one session; two hostile reviews caught the first two, a mutant caught the third. **A gate that disagrees with you is worth more than your confidence.**

**TEST functions (P1612):** a landing that changed edge-function inputs deploys them to the shared TEST server in the background; after pushing, run `scripts/selfhosted/deploy-drift.sh` and relay anything but `in sync`.

**Do NOT re-derive the git sequence in prose.** Delegate to `push-docs`. If you find yourself manually `git push`-ing to a staging branch, stop — you're reimplementing the brittle path this skill replaces.

---

## Decisions this skill makes for you (do NOT ask)

- Commit tracked changes **you modified this session** → **yes**, no need to ask. Dirty files you did *not* touch → **classified automatically** (below) and left uncommitted with a reported reason. Never ask the user about them.
- Run `/maintain:privacy` → **yes, automatically — when the push range touches a watched path** (its stamp is required by `push-docs`; src-only pushes skip it). Never ask "ok to run privacy?".
- Use the staging-branch hop → **yes** (it's the canonical and only path to main; `push-docs` owns it).
- Apply to **prod** the migrations the pushed SHA carries → **yes, automatically** (P1211, founder decision D1 = A, 2026-09-21). Typing `/push` authorizes exactly the set `check-schema-ready.sh` names for the SHA being pushed — step 2.5 before the push, step 6 after it — and nothing else. The macOS keychain dialog is the physical confirmation. Never ask "apply migrations?"; never apply a file C1 did not name.
- Deploy to **prod** every edge function that is stale at the live `origin/main` tip → **yes, automatically** (P1732, a separate authorization parallel to P1211 D1). Typing `/push` authorizes exactly the batch step 7 announces (`prod functions: deploying <names> at <sha9>`), including functions other sessions merged and never deployed. The keychain dialog is the physical confirmation. Never ask "deploy functions?"; never deploy a name the step did not announce.
- Check code shape before anything reaches prod, and fix it if it slipped through → **yes, automatically** (P1579, step 2.2). Never ask which model, whether to fix, or how. The fix lane is the exception; build time and `/ship` are where code shape is normally fixed.

### Bystander dirty files — resolved automatically, never asked (P1287, 2026-09-09)

**Run the classifier and act on it. Do not ask the user about a dirty file.**

```bash
./scripts/classify-dirty-files.sh --session-id "$CLAUDE_CODE_SESSION_ID"
```

One TAB-separated record per dirty path: `<verdict>` `<path>` `<action>` `<evidence>`. Every
check is read-only. Act on the verdict:

| Verdict | Meaning | What you do |
|---|---|---|
| `MINE` | this session's transcript records the write | stage it, commit it |
| `NOOP` | index entry whose content already equals HEAD | `git reset HEAD -- <path>` |
| `GENERATED` | tool-regenerated stamp (`supabase/.temp/*`, `.privacy-reviewed`, `deploy-manifest.json`), or an `.agents/skills/*/SKILL.md` mirror whose source skill is not yours | leave uncommitted |
| `SESSION` | another **live** session wrote it | leave uncommitted, report the owner |
| `WORKTREE` | same relative path dirty in a live worktree | leave uncommitted, report the slot |
| `ORPHAN` | written by a session now idle | leave uncommitted, report the age |
| `UNKNOWN` | no write found in 14d of transcripts | leave uncommitted, report the age |

An `.agents/skills/*/SKILL.md` mirror of a skill **you** edited classifies as `MINE` — the
"Agent skills sync" pre-commit check blocks a commit that moves one without the other, so the
pair ships together. Run `./scripts/sync-agent-skills.sh` after any skill edit.

**The classifier is a VETO, not the whole answer.** It proves what other sessions wrote; for
your own work you also have your own context, which is legitimate evidence for your work and
unavailable for anyone else's. So the set you stage is:

> everything the classifier calls `MINE`, **plus** files you know you edited this session,
> **minus** anything the classifier attributes to a **live** owner (`SESSION`, `WORKTREE`).

The subtraction is not negotiable — a live peer's strong claim beats your recollection.
`ORPHAN` and `UNKNOWN` do not subtract: they mean nobody live is claiming the file, so your
own knowledge is the best evidence available. (`ORPHAN` also decays: a file modified well after
its last recorded write reports as `UNKNOWN`, since the old writer no longer explains the
current content.)

**Shared append-only logs are the one file-level exception.** `docs/decisions.md` and the other
append-only logs are written by many sessions by design, so a `SESSION` verdict on one means
"a peer also appends here", not "this content is theirs". Read the diff before deciding:
`git diff HEAD -- docs/decisions.md` — if every hunk is yours, commit it; the peer's entries
are already in HEAD. Ownership there is per-hunk, and only the diff can show it.

If you include a skill file this way, run `./scripts/sync-agent-skills.sh` and stage its
`.agents/skills/` mirror in the same commit — the sync check blocks the commit otherwise. The addition
matters because some real writes cannot be attributed by any parser: a `python3` heredoc that
opens a path held in a *variable* binds its target at runtime, so it reads as `UNKNOWN`. If an
`UNKNOWN` file is not yours, leave it.

**Evidence has two strengths, and only the strong kind licenses a commit.** Strong = the path is the
*target* of a write: an editing tool's own `file_path`, a redirect/`tee`/`sed -i` pointing at
it, a `cp`/`mv` **destination**, or a script write naming it literally. Weak = the path merely
appears in a command that mutates something else (`grep … file 2>/dev/null`, `cp file /tmp/x`).
**Weak evidence never names an owner and never commits** — it appears only as a hint inside
`UNKNOWN`.

Attribution is a JSON parse (`scripts/lib/attribute-writes.py`), not a regex. A 2026-09-09
hostile review reproduced two cross-session misattributions in the regex version — a `Read` of
a peer's file sitting in the same record as our own `Edit` classified that peer's file as ours.
All four attack cases are pinned in the canary.

**Only `MINE` is committable — that is the whole safety argument, and it is asserted by
`scripts/test-classify-dirty-files.sh`.** Leaving a file uncommitted loses nothing; committing
a co-tenant's in-flight edit under your message loses attribution and has done so twice
(`git.md`, 2026-08-28 and 2026-09-03). So when the evidence is ambiguous the answer is not a
question to the user — it is `leave uncommitted`, which is what an ambiguous case should have
resolved to all along.

**Why transcripts and not a message to the peer session.** The founder's manual procedure was
"ask the neighbouring sessions, then reason yourself." Asking requires a peer to be awake,
idle, and willing to answer — of 55 peers listed on 2026-09-09, most were offline and several
busy — and a session that does not answer is indistinguishable from one that has no claim.
The transcript **is** the neighbour's answer, already written down, available synchronously,
and it cannot be wrong about what that session actually did. Attribution matches only *write*
shapes (`Edit`/`Write`/`MultiEdit`/`NotebookEdit` with a `file_path`, or a `Bash` command that
redirects/`sed -i`/`tee`/`cp`/`mv`s onto the path). A session that merely **saw** the path — in
a `git status` dump, a grep hit, an error message — is not its owner; that read-vs-write
control is the canary's load-bearing case, and a mutant that drops it is killed by the test.

**Stage right after classifying.** The verdict is a snapshot; a peer can overwrite a `MINE`
path between the classification and the commit. `git-ops.sh commit-to-main` re-checks the
recorded file set and exits non-zero on a mismatch (P1279), so the window is caught rather than
silent — but don't widen it by doing other work in between.

**A deliberate edit to a `GENERATED` path is left behind on purpose.** If you actually meant to
change `supabase/.temp/*`, `.privacy-reviewed` or `deploy-manifest.json`, commit it yourself;
`/push` will not, and will say so.

**Report, don't log retroactively.** One line per non-`MINE` file in your output, carrying the
evidence string. For `SESSION`/`WORKTREE`/`ORPHAN`/`UNKNOWN`, say that the file stays exposed
on the shared main checkout until its owner commits it (`git.md`) — leaving it is the correct
action, not a resolved state.

**Escalate to the user only** when a file is `SESSION`/`WORKTREE` **and** it blocks your push
(it cannot: leaving it uncommitted never blocks a push), or when the classifier itself errors.
A verdict of `UNKNOWN` is not an escalation.

## Genuine STOPs (surface these, do not auto-resolve)

Every STOP, here or in a step below, ends with step 8's report, whose first line is then `Not pushed`.

- **Not on `main`** → this skill only pushes main. For `feature/*` or `fix/*`, route to `/ship`.
- **Behind `origin/main`** (divergence) → could be co-tenant work. Report ahead/behind counts and let the user resolve. Do not blindly proceed or auto-rebase shared main.
- **Privacy review finds a HARD flag** → real PII can't reach a public repo. Surface it; let the user fix or move to `.private/`. The consent rule for committed-but-unpushed content is under step 3.
- **Any required check red on staging** (`audit-privacy`, `disclosure`, or whatever the ruleset requires today) → surfaced by `push-docs` naming the context; relay it. Never `--force` or bypass.
- **Schema gate (P1211)** — any of: `check-schema-ready.sh` exit 2 (cannot determine), an `invalid-marker` line (a `requires-frontend` sha that no longer resolves — P1106; a human repoints it), a non-zero `migrate.sh`, a C1 re-run that is still not 0, or a failed manifest-stamp commit. Relay the lines verbatim. There is no override and no `--force`.
- **`Authentication failed for 'https://github.com'`** → first run `gh auth status`. The token must be the fine-grained `cp-agent-push-2026-09` PAT (`github_pat_…`; Contents RW + Workflows RW + Metadata R per P1335). If it is, run `gh auth setup-git` (wires it into git's credential helper after a rotation), then re-run `push-docs`; no confirmation needed. If the PAT is expired, or the token is an OAuth `gho_…`, **STOP**: ask the founder to renew or restore `cp-agent-push-2026-09` (P1335 scope). **Never run `gh auth login` with the browser flow.** It installs an OAuth token that has Administration rights, so the agent could then edit the ruleset that gates it. See decisions.md 2026-06-27 [technical] "Agent push credential scoped to Contents-only" (P970; scope superseded by P1335). This happened on 2026-09-21 and is being undone in P1335.

---

## Steps

### 1. Preflight (all read-only — no prompts)

```bash
git -C "$(git rev-parse --show-toplevel)" rev-parse --abbrev-ref HEAD   # must be main
git fetch origin main
git rev-list --left-right --count origin/main...HEAD                    # behind<TAB>ahead
git status --short
```

- **Branch ≠ main** → STOP: "On `<branch>`, not main. /push is main-only; use `/ship` for feature branches."
- **Behind > 0** → STOP: report the ahead/behind counts and let the **user** resolve. Do NOT run `git pull --rebase` yourself — rebasing the shared `main` checkout can collide with a co-tenant `/ship` mid-cherry-pick (git.md). State the counts; the rebase is the user's call.
- **Clean working tree** → run step 2.05 now, and take the counts for the next two lines after it: it may add one commit.
- **Clean working tree AND ahead = 0** → nothing to push. Run step 5.5's "nothing to push" check, then **step 7** with `--after-push none --sha <full git rev-parse origin/main, after the fetch above>` (it is how a failed function deploy gets retried without new commits), then **step 7.5**, then the step 8 report, and stop.
- **Clean working tree, ahead > 0** → skip step 2 (already committed); go to step 2.2.

### 2. Commit outstanding work (only if the tree is dirty)

Respect the git firewall (`.claude/rules/git.md`): **explicit paths only, never `git add .` / `-A`.**

1. `./scripts/pre-commit-checks.sh` — must pass (relay any real WARNING; bundle-size noise unrelated to your files is fine to note and proceed).
2. **Clear the index BEFORE your first `git add`** (`.claude/rules/git.md` — doing it after mixes bystanders in invisibly):
   ```bash
   git diff --cached --name-only          # inspect for prior-session leftovers
   git reset HEAD -- <bystander>          # unstage anything not yours
   ```
3. Stage **only paths you modified in this session**, by explicit path. Never `git add .` / `-A`. This repo runs concurrent worktree sessions and `git.md` calls staging-everything *"the #1 cause of wrong-files-in-wrong-commit"* — `/push` does not get an exemption from that. The `MINE` set from the classifier above **is** that list; everything else is left alone and reported. Do not ask the user to adjudicate it.
4. `/push` runs on the shared main checkout, so commit through `./scripts/git-ops.sh commit-to-main --message "..." --files <explicit paths>` (`.claude/rules/git.md` — corrected 2026-08-20: a hand-run `git add` + `git commit -- <files>` is NOT safe there even bystander-checked; `commit-to-main` holds a lock across the whole staging+commit sequence, which is the actual guarantee needed). Use the user's message (or a descriptive `chore:`/`docs:`/`fix:` summary of the staged files) plus the commit trailers your session was given (the `Co-Authored-By:` model line + `Claude-Session:` link from your session's git instructions). **Use the running session's model in the trailer — do not hardcode a model name** (a Sonnet `/push` must not stamp Opus authorship).

### 2.05. Android app version code (P1925) — every time, after step 2, also with a clean tree

App code that changed since the newest Google Play upload needs a new version code, and it must travel in
this push, because step 7.5 builds only from pushed commits. It reads commits, so it runs after step 2 has made them.

```bash
if [ -x scripts/android-release.sh ]; then ./scripts/android-release.sh --prepare; echo "rc=$?"; fi
```

Usually `nothing to raise`. When it raises the code it commits the code and the version's name (`1.4` for 4) to
local main by itself. If it prints `FORCED UPDATE`, a forced update the founder decided on earlier (step 7.5) takes
effect with this push, because Google has now published that version: say so in the report, naming the version.
A non-zero `rc` never stops the push: go on, and put its line in the report.

### 2.1. Support knows what is new (P1879), every time

`node scripts/support-guide-review.mjs`. The push hook runs it too and refuses the push, so do it here first.
Exit 1 lists every new product decision and member-visible change nobody has compared with
`docs/support-guide.md`, whichever session made it. For each one, read the decision or the diff and the guide's
matching part:

- **The guide is wrong or lacks something a member would ask about** → fix the guide, then
  `node scripts/support-guide.mjs`. Facts need no founder approval. Describe only what is live after this push.
- **Nothing a member would ask about changed** → no change to the guide.
- **It changes what we put first, or what ClarityPledge is for** → ask the founder once, yes or no, with the new
  text ready. Never change "What we put first" yourself; their words go in `order_approved`.

Answer each in `docs/support-guide-review.json` with the `at` the list prints (the script's header has the form).
`reviewed_through` may move only to a commit already on origin/main; then remove the answers it covers. Commit them
and the rebuilt guide modules with `git-ops.sh commit-to-main`. Never answer an item you did not read. There is no waiver, also not for an
outage: the list is answered first. Exit 2 means it could not tell: a STOP.

### 2.2. Code shape before anything reaches prod (P1579) — every time

The `quality-ratchet` required check refuses a push whose range makes a large file grow or a
function longer or more tangled (P1566). The local runner gives the same verdict CI does (measured
2026-10-27: 16 findings locally and 16 in CI over the same range), so judge it **here**, before
step 2.5 applies migrations to prod and before any `push-on` is spent. On 2026-10-27 the order was
the other way round: two migrations reached prod, a staging run burned, then the push was refused.

```bash
git fetch origin main
RATCHET_OUT="$(mktemp -t push-ratchet)"   # never a fixed /tmp name: concurrent /push runs share /tmp
node scripts/quality-ratchet.cjs --range origin/main..HEAD > "$RATCHET_OUT" 2>&1; echo "rc=$? out=$RATCHET_OUT"
```

- **rc 0** → continue to step 2.5. Say nothing.
- **rc 2** → STOP, relay the output. The runner could not judge; nothing here resolves that.
- **rc 1** → this should be **rare**: the per-commit hook judges code while it is built, and
  `/ship`'s gate 3.8 judges the branch before it reaches main, so the fix normally happens there.
  Push is the backstop that catches what slipped, and it **fixes** rather than stops, because a
  push that only stops leaves the work blocked until someone remembers (founder, 2026-10-27: *"if
  you make it check only, then things start to slip"*). Run the fix lane below. Tell the founder in ONE line what is happening, naming whose
  commits the findings come from (`git log --format=%s origin/main..HEAD -- <finding files>`, the
  P-numbers in those subjects): "N code-shape findings from p1545 in the push range; fixing them in
  pN, then continuing the push". Do not ask anything. The findings may be a co-tenant's shipped work;
  fixing them is still right, because the push cannot land while they stand, and the notice is what
  keeps that visible.

**Fix lane: one attempt, no questions.**

1. `./scripts/next-p-number.sh`, then claim a worktree: `./scripts/git-ops.sh claim pN ratchet-fix`
   (capture the nonce with the sentinel pattern in `git.md`). Write `features/pN_ratchet_fix.md`
   in it (`type: task`, `driver: anomaly`, `intent: cold-start`, `disclosure: public`,
   `pipeline_ran: [create-spec, fix]`, Problem = the findings, Done-When = the four checks in step 3).
   `/ship`'s gate 2.5 needs `fix` in `pipeline_ran` and every Done-When box ticked, so tick each box
   with its evidence in step 3, as it passes. Commit the spec now, before the fixer starts, so it
   never shows in step 3's `git status` as a file the fixer's list does not name.
2. Spawn **one** fixer: `Agent` with `subagent_type: general-purpose` and **`model: opus`**. Pin the
   model whatever this session runs on; the session model does not matter here. Give it the worktree root,
   the `$RATCHET_OUT` path, and these rules: extraction only (helpers, sub-components, sibling modules),
   no behaviour or UI change, keep every exported name and import path working, follow each folder's
   nested `CLAUDE.md`, never edit the ratchet, its limits or any test, no `git commit`. It writes its
   report to `<scratchpad>/pN-fixer-report.md` and returns only that path (`skills.md`: a background
   subagent's text is lost). The report must list **every path it created or modified**, one per
   line; step 3 stages exactly that list (`git add -- <paths>`), and a file in `git status` that the
   list does not name is a STOP, not something to stage.
3. Verify it yourself in the worktree. Never take the fixer's word for it (`epistemic.md` gate 9).
   Commit its files there (a worktree index is private), then:
   `node scripts/quality-ratchet.cjs --range origin/main..HEAD` exit 0 · `./scripts/typecheck-gate.sh`
   exit 0 (never a bare `npx tsc --noEmit`: the root tsconfig has `files: []`, so it checks nothing
   and always passes) · `npx vitest run` green · `npx eslint` on the changed files clean.
   Tick the spec's Done-When boxes with that evidence and commit the spec.
4. Review with `/slava:build:finish` (the standing review: Gemini always, more reviewers by stakes).
   Fix what it confirms and commit each fix on the branch.
5. **File how it slipped.** `/note` one entry naming the commits and why the build-time hook and
   gate 3.8 did not catch them. Every firing of this lane is a gap in an earlier check.
6. `/ship pN`. Its gate 3.8 re-judges the branch's own commits. Then **restart `/push` from step 1**:
   HEAD moved, and the privacy stamp and schema check must cover the new SHA. **The fix lane runs at
   most once per `/push`:** if step 2.2 returns rc 1 again after a fix shipped in this run, that is a
   STOP with the remaining findings, never a second worktree or a second fixer.

**STOP** (relay the remaining findings, keep the worktree) only when the one attempt leaves the
ratchet red, or a check in step 3 fails twice. Never raise a limit, add an exception or edit a test
to get through, and never re-spawn a second fixer to retry the same findings.

### 2.5. Schema before code (P1211) — every time, even with a clean tree

Cloudflare deploys `main` the moment it moves, and the schema deploys only when someone runs
`migrate.sh`. On 2026-09-18 a `/push` shipped a client ten minutes ahead of the two migrations
it needed, on event day, because nothing on this path knew migrations existed. This step is
that knowledge. `push-docs` (C2) and the `schema-ready` required check (C3) refuse the unsafe
push whatever this step does; this step is what makes the refusal resolve itself.

```bash
git fetch origin main
SHA=$(git rev-parse HEAD)
./scripts/check-schema-ready.sh --sha "$SHA" > /tmp/schema-ready.out; echo "rc=$?"
cat /tmp/schema-ready.out
```

`check-schema-ready.sh` is the only judge — never decide pending-ness yourself from `ls`, the
manifest, or the diff. Its stdout is one `<reason> <basename>` line per file.

- **rc 0** → continue to step 3. Say nothing.
- **rc 2** → STOP. Relay its reason (no token, API error, unversioned file, duplicate version,
  applied migration edited in place). Nothing here resolves a 2.
- **rc 1 with any `invalid-marker`** → STOP. That is P1106: the `requires-frontend` sha does not
  resolve, or points outside both `origin/main` and this push. A human repoints the marker.
- **rc 1 with only `pending` / `overdue-coupled`** → apply exactly those files:
  1. **`overdue-coupled` present?** Its frontend is already on `origin/main`, but that is not
     proof the bundle is being served (the promote that carried it may have died before step 6,
     or its deploy failed). Check first:
     ```bash
     ./scripts/check-prod-deploy.sh --sha "$(git rev-parse origin/main)"
     ```
     Exit 0 → go on. Anything else → STOP: applying a client-breaking migration while the old
     bundle is live is the other half of this failure class (Gemini F5 / Codex #9).
  2. **Announce the dialog in your reply before running it** (`credentials.md`): *"Applying N
     migration(s) to **prod** for `<sha>`: `<files>`. A macOS dialog saying python will ask for
     the prod management token (🔔 on this tab) — answer **Allow**, never Always Allow."*
  3. Apply them, from the committed blobs of `$SHA`:
     ```bash
     KEYRING_REASON="/push step 2.5: apply <files> for ${SHA:0:9}" \
       ./scripts/migrate.sh --env prod --only <basenames from C1> --expect-sha "$SHA" --yes
     ```
     `--yes` is D1 = A: `/push` is the acknowledgement, and the list you announced is the list
     migrate.sh shows. **Any non-zero exit is a STOP** — gate block, blob mismatch (someone
     edited the file after it was committed), SQL failure, smoke failure. Nothing is pushed.
  4. Re-run `./scripts/check-schema-ready.sh --sha "$SHA"`. It must exit 0; otherwise STOP.
  5. Commit the manifest stamp migrate.sh staged, **before** step 3, so the privacy stamp covers
     it and it rides this push:
     ```bash
     ./scripts/git-ops.sh commit-to-main --message "chore: stamp deploy manifest (/push step 2.5)" \
       --files supabase/deploy-manifest.json
     ```
     A non-zero exit is a STOP naming the cause. The migration is already applied, so the push
     itself would be safe; what is at risk is the stamp's accuracy, and that is never silent.

Client-safe migrations therefore reach prod before the push is authorized. If `push-on` never
comes, prod holds schema the live client does not use yet — which is what `client-safe` means,
and is the state `ship.md`'s merge-first flow already produces (spec Risks, Gemini F3).

### 3. Write the privacy stamp (only if a watched path changed)

`push-docs` only blocks on commits that touch **watched paths** — `WATCHED_PATHS` default near the top of `git-ops.sh`, overridden by `scripts/privacy-watched-paths.sh` when present, which is the source of truth: `docs/`, `features/`, `.claude/commands/`, `CLAUDE.md`, `README.md`, `content/articles/`, `content/sifter/`, `supabase/migrations/`. A push whose range touches **none** of these (e.g. `src/`-only) needs no stamp — skip this step.

Check the push range: `git diff --name-only origin/main..HEAD`.

- **No watched path touched** → skip; go to step 4.
- **Stamp already covers HEAD** (`.privacy-reviewed` == `git rev-parse HEAD`) → already done; go to step 4.
- **Otherwise** → run the **`/maintain:privacy`** skill. It reviews and, if clean, writes `.privacy-reviewed = HEAD`. This must run **after** the commit so the stamp covers it.
  - Clean → stamp written, continue.
  - **HARD flag found** → STOP. Surface the finding; do not stamp, do not push.
  - **After a HARD flag on commits that are already committed but unpushed** (P1526): present NUMBERED options and say which one is irreversible (any option that pushes the flagged content to the public repo cannot be undone). At least one numbered option must be non-pushing (fix first, or hold and do not push). Proceed ONLY on a reply that gives the option NUMBER of exactly one option. A reply that names the irreversible option without its number ("push it") gets a one-line confirm restating that it is irreversible. Any other reply (a question, "ok go", "yes", "or consult another model?", a mixed message) gets a re-ask that restates the numbered options and which one is irreversible; it is never read as permission. The mechanical scans (`audit-privacy.sh`, the pre-commit figure check) catch only shaped identifiers and warn on some figure shapes; never describe them as having caught key shapes or account figures, and never present a clean mechanical scan as the privacy verdict.
  - **Severity step, within the P1526 flow above (P1561).** It applies to each flagged item that is found **only in history** (the current text is already fixed); an item still in the current text skips it and is fixed first. Grade every item and print the evidence; the worst item in the range sets the grade. **Low** needs one citation produced in this run:
    - (a) the **same claim** is already on `origin/main`: run `git fetch origin main`, then `git grep -nFw -e '<figure>' origin/main` (no path limit, since files move), and paste a hit that says the same thing in the same context. A matching number about something else is not a citation.
    - (b) the figure is a vendor's published list price **and the flagged text states it as the vendor's price**, not as our plan, spend, usage or bill ("we pay", "my plan", "out of pocket" are never Low). Fetch the vendor's pricing page in this run and paste the matching line; a URL alone is not a citation.

    Text in the flagged commit calling something a "standard plan" is not a citation, and neither is "same class as a published figure". **Low exits the STOP:** say the grade and the citation in one line, write the stamp directly with the privacy skill's own command (`git rev-parse HEAD > "$(git rev-parse --git-common-dir)/.privacy-reviewed"`; re-running the review would flag the same history again), and continue to step 4. No numbered options and no rewrite, since publishing an already public figure discloses nothing new (founder decision, P1561 option C, 2026-10-24). **Anything not proven Low**, including any finding that is not a figure (an address, a key shape), is a real finding: numbered options as above, rewrite included, irreversible option named.
  - **Whenever a rewrite is offered, state its cost first, and repeat it on every re-ask (P1561):**
    - The commits that get new IDs: `git rev-list --count "<earliest flagged commit>^..HEAD"` (quoted, because zsh globbing reads a bare `^`).
    - Every ref that contains it: `git for-each-ref --contains <commit> --format='%(refname)' refs/heads refs/remotes`, plus `git worktree list`. If any `refs/remotes/origin/*` ref contains it (for example a leftover `staging/doc-*`), the content is **already public**. Drop the rewrite option and report it as a disclosed leak.
    - If a co-tenant branch contains the commit, the rewrite option is **unavailable**. List it as unavailable with that branch named, because rewriting would change another session's work. Holding (do not push) is always offered as a numbered option, so a non-pushing option remains when the rewrite is gone.
    - A rewrite is done in an isolated worktree, never on the shared main checkout. Afterwards, restart `/push` from step 2.5, since the new SHAs void the privacy stamp and any `requires-frontend` marker. Migrations already applied to prod for the old SHA are not undone.

### 4. Check the flag BEFORE running the staging hop — ONE ask, with a number

**Do not reach this step until steps 1-3 are DONE.** Committing and the privacy review need no
flag — nothing in them is a push. Asking for `push-on` before them spends the grant on local work
and guarantees a second ask. (2026-09-01: a `/push` that started with ~55 min of flag ran 34 min of
commit + privacy review over 168 commits, then died at the promote step with the flag lapsed.)

**Run the credential preflight BEFORE you ask for the flag (P1526).** `./scripts/git-ops.sh push-preflight`
dry-runs a push to prove the credential can write (it creates no ref and needs no flag). Exit non-zero:
**STOP**. Relay its output (the fix is the push credential row in `.private/docs/accounts.md`), do not ask for
`push-on`: a grant spent on a read-only credential is a grant wasted. `push-docs` repeats the check itself.

**Check `main.lock` BEFORE you ask for the flag.** `push-docs` acquires the lock (`acquire_main_lock` in
`cmd_push_docs`) before the staging push and holds it until exit — across the whole CI poll
(`while (( waited < MAX_WAIT ))`, `MAX_WAIT=600`), so a
co-tenant `/push` or `/ship` can own it for ten minutes while your own wait times out after 120s
(`GIT_OPS_MAIN_LOCK_TIMEOUT:-120`) and dies having pushed nothing. If you ask for `push-on` first,
that dead 2-minute wait is spent out of the user's grant — and it is spent again on every retry.

```bash
ls -l .claude/worktrees/main.lock 2>/dev/null || echo "main.lock: FREE"
```

`git-ops.sh reconcile` does **not** answer this — it classifies per-worktree-slot `.lock` files and
never looks at `main.lock`, so it prints nothing whether the lock is free or held by a live
co-tenant, and "no output" reads as free either way. (Verified 2026-09-01: empty output, exit 1,
with a live holder. A probe that returns the same verdict for both states is blind — global
CLAUDE.md, control-probe rule.) `acquire_main_lock` is the only thing that reports a holder, and it
takes the lock to do it.

- **Lock held by a LIVE session** → do **not** ask for the flag yet. Report the holder and that a
  co-tenant push is in flight, and wait for it to clear. Their run ends with a push to main, so
  re-check your own ahead/behind afterwards — their commits may already include yours.
- **Lock free** → continue to the budget check below.

**While waiting, poll on a SHORT timer — and re-probe before answering a human message.**
`ScheduleWakeup` takes an explicit delay; a lock wait wants its floor, not a five-minute default.
Cap it at 60s while `main.lock` is held, and re-run the probe before replying to any human message
that arrives in between — answering *"still waiting"* without having looked spends a whole turn to
learn nothing. The timer is the remedy; the re-probe only covers the gap inside it.

Carry the **LIVE** qualifier from the bullet above into every re-check — re-confirm the holder with
`ps -p <PID>`. A lock whose holder is dead never clears, so an unconditional wait loops forever;
report it as stale instead.

(2026-09-09: `main.lock` was observed held at 10:50:00 by a co-tenant `ship p1284 --resume`, and a
300s wakeup was scheduled. Three human messages arrived over the following 15 seconds and each got
a *"still waiting, nothing to act on"* with no probe behind it — the directly-evidenced fact here.
A fourth message forced a re-check, the lock was free, and `push-docs` then ran to completion in
76s. **When it was released is unrecorded** — held at 10:50:00, free at 10:52:32, no observation in
between — so the wait's avoidable cost is bounded at ≤152s, never measured; do not quote a figure
inside that window. The founder read the three dead turns as the push demanding repeated
confirmation and asked what was broken. Nothing was: `permissionMode` was `bypassPermissions`,
`PUSH_DOCS_ASSUME_YES` auto-confirmed the promote prompt, and the flag's waiver
(`pre-push-checks.sh:308-318`) printed `✅ Push allowed` and `exit 0`ed on every push *before*
Layer 3 — which only the main push would have reached anyway, since `:326` skips non-main refs.
Three identical log lines are three waiver exits, not three waived TTY confirms. **No gate in the
run asked for anything; the confirmations the user experienced were this skill's own dead
turns.**)

(2026-09-01, the session next door: window granted, burned by a 2-minute lock wait plus CI polling,
flag lapsed, second `push-on` needed. Same *symptom* as the case above, different *cause* — the
20-minute budget cannot help when the time goes to a lock that was never yours to take.)

**One grant must cover BOTH pushes.** `push-docs` pushes twice — the staging branch, then `main` —
separated by a CI poll budgeted at up to 600s (plus up to 120s of lock wait even when the pre-check
above was clean, since a co-tenant can take the lock between your check and your run). So the question is never "is the flag set" but
**"are there enough minutes left for staging push + CI + promote"**. Budget **45 minutes** — ask for `push-on 60`. MEASURED 2026-09-04: three `audit-privacy` runs on one SHA took 768s, 980s and 793s, so the poll budget is now 2400s (`GIT_OPS_CI_MAX_WAIT`), not the 600s that was throwing away green verdicts. A 20-minute grant cannot cover a scan that reliably takes 13-16.

```bash
_e=$(head -1 ~/.push-enabled 2>/dev/null)
_s=$(date -j -u -f "%Y-%m-%dT%H:%M:%SZ" "$_e" +%s 2>/dev/null || date -u -d "$_e" +%s 2>/dev/null)
if [[ -n "$_s" ]]; then echo "remaining_min=$(( (_s - $(date -u +%s)) / 60 ))"; else echo "remaining_min=none"; fi
```

- **`remaining_min` >= 20** → proceed to step 5 immediately. Do not do any other work first.
- **`none`, <= 0, or < 20** → **stop and ask ONCE, naming the number** — never a bare "run push-on",
  which grants the 30 min default and lands you back here mid-CI:

  > N commit(s) committed and privacy-stamped, ready to push. Run **`push-on 60`** and I'll take it
  > from there — staging hop, CI, and the promote to main, no further input. I can't set the flag
  > myself; it's your authorization, not mine.

  `push-on` caps at 120 min (`PUSH_MAX_TTL_MIN`, `~/.zshrc`), so 60 is accepted as-is.

**Never ask a second time in one `/push`.** If the grant lapses mid-run anyway, that is the
`--resume` case in step 5 — CI is already green on this SHA and is not re-run; you still need one
fresh grant, but say that plainly.

### 5. Run the staging hop

```bash
L=$(mktemp); echo "log=$L"
echo "PUSH_T0=$(date +%s)"   # step 5.5 counts a failed build only when it started after this
PUSH_DOCS_ASSUME_YES=1 ./scripts/git-ops.sh push-docs > "$L" 2>&1; rc=$?; cat "$L"
SNAP=$(sed -nE 's/^push-docs: .*\(snapshot ([0-9a-f]+)\)\.$/\1/p' "$L" | tail -1)
if grep -qE '^ *✅ Pushed to main\.$' "$L" || [ "$rc" -eq 3 ] || [ "$rc" -eq 4 ]; then   # 3 and 4 exist only after a promote
  echo "LANDED=yes"; echo "PUSHED_SHA=$(git rev-parse --verify "${SNAP}^{commit}")"
elif grep -qF 'push-docs: nothing to push' "$L"; then echo "LANDED=nothing-to-push"
elif [ "$rc" -eq 0 ]; then echo "LANDED=unclear"
else echo "LANDED=no"; fi
echo "rc=$rc"
```

Steps 5.5 to 7 copy `PUSH_T0` and `PUSHED_SHA` **literally**; shell variables do not survive between
tool calls. `PUSHED_SHA` is the snapshot `push-docs` landed, which can be older than local `HEAD` and
older than `origin/main` if someone else pushed since. If it prints empty, read the `snapshot <sha>` in
the log and expand it with `git rev-parse`; never substitute `HEAD` or `origin/main`.

Run this block with `run_in_background`: the CI poll alone can outlast a foreground command.

**A red `Workers Builds: claritypledge` in the log (P1885, P1990)** means Cloudflare's build of this exact
commit failed on the staging branch: the promote was refused and nothing landed. Production would most
likely fail the same way, though a staging-only cause is possible (the two builds have separate variables;
only production holds the Sentry token). Main's ruleset lists this check, pinned to Cloudflare's app, so the
waiter waits on it like any other. The build's own error is in Cloudflare's log. Get its address with
`gh api "repos/:owner/:repo/commits/<sha>/check-runs?check_name=Workers%20Builds%3A%20claritypledge&filter=all&per_page=100" --jq '[.check_runs[] | select(.app.slug=="cloudflare-workers-and-pages")] | max_by(.started_at) | .details_url // "no build address found"'`
and open it in the founder's Chrome; it needs the Cloudflare login. Without the log, run
`SENTRY_INJECT_ONLY=1 npx vite build && npx tsx scripts/cloudflare/prepare-assets.ts` on the same commit. That
repeats the two middle steps only: a clean run leaves the install (`npm ci`) and the upload of the Worker
untested, so say so instead of calling the failure temporary. Most often it is the P1587 entry-size budget: move
code out of the opening with a lazy import, never raise the limit without the founder.

**`LANDED=unclear`, or the command was killed before that line:** read the log at the printed path, run
`git fetch origin main`, then `git merge-base --is-ancestor <snapshot sha> origin/main`. Exit 0 means it
landed: do step 5.5. Otherwise treat it as `LANDED=no`. If the `rc=` line is missing too, skip steps 6
and 7 and say so; the next `/push` picks both up.

Exit codes (P1211): **0** pushed, nothing due · **1** refused or failed — including the schema gate,
which runs on the pinned snapshot before anything reaches origin and again right before the
promote · **3** PUSHED, and coupled migrations are now due → step 6 · **4** PUSHED, but the
post-promote schema check could not confirm the tree → report it loudly, verbatim.

Deterministic: **snapshot pin** → privacy-coverage check → `main.lock` → staging push to `staging/doc-<short-sha>` → **required-check CI poll** → promote → staging cleanup. `PUSH_DOCS_ASSUME_YES=1` silences only the script's own `y/N`; with the flag FRESH the pre-push waiver handles the rest, and it runs unattended end to end.

**The poll waits for EVERY required check, and the list is derived, not hardcoded (P1290).** `push-docs` reads them from the live ruleset at run time via `derive_required_contexts` (`scripts/lib-required-checks.sh`). Do not assume the count: `gh api repos/:owner/:repo/rules/branches/main` is the answer, and it changes. Until 2026-09-09 the poll waited on `audit-privacy` alone; P1255 had added `disclosure` the day before, the two jobs finish in no fixed order, and the promote raced it — `GH013`, three times, with both checks green by the time anyone looked. **A required check that has not appeared on the SHA yet is queued, not inapplicable** — that follows from the job timestamps (`disclosure` had not started 23s after `audit-privacy` concluded), which is the evidence the fix rests on. One of the rejections read `2 of 2 required status checks have not succeeded: .` with an empty context name; that is *consistent with* an absent check-run but does not prove it, since `audit-privacy` was green at the time and a per-context report would have said "1 of 2". Do not repeat the empty-name reading as established — it is exactly the kind of inferred-from-a-symptom claim the four-version header above exists to warn about.

**Everything runs on ONE pinned snapshot SHA — `main` is never re-read (2026-09-04).** Step 0 resolves `$local_sha` once and every later stage uses it: the ahead-count, the branch NAME, the staging push (`${local_sha}:refs/heads/<branch>`) and the promote (`${local_sha}:refs/heads/main`). Before this, `cmd_push_docs` resolved `main` live at five points across a 15-20 minute run on a checkout whose median gap between watched-path commits is ~16 min, so the staging branch was pushed at one SHA while the poll waited on another, never matched, and died at `MAX_WAIT`. Do not "simplify" any of these back to `main`; `scripts/test-push-snapshot-pinning.sh` fails the commit if you do.

**A push therefore ships the REVIEWED snapshot, not "everything on main right now."** If HEAD has run ahead of the `.privacy-reviewed` stamp, Step 0 **retreats** the snapshot to the stamp and says so, and those later commits ship on the next run — instead of aborting and forcing a re-review (measured at 34 min over 168 commits). Report the deferred count to the user; do not treat it as a failure.

**The CI freshness baseline is stamped BEFORE the staging push** — GitHub starts the workflow when the ref lands, mid-push, so a baseline taken afterwards is later than our own run's `started_at` and the poll rejects its own green scan. Measured 2026-09-04: `audit-privacy` concluded SUCCESS at 09:47:53 on the pinned snapshot and the run still died with `origin/main` unmoved. It is stamped *after* the `--resume` delete, so a prior run's check-run is still correctly rejected.

Cleanup runs **only after a successful promote** (`push-docs [6/6]`), so every aborted run **leaks one remote branch** — the script prints the delete command on the `n` path but *not* on a hook failure.

**A red required check is NOT a `--resume` case (P1814).** When `push-docs` stops with `CI check
failed: <check> concluded <anything but success>` (failure, cancelled, timed_out on GitHub's side),
it has already cleared its run state on purpose (CI judged that snapshot), so `--resume` only refuses
with "nothing to resume". The message names the failed check, lists the failing test names when it
is the unit-test job (`test`, required since 2026-12-02), and prints a next step. **Report it to the
founder first**, with those names: a red check is never retried until green, and a flake is fixed at
its cause or filed. Re-run only when the founder agrees, and then re-run **plain** `push-docs`,
**without `--resume`**:
- **Same snapshot** (a flake, nothing committed): the plain run deletes the leftover
  `staging/doc-<sha>` branch itself and re-pushes it for a fresh CI run.
- **After a fix:** start `/push` again from the top, so the privacy stamp covers the fix. A
  `push-docs` run alone can pin to the older stamp (the Step-0 retreat, whenever commits after the
  stamp touch watched paths) and re-push the old red snapshot.
- **The next run names a different staging branch, or nobody re-runs:** run the exact
  `git push origin --delete <branch>` the message printed (it is a push, so it needs a live push
  window). Do not hunt for that branch by hand.

`ship-to-prod` prints the same guidance with its own command and P-number; it has no `--resume`.
Measured 2026-12-02 to 12-09: 6 of 8 red-check stops reached for `--resume` first and lost a turn.

**Recovery if the run was INTERRUPTED after the staging push (CI poll timed out, the push-on flag
lapsed, the terminal was killed) — the run state is kept; use `--resume`:**

After a fresh `push-on`, run **step 5's whole block again** with `push-docs --resume` in place of
`push-docs`. The bare command would print no `PUSH_T0`, `LANDED` or `PUSHED_SHA`, which step 5.5 needs.

`--resume` **deletes the leftover staging branch and re-pushes it**, so GitHub fires a fresh `push`
event and a fresh full-range `audit-privacy` run. That was the actual deadlock: re-pushing the same
SHA onto an existing ref is a no-op update, no event fires, no run is ever created, and a plain
re-run therefore polled until `MAX_WAIT` and died — which is what forced a second `push-on`. Since
2026-09-04 a plain run deletes a same-name leftover first too (`cmd_push_docs`, "leaked by an earlier
abort"), so neither path deadlocks now; `--resume` still matters because it replays the aborted
snapshot (next paragraph).

**`--resume` REPLAYS the aborted run's snapshot from `$GIT_COMMON_DIR/.push-docs-resume`; it does
not re-derive one (2026-09-04).** It must, because the Step-0 retreat depends on the privacy stamp
and the stamp moves whenever `/maintain:privacy` runs — including from `/day`, `/kdd`, or a
co-tenant. A resume that recomputed the snapshot computed a *different* branch name, `ls-remote`
missed the branch the aborted run had actually left on origin, and it died "no staging branch —
drop `--resume`" while orphaning that branch permanently: the recovery path broken by the exact
condition it exists to recover from. It now refuses when the run state is missing, malformed, or
names a SHA this repo does not have, and clears the state on success.

**It does NOT reuse the green run that already passed on that SHA, and neither should you.**
`audit-privacy` scans a **range computed from the event** (`privacy-scan.yml`, "Compute scan range"
— `pull_request` → `base..head`, a re-push → `before..after`, a new ref → full `origin/main..after`),
and the workflow runs on `pull_request` as well as `push`. So a green check-run on your exact SHA
may have scanned an empty or narrow diff, and accepting it by `head_sha` alone would promote
content nothing ever scanned — past the P919 required check, which that run satisfies. The poll's
freshness guard is what binds the verdict to *our* full-range push; it stays enforced on every
path, `--resume` included. (This exact relaxation was written, reviewed, and removed on
2026-09-01.)

The staging branch is cleaned up by the successful `--resume` run itself. If you must delete one by
hand (a leak where the script printed no delete command, such as a hook failure), note the deadlock: `git push origin --delete` *is* a push, so a flag-expiry abort blocks
its own cleanup. Do not loop on it — report the branch name and fold it into the same single
`push-on` ask.

**Check containment against LOCAL `main`, not `origin/main`.** An aborted run means the main push never happened, so the staging tip is a *descendant* of `origin/main`, never an ancestor — `--is-ancestor <sha> origin/main` returns 1 in exactly the situation you're trying to clean up, and reads as "unsafe to delete" forever:

```bash
git merge-base --is-ancestor <sha> HEAD && echo "contained in local main — safe to delete"
```

A `staging/doc-*` branch is only ever a copy of local `main` at push time, so once it is contained in your local history, deleting it loses nothing. (After a *successful* push the branch is already gone — the `push-docs [6/6]` cleanup block — so any surviving `staging/*` is by definition from an abort.)

**Real blockers (surface, don't auto-resolve):** `audit-privacy` CI **red** (content is not publishable — never `--force`), privacy coverage gap, staging push rejected (behind origin), `gh` not authenticated.

**What stays protected:** the server-side required checks on main are the real boundary (P919) — and, once it is added to the ruleset, `schema-ready` (P1211): no SHA whose migrations are not on prod's ledger can become `main`, whatever route it takes. **Correction, 2026-09-09:** this line previously said "required" is not verifiable from here because the branch-protection API returns 403 to the local `gh` token. That is true of the *branch-protection* endpoint and false of the *rulesets* endpoint — `gh api repos/:owner/:repo/rules/branches/main` returns the required contexts to the ordinary local token, which is exactly how P1290 was diagnosed and what `derive_required_contexts` now calls on every run. Verify, don't assume it is unverifiable. Layer 1's PII scan runs on every ref regardless of the flag. `PUSH_DOCS_ASSUME_YES` applies to `push-docs` ONLY — never `ship-to-prod`, whose `Confirm prod push? (y/N)` + `exec < /dev/tty` in `cmd_ship_to_prod` has no `ASSUME_YES` escape at all.

**Never hand the user `! <command>` as a workaround.** Claude Code's `!` bash mode is **not** a TTY: `push-docs` dies at the `[[ -t 0 ]]` guard in its promote step, and the pre-push hook's `/dev/tty` read fails the same way. If the flag is unavailable, the fallback is the user running it in a **real terminal** — not `!`.

Verify and report: `git rev-list --left-right --count origin/main...HEAD` → expect `0	0`.

### 5.5. Did production update? (P1859)

Cloudflare builds production by itself after the promote, and that build can fail while every check is
green and the old version keeps serving. On 2026-12-15 two builds failed that way (on Vercel, the host
until 2027-01-02) and nobody was told until the founder asked the next morning. The promote waits on
Cloudflare's staging build of the same commit, so most build failures are caught before landing; this check
stays for what only production has (its own build variables, an outage after the promote).

| Step 5 printed | Do |
|---|---|
| `LANDED=yes`, **whatever its `rc`** | the check below, on `<PUSHED_SHA>` |
| `LANDED=nothing-to-push`, or step 1 found nothing to push | `git fetch origin main`, then the check once on the full `git rev-parse origin/main`, **without** `--since` and `--wait`. It catches a failure whose session closed before reporting |
| `LANDED=unclear` | settle it first, as step 5 says |
| `LANDED=no`, or a STOP before step 5 | no check; go to step 8 |

```bash
# after a push
./scripts/check-prod-deploy.sh --sha <PUSHED_SHA> --since <PUSH_T0> --wait 900; echo "rc=$?"
# nothing to push
./scripts/check-prod-deploy.sh --sha "$(git rev-parse origin/main)"; echo "rc=$?"
```

**After a push, always run it with `run_in_background`**: the wait is longer than a foreground command
may run. Do not start step 6 or 7 until it has ended. Take the result from its `rc=` line, not from the
task's reported exit code, which is the `echo`'s. No `rc=` line means the result is 2.

**0** live: the production page itself names exactly that commit · **1** Cloudflare's newest build of it since
the push started failed · **2** not live yet, or unknown. A green build alone is never "live".

**On 1, give the build's address**, and read the error there in the founder's Chrome (it needs the
Cloudflare login):

```bash
SHA="<the checked sha>"
SLUG=$(git remote get-url origin | sed -E 's#^.*github\.com[:/]##; s#\.git$##')
gh api "repos/$SLUG/commits/$SHA/check-runs?check_name=Workers%20Builds%3A%20claritypledge&filter=all&per_page=100" \
  --jq '[.check_runs[] | select(.app.slug=="cloudflare-workers-and-pages")] | max_by(.started_at) | .details_url // "no build address found"'
```

If the log cannot be opened (no browser, no login), give the address and say the error was not read; never guess it.

**On 1 or 2 after a push**, run `git fetch origin main`. If `git rev-parse origin/main` is no longer
`<PUSHED_SHA>`, check that new tip once, without `--since` and `--wait`, for step 8's extra line. That
second result **never** allows step 6.

A failed build never reverts, re-pushes or redeploys anything by itself. Continue to step 6 or 7.

### 6. After the promote — coupled migrations (P1211)

Only when step 5 exited **3**: a migration marked `-- requires-frontend: <sha>` rode this push
together with its frontend. It must apply **after** the new bundle is served, never before
(applying it early breaks the old client still being served — Gemini F5).

Use step 5.5's result for `<PUSHED_SHA>`. Do not wait again, and do not re-read `origin/main`.

- **rc 0** → list what is due and apply exactly that, announcing the dialog as in step 2.5:
  ```bash
  NEW=<PUSHED_SHA>
  ./scripts/check-schema-ready.sh --post --sha "$NEW"        # "due <basename>" lines, exit 3
  KEYRING_REASON="/push step 6: apply due coupled migrations for ${NEW:0:9}" \
    ./scripts/migrate.sh --env prod --only <due basenames> --expect-sha "$NEW" --yes
  ./scripts/check-schema-ready.sh --post --sha "$NEW"        # must now exit 0
  ./scripts/git-ops.sh commit-to-main --message "chore: stamp deploy manifest (/push step 6)" \
    --files supabase/deploy-manifest.json
  ```
  That stamp commit is local and rides the **next** push — say so in the report.
- **rc 1** (the deployment failed) or **rc 2** (not live within 15 min, or the API was unreadable)
  → do **not** apply. Report in one line. This is not silent across pushes: the next `/push`
  sees the file as `overdue-coupled`, and step 2.5 re-checks the deploy before applying it.

### 7. Prod edge functions (P1732) — every run that gets here

Typing `/push` also deploys the prod edge functions that are stale at the live `origin/main` tip,
from a clean checkout of that tip. Before P1732 nothing did: `/ship-prod` is a git push only, and
function drift reached prod only when someone deployed by hand.

**Whether it deploys** is decided by step 5's exit and step 6. The script applies the rule itself
(`--after-push`, tested in `scripts/test-p1732-prod-functions.sh`); you pass it the facts:

| Step 5 / step 6 | `--after-push` arguments | What the script does |
|---|---|---|
| step 1, or step 5 (`LANDED=nothing-to-push`), said nothing to push | `none --sha <full git rev-parse origin/main, after the latest fetch>` | runs |
| exit **0** with `LANDED=yes` | `0 --sha <PUSHED_SHA>` | runs |
| exit **3**, step 6 applied the coupled migrations | `3 applied --sha <PUSHED_SHA>` | runs, after step 6 |
| exit **3**, step 6 did not apply them (rc 1 or 2) | `3 not-applied --sha <PUSHED_SHA>` | deploys nothing: `waiting on migrations`. The next `/push` re-checks |
| exit **4** | `4 --sha <PUSHED_SHA>` | deploys nothing: `unproven: schema unconfirmed` |
| exit **1**, or a STOP earlier in the run | (do not call it) | |

The script also checks for itself that every migration at the tip is in the committed prod record,
so a later `/push` with nothing to push still reports `waiting on migrations` (and deploys nothing)
while an earlier push's migrations are unapplied.

`<PUSHED_SHA>` is the value step 5 printed, copied **literally** (a shell variable does not survive
between tool calls). The schema gate vouched for that commit only, so when the live tip is anything
else the script deploys nothing and says `superseded`. Whoever moved the tip may not deploy it
(`/ship-prod` pushes and deploys no functions), so the next `/push` does, and `/day` reports the stale
functions until then. In the `none` case nothing was pushed and no step-5 verdict is tied to the SHA:
a newer tip that descends from it is deployed, still behind the migration check.

When it can deploy, say this in your reply **before** the command: a keychain dialog for the
**prod** Supabase token may come (🔔 on this tab, it will say *python*), it unlocks deploying the
batch the script is about to print, and the answer is **Allow**, never Always Allow. An empty batch
prompts nothing.

Each upload takes up to a minute, so run the command with the Bash tool's `timeout: 600000`. A batch
of more than 10 functions (the first run after P1732 names all of them) goes in the background
(`run_in_background`); wait for its notification, then read the log. A run the tool kills mid-batch
leaves every unsmoked function pending, so the next run redeploys it; it never reads as in sync.

```bash
if [ -x scripts/deploy-prod-functions.sh ]; then
  L="$(mktemp)"
  KEYRING_REASON="/push step 7: deploy stale prod edge functions" \
    ./scripts/deploy-prod-functions.sh --after-push <step-5 exit or none> [applied|not-applied] --sha <sha> > "$L" 2>&1; rc=$?
  cat "$L"; echo "rc=$rc"
else
  echo "prod functions: step 7 not installed yet (P1732 not shipped)"
fi
```

Read the whole log; never filter it through a keyword grep (git.md, P1279). Exit codes:
**0** every function deployed, or `in sync` · **1** at least one did not end `deployed` (the log names
each one and its state), or `waiting on migrations` · **2** `unproven` (lock held, live tip or fetch
unreadable, schema unconfirmed) · **3** `superseded` (the tip is not the commit this push confirmed;
a `none` run follows a newer tip instead).

**The first `/push` after P1732 ships redeploys every prod function once.** The fingerprint now folds
in each function's JWT policy, so no record written before it matches. The batch line names them all;
that is expected, not drift.

- Report the summary line verbatim (`prod functions: N deployed, M not — <name: state>`) and every
  per-function line that did not end `deployed`. A non-zero exit is a finding, never a failure of the
  push itself: the git push already happened and is never rolled back.
- A deploy commits its stamp locally (`commit-to-main --content-file`, which never touches the
  working manifest). Like step 6's, it rides the **next** push; say so. When local main is behind
  origin, the stamp is not committed (it would diverge main): the function reads `deployed, stamp not
  recorded`, and the run after a pull records it without uploading again.
- **Rollback of one bad function** is a separate, manual mode:
  `./scripts/deploy-prod-functions.sh --rollback <sha> <fn> ...` deploys only the named functions from
  that SHA and warns that the next `/push` redeploys them from main unless main is reverted. It refuses
  before uploading when local main is behind or diverged from origin, since its stamp could not be
  committed; pull first. If its stamp still fails, prod runs code no record names, and `/day` and the
  next `/push` treat it as stale.
- Manual one-off deploys still use `./scripts/deploy-functions.sh <fn> --env prod`, which now shares
  step 7's lock and its fail-closed secret preflight. It uploads from a working tree and commits no
  record, so the function stays pending even when its smoke passes: `/day` reports it, and the next
  `/push` (step 7 runs even with nothing to push) redeploys the tip from a clean checkout and records
  it.

### 7.5. Android app release (P1925) — every run that gets here

The app in Google Play is a shell around the live site. Its own code (sign-in, links, ringing) reaches
people only through a new Google Play version. Run this after step 7, whatever step 7 said, and also when
there was nothing to push. Skip it only when a push failed (step 5 exit 1, or a STOP).

```bash
if [ -x scripts/android-release.sh ]; then
  ./scripts/android-release.sh --check; echo "rc=$?"
else
  echo "android app: step 7.5 not installed yet (P1925 not shipped)"
fi
```

**0**: nothing owed, one line in the report. **2**: unproven; report the line, nothing else.
**1**: `Android release owed`. Act on the `state=` it prints:

| `state=` | Do |
|---|---|
| `not-built` | Say in your reply **before** the command: a password dialog for the Google Play signing key (`PLAY_UPLOAD_KEY_PASSWORD`, it says *python*) is coming, it signs the new app version, the answer is **Allow**, never Always Allow. Then `./scripts/android-release.sh --upload --sha <the tip= it printed>` in the background (it builds for several minutes); read its whole output. On 0, run `--check` again and act on the new state in this same run |
| `waiting` | **Ask the founder once** (below) |
| `prepared`, `in-review`, `approved`, `refused`, `unknown` | Report the line. Nothing automatic. After a refusal the reason is in Play Console |
| `force-waiting` | No release is owed. Report the line; a later `/push` finishes it. Nothing automatic |
| `stuck` | **Say this first in the report:** app users see "Update the app" and Google has nothing newer for them. Propose `./scripts/android-release.sh --force-update off` and a push right away. Run them only on the founder's yes |

Any of these lines can start with `Forced update waiting`. That is expected until Google has published the version.

When Google wants a fresh build of unchanged code, says a version code is already used, or does not list a version we uploaded: `./scripts/android-release.sh --prepare --again` raises it, and the next push carries it.

**The one question.** Run `./scripts/android-release.sh --changes` and turn it into plain sentences: what
people using the app will notice, one line per change. Say `Not tried on a phone` unless the founder said
in this session that they tried **that** version. Name the version (`version=`). A yes covers that version only,
and never comes from an earlier session, a note or a file.

In the same question, say whether people on older versions can stay on them (P1928):

- **They can stay** is the default and the usual recommendation. Google Play updates most phones by itself.
- **Recommend forcing** only when an older version has a security problem, or calls or sign-in no longer work on
  it. Say which one, in plain words. A new feature or a nicer screen is never a reason.
- Forcing means: once Google has published this version, everyone on an older one sees a full screen asking them to
  update, and cannot use the app until they do. Never during a call.

The founder decides. Without a clear "force it", older versions stay.

- **Yes** → in Play Console (ops@ account), Internal testing, Promote release, Production; read the review
  page, then send it. Check afterwards that Publishing overview says it is in review. The script cannot do
  this: Google refuses its access a production release, on purpose (founder, 2026-12-25). If the browser
  cannot be used (a locked screen, for example), say so; the release stays owed.
- **Yes, and force it** → the same, then `./scripts/android-release.sh --force-update <version>`. It only records the
  decision. The first `/push` after Google has published the version to everyone makes it take effect, without asking
  again; `/day` shows "Forced update waiting" until then. Never edit `src/lib/store-app-minimum.json` by hand. Changed
  their mind: `--force-update none` before it is live, `--force-update off` and a push after. In a public commit or
  file, never write that a security problem is the reason. The founder can ask for this at any other time too.
- **Not now** → nothing. It stays owed: `/day` shows it and the next `/push` asks again without building.

The upload commits its record (`android/play-releases.json`) to local main. Like step 7's stamp it rides
the next push; say so. A failure anywhere here never changes the result of the website push.

### 8. Report

**The first line says what happened to production**, from step 5.5. Say "live" of a commit only on
exit 0 for exactly that commit.

| Step 5.5 | First line |
|---|---|
| **0** | `Live on claritypledge.com: <sha>.` |
| **1** | `**NOT live.** The code is on main, but its production build failed.` Then the build's own error and a proposed fix. Propose it; do not apply it |
| **2** | `Not confirmed live: <sha>`, with the time waited, if any. Never "failed", never "live" |
| no check, nothing landed | `Not pushed`, with the reason step 5 (or the earlier STOP) gave |

- If step 5.5 checked a newer tip, add one line: `A newer push took over: <new sha> is live / failed / not confirmed.`
- If there was nothing to push, the second line is `Nothing to push, already at origin/main.`
- Then everything the earlier steps said to report: deferred commits, files left uncommitted, step 6, step 7, step 7.5.

**Never** offer `git push --no-verify`, a direct `git push origin staging/<sha>:main` (skips the lock), or creating `~/.push-enabled` yourself. The flag is the user's to set; `push-on` is theirs to type.

---

## What you replaced

| Before (the manual transcript) | With /push |
|---|---|
| "Commit committed-only or commit first?" → wait | commits this session's files automatically (step 2) |
| "Run /privacy?" → wait | auto-run (step 3) |
| "PR or disable the check?" → wait | `push-docs` owns the staging hop |
| agent rediscovers the protocol each time | one documented delegation |
| agent guesses at what blocks it and asserts the guess | flag semantics read from source and cited (step 4) |
| two `push-on` asks per push (one burned on local work, one on the CI poll) | one ask, after the local work, sized to cover both pushes (step 4) + `--resume` when it still lapses (step 5) |
| "first migrate prod, then push" living in another session's memory (2026-09-18) | step 2.5 applies what the SHA needs before the push, step 6 applies coupled ones after the deploy, and the gate refuses the push otherwise |
| a failed production build found only when the founder asks the next morning (2026-12-15) | step 5.5 waits for the build, and the report's first line says live, NOT live or not confirmed |
| another session reporting, after your push, that its functions were never deployed (2026-11-26) | step 7 deploys every function stale at the pushed tip, whoever merged it, and `/day`'s `cp.prodfns` reports any it could not |
| the founder asking whether a merged app fix ever reached the Play Store (2026-12-25) | step 7.5 builds and uploads it and asks once, and `/day`'s `cp.android` says "Android release owed" until Google has published it |

**Honest contract:** with `~/.push-enabled` set, `/push` runs end to end and pushes to main. Without it, `/push` does everything up to the push and asks the user for one word — `push-on` — never a push procedure, and never `!`.
