---
status: all-done
type: task
rank: 374
workstream: infrastructure
created_date: '2026-12-03'
tags: [finish, review, receipt, stopping-rule]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
spec_review_hash: 1ad88b0b7887fe6471b11bbfead2f8cc4fadbc517a9a46acf92bbf3289577512
spec_review_vendors: [codex, gemini, openrouter]
completed_at: 2026-12-03
---

# P1766: Review rounds stop by evidence, not by asking the founder

## Problem

**Situation:** Since 2026-11-30 the review tool stops a long review loop and asks the founder to continue, ship or stop (P1743, round 10; P1753 lowered it to round 5).

**Complication:** The founder cannot judge the question. From 2026-11-30 to 2026-12-03, 17 review questions were answered; 16 carried a recommended option and it was picked every time. Work waited about 6 daytime hours plus one night on the "review more" answers. The loops still ran to 28 (P1758), 37 (P1725, several builds) and 50 rounds (P1744).

> "I have no basis to deny anything. So it costs only time for me to approve. [...] This cap didn't change anything."

Three causes, each read in the code or the tally store:

1. A fix voids the receipt (`cmd_write` refuses changed files), so every fix forces a round, and almost every round finds something to fix.
2. Nothing separates a confirmed serious bug from a claim. P1758 recorded 58 HIGH claims as `unverified` and fixed on.
3. Document wording counts as a defect. In P1744, verified code findings had all but ended by round 21; rounds 22 to 48 were almost all wording in the spec's Cost Budget.

**Question:** what decides that a loop is finished, if not the founder?

## Appetite

Blast radius: high, every future build passes through this tool. Reversibility: high, scripts and skill text only (`git revert`). Decision density: low, the founder approved the rule on 2026-12-03 ("ok - do we need to review this decision before implementing? if so do, then implement, kdd, ship, commit").

## Evidence: replay of the recorded rounds

210 reviewed `finish` rounds, 33 chains, 2026-11-26 to 2026-12-03T05:52:31Z. A chain is rounds linked by the tally's `after`. "Missed" = verified HIGH findings, outside prose, recorded after the rule would have finished the job.

| Rule | Rounds | Missed |
|---|---|---|
| none (what happened) | 210 | 0 |
| **this rule** | **127, plus at least 19 it adds to jobs that stopped with fewer than two clean rounds** | **7** |

Under this rule 14 chains finish early and 1 is held at round 10 (its 4 later bugs are held, not shipped); 18 stopped sooner than the rule allows and need more rounds. Earlier runs on 207 rounds: stop at 5 missed 40, stop at 10 missed 6, one clean round missed 38.

P1758 by hand: its agent recorded almost every HIGH as `unverified`. Read literally, the rule finishes it at round 6 (rounds 5 and 6 hold only unverified HIGHs outside Tier 3). If the agent had checked the claims as rule 2 demands and all had held, it is held at round 10. Which one is unknown. Rounds 18 and later were all one extra (a one-tab rule) that a server check already covered.

Limits: one week; severity and `verified` are self-declared; a later finding may have been created by a later fix.

## Solution

**The rule (founder, 2026-12-03).**

1. **Two clean reviews in a row finish a job.** Clean = Gemini or Codex ran and the round holds no counted serious (HIGH) bug. MEDIUM and LOW findings of the first may be fixed; those of the second are written down.
2. **A serious bug counts if it was reproduced.** Any finding a reviewer rated HIGH carries `why` (20+ characters): how it was reproduced and how a person hits it in normal use, what was tried, or the disproof. Verified HIGH counts. Unverified counts on Tier 3 files only. A claim nobody can hit in normal use is recorded lower; security and lost data never are.
3. **A counted bug stays open** until `resolve --as fixed|disproved --how TEXT`. `write` refuses while one is open. Only the founder can accept one (`waive`, unchanged).
4. **Documents get one review.** Prose findings never count. The skills leave prose out of later code snapshots; `write` still requires every file it records to be unchanged.
5. **Same file three rounds in a row: remove before redesign.** The tally prints a notice; nothing is blocked. The agent asks: did the founder ask for this part, does something else already cover it, would a person hit it? An unrequested, covered extra is removed and the founder is told.
6. **Round 10 is the limit.** If the last round was not clean or a bug is open, HOLD: one product question, cut that part or delay. The answer gives a fresh budget of ten.

**Mechanism** (`scripts/review_receipt.py`). One stop, one override, nothing stored in a chain.

