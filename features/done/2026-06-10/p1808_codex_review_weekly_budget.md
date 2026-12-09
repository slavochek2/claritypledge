---
status: all-done
type: task
rank: 395
workstream: infrastructure
created_date: '2026-12-09'
tags: [review, codex, finish, budget]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: medium
driver: anomaly
spec_review_hash: c1de6305399fc16faf53a58fa073fc9692884e6afaea2b725443163fb11a73d8
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-09
---

# P1808: Spread Codex reviews across the week with a run budget, so Codex is not gone for days

## Problem

**Situation:** The review planner (`scripts/review_receipt.py plan`, P1753) adds Codex to Tier 2 and Tier 3 first rounds unless Codex built the change, to Tier 1 when GLM is skipped for disclosure, and to a second clean round (P1766). Almost all Codex usage is these automated reviews; interactive Codex use is negligible.

**Complication:** The Codex plan's weekly limit has filled every week since early November, in December within the first two days of the window, which leaves Codex unavailable for the remaining five or so. Measured demand is well above what one weekly window holds (figures kept private: `.private/docs/reviews/codex-review-budget-calibration.md`). While Codex is out, first rounds rest on Gemini alone, the failure P1735 describes. Codex earns its place: when its quota returned it has found what the other reviewers missed (decisions 2026-11-05), and a regex count, unverified per finding, puts a high or blocking label in most of its outputs.

**Question:** How do we spend the weekly Codex allowance evenly, so it lasts to the end of the window (running out a day early is acceptable), without reading Codex's quota from a Claude session and without making work wait?

> Founder framing, verbatim: *"it's okay if we run out just you know one day before but now we run a lot out so I don't want to [upgrade] codex subscription yet"* and *"I trust you to make these decisions."*

## Appetite

Blast radius: medium. It changes which reviewers the planner lists, for every `/finish` and spec review. Reversibility: high (one commit per repo; setting the caps very high restores today's behaviour). Decision density: zero. The founder delegated the calls, and the budget numbers come from measurement.

## Solution

1. **Our own ledger, not Codex's quota.** `~/.agents/bin/codex-budget` counts the `codex-run` header lines `ask-model` writes as it starts each Codex call (refused payloads exit earlier and are not counted) in `~/.agents/logs/delegation.log`, over a rolling 7 days and a rolling 24 hours. The log is several hundred MB and append-only in time order, so it reads backwards from the end and stops once past the 7-day window. It compares the counts with `CODEX_REVIEW_BUDGET_WEEK` (just under one window's measured capacity) and `CODEX_REVIEW_BUDGET_DAY` (the weekly cap divided by six, so a steady week runs out at most about a day early, the founder's stated tolerance) in `~/.agents/model-defaults.env`. `--json` prints the verdict (`ok`, `day-full` or `week-full`; `week-full` wins when both are over), both counts, both caps and a reason. Each cap is enforced on its own; a cap that is absent or malformed (the file's strict `KEY=digits` form, decisions 2026-11-26) is named in the reason, never silently ignored. `0` is a valid cap meaning no automated Codex. An unreadable log or no usable cap gives `ok` with the reason, which is today's behaviour. Times are UTC throughout.
2. **Tests stop counting as runs.** `codex-review.test.sh` runs stubbed Codex with the real `$HOME`, so its runs land in the real log; the other suites use a fake `$HOME` or never reach Codex. `ask-model` gains an `ASK_MODEL_LOG_DIR` override (`codex-review` `exec`s `ask-model`, so it passes through), and that suite sets it to its scratch directory. The same suite then runs `codex-budget` against its own scratch log and checks the count equals the stub runs it made, so a change to the header format fails a test instead of quietly counting zero.
3. **The planner reads the verdict.** It runs the helper with a 10-second timeout; a missing helper, a timeout, a non-zero exit or unreadable output gives `ok` with that reason. `--codex-budget ok|day-full|week-full`, or `REVIEW_PLAN_CODEX_BUDGET` in the environment, overrides it, and the reason then says which override was used. An invalid `--codex-budget` exits 2; a blank environment value counts as unset, and an invalid one is ignored with a warning and named in the reason, so a stray export never stops `/finish` at the planner. A helper set through `REVIEW_PLAN_CODEX_BUDGET_BIN` is named in the reason too. Every test that runs `plan` (`scripts/test-p1753-review-plan.sh`, `scripts/test-p1766-stop-rule.sh`) sets the variable, so no case reads the live ledger. Plan JSON always carries `codex_budget` (`verdict`, `reason`, and the counts when the helper ran). The budget is applied last, after `_compute_roster` and the P1766 promotion, to whatever `run` holds:
   - Only a Codex the roster would otherwise run is removed. When Codex was not going to run, its existing outcome (`not triggered`, `skipped (same-vendor builder)`, `skipped (freshness diet)`) is kept.
   - `day-full`: Codex is removed only on Tier 1 or 2, never on a freshness round where Codex re-checks a high finding of its own (`--high-finders` includes `codex`), and only when GLM is also in the run, or when Codex was promoted by P1766 after a round GLM reviewed. The second case matters: without it the cap would only move Codex from a job's first round to its second, since P1766 adds Codex back to a freshness round whose previous round had none. So a capped day never leaves a job with only Gemini. Outcome: `skipped (codex daily budget)`.
   - `week-full`: Codex is removed from every round. Outcome: `skipped (codex weekly budget)`.
   - Gemini still runs on every round, so the P1630 evidence floor is unchanged.
4. Manual `codex-review` calls, and the Gemini-failed fallback, are not gated. They still count in the ledger.

## Alternatives Considered

