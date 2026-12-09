---
status: qa
type: task
rank: 398
workstream: infrastructure
created_date: '2026-12-09'
tags: [ci, flaky-tests, push, git-ops]
disclosure: public
delivery_stage: ship
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
spec_review_hash: 2db495f0738092d9871866814e15af199aef781570978ce0013fa0fdd0a19fa7
spec_review_vendors: [gemini, openrouter]
---

# P1814: Pushes stop failing on flaky chat tests

## Problem

**Situation:** Since 2026-12-02 the unit-test job (`test`) is a required check on `main`, so every
`/push` waits on the full suite (~13 to 18 minutes) on its staging branch before it can land
(decisions.md 2026-12-02 [process]).

**Complication:** A few tests fail at random under CI load, so pushes that did not change them
fail. Read from the session transcripts of the last 7 days (2026-12-02 to 12-09): **8 `/push`
sessions stopped on `CI check failed: test`**. Seven failed on the known-flaky tests below, each
passing alone or on a fresh run. One (12-03) failed on a cluster of `p1725` tests and is not
classified here.

| Test | Failed pushes | Inbox |
|---|---|---|
| `src/tests/p1512-chat-ui.test.tsx` › "P1554: a window resized while scrolled up re-decides the jump-down button without a scroll (review fix)" | 12-04, 12-09 (the 12-09 push changed other tests in this file, not this one) | three inbox notes, first filed 2026-10-26 |
| `src/tests/p1512-chat-ui.test.tsx` › "offers Edit and Delete on my own message only; edit and delete call the service" | 12-09 | one inbox note (same file) |
| `src/tests/p1631-uat-publish-reveal.test.tsx` › "CONTROL: a search jump to an older message…" | 12-02, 12-04, 12-04 | an inbox note; cause fixed by P1786 on 12-04, no push failure since (re-measured below) |
| `src/tests/p1607-e2e-slot-lock.test.ts`, `src/tests/p1536-pending-unified.test.tsx` | 12-08 (once each) | p1607 has its own inbox note |

Each failure costs a second 15 to 20 minute CI run, a founder round-trip ("ok" to retry), and
often a lapsed push window the founder has to extend. Then in **6 of the 8** (and one other
session) the agent tried `push-docs --resume` first, which refuses (`no run state … Drop --resume
to start a normal run`) because a red check deliberately clears the run state. The refusal itself
is clear. The misleading text is the red-check message before it, which says the staging branch is
"left for inspection … the handle for the manual promote" and names no next step. A promote after
a red check is not a valid move. Agents then deleted the leftover branch by hand and started a
normal run. The plain run deletes that branch itself **when it re-pushes the same snapshot**
(`cmd_push_docs`, the "leaked by an earlier abort" block, keyed on `staging/doc-<snapshot sha>`).
When a commit lands in between, the snapshot and the branch name change, and the old branch is
left on origin.

The jump-down flake was diagnosed with a hypothesis on 2026-10-26 and filed three times. It was
never fixed, and it now blocks pushes.

> Founder framing, verbatim: "sometimes pushing stalls or needs to be redone or whatever. Can you
> analyze and tell me if there is something to be improved?"

**Question:** Remove the live flake causes so pushes stop failing on them, and make a red check's
recovery one obvious step.

## Appetite

Blast radius: one flow (the push pipeline) plus test code. No product code changes unless the
root cause is in the component, as P1786's was. Reversibility: git revert. Decision density: zero.
Approach and rejected options are already settled by the rulings below.

## Invariants

- Flakes are fixed at the cause, never retried until green. A required check is never made
  optional, skipped or auto-retried to get a push through (decisions.md 2026-12-02 [process],
  2026-10-26 [process]).
- A fix is proven by a stress reproduction (CPU burners plus parallel runs, the P1573 method)
  that fails before the fix, and by a control that still fails on a real defect
  (decisions.md 2026-10-26 [process]). Raising the global `findBy` timeout is rejected there.
- `--resume` keeps deleting and re-pushing the staging branch for a fresh full-range scan. No
  path may accept an earlier green run as a verdict on this push (decisions.md 2026-09-01
  [technical]). A red check still clears the run state. This spec changes what the tool *says*,
  not what it accepts.

## Solution

1. **Fix the two live `p1512-chat-ui` flakes at their cause.** For the jump-down test, start from
   the 2026-10-26 hypothesis (decisions.md 2026-10-26 [process]): `MessageList`'s ResizeObserver effect may not have registered its
   callback when the test fires the resize. Confirm it by instrumenting under stress before
   changing anything. For the Edit/Delete test (`findByText('better words')` empty after Save
   under load), find the timing dependence the same way. A fix may land in the test (wait on the
   real precondition) or in the component when the race is real for people too, as in P1786.
   Either way it must be a measured cause, not a longer timeout.
2. **Re-measure the p1631 CONTROL test under the same stress.** If it still fails, fix it in this
   spec. If it does not, record the measurement and close its inbox note.