- Prose: a `.md` file with no dot-directory in its path, not named `CLAUDE.md`, `AGENTS.md`, `GEMINI.md` or `SKILL.md`. A HIGH naming a prose file counts unless that file is in its snapshot. A prose-only snapshot (spec reviews) is untouched by this spec.
- A snapshot taken by this version is marked `rule: p1766`; older snapshots are ignored.
- **A job's rounds** = reviewed `finish` tallies of marked snapshots in the same worktree, sharing a non-prose file, at most 30 days old, newer than the last receipt among them (or founder waiver), any session or branch. Computed on demand. So a receipt ends a job, and a later lint edit, UAT change or rebase starts a new one with no flag.
- INCOMPLETE = neither Gemini nor Codex ran: neither clean nor dirty, not counted toward 10, unless it holds a counted HIGH. If neither can run, the skill stops and tells the founder (as today).
- `snapshot` exits 3 (empty stdout, nothing written) only on HOLD: 10 or more counted rounds since the last held answer, and the last not clean or a HIGH open. `--after-hold "<founder's answer>"` (20+ characters, saved) lifts it. `--continued-to` exits 2 and names the new flag.
- `write`, for a marked snapshot with code, also refuses when: the tally is not `finish`; a newer round of the job exists; the last two counted rounds are not both clean; the earlier of them lacks a non-prose file of this snapshot (so another job's round cannot be borrowed); or a HIGH is open on one of its files, or on a file outside the snapshot that raised it. A removed file can be resolved as fixed.
- A HIGH's id is printed by `tally`. `resolve --snapshot S --id ID --as ... --how TEXT` writes `.review-resolutions`. `disproved` makes its round clean; `fixed` does not. The round count starts again only through a receipt, a waiver or a held answer.
- `tally` and `resolve` print the verdict: FINISH, CONTINUE, HOLD, INCOMPLETE.
- `plan --round freshness` adds Codex on Tier 2 and 3 when the previous round had none. A finish without Codex is listed "Gemini only" and allowed (never-wait ruling).
- The yield report lists jobs, endings, held answers, and every HIGH lowered, dropped or unverified with its `why`.

**Skills** (`/finish`, `/create-spec`, `/dev`, `/fix`, mirrors): follow the verdict; fix confirmed serious bugs without asking; re-run a failed reviewer once, then record it and continue. The founder is asked only on HOLD, when users would notice a removal, when a fix changes agreed behaviour, or when neither Gemini nor Codex can run.

**After 30 days (inbox note, `due: month`):** for each serious bug found after release in work finished under this rule, did it stop too early? Read every held answer and every lowered HIGH. One yes tightens the rule.

## Invariants

- A receipt means an independent Gemini or Codex review read exactly this content (P1505, P1630).
- The agent never waives (P1505). Never wait for a reviewer's quota (P1634).
- A missing or unreadable tally never counts as a clean round (P1743).
- Refusals go to stderr with a non-zero exit; nothing is written (P1744, P1753).

## Alternatives Considered

- Keep asking (no information in the answers), stop at 5 (40 missed), one clean round (38 missed), no limit (two jobs used 78 rounds).
- A stored chain with DONE and SIMPLIFY stops and a general override: rejected in spec review, each opened new gaps.
- Any reviewer HIGH blocks until the founder agrees: puts the founder back in the loop.
- Delta-only reviews: separate.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Reverses the P1753 and P1743 asks | ACCEPT | Founder decision, 2026-12-03 |
| An unverified or lowered HIGH was real | ACCEPT | Founder rule 2; `why` is kept and read after 30 days |
| A renamed file or a move to another worktree starts a new job | ACCEPT | Content with no receipt still blocks at the Stop hook |
| A round recorded as abandoned hides it | ACCEPT | Already possible |
| Small jobs run one more round; a fix after the second clean review means two more | ACCEPT | Net 210 to about 146 |
| A tiny job shares a file with an older unfinished one | ACCEPT | It borrows a clean round only if that round covered all its files |

**Non-Goals**
- Do NOT change first-round rosters, tiers, the GLM gate, the Stop hook, ship gate 2.7, or the spec-review flow beyond removing its round-5 ask.

## Cost Budget

Metered: Gemini `gemini-4-carbon`, $4.00 input and $20.00 output per 1M tokens from 2026-12-01 (registry row "Gemini API"). Codex, Opus and GLM use their existing lanes and are called in no new place except the Codex freshness round (subscription, no price per call). No users, egress, log lines or database calls: scripts run locally. Size of one review: 50,000 input and 3,000 output tokens, near the 90th percentile of 251 recorded prompts (176,086 bytes / 4 = 44,000 tokens; median 54,292 bytes / 4 = 13,600). Hidden thinking tokens are not reported and not counted.

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | 0 | 0 (no timer; a round runs only when an agent asks for one) | 0 (the suites call no vendor) |
| Egress, log lines | 0 | 0 | 0 |
| Gemini tokens x price | 0 | one round: 0.05 x $4.00 + 0.003 x $20.00 = $0.26 | 0 |

Per job: shortest 2 rounds x $0.26 = $0.52; longest before the founder is asked 10 x $0.26 = $2.60, then $2.60 per held answer. One re-run per failed review doubles a round at most: 2 x $0.26 = $0.52.

1. **Fits today?** Yes. The replayed week falls from 210 rounds x $0.26 = $54.60 to about 146 x $0.26 = $37.96, so it reduces net traffic. Monthly = rounds per month x $0.26, inside the spend already accepted.
2. **Fits at 10x?** Ten times the jobs cost ten times as much under either rule; this one stays below the old one.
3. No upgrade needed.

## Known limits (code review, 2026-12-03)

Accepted, with the reason in the tally: a renamed file or another worktree starts a new job; a reused worktree slot or a second session sharing a file can lend or add a round; an open bug is read for 30 days; a file left out of a later round gets no receipt; the same path in two repos of one snapshot shares a bug (it blocks, it never ships); file name case on macOS; an untallied round of another session; a receipt for one file ends the rounds of a wider job; an unrelated commit lets `resolve --as fixed` pass; a bug recorded after the receipt (2 of 1,013 receipts had a later tally, none of those with a verified HIGH) takes the receipt back, but not one in another repo, not if it lands within the same instant as `write`, not the `/ship` stamp (gate 2.7 is a non-goal; the line says do not ship), and rounds already recorded may count.

## Rollback Strategy

Revert the commits. New fields are optional; older scripts ignore them.

## Done-When

Proven in `scripts/test-p1766-stop-rule.sh` unless named otherwise.

- [x] The suite passes (154 of 154), and fails against the pre-change script (59 fail, 21 pass; control: the new script in the same folder passes 154)
- [x] Two clean rounds: FINISH, `write` works. One: refused. After a receipt, one new clean round is refused again
- [x] A finding a reviewer rated HIGH without `why` is refused, in any state or lowered
- [x] Verified HIGH, or unverified on Tier 3, counts; unverified elsewhere does not
- [x] Re-reviewing identical bytes does not close a HIGH; `resolve` does; `disproved` cleans its round, `fixed` does not
- [x] A removed file can be resolved and the job finished
- [x] An older clean round, a `spec` tally, or a borrowed round lacking a file cannot authorise `write`
- [x] A new session or branch name does not reset the rounds
- [x] Prose: a HIGH in a `.md` doc counts for nothing; one in `CLAUDE.md`, a `.claude/` skill, or a file outside the snapshot counts
- [x] A spec-only snapshot is never stopped and its receipt behaves as before
- [x] HIGH in the same file three rounds in a row prints the notice and blocks nothing
- [x] Round 10 not clean: the next snapshot exits 3, empty stdout, nothing written; `--after-hold` lifts it for ten rounds; round 10 clean is not held
- [x] INCOMPLETE is never clean and not counted
- [x] `--after-hold` under 20 characters and `--continued-to` exit 2
- [x] `plan --round freshness` adds Codex after a round without it (Tier 2 and 3)
- [x] The `/finish` sequence runs end to end: HIGH, fix, resolve, clean with a MEDIUM, fix, clean, write
- [x] P1505, P1634, P1734, P1743, P1753 and yield-report suites pass (103, 42, 354, 102, 124, 113), changed only where the old rule was assumed. `test-p1664` was broken by the change, found in review, and fixed
- [x] Skills and mirrors contain none of: `continued-to`, `Round STOP`, `all HIGH / select / skip`, `go to the founder rather than another round`
- [x] Yield report shows the stop-rule section
- [x] Inbox note for the 30-day check exists (INBOX-450); small findings left unfixed are in INBOX-451

## Related

P1505, P1630, P1634, P1734, P1743, P1744, P1753, P1758 (evidence). Rulings read: 2026-10-14 "when to stop review rounds", 2026-10-28, 2026-11-05 never wait, 2026-11-30 P1743, 2026-12-01 P1744, 2026-12-02 P1753.

Spec review (2026-12-03): round 1 Gemini, GLM, Codex, Opus, 4 of 4, 21 of 23 upheld; round 2 Gemini, GLM, Codex, 3 of 3, 13 of 16 upheld. Codex and GLM rejected round 2; the stored chain, the DONE and SIMPLIFY stops and the general override were removed as a result. No third review of the document (rule 4); the code review covers the built thing.

Code review (2026-12-03), under this rule: rounds 1 to 5 held 5, 5, 2, 0 and 0 counted serious bugs, so it finished at round 5. Reviewers: 4 of 4, then 2 of 2 in each later round. The `/dev` steps were run by hand in a worktree, not through the skill.
