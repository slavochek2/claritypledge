---
status: all-done
type: comment
rank: 437
workstream: infrastructure
created_date: '2026-12-18'
tags: [reviews, gemini, cost, process]
disclosure: public
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: 8cfd836d1da414006b9580c44807a73452176247e8ad71d8af7c9f1fd69366a9
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-18
---

# P1884: Decide what gets an AI review, by which model, and with how much text

## Problem

Gemini Carbon reads every spec and every code change, in every round. Its price doubled on 1 December, and nothing tells us whether each review is worth what it costs.

> Founder, verbatim: "how do we know it pays off, maybe we should have a spec for smarter decision with what to review. I heard Neon is cheaper and we review everything with Carbon."

Goal: spend less on reviews without missing more serious bugs. This spec holds the measurement and one recommendation. **No model, roster, budget or prompt rule changes until the founder says yes to the decisions below.** The answers are under Founder decisions.

Account figures are kept private (`.private/docs/usage/p1884-review-spend/`). Here, cost is an index: what Gemini reviews cost per month today = 100.

## Recommendation

1. **Switch off paid cache writes before 12 January 2027.** Otherwise the same reviews cost about 18% more from that day.
2. **In repeat rounds over 300 KB, send Gemini only the files that changed since it last read them.** This cuts cost by about 15%. Codex, GLM and Opus keep the full text. Test it before switching it on (Decision Criteria).
3. **Give the coding agents their own key and limit.** Today one of them uses the reviewers' key.

Keep Carbon, and keep the roster.

## Options

Period: 3 to 18 December 2026, 1,354 Gemini review rounds. "At risk" counts bugs recorded as verified and serious that only Gemini raised, and that the option would have hidden or skipped. The cost index assumes Gemini's answers stay the same length.

| Option | Cost index | Serious bugs at risk in 16 days | At risk per point saved |
|---|---|---|---|
| Today | 100 | 0 | |
| Do nothing until after 12 January | 118 | 0 | |
| A. Switch off cache writes | 100 | 0 | |
| **B. A, plus changed files only for Gemini in repeat rounds over 300 KB (recommended)** | **85** | **1** | **0.07** |
| C. Same as B, but from 150 KB | 76 | 6 | 0.3 |
| D. Same as B, for every repeat round | 71 | 16 | 0.6 |
| E. No Gemini review over 300 KB | 72 | 11 | 0.4 |
| F. No Gemini from code round 6 | 73 | 16 | 0.6 |
| G. No Gemini from code round 4 | 54 | 40 | 0.9 |
| H. No Gemini in repeat rounds of Tier 1 and 2 work | 75 | 42 | 1.7 |
| K. Half-price "Flex" tier, same Carbon | 50 at best | 0 | Not usable yet: 1 of 10 sampled calls was served |

E to H also leave many rounds with no outside reviewer: 61, 161, 328 and at least 283.

Cheaper models, measured by sending 45 past texts again:

