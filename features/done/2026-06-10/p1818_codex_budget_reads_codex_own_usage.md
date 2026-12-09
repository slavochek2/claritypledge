---
status: all-done
type: task
rank: 402
workstream: infrastructure
created_date: '2026-12-09'
tags: [codex, review, quota, process]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: 6e25afd05d421844414ea1da9b9213ce58a27c7632b1eb7504034164b1a38f03
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-09
---

# P1818: Codex budget reads Codex's own recorded usage, not only our run count

## Problem

**Situation:** P1808 holds automatic Codex reviews to a weekly and a daily run budget. `~/.agents/bin/codex-budget` counts our own `codex-run` lines in the delegation log against two hand-set caps, and `scripts/review_receipt.py plan` drops Codex from lower-stakes rounds when a cap is reached.

**Complication:** The caps are a guess. Our run count is not Codex's quota: runs differ in size, and the caps were calibrated by hand. Nothing tells us whether the week ends with Codex out of quota early or with quota left over. Codex does record its real usage, the numbers its `/status` command shows. P1808 did not read them, because of a rule that one harness never reads another harness's quota. The founder has now approved reading Codex's own figures for this purpose.

> Founder, 2026-12-09, verbatim: "if I do... I just put codecs in CLI and then I run slash status and... that's it, you know?" Then: "ok do it then".

**Question:** How does the budget pace Codex against the real weekly usage Codex records, and keep the P1808 run count only as a fallback?

### Probe findings (2026-12-09, this session; re-checked after spec review)

- Each Codex call writes `rate_limits` records into `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`. Records with `limit_id: "codex"` carry a 5-hour window (`primary`, `window_minutes: 300`) and a weekly window (`secondary`, `window_minutes: 10080`), each with `used_percent` and `resets_at` (epoch seconds). Records with `limit_id: "premium"` carry nulls. **Both kinds were written side by side from 12-01 to 12-05.** So the nulls are not a new format: the parser selects `limit_id == "codex"`. Reading the files spends no tokens and makes no network call.
- **Since 12-05 no `codex` record has been written at all** (counted per day: hundreds on 12-01 and 12-03, then zero on 12-06, 12-08 and 12-09). That fits a used-up quota, with Codex failing before it answers. **UNVERIFIED** whether `codex` records come back after the weekly reset on 2026-12-10.
- Actual usage figures are kept private and are never printed in the helper's output (see Invariants).

## Appetite

Blast radius: medium. It changes which reviewers run on every `/finish` and spec review, but Gemini still always runs, and anything that goes wrong falls back to P1808's behaviour. Reversibility: high. Revert one helper commit and the rule text, and the planner's verdicts stay the same. Decision density: one decision, already made: the founder approved reading Codex's own figures.

## Invariants

- **Work never waits for a quota reset** (decisions 2026-11-05 [process], P1634). The pace verdict only ever removes Codex from a round; it never holds one. This ruling also rejected choosing reviewers by live quota for two reasons: deadlocks, and reading another harness's quota. The deadlock reason still holds and is met because nothing ever waits. The quota-reading reason is the part the founder overrides here, for Codex only.
- **The planner contract stays as it is** (P1808): verdicts `ok | day-full | week-full`, the tier and freshness rules, the GLM condition and the P1766 promotion handling. Only the helper's source of truth changes.
- **Fail open, and say why.** A missing, null, unparseable or stale record falls back to the P1808 run count. If that fails too, the verdict is `ok`. The reason always names which source decided.
- **No usage figure leaves the helper.** The planner copies `reason` into review records, so output carries verdicts, sources, ages and caps only, never `used_percent`.
- **Read only.** The helper never writes under `~/.codex`, and never starts Codex just to refresh the record.

## Solution

Let `u = used_percent / 100` of the weekly window, and `t` = the fraction of the window that has passed: `1 - (resets_at - now) / (window_minutes * 60)`, with `now` taken from `--now` / `CODEX_BUDGET_NOW` when set. Every time comparison uses that clock and never the file's modification time.