- *(Adopted later by P1818, 2026-12-09, founder-approved: the budget now also reads these records.)* **Read Codex's own `rate_limits` from `~/.codex/sessions`.** This is the most accurate reading, but it was rejected by two rulings: 2026-11-05 (P1634, "reviewers chosen by live quota … reads another harness's quota") and 2026-12-02 (P1753, "live quota-aware dynamic routing (violates `~/.agents/model-routing.md`)").
- **Lower reasoning effort.** Already `low` on nearly every run; nothing left to save.
- **Trim payloads.** The largest tenth of runs is about a quarter of spend; small gain for review quality risk.
- **A weekly cap without a daily cap.** A heavy day would still spend the week in a day and leave Codex unavailable for the rest. That failure is what this spec removes.
- **Upgrade the plan.** The founder declined for now.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Ledger window is rolling; Codex's window is fixed from first use | ACCEPT | A rolling 7-day cap below capacity bounds every 7-day span, the fixed one included |
| Capacity per run drifts (bigger payloads, new model) | MITIGATE | Caps live in one env file. Re-measuring is a manual analysis by the founder or an agent he asks; nothing reads Codex's quota automatically |
| A Tier 1–2 bug Codex would have caught slips on a capped day | ACCEPT | Today such bugs slip for ~5 days a week while Codex is out; this trades that for capped hours, and only on rounds GLM also reviews |
| Interactive Codex use shares the quota and is not counted | ACCEPT | Measured at a few percent; the weekly cap leaves headroom |
| Reverses in part P1753's rejection of "live quota-aware dynamic routing" | MITIGATE | Done on the founder's 2026-12-09 instruction to tune when Codex reviews trigger so the quota lasts the week (quoted in Problem). Keeps `model-routing.md`'s rule by never reading `~/.codex`, and P1634's by never waiting. `/kdd` records the reversal |
| `week-full` leaves GLM-skipped first rounds, and freshness rounds (including Codex's own HIGH re-check and the P1766 promotion), on Gemini alone; Tier 3 keeps Opus | ACCEPT | The weekly cap sits just under real capacity, so this is the state today's exhausted quota already forces, reached a little earlier and with the reason named |
| Tier 3, the kept day-full cases, manual and fallback runs, and parallel plans that launch Codex minutes later all spend past the daily cap | ACCEPT | Only the gated rounds stop at a cap; the rest count toward the week, which is why the weekly cap keeps headroom below the smallest measured fill |
| The ledger sees only this machine's runs | ACCEPT | Over the 7 days to 2026-12-09 the ledger's count matched Codex's own session count within 1%, so nothing material runs elsewhere |
| The first week after shipping: the ledger already holds more than the weekly cap, so Codex stays off for a few days after its own window resets | ACCEPT | One-off; the ledger then settles at the daily cap |

**Non-Goals**
- Do NOT read `~/.codex` from the planner or the helper.
- Do NOT make any session wait for a reset, or refuse a manual `codex-review` call.
- Do NOT change tiers, the GLM rules or the Gemini floor.

## Invariants

- Work never waits on Codex budget: a capped Codex is a named non-run outcome, never a hold (2026-11-05 ruling).
- Every round still has Gemini in its run list (P1630 floor).

## Done-When

- [x] Helper prints the verdict and counts for a fixture log: under both caps → `ok`, over daily → `day-full`, over weekly → `week-full`, both over → `week-full`, one cap only → that cap enforced and the other named as missing, cap `0` → full, malformed cap line → named in the reason, unreadable log or no usable cap → `ok` with a reason, `--now` with an offset → no crash (`~/.agents/bin/codex-budget.test.sh`, seen to fail with the weekly cap disabled)
- [x] `plan --codex-budget day-full` drops Codex from a Tier 2 first round with GLM running and from a Tier 2 P1766 promotion after a round GLM reviewed; keeps it on Tier 3, on a first round where GLM is not in the run list, on a P1766 promotion after a Gemini-only round, and on a freshness round where Codex is a high finder; leaves `not triggered` and `skipped (same-vendor builder)` untouched. `week-full` drops it from all of those. Gemini is in every run list across every verdict. A missing helper gives `ok` with a reason, and an override is named in the reason. Plan JSON carries `codex_budget` (new cases in `scripts/test-p1753-review-plan.sh`; it and `scripts/test-p1766-stop-rule.sh` still pass with the live ledger at `week-full`)
- [x] `codex-review.test.sh` writes no `codex-run` line to the real delegation log (no line from its stub models appears there after a run), and its own scratch-log count check passes
- [x] `.claude/commands/slava/build/finish/` Step 4b and `.claude/commands/slava/build/create-spec.md` Spec Review name the two new outcomes

## Known limitations

Written down at the helper's second review round (verdict FINISH, so recorded rather than fixed):
- A stop header split across two read chunks delays the backward scan's stop by one chunk. Cost only, never a miscount.
- A complete, genuine-looking old `ask-model` header pasted into a recent prompt would stop the scan early and undercount. None in the log so far: its header timestamps never run backwards.
- `CODEX_BUDGET_CHUNK` (a test-only knob) is not validated, and the `CODEX_BUDGET_NOW` and `ASK_MODEL_DEFAULTS_FILE` overrides have no test of their own.

Written down at the planner's third review round (verdict FINISH):
- A helper reason that is only whitespace or spans several lines is printed as given; only a custom helper can produce one, and the verdict is unaffected.
- Negative counts from a helper pass into the plan JSON unchecked.
- No test sets `REVIEW_PLAN_CODEX_BUDGET_BIN` to whitespace only (the code strips it; a padded path is tested).
- `plan` calls the helper even when Codex is not in the run (about 0.3 s).

## Related

- P1753 (planner, tiers), P1766 (second clean round), P1735 (single-vendor first rounds), P1634 (never wait for quota)
