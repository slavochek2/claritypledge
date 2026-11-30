---
status: all-done
type: task
rank: 365
workstream: infrastructure
created_date: '2026-11-28'
tags: [finish, review, tokens, reviewers]
disclosure: public
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: sonnet
exec_effort: high
driver: anomaly
spec_review_hash: 5a6d77b6604adb74cbae5d2415d674f712aa5c5328d5682feda8c544c8792e50
spec_review_vendors: [codex, gemini]
completed_at: 2026-11-30
---

# P1743: A review loop on the same files stops and asks the founder every 10 rounds

## Problem

**Situation:** Every review round starts with `review_receipt.py snapshot -- <files>` (`/finish` Step 4b, step 0), whatever skill or hand-run loop drives it. `/dev` already caps its own late re-review at one round and sends new HIGHs to the founder (`dev.md:229`, step 9.95); `/create-spec` allows one re-review after founder answers (`create-spec.md:519`). Review rounds run by hand in the main session, outside those skills, have no cap. The 2026-10-14 stopping rule ("no realistic open finding") is judgment only.

**Complication:** one P1711 session ran such a loop from 2026-11-24 to 11-28, writing prompt files up to `r131`, about 71 MB of prompts in total. Late rounds were still ~288 KB each, sent to up to three outside reviewers per round. The round-130 prompt opened with "what changed since round 129" and then carried everything again. Those rounds recorded no session id, so P1734's tally holds no chain for them. The snapshot store holds them: P1711's files appear in 145–182 snapshots each.

By contrast, the tallied chains from `/dev` runs already send small fix rounds (21–49 KB after round 2), so resending everything is not the general pattern. The waste is concentrated in long uncapped loops.

**Question:** How does a long review loop reach the founder before it burns dozens of rounds?

> Founder framing, verbatim (2026-11-28): "i'm not saying saving saving without quality degradation i mean for example there was something like we are sending ... Maybe we're selling multiple times everything and not only the diff"

Founder approved 2026-11-28: stop and ask after about 10 rounds. The founder also approved "later rounds review only the fix"; the spec review showed that half needs its own design (Alternatives Considered, A), so it is deferred here, not dropped.

## Appetite

Blast radius: low to medium. It adds a printed warning to `snapshot` and a stop instruction to the skills; no refusal, receipt, tally or prompt changes. Reversibility: high (git revert). Decision density: zero open.

## Invariants

- **`snapshot`'s stdout stays exactly the snapshot path.** Callers capture it; every new line goes to stderr.
- **Nothing is refused.** `snapshot` exits as it does today whatever the count. Every refusal in `write`, `tally` and `spec_review_stamp.py` is unchanged (P1734 decisions.md 2026-11-27; P1630 floor).
- **What reviewers read does not change.** The prompt, roster, Codex triggers (founder ruling 2026-10-16) and GLM skip conditions (P1630) are untouched.

## Solution