3. **Make a red required check say what to do next**, in the red-check branch only
   (`rc_status == 2`). A CI timeout keeps its run state and its advice unchanged. The message
   names the failed check. When the failed check is the unit-test job, it also lists the failing
   test names if it can find the run for this SHA and read them (best effort; the check library
   exports no run id, so the lookup goes by commit; if it cannot, it prints the exact command
   that shows them). It replaces "left for inspection … the handle for the manual promote" with
   the next step: fix or file the cause, then re-run the same command. A re-run on the same SHA
   removes the leftover staging branch itself. If anything was committed since, delete it first
   with the printed `git push origin --delete <branch>` (itself a push, so it needs an active
   push window). `push-docs` and `ship-to-prod` each have their own red-check block (`git-ops.sh`,
   both `rc_status == 2` sites). Both print the same shape of message from one shared helper,
   with the command's own name. Only `push-docs` adds "without `--resume`", because
   `ship-to-prod` has no `--resume`. The `/push` skill's recovery section
   (`.claude/commands/slava/build/push.md`) is narrowed so `--resume` is named only for an
   interrupted run (timeout, lapsed push window, killed terminal), with a separate red-check
   line. The `--resume` refusal text is left as is.
4. **The three p1512 inbox notes were promoted into this spec at filing.** The p1631 note is closed
   when step 2 confirms the fix.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A stress pass hides a rarer flake (passes 80/80 but fails 1 in 500 in CI) | ACCEPT | The measurement is the bar set by the 2026-10-26 ruling. The red-check message (step 3) makes any later recurrence cheap to name and file |
