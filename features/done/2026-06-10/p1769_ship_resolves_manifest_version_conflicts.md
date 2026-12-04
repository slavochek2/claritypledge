---
status: all-done
type: task
rank: 375
workstream: infrastructure
created_date: '2026-12-03'
tags: [git-ops, ship, deploy-manifest, merge-conflicts]
disclosure: public
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
spec_review_hash: 44ca25c16572366025df9593f3541cc25cc4f0f618f034d00f5a1f188c6d20e0
spec_review_vendors: [codex, gemini]
completed_at: 2026-12-04
---

# P1769: `/ship` resolves version-list clashes in the deploy manifest, and warns about clashes before touching main

## Problem

**Situation:** `git-ops.sh ship` copies a branch's commits onto main one at a time. `supabase/deploy-manifest.json` lists the migrations applied to each database, newest last.
**Complication:** When main and a branch both added versions to the end of the list, every such commit stops the ship. On 2026-12-03, P1725 (39 commits) hit this in 8 commits. Two of those also had a real clash in `CreateEvent.tsx` and `EditEvent.tsx`, where P1757 had landed on main. The shared main checkout sat half-way through a ship the whole time.
**Question:** Can ship resolve the one safe shape itself, warn about the rest up front, and leave every gate as strict as it is?

> Founder, verbatim: "In ship, when a manifest conflict contains only 14-digit version lines, keep the sorted union of both sides and validate the JSON. Any other conflict must still stop for a person."
> "Warn, don't block: a trial merge can miss per-commit clashes."
> "Find out whether --resume really needs to rerun every gate. Don't weaken any gate."

### Measured, 2026-12-03

Past picks were replayed with `git merge-tree`, matching each branch commit still in this repository to the commit that landed on main (since 2026-07-01).

| Finding | Number |
|---|---|
| Picks that touched the manifest | 74 |
| Of those, manifest clashes | 33 |
| Version lines only, no other file clashed | 25 |
| Version lines only, other files clashed too | 6 |
| Timestamp lines in the clash | 2 |

In the 25, the sorted union equals what was committed by hand, no branch changed prod, and no timestamp moved backwards. This shows the union copies past practice. It does not prove past practice was right (see D2).

A trial merge of P1725 against main as it was before the ship names four files: `docs/decisions.md`, `CreateEvent.tsx`, `EditEvent.tsx` and the manifest.

### Where the 5 minutes go (question 3, answered)

Not the gates. `ship-gates.sh` took 9 to 11 seconds on three open branches.

Git runs the pre-commit hook when a clashed pick is committed. It does not run it for a clean pick (measured: 1 run and 0 runs). In the P1725 ship the 8 manifest picks landed 4 to 9 minutes apart, mostly with a script resolving them. The last 29 clean picks landed in about 6 seconds together. One clashed pick that only touched docs took 43 seconds, so the time depends on which files are staged. The hook itself was not timed.

So:
- `--resume` keeps its gate rules as they are. It re-runs the gates until the spec is closed, and skips them after that so a nearly finished ship can complete.
- A clash that ship resolves still runs the pre-commit hook.
- Part 1 removes the stops, not the test time.

## Appetite

Blast radius: high. Ship is the only path from a branch to main, and a wrong manifest says a migration is applied when it is not. Reversibility: high for the code (git revert). Decision density: three calls, all answered (see Decisions).

## Invariants

Rules 1 to 7 apply when the resolver runs.

1. **Never take one side.** Each version appears as many times as the side that has it most often, the rule the stamp already uses. Repeats are kept (2026-08-10 [process], P1103).
2. **Prod is main's, byte for byte.** If the branch's prod section differs from the common ancestor's, ship stops. Main's own prod changes are kept.
3. **Only a `migrations` list may change by union.** A 14-digit line anywhere else stops.
4. **A timestamp in the clash stops.** A merge that would move main's timestamp backwards stops. Dates are compared as dates.
5. **A removed version stops.** Main and the branch must each hold at least as many copies of every version as the common ancestor.
6. **Never on `--resume` of a paused pick.** A person may have edited the file (P1575, P1082).
7. **What lands is what was checked.** After the commit, the landed manifest and the list of file names must equal what was staged before it. A mismatch is not recorded and exits non-zero. The commit is already on main by then and is not rolled back (P1279). The message says so, and says not to push it or mark it landed. The content of other files is not compared, as for every pick today: the hook may reformat them.
8. **Gates unchanged.** No `--no-verify`, no skipped hook, no skipped ship gate, no existing check loosened.
9. **Tool and canaries land in one commit** (2026-09-08 [process]).