1. **`snapshot` counts the rounds on these files.** After writing the new snapshot, it counts the snapshots taken in the last 7 days, the new one included (so the first is round 1), that share at least one file with this one. A file's identity is the real path of its directory plus its name (`realpath(dirname) + basename`), so a checkout reached through a symlinked root counts as the same place, two worktrees count apart, and a symlink file stays distinct from its target. The scan covers the snapshot store of **every** repo the snapshot touches, deduplicated by snapshot file name, so argument order cannot split the count. The time of a snapshot is its recorded `ts`; file mtime only pre-filters candidates. When the snapshot carries a session id, the count also takes in the chain of this session's snapshots (each earlier snapshot counted once, whether it shares a file directly or through the chain) linked by shared files (each session's index file is read too, so a snapshot stored in another repo's store joins); fix rounds that snapshot only the changed files therefore keep counting. The count goes to stderr: `review round N on these files (7 days)`. A test-only clock override moves the counting window only; the stored `ts` is always real time, because `tally --after` compares it.
2. **From round 10 on, every round prints a stop until the founder extends it.** When N is 10 or more, stderr also carries `STOP: review round N on these files — ask the founder before running reviewers`, on every such round. A caller passes `--continued-to M` after the founder says continue; the stop is silent while N < M, stderr says `STOP held until round M (founder continued)`, and the stop prints again from round M. A missing or non-integer M is a usage error (exit 2). Printing on every round from 10 means a count that jumps (rounds on different file subsets joining up) or two concurrent snapshots cannot step over the stop.
3. **Counting never changes the command's result.** The snapshot path is printed to stdout exactly as today. Any error while counting (an unreadable or malformed snapshot, a failed directory scan) is caught; an unreadable file is skipped, a scan failure prints `review round count unavailable (<reason>)` to stderr, and the exit code is unchanged.
4. **The skills obey it.** `/finish` Step 4b (step 0 and Freshness) and `/create-spec`'s Spec Review step 0 say: on a `STOP:` line, launch no reviewer for this snapshot; close it with the existing `review_receipt.py tally --abandoned` (reason `STOP: awaiting founder`) so it cannot block a later receipt; report to the founder the round count, the open findings and the choice: continue (take a new snapshot with `--continued-to M`, M = N + 10 rounded up to a multiple of 10, so a count that jumped to 19 does not stop again at 20), ship the last reviewed state with known limitations (its existing receipt stands; edits made after it are still unreviewed and `write` still refuses them), or stop. `/dev` and `/fix` point to that rule where they re-snapshot. An unattended batch stops that item and moves on. The stop governs the outside reviewers launched after a snapshot; `/dev`'s and `/fix`'s criteria subagents are not counted.

## Alternatives Considered

- **A. Fix rounds send only what changed (a `delta` command).** Deferred. The spec review (Opus and Codex, 2026-11-28) showed it changes what a receipt means: a delta base can be a round in which every reviewer failed, a caller-chosen file list can leave out a file the receipt then vouches for, a reviewer joining late (Codex triggers on "more than one fix round") would see only a delta, and deleted, renamed and cross-repo files need their own rules. Doing it safely needs the delta bound to two snapshots' stored content (the existing `.review-tally-content` store), the base fixed to the last round with a valid Gemini or Codex run, and full prompts for any reviewer that did not read that base. To be filed to the task inbox with these findings (Done-When). The data also shows `/dev`'s own chains already send small fix rounds, so the saving is smaller than first measured.
- **B. Count rounds from the tally's `--after` chain.** Rejected: the motivating loop wrote no tally (no session id), and dropping `--after` restarts the chain. Snapshots are taken on every round by every caller.
- **C. A hard refusal at round 10.** Rejected: it needs a waiver path and a new receipt state, and a stuck refusal mid-fix would leave edited files unreviewed. A printed stop the skills obey reaches the founder with no new mechanism.
- **D. Raise the Codex trigger.** Rejected: founder ruling 2026-10-16 keeps the Codex bar low.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A hand-run loop ignores the printed STOP, as it ignored no cap before | ACCEPT | The line repeats on every round from 10 and the skill text names it. A refusal is rejected (C) |
| Spec-review and `/finish` snapshots that share the spec file are counted together | ACCEPT | Both are review rounds on the same work; overcounting brings the founder in earlier |
| A loop of fewer than 10 rounds a week never reaches the stop | ACCEPT | That pace is not the waste this spec targets |
| A rename, or a freshness round on only a new file, can start a fresh count | ACCEPT | Any later round sharing a file with the earlier ones joins the count again; every round from 10 stops |
| A batch session that reviews several items touching one shared file (e.g. `docs/decisions.md`) chains them into one count | ACCEPT | Same-session only, 7 days; overcounting brings the founder in earlier, and the founder can continue |
| Known limitation: a snapshot with no session id that spans two repos is stored only in the first repo's store, so a later round on the second repo alone does not see it | ACCEPT | Cross-repo reviews are rare; the session index covers the agent case; at worst the stop comes up to 10 rounds later |
| Known limitation: a store restored with old mtimes, or paths differing only in case (APFS), can undercount | ACCEPT | Undercount only, on shapes this repo has not produced; every round from 10 still stops |
| Scanning 2,000+ snapshot files slows `snapshot` | MITIGATE | Pre-filter by file mtime and to regular `.json` files, cache directory realpaths; Done-When measures the time on the live store |