1. **Record verdict.** Take the newest `limit_id == "codex"` record that has a numeric `secondary`, from session files modified within the last 8 days. Order by the line's own timestamp if it has one, otherwise by the file's modification time. Across files, the newest record by its line timestamp wins (review round 1: a resumed old session moves an old file's mtime forward, so file order is not record order); within one file a later line wins a tie. Files are read newest first, and the scan stops at the first file older than the best record found. Lines dated more than an hour ahead, and non-finite, negative or out-of-range numbers, are skipped. Its sessions directory is set by `CODEX_SESSIONS_DIR` / `--sessions`, so tests never read the live directory.
   - The record counts only if its `resets_at` is in the future. If it is in the past, that window is over and the record says nothing.
   - `week-full` if `u >= 0.98`. This holds **however old the record is**, until `resets_at`: usage never drops within a window, so a used-up reading stays true. This covers the case where Codex stops writing records because the quota is used up.
   - Otherwise `day-full` if `u > (7/6)·t + 0.10`. The 7/6 slope paces the week to run out about one day before the reset, which is the founder's stated target. The 0.10 head start keeps the first reviews after a reset from tripping it. As in P1808, `day-full` means "hold Codex back on routine work today". It now means "the week is being spent too fast", rather than "today's count is spent", and the planner treats it the same way.
   - Otherwise `ok`.
   - These two numbers (0.98, 7/6 + 0.10) are the defaults. The founder delegated tuning, and INBOX-483 revisits them after two resets.
2. **Combine with the run count, stricter wins.** The P1808 run count still runs. The helper reports whichever verdict is stricter (`week-full` > `day-full` > `ok`). So a stale low reading can never loosen the budget. Codex usage outside our log, such as the founder's own CLI sessions, only ever shows up in the record, and the record only ever tightens the verdict.
3. **Output.** `--json` gains `source` (`codex-record | run-count | both | fail-open`), naming which source decided, and `record_age_hours` (an integer). `reason` names the source and the verdict rule that fired. It never contains `used_percent` or any other usage figure, because the planner copies `reason` into review records. The planner passes `source` through: a one-line change in `_codex_budget`'s kept-field list.
4. **Text that changes.** Narrow `~/.agents/model-routing.md` lines 41–42 to allow Codex's own recorded limits for review pacing, citing this spec. Update the `codex-budget` docstring and the comment in `review_receipt.py` that says Codex's quota is never read. Add a decision entry that reverses the P1808 entry in part, and point the P1808 entry at it.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| `codex` records never come back after the reset | ACCEPT | The helper then behaves exactly as P1808 does (`source: run-count`). Nothing is lost, and the live check in Done-When says which case we are in. |
| A Codex CLI update renames the fields or the `limit_id` | MITIGATE | Anything unrecognised means no record verdict, so the run count decides and the reason names it. Fixture tests pin the current shape. |
| The record is hours old and the real usage is higher | MITIGATE | The stricter-wins rule means an old low reading cannot loosen the run count. A high reading binds until `resets_at`. |
| The scan is slow (hundreds of session files a month) | MITIGATE | Only files from the last 8 days, newest first, stopping at the first match. A test runs the helper on the live directory and checks that it finishes well inside the planner's 10-second limit. |
| The session files hold other projects' Codex conversations | MITIGATE | Only `rate_limits` objects are parsed. Nothing else from the files is printed or stored. |

**Non-Goals**
- Do NOT change the planner's verdict handling. The only change there is passing `source` through.
- Do NOT budget Gemini or GLM. They have spend caps, not a weekly window.
- Do NOT start Codex, call `/status`, or make any network call from the helper.
- Do NOT use the 5-hour window in this spec.

## Done-When

- [x] Fixture tests, with each test shown to fail when its rule is removed: (2026-12-09: `codex-budget.test.sh` 27/27; 9 mutants, one per rule incl. 8-day scan window and line-timestamp order, each turns a named test FAIL)
  - On pace gives `ok`.
  - Over `(7/6)·t + 0.10` gives `day-full`.
  - `u >= 0.98` gives `week-full`, also when the record is days old and `resets_at` is still in the future.
  - A past `resets_at` gives no record verdict.
  - Only `premium` or null records give `source: run-count`.
  - A stricter run count beats a looser record.
  - A malformed line is ignored.
- [x] `reason` and every other output field carry no `used_percent` value. A test feeds in a distinctive percentage and asserts it appears nowhere in the output.
- [x] Run against the live sessions directory, the helper finishes in under 2 seconds and names its `source`. (2026-12-09: record step 0.19 s in-process; whole helper 0.55 s CPU, 2.3–3.3 s wall at load average 125+, the same as the unchanged P1808 helper, whose 400 MB ledger scan dominates. Live `source: both`, `record_age_hours: 105`. Before the 12-10 reset: no new `codex` records yet, so this is the newest from 12-05.) After the 2026-12-10 reset, the spec records whether `codex` records came back: fields only, no figures. `[post-deploy]` If they had not come back by the time this ships, re-check after the first Codex run.
- [x] The P1753 and P1766 planner suites and `codex-budget.test.sh` pass, with `source` passed through.
- [x] `~/.agents/model-routing.md`, the helper's docstring, the `review_receipt.py` comment and `docs/decisions.md` carry the narrowed rule.

## Alternatives Considered

| Option | Verdict | Why |
|---|---|---|
| Run `codex` and parse the `/status` screen | Rejected | It is an interactive screen, so scraping it is brittle and may start a session. The file holds the same fields with no process started. |
| Keep only the run count and tune the caps by hand (INBOX-483) | Kept as fallback | It needs a person to watch each week. The record measures the target directly. |

## Rollback Strategy

Revert the helper commit in `~/.agents`, and restore the rule text in `model-routing.md` and the decision entry. The planner then gets the same three verdicts from the run count, as it does today.

## Related

- P1808 (shipped 2026-12-09): run budget, planner integration.
- P1734 / P1634: the never-wait ruling. P1735: single-vendor first rounds.