## Solution

### 1. Manifest resolver

A new `scripts/lib/manifest-merge.py`, called next to the decisions-log resolver, only when the manifest is the only clashed path. Other files in the same commit may have merged cleanly.

It reads ancestor, main and branch from git's index, merges them with `git merge-file` (marker style pinned), and stops unless every line of every clash is a 14-digit version inside a `migrations` list. It replaces each clash with the sorted union, with commas set by position. Then it checks the whole result again as JSON and as raw bytes against the invariants. The full list must equal the maximum-count union of both full lists and be sorted, or it stops. Duplicate keys stop. A stop leaves the file and the clash as they were. It writes by rename and stages after that, so a crash in between leaves the clash open and `--resume` refuses it. Its messages never contain shell redirect characters.

Ship then:
- checks nothing is still clashed
- if the whole index equals main, uses the existing empty-pick check and records it as such (an unchanged list alone is not enough)
- otherwise commits with `cherry-pick --continue` (the hook runs), then checks invariant 7
- leaves a refused commit paused and unrecorded

Picks run with `rerere.autoupdate=false`, so git cannot stage an old saved answer before the resolver sees the clash. `rerere` itself stays on, since it helps people with other files; the resolver reads the index, so the answer it may write into the working file does not matter.

The journal records, per pick, the manifest the resolver staged. If `--resume` finds a paused pick with that record and a different staged manifest, it clears the record and stops once, saying to check the file and run `--resume` again to accept it. A pick a person resolved has no record and behaves as today.

The existing manifest message is corrected. It looks at clashed paths only, so it also shows when other files merged cleanly, and it must not tell people to take the later timestamp for a clash the resolver refused.

### 2. Trial merge before the first pick

`git-ops.sh ship-check pN` merges main and the branch tip with `git merge-tree`, with new objects in a temporary folder chained to the real ones. It takes no lock and writes nothing. It lists the clashing files and says a trial can miss clashes between single commits. For the manifest it says "ship resolves this only in commits where nothing else clashes".

It counts as a real result only if the first output field is a tree id, because a failed trial and a clash both exit 1. Exit codes: 0 clean, 1 clash, 2 could not run.

`ship` runs the same trial under the main lock, after the drift check, before the spec seed, and only when nothing has been picked yet. It never changes ship's result.

### 3. Advice in the warning

Rebase or squash the branch onto main in its worktree. Do not merge main in (2026-10-23 [process]).

**Rebase runs no pre-commit hook, and the clean picks that follow run none either** (measured: 0 and 0). So the warning also says: run the full unit suite once on the updated branch tip before shipping. This is the 2026-09-03 [process] (P1207) rule. The saved minutes are a few test runs replaced by one, not zero.

### 4. `--resume`

No gate change (question 3). The stop message says the minutes are the pre-commit tests for the files in that commit.

### 5. `/ship` skill text

Approved by the founder, 2026-12-03. Added before step 3.7:

> **3.66. Clash check.** Run `./scripts/git-ops.sh ship-check pN` and paste its list.
> - No clashes: continue.
> - Only the manifest or `docs/decisions.md`: continue, and say ship may still stop.
> - Any other file: recommend rebasing or squashing the branch onto main (do not merge main in), then running the full unit tests once on it. Ask: "Update the branch first, or ship anyway?"
> - Check could not run: say so and continue.
>
> Run `git-ops.sh ship` in the background, since it can take many minutes.

## Decisions

- **D1 `/ship` text:** approved by the founder, 2026-12-03 (above).
- **D2 timestamp:** the founder left this to the agent, 2026-12-03. The resolver keeps git's merged timestamp and only refuses one that moves main's backwards. It does not vouch that the timestamp is right: when only one side moved it, git takes that side. In P1725 main added a version without moving the timestamp, so the branch's older one landed. No code reads the field (2026-08-27 [technical]). Stopping whenever the timestamp is older than the newest version was rejected: it would have stopped all 8 P1725 clashes.
- **D3 clean picks:** the founder left this to the agent, 2026-12-03. A commit that merges without a clash can also change prod, move the timestamp back or drop a version. That is unchanged by this task and gets its own follow-up note.

## Alternatives Considered