**Non-Goals**
- Do NOT change any prompt, the reviewer roster, Codex triggers or GLM skip conditions.
- Do NOT change any refusal, the receipt, the tally format or `snapshot`'s stdout.
- Do NOT build the delta command (Alternative A).

## Done-When

- [x] The first snapshot of a file set prints `review round 1 on these files (7 days)` to stderr, the next prints round 2, and stdout is still the path alone (test, seen failing first). Evidence: `scripts/test-p1743-round-counter.sh` checks `round 1: line printed`, `round 2: line printed`, `stdout is the path alone`; 99 passed, 0 failed at 6b26efd7c; main's script fails 75 of 99.
- [x] Rounds of one session that snapshot only changed files, chained by shared files, reach STOP at round 10; disjoint sessions do not merge (tests). Evidence: same suite, sections 12a–12f3 (session chain, transitive cross-repo chain, union with no-session rounds, disjoint sessions stay round 1).
- [x] With a fixed clock (test-only override), snapshots older than 7 days by `ts`, sharing no file, or from another worktree's path are not counted; the same files reached through a symlinked root, and the same files passed in reverse order across two repos, are counted together (tests, each seen failing first). Evidence: same suite, `window:` (6 days counts, 7 days + 1 s does not), `no shared file`, `worktree:`, `symlinked root:`, `two repos: reverse order is round 2`; all fail on main's script.
- [x] `STOP:` prints at rounds 9→no, 10→yes, 11→yes; after a count jump from 9 to 11 it prints; with `--continued-to 20` it is silent at 10–19 and prints at 20 (tests). Evidence: same suite, `stop: none at round 9`, `stop: printed at round 10`, `printed again at round 11`, `jump: the joining round is 11 and prints STOP`, `continued-to 20: silent at rounds 10 to 19`, `stop prints at round 20`.
- [x] A malformed snapshot (torn JSON, `groups` of the wrong type) is skipped, a scan failure prints `review round count unavailable`, and in both the path is on stdout and the exit code is unchanged (tests). Evidence: same suite, `malformed:`, `no fingerprint:`, `null fingerprint`, `corrupt index:`, closed and broken stderr (section 13): path on stdout, exit 0.
- [x] `/finish` Step 4b, `/create-spec` Spec Review, `/dev` and `/fix` describe the stop and the abandon-then-ask steps as in Solution 4, and the existing suites still pass (`scripts/test-p1734-tally.sh`, `scripts/test-p1505-review-gate.sh`, `scripts/test-p1634-spec-review-stamp.sh`, `scripts/test-p1664-receipt-unreadable.sh`). Evidence: committed on main as b3c3c98ca, 608f3ba68, 241b70f3c (Round STOP paragraph in `/finish` Step 4b, pointers in `/dev` 9.5, `/fix` QA gate, `/create-spec` step 0 and 5a); skill review rounds 1–3. Suites at 6b26efd7c: p1734-tally 354/0, p1505-review-gate 103/0, p1634-spec-review-stamp 42/0, p1664 all cases passed.
- [x] Counting on the live store takes under one second, measured without writing a snapshot (a real snapshot taken in a session must be reviewed or closed with `tally --abandoned`); the time pasted here. Evidence: `_count_rounds` called read-only on {review_receipt.py, finish SKILL.md} against 2,287 snapshots: 0.148 s without a session, 0.054 s with this session's id (2026-11-30).
- [x] The delta design (Alternative A) is filed to the task inbox with the review findings, its ID cited here: INBOX-429.

## Rollback Strategy

Revert the commit. No stored format changes.

## Related

- P1734 (tally, `--after` chains); P1735 (first-round vendor count); P1630 (GLM skips, evidence floor).
- decisions.md 2026-10-14 [process] "when to stop review rounds"; 2026-11-27 [technical] (P1734).