| The failing-test lookup in `push-docs` needs network and `gh`, and may fail | MITIGATE | Best effort only. It never changes the exit code or the verdict. On failure it prints the command to run instead |
| Instrumenting `MessageList` for diagnosis leaks into the shipped code | MITIGATE | Diagnosis logging is removed before review. Only the fix ships |
| p1607 and p1536 failed once each and may recur | DEFER | Out of scope: one failure each, and p1607 has its own inbox note. Step 3 makes a recurrence quick to identify |
| The jump-down cause is not the 2026-10-26 hypothesis (the test's ResizeObserver stub keeps every callback, so an empty list is unlikely) | ACCEPT | The hypothesis is a starting point to test, not a fix. The Done-When reproduction decides |

**Non-Goals**
- Do NOT make any required check optional, path-filtered or retried (Invariant 1).
- Do NOT skip unit tests on docs-only pushes. 23 test files under `src/tests/` reference `docs/`
  or `features/` paths, so a docs change can break a test.
- Do NOT change the CI poll, `main.lock`, the privacy stamp or push-window handling.
- Do NOT fix the p1607 or p1536 tests here.
- Do NOT raise vitest's global `testTimeout` or the global `findBy` timeout. A longer wait on
  one specific call is allowed only when the measurement shows that call is starved, not racing.

## Done-When

Stress evidence is recorded in this spec as an evidence line per test: the exact command (CPU
burners, parallel runs, or a full-suite run with limited workers), the run count and the
pass/fail count, before and after.

For each of the two p1512 tests, one of two outcomes ticks its box. (a) It fails under a stated
reproduction before the fix (rate recorded) and passes every one of at least 80 runs of the
same reproduction after it. (b) Neither the single-file stress method nor a full-suite run with
limited workers reproduces it. The measurement is recorded, no code changes for that test, and
its note is re-filed to the task inbox with the measurement, so it is not lost.

**Reproduction used for every stress line below (P1570 method):** 22 `yes` CPU burners (killed by a
trap; `pgrep -x yes` was 0 after each run) plus 8 parallel `npx vitest run
src/tests/p1512-chat-ui.test.tsx` per round (12 parallel in the diagnosis rounds), on a machine already
at load ~11 on 11 cores. Logs were kept in the build session's scratchpad.

- [x] P1554 jump-down test: outcome (a) or (b) recorded.
      **Outcome (a).** Before: 1 failure in 80 file runs, and 1 more in 144 instrumented runs (2 of
      224, ~1%), each `Unable to find an element by: [data-testid="jump-down"]`. **Cause, from the
      ordering trace of the failing run:** the test fired the resize while the only registered
      callback belonged to another, empty list on the page; this list registered its observer in a
      passive effect one step later. The scroller exists only in the `ready` state
      (`MessageList.tsx:294-301`), so the race is test-only and `MessageList` is unchanged. **Fix:**
      the stub records observed elements and the test waits until the scroller is observed
      (`src/tests/p1512-chat-ui.test.tsx:1366-1373`); no timeout changed. After: 80 of 80.
- [x] Edit/Delete test: outcome (a) or (b) recorded.
      **Outcome (b).** 0 failures in 304 stressed file runs and 0 in one full-suite run under the
      burners (`npx vitest run --maxWorkers=2`, 2850 s: 1375 files, 19576 tests, 0 failed). No code
      changed; re-filed to the task inbox with these counts (Edit/Delete note, due month).
- [x] A control for each test fixed under (a) still fails when the behaviour it checks is broken (e.g. the
      jump-down button never rendered), shown by its failing output.
      Changing `{(away || newCount > 0) && (` to `{false && (away || newCount > 0) && (` in
      `MessageList.tsx`: `FAIL … P1554: a window resized while scrolled up … Unable to find an element
      by: [data-testid="jump-down"]`, `Tests 1 failed | 215 skipped`; reverted exactly, then the
      whole file 216 passed.
- [x] The p1631 CONTROL test's stressed result is recorded. If it still fails, its fix meets the
      same bar.
      40 of 40 stressed file runs pass, and 12 of 12 quiet runs (it failed 2 of 6 quiet runs
      before P1786's 2026-12-04 fix). No fix needed; its inbox note is closed.
- [x] A red required check in `push-docs` and in `ship-to-prod` prints the failed check, the next
      step naming its own command (and "without `--resume`" for `push-docs` only), and the
      staging-branch delete command, plus the failing test names (or the command
      that shows them) when the check is the unit-test job. Proven by a shell canary that stubs
      the CI poll and `gh` (no live push): unit-test red, other-check red, and test-name lookup
      failing. It is shown failing before the change.
      `scripts/test-p1814-red-check-guidance.sh`: 71 passed, 0 failed. Against the scripts before
      the helper: exit 1, 6 failed; against the first review round's version: exit 1, 20 failed
      (among them the two real-world defects below). On 5 real failed staging CI logs the lookup
      prints the exact failing test each time. Review found and fixed two defects no fake caught:
      `gh` (Go) ignores the SIGALRM a bare `alarm; exec` sends, so the time bound now forks and
      sends SIGTERM (stopped at 3 s against a proxy that never answers; the old one ran on past
      12 s); and `gh run view --log-failed` prints colour codes as the literal text `^[`, which
      the first version never stripped, so it matched 0 names on real logs.
- [x] In the same canary, both red paths keep their exit code, `push-docs` still clears its run
      state, including when the test-name lookup fails, and a CI timeout still keeps its run
      state and its existing message.
      Canary (g) extracts both red-check blocks from `git-ops.sh` and executes them with `die` and
      `git` stubs: each exits 1 via `die "CI check failed…"`, push-docs removes its run state
      (now before the network lookup, so a Ctrl-C there cannot leave it), and neither runs any
      `git` command. The timeout branches are untouched (`git diff main -- scripts/git-ops.sh` shows
      no change in them; canary counts their text in both commands).
- [x] `/push`'s recovery section names `--resume` only for an interrupted run, and has a separate
      red-check line: fix or file the cause, then re-run without `--resume`.
      On `main` (skill files land there): `.claude/commands/slava/build/push.md`, commit
      `ef1a3e9fa` (blob `c4f9eb3c6`); reviewed in two rounds (Gemini, GLM).
- [x] The full unit suite and the existing `git-ops` shell suites that cover push-docs
      (`scripts/test-push-snapshot-pinning.sh`, `scripts/test-p1290-required-checks-poll.sh`) pass, and the
      p1631 inbox note is closed if step 2
      confirmed the fix.
      Shell suites: pinning 34/34, p1290 59/59, P1814 canary 71/71. Full unit suite on the final
      tree, on a saturated machine (3031 s): 19574 passed, 2 failed, both in
      `src/tests/p1607-e2e-server-wide-detector.test.ts` (15 s and 113 s tests), which this branch
      does not touch; that file alone then passed 36/36. Load-sensitive, same family as the
      existing p1607 note, not caused here. p1631 note closed on `main` (`cbafa73d1`).

## Alternatives Considered

- **Skip unit tests when a push only changes docs.** Would turn most pushes from ~15 min into ~2
  min. Rejected: 23 test files reference `docs/` or `features/` paths, so docs-only is not test-safe.
- **Auto-rerun the failed CI job once.** Rejected by the 2026-12-02 and 2026-10-26 rulings: it
  hides the flake class, and the 2026-09-01 ruling forbids accepting a run other than our own
  fresh full-range one.
- **Quarantine the flaky tests.** Rejected: they guard shipped chat behaviour (P1554 jump-down,
  message edit/delete), and quarantine is the "never fixed" state these notes already sat in.

## Rollback Strategy

Plain `git revert` of the fix commits. No data, schema or deploy changes.

## Related

- [p1786](done/2026-06-10/p1786_publish_reveal_jump_test_flakes_in_ci.md): the same push-blocking
  pattern for the p1631 test, fixed at the cause in `MessageList`
- [p1789](p1789_chat_jump_to_hidden_message_does_nothing.md): open, touches `MessageList` jumps
- Promoted from the task inbox, 2026-12-09 (three notes on the p1512 flakes and one on p1631)