- **A git merge driver or `merge=union`.** Rejected. The pick would be clean, so the pre-commit hook would stop running on it.
- **Take main's manifest whole.** Rejected: it drops the branch's versions. The pre-commit migration check catches that only when a `.sql` file is staged.
- **Take the later timestamp on a clash** (2026-08-10). Left out: the founder's rule is versions only.
- **Skip gates on `--resume`.** Rejected: saves about 10 seconds and opens a hole.
- **Resolve the manifest and the decisions log in the same pick.** Left out: "any other conflict must still stop".

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A branch lists a version that was never applied | ACCEPT | Same as today's manual union |
| Main's prod list holds 3 repeats today | MITIGATE | Prod is copied untouched |
| Another session stages the manifest while the hook runs (`migrate.sh` does) | MITIGATE | Invariant 7 |
| Trial misses a clash between single commits | ACCEPT | Founder's call: warn only |
| One ship can hold the main lock for longer, since it no longer stops | MITIGATE | `/ship` text says to run ship in the background |
| Main moves between trial and pick | ACCEPT | A warning, not a gate |
| This branch edits `git-ops.sh`, so ship refuses it | MITIGATE | Pre-land with `commit-to-main`, as P1575 did |

**Non-Goals**
- Do NOT change `ship-gates.sh`, the hook's existing checks, or what `--resume` re-runs.
- Do NOT resolve clashes on timestamps, function hashes, prod, or any other file.
- Do NOT check picks that merge without a clash (D3).
- Do NOT change how the manifest is stamped.
- Do NOT clean the 3 repeated prod versions (`20260223`, `20260409120000`, `20260413100000`).

## Rollback Strategy

Revert the commit. Manifest clashes then stop for a person, as today.

## Known limitations

Reported by reviewers and told to the founder on 2026-12-04, who said to switch the tool on.

- A deploy stamp that read the manifest before the clash and writes it in the few milliseconds before the resolver replaces the file could be lost. Not ruled out. A stamp that starts while the clash is open is refused (tested).
- Work another session stages at the instant ship skips an empty commit can be thrown away. The older skip helper is unchanged here. Filed as a follow-up.
- If ship refused a clash and another session stages an answer to it, ship takes that as a person's resolution, as before.

## Done-When

- [x] Ship canary: main and the branch each add versions; the ship finishes without stopping, the test list is the sorted union, and prod is byte-for-byte main's
- [x] Resolver canary: each of these stops with the file and clash untouched: timestamp in the clash, branch changed prod, function-hash clash, non-14-digit version, a 14-digit clash outside a `migrations` list, a removed version or copy, timestamp going backwards, no common ancestor, duplicate key, broken JSON, a crash before staging
- [x] Resolver canary: a version listed twice keeps both copies; both sides adding one version at different places does not double it; commas are right at the end and in the middle; an oddly formatted prod section stays byte-identical
- [x] Ship canary: manifest plus another clashed file stops; `--resume` of a paused pick does not run the resolver; a refused commit stays paused and unrecorded; an empty or crashing resolver stops; a pick whose whole index equals main is recorded as empty; one with an unchanged list but another changed file runs the hook and commits
- [x] Ship canary: the hook runs on a resolved pick; a hook that stages a different manifest makes ship exit non-zero, record nothing and print the do-not-push message; a ship killed in the hook and resumed lands the recorded manifest; with a changed one it stops once, then accepts; a person's own resolution of a refused clash resumes first time
- [x] Ship canary: `rerere.autoupdate=true` with a saved answer does not land that answer
- [x] Each check is proven by breaking it: with the check removed, a canary turns red
- [x] `ship-check` canary: clash, clean, bad ref (exit 2) and no branch; every file under the repository and `.git`, objects included, has the same name and content before and after
- [x] Ship canary: the same clashing ship, with and without the trial, gives the same source commits, landed content and journal states (session id and times left out); a failed trial prints one line and changes nothing
- [x] One-time evidence: the 6 manifest-only P1725 clashes resolve to exactly what landed, and the trial on P1725 names the four files
- [x] `test-git-ops-ship.sh` and the other ship canaries pass unchanged
- [x] Pre-commit runs the new canary when the resolver or `git-ops.sh` is staged
- [x] `/ship` skill text edited only after the founder approved it

## Related

- P1575: the decisions-log resolver this copies its shape from
- P1694, P972, P1082, P1279: how a paused pick may be recorded or continued, and the hook window
- P1103, P1173: how the manifest is stamped
- Promoted from the task inbox, 2026-12-03