| Model | Cost index | Serious bugs re-found, of 39 Gemini had raised |
|---|---|---|
| Carbon, low effort (today) | 100 | 23 |
| I. Neon, low effort | 104 | 15 |
| J. Flash 3.8, low effort | 16, then 32 when its price doubles on 1 January ([pricing](https://aistudio.google.com/docs/pricing)) | 4 |

**What "1 at risk" hides.**

- In those rounds Gemini alone raised only 6 serious bugs, so it is 1 of 6. The true number could be as high as 5 or 6 in 16 days.
- The left-out files also held 32 medium bugs only Gemini raised, about half of its medium finds in those rounds.
- Two more serious claims on sensitive files were never proven either way.
- An unchanged file loses its extra chances to be read again.

## What the measurement found

### 1. What one serious bug costs

Cost per serious bug Gemini raised, by size of text (20 to 60 KB = 1):

| Size | Share of Gemini review cost | Serious bugs | Relative cost per bug |
|---|---|---|---|
| under 20 KB | 5% | 82 | 1.5 |
| 20 to 60 KB | 15% | 333 | 1 |
| 60 to 150 KB | 24% | 228 | 2.4 |
| 150 to 300 KB | 28% | 106 | 6 |
| over 300 KB | 28% | 23 | 27 |

The ratios use unrounded shares. Small texts are mostly specs and large ones mostly code, so part of the gap is the kind of work, not the size.

By round (code round 1 = 1): specs 0.1, round 2 3.3, round 3 3.6, rounds 4 to 5 4.9, rounds 6 to 10 7.7, round 11 and later 7.3. Spec reviews are the best value by far: 7% of the cost and 472 of 772 serious bugs.

By reviewer, over the same rounds:

| Reviewer | Runs | Serious bugs raised | Raised by nobody else | How it is paid |
|---|---|---|---|---|
| Gemini Carbon | 1,354 | 772 | 251 | per token |
| Codex | 321 | 526 | 287 | flat subscription, limited weekly |
| Opus | 178 | 385 | 90 | flat subscription |
| GLM | 392 | 354 | 31 | per token, roughly 3% of Gemini's total (estimate from P1630's price) |

`review_yield_report.py` shows 634 Gemini runs because it leaves out the 720 rounds where Gemini was the only outside reviewer. Those rounds cost money too, so they are counted here.

**The "serious" label is inflated.** An independent reviewer judged 30 claims without knowing their recorded verdicts. Of 20 marked verified and serious, raised only by Gemini, it called 2 serious, 14 real but smaller, 3 false, and could not judge 1. Of 10 dropped claims it called none serious. So the bugs are mostly real, but a truly serious one may cost about ten times the figures above. Whether labels are equally inflated at every size was not tested, so the order of the options is an assumption.

**One pass is partly luck.** Carbon was given the same text again and re-found 23 of 39 serious bugs it had raised. Every "at risk" number is therefore a rough count.

### 2. What calls over 300 KB contain

App code 44%, tests 31%, database migrations 21%, specs and docs about 3%, the rest headings. Three facts matter more than the mix:

- **About 78% of the text repeats lines the previous round already sent.**
- **Reading the unchanged files again gives Gemini little.** In the repeat rounds over 300 KB, Codex raised 22 serious bugs in files that had not changed. Gemini, with the same text, raised 1. This is why only Gemini's copy is trimmed.
- About 10% is the same added line sent twice, once as a change and once in the full file.

Tests should stay in. 26 serious bugs over the period were in test files.

### 3. Can repeat rounds use the cached price?

Yes today, but not for long enough to be worth building.

- Across all sizes, 69% of the text repeats the previous round, but only 7% sits in the identical opening the cache needs. Sending files in a stable order would raise that to about 26%, and the cost index would fall to 82.
- The cache does work. Three texts of about 30,000 tokens were sent again: after 20 seconds none was cached, after 9 minutes about 93% of each was.
- From 12 January 2027 Google charges 1.25 times the normal price to store text, by default, and promises to keep it for only 5 minutes ([caching page](https://aistudio.google.com/docs/caching), read 2026-12-18). Our median gap between rounds is 9 minutes. The index would then be between 96 and 107, depending on how long the text really stays.

The switch is `cacheControl: {"mode": "off"}`. Google's page shows it only for its newer API. A probe on the API we use accepted it and rejected both a made-up field and a made-up value.

### 4. Which changes can skip Gemini or use a cheaper model?

None, on this evidence. Every skip rule puts more serious bugs at risk per point saved than option B.

- **Neon is not cheaper for reviews.** On the same 45 texts it cost 4% more than Carbon, because it wrote 2.6 times as much. It also re-found fewer bugs and reported nothing wrong in 4 of 45 reviews that held a serious bug (Carbon: 0). The gap in bugs found (13 only Carbon, 7 only Neon) is too small to be certain. This agrees with the 2026-11-19 benchmark.
- **Neon at high effort** was not rerun. Its thinking alone, about 14,400 tokens a review in the November benchmark, makes it dearer than Carbon.
- **Flash 3.8 at high effort** was slow, and the run was stopped early. On the texts that came back it re-found fewer bugs than Carbon, and none that Carbon missed.
- **Flex** is the same model at half price, for calls that can wait. Google may refuse them when busy. Of 10 tiny calls sampled over 45 minutes on 18 December, 1 was served, after 55 seconds; the rest were refused or timed out. Normal calls worked. Worth sampling again (Open Questions).

The replay favours Carbon, since 30 of the 45 texts were chosen because Carbon had found something. In the other 15, chosen because only other reviewers had, Carbon re-found 0 of 25 and Neon 1.

### 5. Should coding agents have their own limit?

Yes. The spike on 1 and 2 December was coding agents on Neon, not reviews. About a third of it ran on the reviewers' key, because the `omp` coding agent is set up with that same key (checked by fingerprint on 2026-12-18). A runaway coding session can therefore use up the review limit and stop all Gemini reviews. The other two thirds hit the test key, which the TEST app also uses, so the agents must come off both. There has been no Neon use on either key since 3 December, so this is protection and not a saving.

## Founder decisions

Answered 2026-12-18.

- **D1, yes:** switch off cache writes for `ask-model` Gemini calls before 12 January, and record tokens per call.
- **D2, yes to the test:** test option B (about $56 of review credit), and switch it on only if the test passes.
- **D4, test size:** 25 past rounds instead of 30, since only 25 qualified (12 jobs).
- **D5, option B is dropped** after its test (result below). The saving was small, and later reviews would have depended on extra machinery.
- **D6:** the backup Gemini model for general work is Flash 3.8, because requests for Argon are now answered by Carbon. Reviews name their model and never fall back.
- **D3, yes:** a separate key for coding agents, with a monthly limit. The amount is kept private.

## Solution

Each part is built only after its yes.

1. **Cache writes off.** The shared Gemini wrapper sends the switch on every call.
2. **Option B.** On every repeat round the review planner names the files Gemini has not yet read in their present content; it sees file names only, so it does not judge size. The session always builds the full prompt first. If that exceeds 300 KB, it builds a second prompt, for Gemini only, with the named files in it and the others listed by name. Any other reviewer that runs gets the full prompt. The full text also goes to Gemini when no file changed, in first rounds, and in repeat rounds of 300 KB or less. This amends the rule in `/finish` Step 4b that every file in the snapshot must be in the prompt.
   - The tally records both sizes and the files left out of Gemini's copy. If the branch's base commit moved since the earlier round, the whole text is sent, because the same file can then show a different change.
   - Every tenth trimmed round, counted from the tallies, also sends Gemini the full prompt. That extra answer is stored beside the tally and marked as a control. It does not count in the round's verdict, but a serious bug it finds is still fixed.
3. **Separate key** for coding agents, with its own limit. No coding agent uses the review key or the test key any more.
4. **Measure as we go.** The wrapper records input, output and cached tokens per call. Today it records none of them, so this analysis had to estimate cost from text size and the bill.

## Decision Criteria

Fixed before the test of option B is run.

1. **Is option B safe enough to switch on?** Before the test runs, list 30 past repeat rounds over 300 KB, from at least 10 jobs, each with a verified serious or medium bug in a changed file that Gemini raised. Run each twice in full and twice trimmed. A judge that does not know which is which marks each recorded bug as found or not.
   - Switch on if the two trimmed runs together re-find at least 85% as many of those bugs as the two full runs together. Otherwise do not.
   - Report separately the bugs found only in full runs that sit in left-out files. The founder sees that list before the switch.
   - Limit of the test: one pass re-finds about 6 in 10 bugs, so it catches a large loss, not a small one. Criterion 2 covers the rest.
2. **Is the recommendation wrong?** For 30 days, one trimmed round in ten is also sent to Gemini in full. Option B is reverted if any of these happens:
   - a serious bug is found after release in a file left out of a trimmed round, and it was already there;
   - those full copies turn up two or more serious bugs, confirmed by an independent reviewer, that the trimmed copy of the same round missed;
   - the saving is under 10% of Gemini review cost (predicted: 15%), comparing the text sent with the text the full prompts would have had.

### Result of criterion 1 (2026-12-18)

25 past rounds from 12 jobs, 100 Carbon calls, graded without knowing which version was read. The grader was Neon, which agreed with the earlier grader on 95 of 95 past verdicts. 46 known bugs sat in changed files.

| Count | Full | Trimmed | Ratio |
|---|---|---|---|
| Every find, over both runs (how the scoring script was written before the run) | 39 | 33 | 0.846 |
| Each bug once, if either run found it | 22 | 21 | 0.95 |

The wording "together" allows both readings, and they fall on different sides of 85%, so the founder decided. Serious bugs: 10 finds each way. Medium bugs: 29 and 23. Four medium bugs in left-out files were found only in the full runs, none serious. The sample is too small to tell 85% from 95%.

Solution 2 and criterion 2 were therefore not built. The design stays here in case review cost rises.

## Invariants

- A file may be left out only if Gemini itself successfully reviewed that exact content earlier in the same job. A round that rests on Codex alone does not count. If it cannot be proven, the whole text is sent.
- A round where no file changed is sent whole, so an empty review can never count as one of P1766's two clean rounds.
- Only Gemini's copy is ever trimmed.
- A trimmed prompt names every file it left out.
- A broken or missing cost or trimming helper never removes a reviewer or blocks a review (same principle as P1808: fail open).
- Carbon stays the Gemini reviewer (decisions 2026-11-19) and the roster stays as P1753, P1766 and P1808 set it, unless the founder changes it.

## Appetite

Blast radius: high, since every later code review uses these tools. Reversibility: high, each part is one switch or one revert. Decision density: three founder decisions.

## Cost Budget

Prices: Carbon $4.00 input and $20.00 output per 1M tokens (registry row in [metered-services.md](../../../docs/technical/metered-services.md)). Text converts at about 3.2 bytes per token (logged text sent divided by tokens billed).

| Measure | Per user | Per hour | Per test run (criterion 1) |
|---|---|---|---|
| Requests | 0, developer tooling only | 1,354 rounds / 384 h = 3.5 | 30 texts x 4 runs = 120 |
| Egress | 0 | 164.9 MB / 384 h = 0.43 MB sent to Google | 60 x 539 KB + 60 x about 140 KB = 40.7 MB (measured averages) |
| Log lines | 0 | 1 header per call = 3.5 | 120 |
| Tokens x price | 0 | kept private | input 40.7 MB / 3.2 = 12.7M x $4 = $51; output 120 x 2,000 x $20 / 1M = $5; total about $56 |

1. **Fits today?** Yes: the monthly cost stays inside the accepted limit. Formula: rounds per month x (text / 3.2 x $4 + output x $20) / 1M.
2. **Fits at 10x?** No, with or without option B.
3. **Upgrade:** no plan change exists for per-token use. At 10x the limit itself must be decided again, or the roster changed.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A bug depends on an unchanged file the trimmed round did not show | MITIGATE | The replay counts bugs by the file they were filed under, so it cannot see this. Criterion 1 catches a large loss; the one-in-ten full copies watch for the rest |
| Jobs finish sooner because trimmed rounds look clean | MITIGATE | No-change rounds stay whole, and the second clean round is often one of those. Codex keeps the full text when it runs, but it is absent from many repeat rounds, and then Gemini's trimmed copy is the only outside look. Keeping every round after a clean one whole would be safer but leaves the index at 94 |
| Bugs at risk rest on labels the building agent gave | ACCEPT | Blind check done on 30 claims. It lowers severity; its effect on the order of the options is untested |
| Google changes cache rules again | ACCEPT | The wrapper will record cached tokens, so a change shows |
| Flex could halve the cost but is unproven | DEFER | Unblocked by an availability sample over a week |

**Non-Goals**

- Do NOT change which reviewers run, their effort, or when rounds stop.
- Do NOT reorder prompts to reach the cache.
- Do NOT trim first rounds, or anything of 300 KB or less.
- Do NOT edit a prompt to get past the credential scan.

## Alternatives Considered

Options A to K above. Skipping rounds (E to H) was rejected because it loses 11 to 42 recorded serious bugs and often leaves no outside reviewer. P1766 already stops reviews after two clean rounds, and this spec does not reopen it.

## Done-When

- [x] The founder's answer to each of the three decisions is recorded here
- [x] If yes to 1: a call through the shared wrapper carries the switch, shown by the captured request, and a review still returns a valid result. *Evidence 2026-12-18: the wrapper's own suite captures the request body (`cacheControl: {"mode": "off"}`), 32 of 32 checks; a 62 KB code review ran through it and came back valid*
- `[post-deploy]` The first bill after 12 January shows no cache-write charge (filed as a dated note)
- [x] If yes to 2: the result of Decision Criterion 1 is recorded here, and option B is on or dropped accordingly. *Dropped, D5*
- [x] N/A, option B dropped (D5): in a repeat round over 300 KB, Gemini's prompt holds only changed files and names the rest, and the full prompt is built and given to every other reviewer that runs. A first round, a round of 300 KB or less, a round with no changed file, a file Gemini has not reviewed, and a file it reviewed only in an earlier, finished job are each sent whole
- [x] If yes to 3: every coding agent config on the Mac shows a key fingerprint different from the review key and the test key, and `ai-keys --confirm-cap` reports the new key's limit as active. *Evidence 2026-12-18: `omp`, `dsh` and the four Gemini CLI functions all show the new fingerprint, checked from inside this repo with the review key already in the terminal; `omp` and the Gemini CLI answered live; `CAP_CONFIRMED`, state `CONFIGURED`, which proves the limit exists, not that it has ever fired*
- [x] Every Gemini call records input, output and cached tokens. *Evidence 2026-12-18: one line per call through the shared wrapper, failed, killed and fallback calls included; live lines checked for Carbon*
- [x] N/A, option B dropped (D5): the one-in-ten full copies are running. `[post-deploy]` a dated note checks Decision Criterion 2 after 30 days

## Pre-deploy Checklist

- [x] If yes to 3: the founder sets the new key's limit in Google's console (it cannot be set by script), and the key is stored in the coding agent's own config on the Mac

## Open Questions

1. How often does Flex accept Carbon calls over a full week? If usually, Flex with a fallback to the normal price could save more than option B with no loss of text.
2. Are the "serious" labels equally inflated at every size and round?

## Related

**How sure the data is.** Rounds were matched to logged texts by size and time. About 4% of texts could not be recovered and 20 rounds match more than one text. None of the unrecovered ones is over 300 KB. The measurement scripts are kept with the private figures.

P1753 (tiers), P1766 (when reviews stop), P1808 and P1818 (Codex budget), P1734 (the tally this uses). Decisions 2026-11-19 (Carbon stays), 2026-11-26 (how reviewer value is measured), 2026-12-09 "Review rounds have diminishing returns once findings are only in code older than the change" (proposed; option B is a narrower form of it).
