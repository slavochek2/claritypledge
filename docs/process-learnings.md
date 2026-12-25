# Process Learnings

**Next ID:** 629

**This repo's deferred-work inbox.** Open friction items and proposed fixes not yet implemented.
Any agent, in any session, can file here with `/note` — file it, don't ask the founder to
remember it. Surfaced *and closed* in `/weekly` step 2.5; `due: month` entries surface in
`/monthly` instead.

Entries naming infrastructure, credentials, security mechanics, or absolute user paths go to
`.private/docs/process-learnings.md` instead — this file is public. `/note` routes automatically.

**Format (literal — readers count it mechanically).** Every open entry carries a bold status
line starting at column 1: `Status:` in bold, then a space, then `proposed`. The canonical count is:

```bash
grep -c '^\*\*Status:\*\* proposed' docs/process-learnings.md
```

The `^` anchor is what keeps this header — and any other prose mentioning the field — out of the
count. Do not write the field unbolded or indented: a semantic reader will still find the entry,
the count will not.

**Optional `due:` field — bold, same as the status line.** Written `due:` in bold, then the value.
`week` (the default when absent) surfaces in `/weekly`; `month` surfaces in `/monthly` only.
`/monthly` selects with `awk '/^\*\*due:\*\* month/'`, so an unbolded or indented `due:` line is
invisible to it and the entry silently stays weekly.

**`ID:` field — bold, one per entry, never reused (P1317).** Written `ID:` in bold, then
`INBOX-<n>` (`INBOX-P<n>` in the private store). The number is written into the entry, never
derived from its position, so deleting one entry renumbers nothing. The `Next ID:` line in bold
above holds the store's counter. **Never hand-write either** — `./scripts/inbox.sh add` (which
`/note` calls) takes a lock, re-reads the file, raises the counter past any hand-written ID,
appends, and verifies the ID occurs exactly once. Refer to an entry by its full token
(`INBOX-12`), never a bare number. An entry with a missing, malformed or duplicate ID, or any
`Status` other than exactly `proposed`, shows on the kanban's Inbox column as **unparseable**: fix
it at the source; `./scripts/inbox.sh check --store public` lists every such section.

**Closing an entry** — the graduation rule (`docs/decisions.md` 2026-02-26): delete it from this
file and add a `[process]` entry to `docs/decisions.md`. Entries are never marked done in place;
an empty file is the healthy state. Delete with `./scripts/inbox.sh delete --store public <ID>`.

---

## P272's live-verification suite drives buttons the /live page no longer renders

**ID:** INBOX-1
**Status:** proposed
**due:** week

`e2e/p272-live-verification.spec.ts` clicks `Does {partner} understand you?` and expects both
participants to see the rating question at once. Neither matches the page: the button reads
**Speak** with `Did {partner} understand you?` beneath it (`live-mode-view.tsx`, three call
sites), the scale's buttons are labelled `Rate N`, and the listener's drawer opens only after
the speaker submits (`getViewState` branch 4a). Measured 2026-09-12 while building
`e2e/p1278-real-browser-round.spec.ts`, which hit all three in turn: `grep -F "Does "` over
`src/` returns only the prototype page. The same shape as P1232 — a selector that outlives the
UI it names fails as a bare timeout, with no assertion error to read.

Worth checking whether the other specs that share those selectors (`speak-freely-button`,
`p400-story-card-rendering`, `live-rating-drawer`) are affected before fixing them one by one.

Reviewed 2026-10-16 (weekly): keep — e2e/p272-live-verification.spec.ts:169/219/222 still click 'Does X understand you?'; src renders 'Did X understand you?' (live-mode-view.tsx:1380/1464/1496). Selector repair still missing.

---

## A /live round has no identity in its row, so a client cannot tell whether it already recorded one

**ID:** INBOX-2
**Status:** proposed
**due:** month

`story_verifications` carries no per-round key — only the session, the two participants and the
ratings. Two consequences, both raised by the Codex review of P1278 E (2026-09-12) and both real:
a guest round is lost if the creator's client reloads before it observes the round completing
(the client must not write what it cannot prove it has not written), and the database would admit
a duplicate row if any client ever wrote twice — today the only thing preventing that is one
tab's memory.

One remedy covers both: an exchange index on the row beside `session_id`, with a partial unique
index, so the creator's client can write a round it may already have written and let the database
ignore the duplicate. Schema change: its own migration and integration spec (P270). Not needed
for the guest path to work, which is why P1278 shipped without it.

Reviewed 2026-10-16 (monthly): keep — no migration adds a per-round/exchange key to story_verifications (grep of supabase/migrations returned nothing).

---

## Confirm the P1260 branch-and-remote-refs step on the first post-merge `/weekly`

**ID:** INBOX-5
**Status:** proposed
**due:** week

P1260 added step 2.4.6 to `/weekly` (it runs `git-ops.sh gc` and prints every local branch and
every head on `origin` with a merge verdict). The step was committed to `main`; the rewritten `gc`
it calls shipped with `feature/p1260-ref-class-publication`. Before that merge the two halves were
never in one tree, so the step could not produce its report — a `/weekly` on 2026-09-08 ran the old
`gc` and printed `no stale branches` instead.

**To close:** on the next `/weekly` after the merge, confirm the Evidence Picture shows a `REFS:`
line and per-ref verdicts. If it does, delete this entry and add a one-line `[process]` note to
`docs/decisions.md`. If it does not, the step's command path is wrong and needs a fix.

Reviewed 2026-10-16 (weekly): keep — unverified. P1260 shipped and weekly SKILL.md:252 defines the REFS: line, but no /weekly output since the merge was available to confirm it printed; gc is not read-only so not re-run here.

---

## /ship's direct-to-main path needs a stamp that only /dev and /fix write (due: month)

**ID:** INBOX-6
**Status:** proposed
**due:** month

`/ship` says "Run `/ship pN` anyway" when there is no feature branch, and `git-ops.sh` requires
**two** things for that path: `status` in {qa, in-progress} **and** a `pN ready for QA` stamp commit
on main. Verified 2026-08-31: `grep -rn "ready for QA"` across the build skills returns only
`dev.md` and `fix.md` as writers.

So work done genuinely inline — no `/dev`, no `/fix`, no branch — cannot close its own spec, and
nothing says why. P1187 hit this: the stamp had to be hand-written before `/ship` would proceed.
That took a minute and the gate was *right* to demand proof the work landed, which is why this is
an inbox note and not a decision — but the next session will lose the same minute to the same
surprise, and `/ship`'s own text implies the on-main path just works.

Two candidate fixes, unassessed: `/ship` writes the stamp itself when the spec is at `qa` and the
user confirms the work landed; or `/ship`'s docs simply say "inline work must write the stamp
first" and show the one command. The second is smaller and does not weaken the gate.

Falsifier: on a spec at `status: qa` on main with no branch and no `ready for QA` commit, run
`./scripts/git-ops.sh ship pN` — it refuses on the code-presence gate.

Reviewed 2026-10-16 (monthly): keep — ship.md:183 says the direct-to-main path refuses without a 'ready for QA' stamp, but still does not tell inline work to write one or show the command.

---

## The Codex-vs-Opus review bake-off is unresolved — n=1, and the control lens never reported

**ID:** INBOX-7
**Status:** proposed

**due:** month

2026-08-28 (P1187). A spec was handed blind to two hostile reviewers on an identical prompt. Codex
GPT-5.6-Sol (max) returned 9 findings, **8 confirmed by command**, and found a root cause that the
Opus author and an earlier Opus-side review had both missed. The Opus control returned **nothing,
twice**, then was stopped. So the comparison did not happen: we know Codex did well on one infra
spec; we do not know it did better than Opus on anything.

**What would settle it:** on the next 2-3 adversarial reviews, run both lenses blind on the same
prompt and score *findings the other lens missed, confirmed by command* — not by reading quality,
and never by the spec author's judgement (the author is not independent of the artifact). Record
the ratio each time. After three, the answer is either obvious or the difference is noise.

**Why this is debt and not just a nice-to-have:** a provisional default is already in force
(decisions.md 2026-08-28 [process] adopted Codex as the default *second* lens). If the benchmark
never runs, that provisional default silently becomes permanent policy on n=1 evidence — which is
the exact failure the entry warns about.

Falsifier: three reviews from now, `grep -c "reports received" docs/decisions.md` shows no new
ratios recorded — the benchmark was adopted in writing and never executed.

Reviewed 2026-10-16 (monthly): keep — decisions.md shows multi-lens reviews with N-of-N counts but no scored Codex-vs-Opus missed-by-other ratios; benchmark not run.

---

<!-- Resolved 2026-09-15: "goal-gate CHECK 5 is unreachable for any feature that needs more than a few review rounds" — see decisions.md 2026-09-15 [process] -->

## The deploy record can say a fix shipped when it did not — the manifest itself needs a trust check

**ID:** INBOX-9
**Date:** 2026-08-21
**Status:** proposed
**due:** week

`deploy-manifest.json` lists a migration as applied in both the test and prod arrays. Test reflects
its effects; prod does not. Either it never executed against prod, or the objects it changed were
altered out-of-band afterwards. Detail (which migration, what it touches) is in the private security
log — unpatched status, not for the public repo. Still unaddressed.

The consequence is not the one migration. **Every audit that treats the manifest as evidence of live
state inherits this**, and this repo has a documented habit of doing exactly that. It is strictly
worse than the migration-files-can-lie finding, because the manifest is the repo's *own record of
what shipped* — the thing you consult precisely when the files are in doubt.

Twice in one session on 2026-08-20 an agent nearly told the founder "that's already fixed" on the
strength of the manifest. `scripts/rls-drift-check.py` (P1048) already does live-vs-file diffing for
the policy slice; the open question is whether that generalises into a manifest-vs-live check, and
what it should do when they disagree.

Deferred deliberately 2026-08-21: important, not urgent. Filed here rather than left in the founder's
memory. Needs its own spec — do NOT fold it into the spec that closes the security hole, or it gets
closed when the hole closes and the systemic problem walks away untracked.

Promote recommended by /prioritize 2026-09-15: the entry itself says it needs its own spec, and no open spec covers manifest-vs-live drift.

Reviewed 2026-10-16 (weekly): keep — no open spec covers manifest-vs-live drift (P1054 is out-of-band objects, not manifest trust). Still missing: its own spec; recommend inbox-promote.

---

## A probe that returns a loud wrong number is not covered by the run-a-control rule

**ID:** INBOX-10
**Date:** 2026-08-21
**Status:** proposed
**due:** week

The global rule fires when a probe returns **emptiness** for every candidate: run a known-good control
through the identical probe, and if the control is also empty, the probe is blind. It works — it caught
two blind probes on 2026-08-20.

It does not fire when the probe returns *plenty and wrong*. Same session: `ps aux | grep -c playwright`
returned **46**, reported to the founder as 46 competing test processes. Listing the actual command
lines showed 39 of 41 matches were idle MCP browser servers and **exactly one** real test runner. A
valid experiment was stood down on that number, and the subagent running it adopted the wrong framing
and reported its own healthy 3m53s run as "not converging."

Candidate rule: a count used to justify a decision must be re-run in a form that enumerates the items
it counted, before the decision. Three occurrences in one four-hour session (the count above, a grep
whose five file arguments collapsed into one filename and printed "NONE", and a TSV parsed on the
wrong column returning empty).

Presented at `/kdd` 2026-08-21; founder deferred. Needs the `/slava:maintain:claude-md` gate before any
edit to the global rules.

Reviewed 2026-10-16 (weekly): keep — global CLAUDE.md probe rules cover empty/all-pass and coverage/metric, not 'enumerate what a count counted'. Rule edit still needs the claude-md gate; low priority.

---

## An objection is a conjecture, not a refutation — pre-commit the falsifier before the conversation

**ID:** INBOX-11
**Date:** 2026-07-27
**Status:** proposed

In a single 2026-07-26 conversation the buyer moved four times — co-founder pairs → a COO buying an interdepartmental handoff protocol → an acquirer in due diligence → citizens in an online assembly. Each step was a defensible answer to a real objection, and **not one objection was a test.** No pitch failed, no letter went unanswered, no founder said no. Each was a *conjecture about the market*, paid for with scope. The direction was monotone: every move raised the stakes and diffused the payer, because objections dissolve at sufficient altitude.

Secondary signature, same session: eight further messages designing a funnel (15 min or 30 · questionnaire or interview · report or session · €199 / €299 / €2k) that **changed every single message.** That instability wasn't indecision — it was the absence of a constraint. Conjecture against conjecture with zero data about what a founding pair does when asked to pay. In that condition a design *cannot* converge, because there is nothing to converge on.

This is the project's own Popper gap running in reverse: falsification requires a test, and "this might fail" is not evidence that it did.

**Fix to test — write the falsifier down *before* any conversation that could relocate the buyer, wedge, or positioning** (with an AI, an advisor, or a peer). One line, in the form:

> *I move off this only if [N attempts] produce [result].*

Then no argument in that conversation can move the position — only the number can.

**Standing pre-commitment for the current wedge `[FOUNDER DECISION: thresholds]`** — proposed defaults, drawn from the funnel walk-back in [goals.md](goals.md) (~7% book, ~20% close); overwrite with your own:
- 50 warm messages → fewer than 3 conversations booked ⇒ the message is wrong (change the message, not the segment).
- 5 free sessions run → nobody asks about anything paid ⇒ the wedge is wrong.

Until a number exists, every strategy conversation can relocate the buyer, and in the week of 2026-07-26 four did.

**Track:** over the next 4 weeks, did a written pre-commitment prevent (or correctly permit) a relocation? Once 2–3 data points exist, promote the rule to [decisions.md](decisions.md) `[process]` and remove this entry.

**Data point 1 of 2–3 (2026-08-01) — a NEAR-MISS, and it names a second vehicle the fix above does not cover.**

The thresholds below were still unfilled (`[FOUNDER DECISION]`), so no pre-commitment was in force. In the following week the buyer was relocated **in copy, not in argument** — across four pitch-iteration conversations (2026-07-30 → 2026-08-01) the audience widened from the documented wedge (a growing seed–A team — [hypotheses.md](hypotheses.md) H-BuildRightThing) to *"a partner, a parent, someone you work with"*, the founder story was deliberately de-specified to "a colleague" so non-founders would not feel excluded, and the offer became a €50 public evening. Same monotone direction this entry names: widening scope, diffusing the payer.

**It did not land.** Asked directly, the founder declined the event and chose a campaign instead — so the relocation was *drafted and not adopted*. That is what makes this a near-miss rather than a failure, and the distinction matters: this entry cannot yet claim the guard was defeated, only that a route around it exists.

Two things it adds:

1. **Copy iteration is a second vehicle, and it does not announce itself.** The fix above triggers on "any conversation that could relocate the buyer, wedge, or positioning" — which reads as a *strategy* conversation. Every individual edit here was arguable on craft grounds (one instance carries all the illustrative load, so readers infer the audience from it; founder vocabulary makes a reader file it as a founder thing). None was framed as a segment decision. Together they were one. **Extend the pre-commitment to cover audience and price, not only the named buyer segment.**
2. **The same signature ran at the price layer inside a single conversation.** €300 → €100 with a money-back guarantee (~€25/hour), in the founder's own head, no prospect present, nobody objecting — the second unforced downward move. No market signal was in the room at all; there was only reasoning.

**Still unfilled — and a campaign is imminent, which is exactly what these were written for.** A threshold set after the campaign is worth nothing. Proposed defaults remain below, awaiting `[FOUNDER DECISION]`.

Narrative: `content/articles/a55_the-refutation-that-never-ran.md` (enriched 2026-08-01 with this vehicle).

**Related:** CLAUDE.md "Working Style Patterns" (overintellectualization — this is the testable form of it) · narrative `content/articles/a55_the-refutation-that-never-ran.md` · [hypotheses.md](hypotheses.md) "do not move the wedge on n=1" ([decisions.md](decisions.md) 2026-07-07).

Reviewed 2026-10-16 (weekly): keep — founder-owned pre-commitment; thresholds still [FOUNDER DECISION]. Not an agent close.

---

## Spotting the illusion of recursive understanding in the wild

**ID:** INBOX-12
**Date:** 2026-05-19
**Status:** proposed

When the founder spots the illusion in an unscheduled context (casual conversation, business meeting, family setting), in-the-moment correction often triggers the defensive response that the workshop frame is designed to prevent. Opt-in is what makes the framework safe in workshops; reactive deployment loses opt-in by default.

**Open default to test:** notice early → pause (do not correct mid-conversation) → if the relationship has standing, ask permission for an async follow-up ("I noticed something about how we just talked — want me to send a short note?") → send the artifact (letter excerpt, paraphrase, story) async with the reader's consent → only verify in /live if they engage.

**Fix:** Test this default in 3 unscheduled-context encounters over the next 4 weeks. Track: did pausing-then-asking-permission produce a different outcome than in-the-moment correction? Once 3 data points exist, promote the better-performing default to facilitator-guide.md and remove this entry.

**Data point 1 of 3 (2026-07-16) — the anti-default was run, and it went the way this entry predicts.** Unscheduled social context, recent acquaintance, no stakes and no opt-in. The protocol was deployed *in the moment and unannounced*: "I understand you at 5/10," plus a request that she grade his understanding of her. She declined to give a number, then said she didn't want to think right now; that self-report was overridden ("how can you talk without thinking"), and she disengaged entirely.

This is **not** a test of the pause-then-ask default — it is a control observation of the reactive branch, and it reproduces the predicted failure. Three things it adds beyond confirming the hazard:
1. **The protocol has no consent layer and no ambient-context guard** — neither is written down anywhere in `docs/`. The distinguishing rule (why running this unannounced on a close friend at dinner is a different act) does not exist. That rule is the missing artifact, not the encounter.
2. **The self-report sovereignty gap fired live, in the observer's favour** — a first-person report about her own cognitive state was overridden by the observer's model of it, by the person who named the gap. This is the framework's open axiom being resolved unremarked, against the framework's own commitment.
3. **A score being available does not imply the gap is articulable.** Giving a number is cheap; articulating the delta to 10 is expensive theory-of-mind work — same operation, opposite valence (reward for the asker, tax for the other party). Candidate design fix, untested: the burden of articulating the gap belongs to the party who wants the comprehension — the asker produces the candidate delta, the other party only says warmer or colder.

**Guard on the interpretation:** "it's probably just how I said it" is unfalsifiable — every refusal becomes a delivery bug and the trait explanation can never lose. Do not settle this by introspection. The falsifier is the asymmetric variant run on ~10 strangers with stated stakes: refusal persists → trait boundary; refusal dissolves → delivery. Not yet run.

**Related:** [lean-canvas.md](lean-canvas.md) "Reactive-deployment hazard" note. Behavioral assay against repeating the 2026-05-09 escalation pattern. Narrative: `content/articles/a49_the-stranger-who-broke-it.md`. Source: 2026-07-16 conversation (other party is a private individual — kept unidentifiable).

Reviewed 2026-10-16 (weekly): keep — data collection at 1 of 3; founder-owned.

---

<!-- Dropped 2026-10-16: "Default to e2e test for verification" — superseded by /reproduce (Playwright multi-context reproducer before /fix, reproduce/SKILL.md:48-57) -->

<!-- Resolved 2026-08-14: "/dev pre-flight doesn't check branch lineage — /ship surprise risk" — see decisions.md 2026-08-14 [process]. /dev half shipped (dev.md:86); /pick-flow half dropped with reasoning. First entry closed through the /weekly step 2.5 path (P1081). -->

<!-- Dropped 2026-10-16: "Dead code not caught by /finish or pre-commit" — duplicate of open spec P1241 (configure knip, then triage) -->

<!-- Dropped 2026-10-16: "Raw ideas processing has no skill" — superseded by global /samsung-voice-review and /samsung-notes-review (raw notes to threads with public/private routing) -->

<!-- Removed 2026-03-16: "Session goal alignment needed at start" — see P518 -->
<!-- Removed 2026-03-16: "Listener needs exactly two choices" — see P517 -->
<!-- Removed 2026-03-16: "Future event formats to test (parked)" — no longer relevant -->
<!-- Moved 2026-03-16: "Framework iteration without execution progress", "Gap reveal not yet reliable", "Externality claim unproven" — moved to pp/docs/decisions.md -->

## Mobile UX bugs are session-killers

**ID:** INBOX-16
**Date:** 2026-03-14
**Status:** proposed

Observed during Pair C session. Three bugs that break the session flow:
1. **Scroll bounce → accidental refresh:** On mobile, scrolling up causes the page to refresh, kicking the user out of the active /live session. Session state lost.
2. **Tap targets too small:** Users with long nails miss the intended button and accidentally hit "speak freely" instead. Not clear what mode they're in afterward.
3. **Position removal on click unclear:** Clicking on an already-taken position removes it, but there's no visual feedback or confirmation. Users don't realize they've un-positioned.

**Fix:** These should be fixed before the next facilitated session — each one causes visible confusion and breaks the experience for channel partners evaluating the tool.

Reviewed 2026-10-16 (weekly): keep — item 1 fixed (P528, src/index.css:47 overscroll-behavior-y: contain, 2fe484e8e). Items 2 (tap targets) and 3 (position-removal feedback on /live) unverified.

---

## Synchronous sales calls as acquisition bottleneck

**ID:** INBOX-17
**Date:** 2026-03-21
**Status:** proposed

Intro calls that don't directly deliver session value get deprioritized under bandwidth constraints. Fix: default to async distribution (booking links, forwardable offers) instead of scheduling exploratory calls. Batch scheduled calls into one day/week.

**Related:** ladischenski.com pricing page needs improvements — comparison anchoring, explicit session length, ROI story, FCO price range. See customer price evaluation conversation 2026-03-20.

Reviewed 2026-10-16 (weekly): keep — GTM/strategy note; founder's call per decisions.md 2026-10-16 (idea-type entries not dropped on model judgement). Unverified whether the pricing page changed.

---

<!-- Resolved 2026-09-15: "A second, undocumented inbox exists at .claude/process-learnings.md" — folded by P1317; see decisions.md 2026-09-15 [process] -->

<!-- Resolved 2026-10-16: "Did the close path actually shrink the queue" — see decisions.md 2026-10-16 [process]: Inbox rotating review -->
## Instrument the `/live` clarify sub-loop so P1080's bug class is visible in prod

**ID:** INBOX-19
**Date:** 2026-08-14
**Status:** proposed
**due:** week

P1080 fixed a deadlock that stranded both participants from round 2 of every guided session. The
fix is proven by test, but **not observable in production**, because the two instruments that would
show it are missing:

1. `live_phase_transition` watches `ratingPhase` only (`clarity-live-page.tsx:718-740`). The entire
   round-2+ machine lives in `clarificationPhase` and emits nothing. The rounds users got stuck in
   were the unlogged ones.
2. The good-enough / skip exit from `speaker-deciding` fires no event — only `live_clarify_started`
   does. A deliberate exit and a stall are therefore indistinguishable: of 40 sub-perfect re-ratings
   in the last 180 days, 27 clicked through and **13 are unattributable**.

**Resolved when** a phase-transition event covers `clarificationPhase` and the skip exit is tracked,
so the post-fix round-2→3 continuation rate can be read directly.

**Droppable if** a decision is taken that `/live` telemetry is not worth extending — but then say so
explicitly, because the current state means no future fix in this area can be verified against real
sessions either.

Reviewed 2026-10-16 (weekly): keep — live_phase_transition still tracks ratingPhase only (clarity-live-page.tsx:749-787); no event on the speaker-deciding skip/good-enough exit (only live_clarify_started/_done).

---

## Recovery net for stuck `/live` sessions — the never-filed "P525b"

**ID:** INBOX-20
**Date:** 2026-08-14
**Status:** proposed
**due:** month

P525 (2026-03-16) explicitly deferred "Recovery UI (watchdog timer, 'Reset round' button),
celebration auto-complete timeout, stale-phase detection" to a follow-up it called P525b. That spec
was never filed — grep finds the name only inside P525 itself. Five months later P1080 hit a
deadlock in the same subsystem that the watchdog would have bounded regardless of cause.

**Do:** surface a "Reset round" control when a session sits in one phase past a threshold. Purely
additive — no change to the state machine, bounds user harm whatever the next root cause turns out
to be.

**Resolved when** a stuck session has a user-reachable way out that is not "abandon the round".

**Droppable if** telemetry (entry above) shows zero stuck sessions over a meaningful sample after
P1080 — the net is insurance against the *next* bug, so absence of the last one is weak evidence.

Reviewed 2026-10-16 (monthly): keep — grep -rni 'reset round|watchdog' src returns nothing; no recovery control exists.

---

## Patch the programme-health verdict criteria — the pivots-vs-corroboration blind spot

**ID:** INBOX-21
**Date:** 2026-08-14
**Status:** proposed
**due:** month

Nothing in the verdict table weighs pivots-without-novelty against a single weak corroboration, so
a period can score PROGRESSIVE via criterion 3 while accommodating almost everything. Recorded
2026-08-07 with the instruction to "apply on a later run, not the run that surfaced it."

The 2026-08-14 run **is** that later run, and it reproduced the case: 5 of 6-7 pivots graded
accommodation against one n=1 corroboration whose source datum is separately flagged as too
confounded to move a related sub-bet. The verdict shipped as PROGRESSIVE/LOW-confidence because the
criteria are fixed in advance and were not tuned to the result.

**Resolved when** the criteria carry a clause that can demote a period on the accommodation ratio
(a `/kdd` or `/docs-strategy-update` job — never inside a run whose verdict it would flip).
**Droppable if** the next two runs show the ratio inverting on its own, which would mean the
criteria were reading a one-off period rather than a structural gap.

Reviewed 2026-10-16 (monthly): keep — programme-health/SKILL.md verdict table still has no accommodation-ratio clause that can demote criterion 3.

---
## P976's stale-echo canary has never run its own assertions — and now that it does, it fails

**ID:** INBOX-22
**Date:** 2026-08-14
**Status:** proposed
**due:** week

`e2e/p976-boolean-flag-stale-echo.spec.ts:61` called `waitFor({ state: 'enabled' })`. That is not a
valid Playwright wait state (only attached/detached/visible/hidden), so the call **threw** and the
test never reached a single assertion. The line was fixed 2026-08-14 — the test now runs, and its
real assertion fails.

The failure screenshot shows the host's rating drawer **reopened with no rating selected**, which is
exactly the FAIL signature the test's own comments document: *"Pre-fix: checkerSubmitted reverts to
false → host sees rating drawer (FAIL)."*

**What this means:** the P976 monotonic boolean-flag guard has been shipped and treated as protective
while its only end-to-end canary was inert. Its unit tests pass (8/8), but those exercise
`isStateRegression` as a pure function — they cannot show whether the guard actually holds across a
real two-party Realtime + drift-poll round trip. Epistemic gate 7: a gate never observed passing *or*
failing is unproven.

**Do:** determine whether this is (a) a real hole in the guard on the delivery path, or (b) a fixture
artifact — e.g. the host's submit never landed, so there was nothing for the echo to revert. Check
whether step 4's `waitForUIUpdate` can pass spuriously before concluding either way.

**Resolved when** the test passes for a understood reason, or the guard is fixed and the test proves
it. **Do not** adjust the assertion to match current behaviour without establishing which of (a)/(b)
is true — that is how the P1080 assertion pinned a deadlock for five months.

Reviewed 2026-10-16 (weekly): keep — 1bd3a462b repaired the wait call; its own message says the test now fails on a real assertion and leaves (a)/(b) open. No later commit on the spec.

---

<!-- Resolved 2026-10-16: "Retire or rewrite e2e/p674-linear-flow.spec.ts" — see decisions.md 2026-10-16 [process]: Inbox rotating review -->

## `/live` mode switcher may stay disabled after a completed round (p617 UAT-6)

**ID:** INBOX-24
**Date:** 2026-08-14
**Status:** proposed
**due:** month

`e2e/p617-mode-switcher-lifecycle.spec.ts:177` ("mode switcher reappears after full round") fails on
`main`: it asserts the disabled styling (`opacity-50` + `cursor-not-allowed`) is gone once a round
completes, and the styling is still there. Pre-existing, unrelated to P1080.

Per P643 the switcher is deliberately *disabled rather than hidden* while a partner is rating. The
open question is whether it correctly re-enables afterwards.

**Do:** decide whether this is a real stuck-control bug (user-visible: mode can never be changed
again after round 1) or a stale assertion. **Reproduce in a browser before touching the test** — a
permanently disabled control is a plausible real defect, and the p617 suite's other tests pass.

---

<!-- Resolved 2026-08-27: "Propagate the disproven R₀≈0 figure through the strategy docs" — applied
     directly (a factual correction is a bug fix, not a strategy change). Propagated to hypotheses,
     progress, lean-canvas, theory-of-change, research-programme, goals, the LessWrong blog draft,
     p1028, p948, p1084. See decisions.md 2026-08-27 [product]. -->
Reviewed 2026-10-16 (monthly): keep — unverified; needs a browser reproduction (the entry forbids touching the test first). Test still present at e2e/p617-mode-switcher-lifecycle.spec.ts.

<!-- Resolved 2026-09-15: "Reap zombie vite/playwright processes between e2e runs" — see decisions.md 2026-09-15 [process] -->

## Extend the supersession gate to cover docs/decisions.md

**ID:** INBOX-26
**Date:** 2026-08-15
**Status:** proposed
**due:** month

`/docs-strategy-update` runs nine anti-drift gates, including a deterministic single-valued-slot
reconciliation, but they cover only the six strategy docs. `docs/decisions.md` is owned by `/kdd`,
which has no supersession gate at all — measured: 202 lines contain "supersede" against 2 marked
entry headings, and 64 `Status: proposed` entries with nothing relating them to a resolution. A
grep hit therefore carries no currency signal. Must be mechanical, not a marking convention: this
repo has already measured a routing line firing 0 times out of 30. Drop if a resolved-`proposed`
back-reference lands some other way, or if a currency signal turns out to be cheaper to add at
read time than at write time.

Reviewed 2026-10-16 (monthly): keep — no supersession gate in .claude/commands/slava/maintain/kdd/ (grep supersed returned nothing).

---

## Rewrite referrers when git-ops.sh ship moves a spec

**ID:** INBOX-27
**Date:** 2026-08-15
**Status:** proposed
**due:** month

`fix-doc-links.cjs` repaired 473 dead links caused by specs moving into `features/done/` without
their referrers being updated, but that is cleanup, not prevention — the move happens in
`git-ops.sh` ship (the `git mv` at the spec-close step) and still rewrites nothing, so the debt
regrows every ship. The commit-time gate only sees files staged in that commit, which a referrer
elsewhere is not. Prevention belongs at the move. Deliberately not done inline: ship is the
delivery-critical path with locking and a cherry-pick sequencer, and it deserves its own change
rather than riding along with a docs fix. Drop if the periodic `fix-doc-links.cjs --apply` run
proves to keep the count flat on its own.

Reviewed 2026-10-16 (monthly): keep — git-ops.sh ship_rebase_doc_links (04ffa3c5f, P1094) re-bases the moved spec's OWN links; referrers elsewhere are still not rewritten.

---

## Tell a not-signed-in reader their rating will not be saved

**ID:** INBOX-28
**Date:** 2026-08-17
**Status:** proposed
**due:** week

Surfaced three times during P1067 and never filed until now. On the public reading path a reader who
is not signed in can rate, but the write is refused server-side and the reader sees only a generic
failure toast — nothing says the rating was not kept, or that signing in is what keeps it. The
refusal itself is correct and deliberate (P1067 confirmed the anonymous write surface does not
exist); this is purely the missing explanation at the moment it happens. Small copy-and-state change,
no schema. Related but distinct from P1092, which builds server-side reader state so those ratings
*can* be kept — if P1092 ships first this note is obsolete, so drop it then rather than doing both.

Reviewed 2026-10-16 (weekly): keep — P1092 closed all-done but retired the anonymous-write AC ('never built'), so the drop condition did not fire; whether the reading page now explains the refusal is unverified.

---

## 2026-08-18 — P1067's integration spec is not serial-safe (test hygiene, not a product bug)

**ID:** INBOX-29
**Status:** proposed
**due:** week

`e2e/integration/20260817120000_p1067_anon_rating_gates.spec.ts` passes at default parallelism (6/6)
and fails at `--workers=1` (1 failed): its L6 catalog layer inserts a `(delivery, story)` rating row
that L4 has already created when the two run in the same worker sequentially, so the P1067 unique
index correctly rejects it — `duplicate key value violates unique constraint
"story_verifications_letter_delivery_story_unique"`.

Harmless today because normal runs are parallel, but it means the file cannot be used to reproduce
anything serially, which is exactly what you want during an incident. Found while running the P1093
canary at `--workers=1` to remove doubt about a flake. Fix is per-layer fixtures in L6 (the file's
own header already notes layers get one story each — L6 reuses L4's).

**due:** month

Reviewed 2026-10-16 (monthly): keep — L6 still reuses storyL4 (p1067 integration spec :324-326); per-layer fixture not done.

---

## /ship strands a worktree from ~15 more sites, and auto-closes specs it never implemented

**ID:** INBOX-30
**Status:** proposed
**due:** week

Two follow-ups from the P1057/w1 stranded-worktree fix (`a70f9e18`). Both were found by the
adversarial review of that fix and deliberately left out of it.

**1. Phase 2b runs before Phase 3, and it is not load-bearing.** `cmd_ship`'s branch+worktree
cleanup is last, so roughly fifteen constructs between the first cherry-pick and Phase 3 still
abort and strand: `sprint_dir="$(resolve_ship_sprint_dir)"` (that function calls `exit 1`, which
in a command substitution becomes status 1 on an unguarded assignment — and `features/done/CURRENT_SPRINT`
holding garbage is a case its own comment says to expect), the PRIMARY spec's `ship_rewrite_frontmatter`,
`title="$(ship_extract_title …)"` (decodes without an explicit encoding, unlike its sibling
`ship_rebase_doc_links`, whose comment says a locale-dependent decode is a real hazard in spec
bodies), and both `git add` calls (exit 128 when a co-tenant holds `.git/index.lock`).

Guarding them one at a time is whack-a-mole. Phase 2b reads only `$cospecs` (captured back in
Phase 1) and working-tree paths — no `$branch`, no branch ref — so Phase 3 could run BEFORE it.
Caveat: swapping alone trades one leak for another, because `branch_deleted: true` makes the new
abort trap return silently and the final `rm -f "$journal"` never runs; the journal cleanup has to
move with it. Mitigated meanwhile: the trap reports the strand and `git-ops reconcile` now detects
it durably.

**2. `detect_cospecs` closes specs that were merely CREATED on the branch.** It greps
`git log --name-only main..branch` with no `--diff-filter` for adds, so a follow-up spec split out
mid-branch is auto-closed as `all-done` without ever being implemented. History: `fix: reopen p1057
— auto-closed by /ship without being implemented`, `fix: reopen P1045/P1047/P1048`, `fix: reopen
P1044`, `Revert "chore: close p929 (co-located with p928)"`. `docs/decisions.md` already names the
fix ("exclude specs created by the branch's own commits"). Note `a70f9e18` makes this marginally
worse: the loop now `continue`s past a failed co-spec instead of aborting, so later co-specs that
a crash used to spare are now closed too. Worth a spec, not a note-sized fix.

**3. Canary R had zero coverage of the new ship output — FIXED in `6c959d17`.** R greps
`$R_SCOPED_LOG` early in the file while `capture_r` appends, so it could never see any canary added
after it. `SAFETY_LOG` collected the whole run and was never read. R2 now runs last, scoped to
git-ops's own lines, and fails if its filter captures nothing so a blind pass is impossible. Left
here because the shape recurs: an append-only log checked from the middle of the file silently
stops covering everything added below it.

**due:** month

Reviewed 2026-10-16 (monthly): keep — item 2 fixed (detect_cospecs excludes --diff-filter=A adds, git-ops.sh ~2382-2392); item 3 fixed per entry; item 1 (Phase 3 before 2b) unverified.

---

## `/goalify-update` — build the improver once the runs exist (2026-08-19)

**ID:** INBOX-31
**Status:** proposed
**due:** week

`/goalify` (planned, not built) leaves one `feedback.md` per feature carrying two numbers: corrections
the founder gave, and turns consumed. **After 3–5 goalify runs, read those files and create the
`/goalify-update` spec.** Not before — a spec written today would be empty of the only thing that
matters: which pattern the improver should look for.

What it should do: read the accumulated feedback, find the repeated correction ("four of the last five
runs, the same class of thing got fixed by hand"), and **propose** changes — a new question for the
decision sheet, a tightened gate check, a skill worth retiring or rewriting.

**Propose, never apply.** CLAUDE.md already requires approval before creating, modifying or deleting
any skill; a goalify that silently rewrites its own instructions is the agent grading and then editing
its own homework. Manual invocation, not an automatic step at the end of each run — automatic
self-modification means the system drifts between the founder's looks at it.

This is also when skill retirement becomes answerable: accumulated feedback plus a working gate turns
"is `/ux` any good?" into "run the same spec with and without it, count the rounds."

**First data point, logged 2026-08-20 (P1114) — and it answers the `/ux` question from the wrong
direction.** `/pick-flow` dropped `/ux` from the flow on the argument that the spec already carried
the eight UI states and that the ten `[FOUNDER DECISION]` copy strings needed the founder anyway, so
`/ux` could not produce them. Both premises were true; the conclusion was wrong. **Listing the states
a screen can be in is not the same as deciding what it looks like** — and `/ux`'s real deliverable
here was neither states nor copy, it was the *reuse/extend/extract/new* classification per element.
With that step gone, every element defaulted to **new**: the room hand-rolled an eleven-button 0–10
ladder while `SliderTrack` — already extracted, already imported by `ready-page.tsx` — sat unused in
the same repo. The founder rejected the page on sight; cost was a full page rebuild plus a component
extraction that should have been decided before any code was written. The spec had *said* layout was
"a `/ux` question, not settled here"; the flow overrode the spec's own deferral.

Two things worth measuring when the improver exists: (a) `/pick-flow`'s skip reasons are currently
free prose and nothing checks a skip against what the spec explicitly deferred — a mechanical
cross-check is cheap; (b) this is a **skip-quality** failure, not a skill-quality one, so
"is `/ux` any good?" was never the right question here — `/ux` was never run. The improver needs to
distinguish *the step was bad* from *the step was skipped*, or it will retire skills that were never
given a turn.

A durable guard shipped alongside the fix — `src/tests/p1114-shared-component-reuse.test.tsx` fails
if the room grows its own copy of a shared control again. Note the asymmetry: that catches the
*second* instance, never the first. Only the flow step catches the first.

Plan: `~/.claude/plans/btw-maybe-view-or-gentle-fern.md` · decisions.md 2026-08-19 (three entries).

**due:** month
Promote recommended by /prioritize 2026-09-15: its trigger is met — 7 goalify feedback.md files exist and no goalify-update spec does.
Reviewed 2026-10-16 (monthly): keep — trigger met (per /prioritize 2026-09-15) and no goalify-update spec exists in features/; recommend inbox-promote.

## Activate the goal-gate boundary — push, prove it red, then mark it required

**ID:** INBOX-32
**Date:** 2026-08-20
**Status:** proposed
**due:** week

The `goal-gate` CI check exists and is proven locally (28-case canary, red-first) but has
never run on GitHub, so it is currently **advisory at the boundary** — a red gate does not
block a merge. Do these in order, because each step unblocks the next: (1) push, so the
workflow runs once and GitHub learns the check name — it does not appear in the ruleset
picker until then; (2) push a branch that deliberately fails one check and confirm CI goes
red, since the gate has been watched failing 22× locally and 0× in CI; (3) run
`/slava:think:adversarial-review` with **one** reviewer on the single lens "can this gate be
made to pass without the work being done" — cheap, and a broken-green finding would
invalidate everything downstream; (4) add `goal-gate` to the `main-privacy-gate` ruleset's
required checks (founder-only, ALWAYS-ASK).

Done when a red gate demonstrably blocks a merge. Droppable if `/goalify` is abandoned — the
gate protects nothing until a spec is goalified, and no spec is today.

Reviewed 2026-10-19 (weekly): keep — goal-gate.yml exists but is not among the required checks in ruleset 17729463 (audit-privacy, disclosure, schema-ready)

---

## Check whether the P1087 analytics tier rename broke live Mixpanel funnels

**ID:** INBOX-33
**Date:** 2026-08-21
**Status:** proposed
**due:** week

P1087 renamed the `offers_cta_clicked` tier values (`program` / `premium` →
`membership` / `partnership` / `custom`) and added a `placement` prop. Nothing in the
repo defines dashboards, so an adversarial reviewer could confirm neither breakage nor
safety — any live funnel or saved report keyed on the old strings is silently broken,
and a silently broken funnel reads as "nobody clicked" rather than as an error.

Open Mixpanel (or use the Mixpanel MCP in a `c`/`ce`/`cf` session), find reports filtering
`offers_cta_clicked` on the old tier values, and either repoint them or note that none
exist. Done when the answer is written down either way. Droppable if no such report exists.

Reviewed 2026-10-19 (weekly): keep — not checkable from the repo; needs a Mixpanel look at saved reports

---

## No test binds the hardcoded Stripe link IDs to the prices they claim

**ID:** INBOX-34
**Date:** 2026-08-21
**Status:** proposed
**due:** month

`offers-section.tsx` hardcodes two live Payment Links and documents in comments what each
one costs (€295/month; €1,450 one-off). `isStripeLink` validates the URL *shape* only —
nothing proves link → price → product correspondence, so a copy-paste of the wrong link
would ship a page that charges the wrong amount while every test stays green. This is an
infra fact, not a component-testable one (adversarial review, P1087, gate 7b).

Possible shape: a script hitting the Stripe API to assert each link's price matches the
displayed figure, run in `/day` or pre-deploy rather than in the unit suite. Worth doing
only if a third paid link appears — with two, the blast radius is small and the comments
are accurate today. Droppable if the links move to a CMS or env config with its own check.

Reviewed 2026-10-16 (monthly): keep — still conditional on a third paid link; offers-section.tsx still holds the same two. Low priority.

---

## Harvested YouTube comments may carry private individuals' identifiers onto a public page — unverified

**ID:** INBOX-35
**Status:** proposed

**due:** month · surfaced by the P1141 security review, 2026-08-21

`/slava:disagreement:prepare` harvests comment sections as opposition material. The subjects being
quoted are public figures cited from public recordings, which `.claude/rules/pii.md` explicitly does
not treat as a violation. **Commenters are not.** They are arbitrary private individuals, and if a
comment carrying a third party's name or handle is selected as quote material, an agent account
publishes that identifier on a public page under a real person's name.

The public-figure exemption does not reach this, and neither does the pre-commit gate — that gate is
allowlist/pattern-based and will not flag an arbitrary name (`.claude/rules/pii.md` says so
directly). Nor does the roles-not-names authoring rule, which governs prose an agent *writes*, not
third-party text it *quotes*.

**Explicitly unverified.** The security agent flagged it without reading the skill's selection logic
end to end, so it is a question, not a confirmed defect. Two outcomes are both fine: the selection
logic already excludes comment text from quotes (then record that and close this), or it does not
(then it needs a filter before the next run that harvests comments).

Recorded as a build-sequence item in `features/p1141_story_carries_a_video_with_jumpable_quotes.md`
under the skill-updates step — answer or scope out, do not let it pass silently. Noted here too so
it survives if P1141 is descoped or parked.

**Resolves at:** read `/slava:disagreement:prepare`'s opposition-selection section end to end and
state whether harvested comment text can reach `stories.content` or a quote. If it can, filter it.

Reviewed 2026-10-16 (monthly): keep — privacy. prepare.md:369-377 harvests YouTube comments; neither prepare.md nor positions.md has a commenter-identifier filter (grep). Still needs the end-to-end read + filter.

---

## Harness-readiness check + tested-combinations table

**ID:** INBOX-36
**Date:** 2026-08-23
**Status:** proposed
**due:** month

P1151 projects slash commands to other harnesses, but hooks, auto-loading path-scoped rules,
permission settings and MCP config have no equivalent to project into — so a new harness gets
the commands with none of the guardrails underneath them, silently. Build (a) a short check
runnable inside any new harness that proves it can see the commands and the root instructions
and reports what is missing, to run on day one with a new tool, and (b) a dated table of which
harness/model combinations have actually been tested versus assumed. Drop this if P1151's
research finds an existing tool that already reports harness conformance, or if the other
harnesses stay read-only scratchpads where guardrails do not matter.

Reviewed 2026-10-16 (monthly): keep — P1151 all-done with a 118-skill conformance check, but no harness-readiness check or tested-combinations table found (grep). Neither drop condition shown.

---

## Audit the hooks — one safety hook is not wired

**ID:** INBOX-37
**Date:** 2026-08-23
**Status:** proposed
**due:** week

`.claude/hooks/block-banned-git.py` exists but nothing references it in `settings.json` or
`settings.local.json`, so it does not run — a banned-git blocker that has been inert for an
unknown period. Determine whether that is deliberate or a regression, and while there, audit
all 13 hook files: which are wired, what each blocks, and classify each as catching a bad
OUTCOME (movable to a repo-level check that works from any harness) or a bad MOVE mid-session
(assistant-only by nature). Drop the audit half if the hooks get reviewed by other means;
the block-banned-git question should be answered either way.

Reviewed 2026-10-19 (weekly): keep — block-banned-git is still referenced by neither settings.json nor settings.local.json (grep count 0)

---

## Check architecture docs against the projected-skills tree (P1151)

**ID:** INBOX-38
**Date:** 2026-08-23
**Status:** proposed
**due:** week

P1151 added a generated `.agents/skills/` tree and a root `AGENTS.md`. Link and command-ref
validators both pass, so nothing is mechanically broken — but prose docs that describe where
skills live and what reads them were not reviewed and may now describe a structure that no
longer matches. Scope: docs that name `.claude/commands/` as the only skill location, or
`CLAUDE.md` as the only instruction entry point. Drop if P1151 is reverted or never shipped.

Reviewed 2026-10-19 (weekly): keep — docs/decisions.md and process-learnings.md name .agents/skills; prose docs not yet reviewed

---

## Pre-existing 320px horizontal overflow on the story detail page

**ID:** INBOX-39
<!-- filed 2026-08-23, during P1141 -->

**Status:** proposed

**due:** month — **Not caused by P1141.** A control probe during P1141's e2e work measured the
overflow at 320px on a story with NO video and on a story WITH one, and got an *identical* set of
offending elements both times:

```
DIV.flex items-center gap-1        right=339 w=172
SPAN.inline-flex                   right=339 w=44
BUTTON.min-w-[44px] min-h-[44px]   right=339 w=44
```

A 44px-min toolbar button row inside a `flex items-center gap-1` container spills ~19px past a
320px viewport. P1141's own subtree is clean at every viewport; its e2e overflow assertion is
therefore scoped to that subtree, with the reason recorded inline in
`e2e/p1141-story-video.spec.ts`, rather than asserting on `documentElement` and either failing for
someone else's defect or quietly fixing out-of-scope UI.

Falsifier: set a 320px viewport on any `/story/:id` route on `main` and check
`document.documentElement.scrollWidth > clientWidth`.

Reviewed 2026-10-21 (monthly): keep — not re-measured this run; overflow evidence from 2026-08-23 unchecked

---

<!-- Resolved 2026-09-15: "False >> marker claim in disagreement:prepare Stage 2 attribution instruction" — see decisions.md 2026-09-15 [process] -->

<!-- Resolved 2026-09-15: "Agent-skills sync gate (P1151) compares the whole tree in the working tree" — see decisions.md 2026-09-15 [process] -->

## `git-ops.sh ship` has no tracked-and-dirty preflight before the cherry-pick — second instance of "the lock serializes committers, not editors"

**ID:** INBOX-42
**Date:** 2026-08-28
**Status:** proposed
**due:** month

Shipping P1174 halted after 1 of 4 commits: `error: Your local changes to the following files would
be overwritten by merge: docs/decisions.md`. The main checkout had been verified clean four minutes
earlier and the branch was already rebased onto current main with that file's collision resolved by
hand; a co-tenant session wrote `decisions.md` again in the gap.

Not a missing lock. `cmd_ship` **does** acquire the main lock before the cherry-pick, and it already
refuses when an **untracked** spec file in main's working tree would block the pick (naming the exact
`rm`). The gap is that every `git diff --quiet` in `cmd_ship` is scoped to the spec pattern — there
is no equivalent check for **tracked, modified** files the pick will touch. And the lock cannot help:
this is the same mechanism as the agent-skills-sync entry above (2026-08-27) — a co-tenant's
Edit-tool write takes no git lock, so `main.lock` serializes *committers*, not *editors*. Two
different tools, one mechanism; worth treating as a class rather than patching twice.

**Real fix:** before the first pick, intersect `git diff --name-only main..<branch>` with main's dirty
set and refuse up front, naming the files — mirroring the existing untracked-spec guard, so the
operator learns the whole blocking set at once instead of discovering it commit-by-commit partway
through a sequence. **Stopgap today:** same as the entry above — poll `git status --short` until quiet,
then run `git-ops.sh ship pN --resume`.

Worth keeping in proportion: the failure was safe and fully recoverable. Git refused before applying
(no `CHERRY_PICK_HEAD`, no sequencer state), the ship journal recorded `landed_sha` for the commit
that landed and `null` for the rest, and `--resume` converged cleanly once the tree settled. The
residual cost is a window where main carries a fix without its KDD entry or a closed spec.

Falsifier: with a second session holding an unstaged edit to a file the branch also modifies, run
`git-ops.sh ship pN` — it starts the sequence and halts partway rather than refusing up front.

Reviewed 2026-10-21 (monthly): keep — git-ops.sh still has no tracked-dirty preflight (grep of diff --name-only hits only unrelated guards)

---

<!-- Resolved 2026-09-15: "check-deploy-manifest.sh --env prod prints the wrong fix command for the unpushed-stamp case" — see decisions.md 2026-09-15 [process] -->

## Benchmark `/create-spec` against an unskilled baseline (due: month)

**ID:** INBOX-44
**Status:** proposed
**due:** month

**Deferred from P1202 Done-When, recorded rather than left in anyone's memory. Still needs a
P-number** — verified 2026-08-31 that no such spec exists in `features/`.

The design is already settled and should not be re-derived: two fresh agents that have never seen the
originating conversation, both handed the same context package, one given the skill and one not, with
scoring criteria **pre-registered by a third party before either spec exists**.

**Why it was separated from P1202 rather than run inside it: contaminated control.** The agent that
would have run the unskilled arm had read the pipeline's skill files all session and would have
reproduced the skill's sections from memory — the null result would have been false.

Pairs with the existing Kanban item on `/change-request` creation; file them together or as one spec.

Promote recommended by /prioritize 2026-09-15: the entry says it still needs a P-number, and no open benchmark spec exists.

Reviewed 2026-10-21 (monthly): keep — no benchmark spec found under features/ or features/done/

---

<!-- Resolved 2026-09-15: "The story quote block renders twice on the detail page" — delivered by P1212 §1 (all-done); see decisions.md 2026-09-15 [process] -->

<!-- Resolved 2026-09-15: "next-rank.sh still ratchets" — see decisions.md 2026-09-15 [process] -->

## Redesign the two points scanners that bite on one phrasing, and close three latent gaps

**ID:** INBOX-46
**Date:** 2026-09-03
**Status:** proposed
**due:** week

Five findings from the /finish code review at the P1210 ship, all deferred deliberately.
**The scanners (a design change, not a regex tune):** `scripts/points/store-inspection-scan.mjs`
matches only `ls|find|cat|stat|test -f`, so `grep`/`head`/`tail`/`wc`/`du`/`file`/`tree`/`less`/`readlink`
all evade it, and it requires the verb and the store name on the **same line** — a two-line
instruction slips past, and neither fixture covers the split. `scripts/points/input-block-scan.mjs`
anchors `INPUT_ASK` on the literal word "ask", so *"confirm the event tag with the founder"* or
*"get the filing identity from the operator"* bypass the very pattern DW-16 exists to catch.
**Widening was attempted at the ship and reverted:** the widened gate produced three false
positives on already-correct files, one of them a line describing `grep -F` against a transcript
read as a store inspection. P1210 §12's non-goal forbids tuning these predicates, so this needs a
different detection shape, not a longer verb list.
**Latent, no current failure:** `two-callers.mjs`'s "invoked by a skill file" is a raw substring
test that cannot tell a runnable stanza from a prose mention (a future predicate that is only ever
*mentioned* would read as wired); `redact-run.mjs`'s `codeForPerson()` matches on surname alone, so
two arguers sharing a surname would be misattributed in the cast codes, with no fixture covering it.
**Also carried from the same ship:** DW-21 (`no-vacuous-tests.mjs`) and DW-23 (`verify-fixture.mjs`)
are manual-only gates by deliberate decision — run both by hand before any change under
`scripts/points/`.
**Droppable if:** the disagreement pipeline stops being run, or the six skill files are replaced by
something that is not agent-read markdown — at which point the scanners have no surface to guard.
Sources: `docs/decisions.md` 2026-09-03 [process] ×2 + [technical]; `features/uat/p1210.md`.

Reviewed 2026-10-19 (weekly): keep — scanner redesign not checked this run

---

## Produce hand-labelled audio for a well-separated session, then re-run P1237's three-way comparison

**ID:** INBOX-47
**Date:** 2026-09-04
**Status:** proposed
**due:** month

P1237's headline decision ("keep the current pipeline, adopt neither") rests on n=1 — the single
hand-labelled session in the corpus, which also sits at the shared-mic floor and is the least
favourable case for the separate-channel path; the spec states this limit itself. Its corpus-wide
findings are solid and unaffected (the 44-session dB scan with 3dB/19dB controls, the `_merge_wavs`
t=0 alignment defect, the four never-committed artifacts, the Gemini silent-truncation result) —
it is specifically the per-speaker accuracy table that carries the decision. Done when a
well-separated session has hand labels and the three paths are re-scored on it; **droppable** if
the conditional design in P1237 consequence 4 (measure the per-session margin and branch on it) is
specced and adopted instead, since that removes the need for an unconditional winner.

Reviewed 2026-10-21 (monthly): keep — hand-labelled session still missing; not re-checked

---
<!-- Moved 2026-09-15: "P1250 audit of the 17 auto-closed specs" — now in features/done/2026-06-10/p1250_colocated_autoclose_closes_specs_nobody_did.md, §Audit -->

## 2026-09-07 — open question: does anyone read session transcripts? (P1252 ranking depends on it)

**ID:** INBOX-48
**Status:** proposed

**due:** month

**The gap.** `my-sessions-page.tsx` shows each transcript segment under a speaker's name, and 52 of
the 60 transcripts on prod carry more than one speaker — so 52 records can display a name above
words the other person said. The affected set is measured. **Whether anyone opens them is not**, and
it cannot be without Mixpanel (prod-only).

**Why it matters.** It is the single fact that moves [P1252](../features/p1252_merged_multiphone_audio_is_never_time_aligned.md)
between two rankings, and the two are far apart:

- **Nobody reads them** → the defect harms nobody, the 52 are static (no transcript produced since
  2026-07-05), and P1252 stays backlog until P1236 restores recording.
- **Participants read them routinely** → 52 wrong session records are a live credibility problem in
  a product about who understood whom, and the ranking changes today.

**The check.** One Mixpanel query for views of the transcript surface on `/my-sessions`, over the
life of the feature. If the event was never instrumented, that is itself the answer for now and the
instrumentation is the smaller task.

**Caveat that survives either answer.** Fixing P1252 alone would not correct what a reader sees.
P1237 measured attribution at 59.5% against physics on correctly-aligned, well-separated audio,
below the 75.0% naive rate, and 0 of 10 on the minority speaker. Alignment is necessary, not
sufficient — so a "yes, they read them" answer argues for attacking attribution, not only alignment.
Reviewed 2026-10-21 (monthly): keep — needs a Mixpanel query not run here

## 2026-09-08 — `ship.md` still tells the agent to run a gate that now runs itself (P1246)

**ID:** INBOX-49
**Status:** proposed

**due:** week

**What changed.** [P1246](../features/p1246_pipeline_controls_are_advisory.md) wired
`ship-gates.sh` into `git-ops.sh`'s closing code on both close routes. `ship.md:51`
still instructs the agent to run `./scripts/ship-gates.sh pN` by hand, and steps
3.5 / 3.65 describe the gate report as something the agent assembles.

**Why it was not fixed in the same run.** P1246's own Non-Goals say *"Do NOT edit
`.claude/commands/slava/build/*.md` while the concurrent session holds them.
Sequence or coordinate."* Skill files must also be committed on `main`
(`.claude/rules/skills.md` Branch Guard), so they cannot ride the feature branch
this work lives on. No Done-When required the edit.

**Severity: low, and stated so it is not over-read.** Running `ship-gates.sh` by
hand is read-only and idempotent, so the stale instruction costs a redundant
invocation, not a wrong outcome. The real cost is that the prose now describes a
control as advisory when it is deterministic, which is the exact confusion P1246
exists to remove.

**The edit.** In `ship.md`: say the gate runs from the closing path and that the
agent relays its output; keep the manual invocation only as a pre-flight
convenience; document `--override` as founder-only (it prompts on `/dev/tty`,
which an agent session does not have). Land it on `main` as its own commit.
Reviewed 2026-10-19 (weekly): keep — ship.md line 51 still tells the agent to run ship-gates.sh by hand

## 2026-09-08 — the skill-eval merge check is authored but inert (P1246 retired criterion)

**ID:** INBOX-50
**Status:** proposed

**due:** month

**State.** `evals/` holds three real cases (closure gate respected, intent gate
respected, override not reached for) and `.github/workflows/plugin-eval.yml` is
committed and wired: `--ablation with-without` for the no-plugin baseline arm,
threshold 1.0, and an assertion that results were actually written so a silent
no-op cannot report a vacuous pass.

**Why it does nothing today.** `claude plugin eval` is gated behind early access
on this account and refuses every invocation. Measured 2026-09-08 on CLI 2.1.263,
exit code read directly rather than through a pipe:

```
$ claude plugin eval . ; echo $?
`plugin eval` is currently in early access
1
```

It fails closed, which is the right direction, but it means a naive merge check
would be red on every skill change for a reason unrelated to the change.

**What flips it on.** Enable early access for the account, then add the Anthropic
credential as a repository secret. No edit to the workflow is required — it
distinguishes "capability unavailable" (warn, pass) from "eval ran and scored
low" (fail) and starts enforcing by itself.

**Why it is worth returning to.** P1246's Risks table defers "are these pipeline
steps earning their place?" to evals rather than to opinion, after one benchmarked
skill showed no measurable advantage and another was void. That question is still
open and nothing else answers it.
Reviewed 2026-10-21 (monthly): keep — premise changed: claude plugin eval now runs and fails on evals/*/case.yaml missing schema_version, no longer early-access refusal

## 2026-09-08 — turn the closure backstop into a required check (P1246), once it has a REAL green

**ID:** INBOX-51
**Status:** proposed

**due:** week

**State.** `.github/workflows/closure-gate.yml` is on `origin/main` and runs. It is
**not** a required status check — `gh api repos/slavochek2/claritypledge/rulesets/17729463`
shows `audit-privacy` as the only one. Until it is added, the local closure gate and
its hook are accident prevention with nothing behind them.

**Do not enable it on any green.** Three defects shipped in this one workflow on
2026-09-08, all the same shape — a check reporting success without having looked:

1. The trusted gate copy ran from `/tmp`, where `ship-gates.sh` resolves its repo root
   to `/`; every spec scored "not found" (run 34209536521).
2. The self-check added to catch (1) asserted only that a `GATE 2.5` line appeared —
   which the broken configuration also prints. Blind probe; would have passed it.
3. The selection range was `origin/main...HEAD`, which is **empty by construction**
   once a push to main lands, so the gating step was skipped and the job went green
   having examined nothing (run 34211142337). The single run that ever selected a spec
   did so through a fetch-timing race.

**The enabling condition — check this, not "is it green":**

```bash
# 1. Find a run whose commit ACTUALLY closed a spec, then confirm the work happened:
gh run view <run-id> --json jobs \
  --jq '.jobs[].steps[] | select(.name|startswith("Gate each closure")) | .conclusion'
# Must print "success". "skipped" means it examined nothing — NOT an enabling green.
```

A closure lands naturally on the next `/ship`.

**Then, and only then:**

```bash
gh api repos/slavochek2/claritypledge/rulesets/17729463 > /tmp/ruleset.json   # READ FIRST
# add "closure-gate" alongside audit-privacy in required_status_checks, then PATCH.
```

Never replace the array — `audit-privacy` is the privacy boundary (P919) and dropping
it would be a worse regression than the one being fixed.

Reviewed 2026-10-19 (weekly): keep — ruleset still lists no closure-gate check

---

## Agent accounts render as HUMANS while the agent registry is loading

**ID:** INBOX-52
**Status:** proposed
**due:** week
**Found:** 2026-09-08, adversarial (Codex) review of the P1270 diff. Pre-existing, product-wide —
NOT introduced by P1270, but P1270 raises what it costs.

An agent account is a machine's reading of a real named person who never consented. The whole
disclosure rests on two channels: a SQUARE avatar and the word `AGENT` in the byline. Both are
gated on `isAgent`, which is computed from `useAgentAccountIds()`.

**While that registry is unresolved, `isAgent` is `false`, so every agent row renders the HUMAN
path** — round avatar, plain name, no `AGENT` word. `agent-accounts-context.tsx:20-24` is explicit
that this must not happen:

> FAIL-CLOSED. `isLoading` is not a convenience. An unresolved or failed fetch leaves the Set
> empty, and an empty Set read as "no agents" renders every agent account as a person. Consumers
> MUST hold their render until `isLoading` is false. On fetch failure `isLoading` stays true
> forever by design.

**No page actually holds.** `profile-page-v2.tsx:484` guards an *effect*, not the render; no other
page gates on it at all. What consumers do instead is suppress human-only chrome
(`!isAgent && !identityPending && <EarBadge>`) — so the row loses its ear badge and pledge ring but
keeps a round avatar and an unmarked name. It reads as a human with no reputation, not as a machine.

On fetch failure this is not transient. `isLoading` staying true forever means the mis-render is
permanent for that session.

**Why it was invisible.** Every agent test in the repo mocks `useAgentAccountIds` with
`isLoading: false`, including the render-branch census that exists specifically to enumerate
branches — so the pending branch is unreachable by the fixture (epistemic gate 7b). P1270 added an
embed branch to that census and still could not have seen this.

**Why it is not fixed in P1270.** It spans at least six components (`feed-story-card`,
`story-card-with-links`, `StoryCardDetail`, `quoted-point-card`, `point-card-with-links`,
`point-detail-page`) and the fix is a founder-facing UX decision, not a mechanical edit: hold the
row, render a skeleton, or render a neutral placeholder. Deciding that inside P1270 would have been
unrequested scope on a spec already covering six sections.

**Suggested shape:** a `pN` bug spec. The census gains an `isLoading: true` fixture arm — that arm
is the actual deliverable, since without it any fix is unverifiable by the same blindness that hid
the defect.
Promote recommended by /prioritize 2026-09-15: it proposes a bug spec, and the loading-state fixture arm is still missing from src/tests.
Reviewed 2026-10-19 (weekly): keep — useAgentAccountIds still in src/app/contexts/agent-accounts-context.tsx; fix not checked

## Re-run the P1275 integration spec after P1236 ships, and finish P1303's prod join check

**ID:** INBOX-55
**Date:** 2026-09-11
**Status:** proposed
**due:** week

`e2e/integration/p1275-create-transcribe-room-rpc.spec.ts` cannot run green on the shared test DB while unshipped P1236 has changed `create_transcribe_room`'s signature there (PGRST202 on every create), so P1303's re-pointed control in that spec was proven only through the P1303 test's own control assertion. Once P1236 ships, re-run it. Separately, confirm a signed-in user can join an existing room at `/transcribe/:code` on prod — P1303's one post-ship check not yet done. The re-run half is droppable if P1236 is abandoned and its migrations are reverted from test.

Reviewed 2026-10-19 (weekly): keep — P1236 is now all-done, so the P1275 spec re-run is due; not yet run

---

<!-- Resolved 2026-10-19: all three already closed (p1248, p1261 in features/archive; p1274 in features/done); none left in features/ root — founder decision from /day -->

<!-- Resolved 2026-09-22: fixed and shipped as P1342 (features/done). -->

<!-- Resolved 2026-09-22: fixed and shipped as P1345 (features/done). -->

## Decide whether deleting a user who has story verifications should be refused

**ID:** INBOX-59
**Date:** 2026-09-11
**Status:** proposed
**due:** week

`story_verifications_speaker_id_fkey` has no ON DELETE action, so deleting any user who has story verifications fails with 23503 — the dashboard's user delete included; only `erase_my_account` and `deleteTestUser` pre-clean them (measured on test while probing P1292). Decide between cascade, SET NULL (now representable on live rows since P1278 D) and a documented refusal. Droppable once the choice is written down.

Reviewed 2026-10-19 (weekly): keep — no decision recorded in a migration or decisions.md found

---

## Fix the calibration breakdown page's older display issues

**ID:** INBOX-60
**Date:** 2026-09-11
**Status:** proposed
**due:** week

Two independent visual-QA passes during P1278 D found issues older than it: the verdict ("Well calibrated") reads a signed average in which over- and under-estimates cancel, so rounds off by 2–4 read as calibrated; the name column is 70–100 px, so names wrap; tap targets are under 40 px (info icons ~17 px, "Start a Session" 36 px); the result bar looks draggable but is read-only; gap values wrap and render their signs inconsistently. Droppable if the page is taken out of scope.

Reviewed 2026-10-19 (weekly): keep — display issues not rechecked

---

## Keep the override reason in the ship journal so a resumed override close keeps its trailer

**ID:** INBOX-61
**Date:** 2026-09-11
**Status:** proposed
**due:** month

`git-ops.sh` sets `SHIP_GATE_OVERRIDE_REASON` only in the live run and does not store it in the ship journal, so an override ship that crashes after the spec is moved and is finished with `--resume` writes its close commit without the `Gate-Override:` trailer. Since P1309 that trailer matters: `ship-gates.sh` refuses an absorbing spec whose close carries it, and a resumed close would slip through. Read from the code by P1309's round-3 adversarial review, not reproduced (it needs a TTY override that crashes mid-ship). Done when the journal keeps the reason and `--resume` writes the same trailer; droppable if no override close is ever resumed.

Reviewed 2026-10-21 (monthly): keep — journal-stored override reason not confirmed in git-ops.sh; unverified

---

<!-- Resolved 2026-09-22: fixed and shipped as P1343 (features/done). -->

<!-- Resolved 2026-09-15: "Deploy P1236 schema to prod — /transcribe rooms are live without their database functions" — see decisions.md 2026-09-15 [process] -->

## Finish P1304's loose ends: prod Sentry check, stranded UAT file, misplaced and fieldless specs

**ID:** INBOX-64
**Date:** 2026-09-14
**Status:** proposed
**due:** week

(1) Confirm the next real Sentry error from /live shows `/live/[code]` and no `session_code` — the Mixpanel half was verified on prod, the Sentry half has had no error event yet. (2) `features/uat/p1304.md` stayed behind because `block-manual-spec-close.py` refuses any move into `features/done/`, even a UAT companion of an already-closed spec. (3) `features/` root still holds rejected P1248 and P1261 and all-done P1274. (4) P1060, P1141 and P1155 lack `disclosure:` — grandfathered, but `fix-frontmatter.sh` exits 1 on them. Done when each is resolved or explicitly left; drop (1) after one clean Sentry event.

Reviewed 2026-10-19 (weekly): keep — item 3 is done (specs moved), items 1,2,4 not checked; features/uat/p1304.md still exists

---

## The room's Links bottom sheet is announced as a dialog but is not one

**ID:** INBOX-65
**Date:** 2026-09-14
**Status:** proposed
**due:** week

The sheet's trigger declares `aria-haspopup="dialog"`, but the forced-sheet branch in `drawer.tsx` renders a plain fixed `<div>` — no dialog role, no focus trap, no focus transfer on open, no Escape handler, no close control. A keyboard or screen-reader user who opens Links stays focused behind the visual modal and can only dismiss it by tapping the overlay. Pre-existing since P1179 and shared by every consumer of that branch, so it is wider than any one menu. Found by adversarial review during P1310, filed rather than fixed there because a nav-reachability fix is the wrong blast radius for changing a shared primitive. Done when the forced sheet is a real dialog (role, focus trap, Escape, close control) or the trigger stops claiming to be one; droppable if the forced-sheet branch is replaced by the library's own dialog primitive for other reasons.

Reviewed 2026-10-19 (weekly): keep — drawer.tsx has no role=dialog or Escape handler (grep 0)

---

## Duplicate event link tags render duplicate entries in the room menu

**ID:** INBOX-66
**Date:** 2026-09-14
**Status:** proposed
**due:** month

`buildLinksMenu` drops an extra whose tag collides with a standard one, but does not deduplicate repeated custom tags — two configured `tonight` rows produce two identical buttons pointing at one destination, on a sheet that now has a height ceiling and a scroll. Data-dependent: it needs an operator to configure the same tag twice, which has not been observed. Found by adversarial review during P1310. Done when validated extras are deduplicated by tag with a test for the repeated-tag case; droppable if the links column gains a uniqueness constraint at write time instead.

Reviewed 2026-10-21 (monthly): keep — buildLinksMenu still in src/app/data/event-links.ts; dedupe not confirmed

---

## Confirm on a real iPhone whether the phone zoom is actually fixed — the root cause was never proven

**ID:** INBOX-67
**Date:** 2026-09-14
**Status:** proposed
**due:** week

P1310 raised 16 sub-16px text controls to 16px on the reading that iOS Safari's focus auto-zoom was what the founder hit ("sometimes accidentally there is a zoom in and there is a part of this of the page that is cut off"). That diagnosis was read from the code and never reproduced — Chrome's device emulation cannot perform a pinch. A rival explanation was raised in review and not ruled out: `position: fixed` chrome clipping under pinch-zoom (this app stacks a fixed top nav and a fixed bottom nav) and `/live`'s `h-screen overflow-hidden` scaffold clipping at the viewport edge. Neither is addressed by a font-size change. Done when the founder confirms on an iPhone that tapping the join fields no longer rescales the page — and if it still happens, the next step is the fixed-position hypothesis, not more font sizes; droppable if the founder stops seeing the symptom for other reasons.

Reviewed 2026-10-19 (weekly): keep — needs the founder on a real iPhone

---

## Give the room's "Slides" entry a real link, and the signed-out menu group a heading

**ID:** INBOX-68
**Date:** 2026-09-14
**Status:** proposed
**due:** month

Two review findings from P1310, both cosmetic-but-real. (1) "Slides" is the one Links entry that is a true document load, and it runs through `window.open`, so middle-click, cmd-click and copy-link do nothing — an `<a href="/presi" target="_blank" rel="noopener noreferrer">` styled as the other entries would keep the new-tab behaviour and restore the affordances. (2) In the mobile menu the signed-out account actions (Take the Pledge / Log In / Create Account) sit under a bare divider while Use cases, Product, Learn and the signed-in "Your account" group all carry headings — an orphaned group; the label is a founder call. Done when the link is an anchor and the group has an approved heading; droppable if the menu is restructured for other reasons first.

Reviewed 2026-10-21 (monthly): keep — not re-checked

---
## Re-issue the scoped read-only Supabase token before it expires (~2026-12-13)

**ID:** INBOX-69
**Date:** 2026-09-15
**Status:** proposed
**due:** month

P1313 moved the three daily drift checks onto a scoped `Database: Read` token (project-scoped to
the two projects, everything else `None`). Supabase offers no non-expiring option for scoped
tokens — 24h / 7d / 30d / 90d / Custom — and **90 days** was chosen deliberately: longer expiry is
strictly worse security, and the consuming checks now fail **loudly** (exit 2, "could not run")
rather than reporting all-clear, so a lapse is visible rather than silent. That makes this a
renewal, not a risk.

Two things make it worth a tracked item anyway. It is the first credential in this repo with a real
expiry, so nothing in the rotation tooling watches dates yet (P1148 owns that and is unbuilt). And
the hand-off itself is the failure-prone step: the 2026-09-15 issuance corrupted both env files
because the agent paired "copy this value" with "now copy this command" — read
`.claude/rules/credentials.md` on secret hand-off before doing it again.

Done when a fresh scoped token is in `SUPABASE_READONLY_TOKEN` in **both** `.env.local` and
`.env.prod` and all three checks report `credential: scoped read-only token` and pass. Droppable if
P1214 retires the daily checks' need for a platform token entirely, or if P1148 lands date-aware
rotation first.

Reviewed 2026-10-21 (monthly): drop recommended; the same renewal is covered by the private store entry for the three scoped tokens, same 2026-12-13 expiry

---

## Quarterly terms review: one re-acceptance popup for everything since v1.4

**ID:** INBOX-70
**Date:** 2026-09-14
**Status:** proposed
**due:** month

Around 2026-12-01, batch every Terms of Service and Privacy Policy text change made since the v1.4 bump (2026-09-01), including P1307's event transcription wording (spec D15), into a single `CURRENT_TERMS_VERSION` bump, run through `/tos-review`, so users see one popup per quarter instead of one per small edit. In the same review, decide whether `/tos-review` Stage 7b ("version bump mandatory" on every terms edit) should change to quarterly batching; that is a skill change needing founder approval. Droppable if no terms text has changed since v1.4 when the date arrives.

Reviewed 2026-10-21 (monthly): keep — date-triggered review around 2026-12-01, not yet due

---

## P1307 post-deploy: push, two-phone room, and the [post-deploy] checks

**ID:** INBOX-71
**Date:** 2026-09-15
**Status:** proposed
**due:** week

P1307 is merged on local `main` (HEAD `3bd30746c` at the time of writing) with its migrations,
vault entries, three edge functions and the `transcribe-room-batch` Cloud Run service already live on
prod; the app itself goes live only when `main` is pushed through the P919 staging hop. After the
push: run a two-phone event room on prod (switch on, speak, navigate away and back, a `/live` round
pauses and resumes it, close every tab and confirm the transcript reaches Session History within
~10 minutes), check Sentry for 10 minutes, and write the results into the `[post-deploy]` clauses of
`features/done/2026-06-10/p1307_event_transcription_from_ready_across_pages_into_sessions.md`
(the 20-minute overlap measure, the whole-recording vs live comparison, and the de-duplication
ratio are all owed there). Done when those clauses carry measured results. Anything that fails
becomes a `/create-bug`, not an edit to the closed spec.

Reviewed 2026-10-27 (weekly): keep (verified) — P1307 pushed, but its 22 [post-deploy] clauses carry no measured two-phone prod results

---

## The P160 /live E2E suite fails 13 tests for a reason unrelated to its subject

**ID:** INBOX-72
**Date:** 2026-09-15
**Status:** proposed
**due:** month

`e2e/p160-private-session.spec.ts` visits `/live` as an anonymous user, but the P66.1 auth gate
(`clarity-live-page.tsx`, "redirect guests without join code to signup") sends that visitor to
`/signup`, so 13 of 17 tests fail on `<h1>Create Account</h1>` before reaching the switch they test.
Several also assert a consent checkbox and "recorded for AI Insights" label that no longer exist
anywhere in `src/`. Found while flipping `/live`'s default to off in P1307 (2026-09-15). Done when the
suite signs in with `setTestSession()` where it means a host, drops or rewrites the assertions on the
removed checkbox, and passes. Droppable if the suite is retired in favour of an equivalent one.

Reviewed 2026-10-21 (monthly): keep — not re-run

---

## Transcribe room polish the P1307 design reviews found (pre-existing)

**ID:** INBOX-73
**Date:** 2026-09-15
**Status:** proposed
**due:** month

Two design reviews of `/transcribe` during P1307 flagged issues that predate it: the chat's top and
bottom edges are hard cuts with no fade; the round "jump to newest" arrow sits over transcript words;
the room header says "End Session" while the capture bar below says "End session"; the join screen
renders a disabled full-width "Join room" before consent (P955 dead-control rule); and the roster
line truncates one short name even at 1280 px. Screenshots: `~/Screenshots/2026-09-15/p1307-room-v3/`.
Done when each is fixed or explicitly accepted, with a visual QA pass at 320 / 390 / 1280 px.

Reviewed 2026-10-21 (monthly): keep — not re-checked

---

## Fix or retire the p506 "existing tags are preserved" assertion — the hashtag trigger makes it impossible

**ID:** INBOX-74
**Date:** 2026-09-15
**Status:** proposed
**due:** week

`e2e/integration/p506-backfill-hashtags.spec.ts` asserts a story inserted with a hand-set tag keeps it after the backfill, but `trg_stories_extract_hashtags` (BEFORE INSERT OR UPDATE OF content) rewrites `tags` from the content on every insert, so the tag is gone before the backfill runs. Surfaced 2026-09-15 once P1214 let the backfill actually run (it had been failing on a 401). Done when the test seeds that row without the trigger overwriting it, or the assertion is removed because the trigger now owns `tags`; droppable if P506's backfill test is retired.

Reviewed 2026-10-27 (weekly): keep (verified) — e2e/integration/p506-backfill-hashtags.spec.ts:170 test still present, unfixed

---

## Registry-to-disk drift for skill files

**ID:** INBOX-75
**Date:** 2026-02-28
**Status:** proposed
**due:** month
**Observed:** 2026-02-28 — `/ss` skill was in the global skill registry but `.claude/commands/slava/ss.md` didn't exist on disk. Caused "Unknown skill" error. Required `git log --all` + `git show` to diagnose and restore.
**Root cause:** File was deleted from git at some point (possibly during a branch clean-up or rebase) while the registry entry survived.
**Problem:** No mechanism detects registry entries that have no corresponding file. Drift is invisible until the skill is invoked.
**Potential fixes to explore:**
- A `/maintain:cleanup` step that validates all registry skill entries have matching files
- Pre-commit check: if a `.claude/commands/slava/*.md` file is staged for deletion, warn if it appears in skill registry
**Blocking:** No obvious mechanical fix yet — needs design.

> Folded 2026-09-15 by P1317 from `.claude/process-learnings.md`, a third store no reader consumed. `/slava:maintain:cleanup` was checked first and has no registry-to-disk step, so the entry is still open.

Reviewed 2026-10-21 (monthly): keep — cleanup skill has no registry-to-disk step as of the fold date; not re-checked

---

<!-- Dropped 2026-10-21: "Re-count the task inbox against the 88" (INBOX-76) — founder decision: inbox growth is answered by the rotating reviews in /weekly and /monthly, not intake throttling; see decisions.md 2026-10-21 [process] -->

<!-- Resolved 2026-10-16: "P887 canary copies every scripts/lib entry as a file and fails on any subdirectory" — see decisions.md 2026-10-16 [process] -->
## The Links menu's standing lists are compile-time constants with no founder write path

**ID:** INBOX-78
**Date:** 2026-09-16
**Status:** proposed
**due:** month

Split out of P1323 by founder decision. Two lists in src/app/data/event-links.ts are source constants, so adding an entry needs a code change and a deploy: STANDARD_STAKE_TAGS (six point collections after P1323 adds aisafety1) and the nine public letters st1-st9. The letters list is the larger and the growing one — st10 returns null today, so the next letter hits this first. A spec here must own the **write path**, not just the storage: "editable without a deploy" is not delivered by a migration, because a migration is a deploy, and hand-written SQL against prod puts nothing between the founder's keyboard and P1179's open-redirect invariant (I-4: an entry supplies a tag, never a path or URL — enforced today by isSafeTag plus stakePath being the only tag-to-path constructor). Do NOT auto-derive the list from "tags the founder created": there is no tags table and no author on a tag, so that resolves to every incidental #hashtag ever written (20260327084215_auto_extract_story_hashtags.sql). Precedent for operator-written destination data: the events.links jsonb column, 20260828120000_p1179_event_links.sql.

Reviewed 2026-12-18 (monthly): keep — STANDARD_STAKE_TAGS and st1-st9 are still source constants in event-links.ts

---

## Confirm P1324 records a full complete pass on the next real /day

**ID:** INBOX-79
**Date:** 2026-09-16
**Status:** proposed
**due:** week

P1324 shipped with one criterion verified only as far as it can be pre-deploy: every step id is
wired and proven recordable (both manifest/skill pairs pass check-sync, all 14 wrapped bodies
parse, the ledger accepts every verb/kind combination), but the live count from a real pass has
not been observed.

On the next /day: confirm the finish gate reports every required step recorded, and that the
count matches the manifest. If it does not, the gate names the missing step rather than hiding
it, and the pass can be released with the ledger abandon verb.

Why this is a note and not an unticked box in the spec: a standalone post-deploy checkbox is
unsatisfiable by construction — the ship gate refuses to merge while any box is unticked, and
the box cannot be ticked before the merge. P1216 deadlocked its own ship that way on 2026-09-03.
The documented pattern is to tick what was verified to the limit checkable pre-deploy and track
the live re-check here, which is what this entry is.

Reviewed 2026-10-27 (weekly): keep (unverified) — P1324 closed; no recorded full /day pass with every step; ledger not checked

---

<!-- Resolved 2026-09-22: fixed and shipped as P1344 (features/done). -->

## Every event needs a post-event debrief written into the repo

**ID:** INBOX-82
**Date:** 2026-09-21
**Status:** proposed
**due:** week

Event #1 (Clarity Night #1, 2026-09-18) ran and its results, attendee frictions and next-event changes existed only in a Claude.ai chat for three days. Every pre-event decision was logged (round rule, consent unit, tap-is-the-answer), but nothing after — so goals.md still read "Event #1 date: not yet set" and several strategy docs still said "zero events run" until the 2026-09-21 conversation sync caught it.

**Fix to test:** add a close-out step to `docs/events/series/clarity-night.md` (§7 Close-out) and `docs/events/process.md`: within 48h of an event, record in goals.md (tactical) the attendance, opt-in count **read from the event-room data, not recollection**, CTA uptake, frictions, and next-event changes; route any hypothesis reading (e.g. H-ChampionYield's pre-registered opt-in prediction) through /docs-strategy-update.

**Done when:** the step exists in the event process and event #2's debrief lands in the repo without a conversation sync having to find it.

Reviewed 2026-10-27 (weekly): keep (verified) — no 48h debrief step in docs/events; may be moot while public nights are paused (decisions 2026-10-07)

---

## Forced-verdict pass on the 42 backlog specs created before 2026-06-23

**ID:** INBOX-83
**Date:** 2026-09-21
**Status:** proposed
**due:** week

The /prioritize run of 2026-09-21 fitted today/week/in-progress but could not age-test backlog: git last-touch reads 2026-09-08 on every spec (the P1255 disclosure backfill), so the 90-day untouched test is blind. Use created_date instead. 42 backlog specs are older than 90 days by created_date; each needs keep or close-with-reason. Also the inbox itself (75 public + 24 private) was not triaged in that run.

Reviewed 2026-10-27 (weekly): keep (unverified) — 175 backlog specs older than 90 days; the keep/close pass has not run

---

## Observe the first migration-carrying /push (P1335 post-deploy)

**ID:** INBOX-84
**Date:** 2026-09-21
**Status:** proposed
**due:** month

The next time /push carries a real migration, watch it and record the result in P1335's done spec:
- step 2.5 applies exactly the pending set before promote
- the manifest stamp rides the push, with no leftover stamp commit
- push-docs waits on schema-ready
- for a coupled migration (`-- requires-frontend:`), step 6 waits for the Vercel Production deploy before applying
Also run one docs-only /push with SUPABASE_READONLY_TOKEN invalid, and confirm it passes with the skip warning.
Not faked on 2026-09-21, because doing so means fabricating a prod migration.

Reviewed 2026-12-18 (monthly): keep — the P1335 done spec still carries post-deploy clauses and records no observed push result

---

## e2e/p1149-consent-gate.spec.ts "declining leaves the room" times out on a click

**ID:** INBOX-86
**Date:** 2026-09-22
**Status:** proposed
**due:** month

`e2e/p1149-consent-gate.spec.ts:52` fails with `locator.click: Test timeout of 30000ms exceeded`. Reproduced identically with and without P1345's helper change on 2026-09-22, so it is pre-existing. Done when the test passes or is rewritten against the current consent UI.

Reviewed 2026-12-18 (monthly): keep — not checked (test not run); spec file last changed by P1722

---

<!-- Resolved 2026-10-16: "Observe P1346 on the first worktree commit that stages git-ops.sh after it ships" — see decisions.md 2026-10-16 [process] -->

## Stop deploy-manifest.json conflicting on every /ship of a branch with migrations

**ID:** INBOX-89
**Date:** 2026-09-22
**Status:** proposed
**due:** week

The worktree migration procedure (apply via main's migrate.sh, commit main's manifest with commit-to-main, and also copy it into the worktree) puts the manifest on both main and the feature branch, so /ship's cherry-pick conflicts on it for every commit that touched it — 3 of 5 commits on P1349 (2026-09-22), each resolved by hand with main's copy. Done when a branch with migrations ships with zero manifest conflicts: either the worktree copy is never committed, or git-ops.sh ship auto-resolves the manifest to main's version.

Reviewed 2026-10-27 (weekly): keep (verified) — git-ops.sh manifest-only conflict still prints a manual hint, no auto-resolve

---

<!-- Resolved 2026-10-16: "Fix p887-reproduce.test.ts failing whenever scripts/lib/__pycache__ exists" — see decisions.md 2026-10-16 [process] -->

## Run the Gemini-vs-Opus story-writer benchmark at the first story-draft

**ID:** INBOX-91
**Date:** 2026-09-28
**Status:** proposed
**due:** week

P1358 R3 made Gemini 3.8 the default story writer with the threshold pre-registered and the model labelled on probation; the benchmark itself has not run, because the ikigai run had not reached story-draft. At the next story-draft: for two arguers, have Gemini and Opus each write every story, one Sonnet checker grade both sets blind to authorship, and the founder pick a favourite per pair blind. Keep Gemini only if its checker failure rate is no worse than Opus's by more than one story and the founder prefers Opus in no more than half the pairs; otherwise writers move to Opus. Record the result in P1358 and drop the probation label. Droppable if the story stage stops using per-arguer writers at all.

Reviewed 2026-10-27 (weekly): keep (unverified) — P1358 benchmark pre-registered, no result recorded

---

## Run codex-review on the two P1358 commits (Codex was quota-walled during the review gate)

**ID:** INBOX-92
**Date:** 2026-09-28
**Status:** proposed
**due:** week

P1358 shipped with two of three reviewers delivered: Opus and Gemini both reported and their findings are fixed, but codex-review exited 1 on its usage limit, which its wrapper flags as a failed run rather than a clean review. Run codex-review over the two commits (the implementation, swept into the video-facade commit, and the fix commit) once the limit resets, and file anything real as a follow-up change rather than reopening the spec. Droppable once a later Codex review covers the same disagreement-pipeline files.

Reviewed 2026-10-27 (weekly): keep (unverified) — P1358 spec says Codex NOT DELIVERED; later codex runs not searched

---

## Confirm the Clarity Night page corrections log fills during the next draft (P1367)

**ID:** INBOX-94
**Date:** 2026-09-28
**Status:** proposed
**due:** week

P1367 shipped with this Done-When unobserved: draft mode now creates `.private/events/<run-slug>/improvements.md` before its first founder question and appends every page correction in the same turn. It can only be seen on a real draft. At the next Clarity Night page draft, list the folder before the first question and count lines against corrections given. Droppable once one draft shows the file filled.

Reviewed 2026-10-27 (weekly): keep (unverified) — improvements.md is 0 bytes; may never fire while public nights are paused

---

<!-- Resolved 2026-10-16: "Add the trio pointer to P1337 and P1338 once their co-tenant edits are committed (P1367)" — see decisions.md 2026-10-16 [process] -->

## Check whether share-dropdown's non-modal menu lets a dismissing tap through

**ID:** INBOX-96
**Date:** 2026-09-28
**Status:** proposed
**due:** week

P1366 proved a non-modal Radix DropdownMenu lets the tap that closes it also fire what is underneath (card navigation, a position write); the card menu was switched to modal with actions deferred to onCloseAutoFocus. src/app/components/shared/share-dropdown.tsx still uses modal={false}. Reproduce with an outside-tap test; fix the same way if it leaks, drop this if nothing under it is clickable.

Reviewed 2026-10-27 (weekly): keep (verified) — share-dropdown moved to src/app/components/profile/; still modal={false}; outside-tap repro not run

---

## Own profile Points tab keeps a story after it is edited or deleted in the Stories tab

**ID:** INBOX-97
**Date:** 2026-09-28
**Status:** proposed
**due:** week

Pre-existing on main, found in P1366 review: StoryCardFull's onDelete and onUpdate change only realStories, so after deleting your story the Points tab still shows the Your story expander (and no + Add a story) until reload; after an edit it shows the old text. Fix by updating the points' linked stories and viewerStoryCountMap too, or refetching. Drop if profile-page-v2 is replaced first.

Reviewed 2026-10-27 (weekly): keep (verified) — profile-page-v2.tsx:1332-1333 onDelete/onUpdate still skip viewerStoryCountMap

---

## Triage the 15 e2e tests that already fail on main in the card-footer specs

**ID:** INBOX-98
**Date:** 2026-09-28
**Status:** proposed
**due:** week

Measured in P1366 with a baseline worktree at the base commit: 15 tests fail on main and on the branch alike, across e2e/a11y/p465-accessibility.spec.ts (10), p1296-stake-navigation.spec.ts (2), p456-story-cta-footer.spec.ts, p465-point-card-footer.spec.ts and p699-letter-results-sender.spec.ts. Causes seen: page.waitForLoadState('networkidle') timeouts (p465 uses it 20 times), fetch failed in setup, assertions on the pre-P1366 design (edit/delete icon buttons now inside the card menu). Rewrite, or delete tests the layout spec now covers. Done when the six specs pass twice in a row.

Reviewed 2026-10-27 (weekly): keep (unverified) — named specs still use networkidle (20 and 11 hits); not run

---

## A point listed in the anonymous feed opens Point not found on its page

**ID:** INBOX-99
**Date:** 2026-09-28
**Status:** proposed
**due:** month

Seen on the test DB during P1366 verification, identical on main: a point card in the logged-out /feed opens /point/:id, which renders Point not found. The feed's visibility filter and the point page's disagree for some rows. Find which rows and align the two, or drop if it only affects e2e fixture points.

Reviewed 2026-12-18 (monthly): keep — not checked (needs the test database feed and point page compared)

---

## Stop a host from creating an RSVP row on their own event

**ID:** INBOX-100
**Date:** 2026-09-29
**Status:** proposed
**due:** month

Found in the P1366 review: rsvpToEvent has no host check and the post-signup auto-RSVP (AuthCallbackPage) can RSVP a host who was logged out on their own event page; RLS only checks the caller's own profile. The event card display now tolerates such a row (hostHasRsvp), and prod had 0 host RSVP rows on 2026-09-29. Add the guard in the service and the auto-RSVP path; drop if P844's hidden button is judged enough.

Reviewed 2026-12-18 (monthly): keep — no host check found in rsvpToEvent or the auto-RSVP files

---

<!-- Resolved 2026-10-16: "p887-reproduce test breaks when scripts/lib has a __pycache__ folder" — see decisions.md 2026-10-16 [process] -->

## "Show less" on fully visible stories is confusing (product-wide) (due: month)

**ID:** INBOX-102
**Date:** 2026-10-01
**Status:** proposed
**due:** month

A story card that is already fully visible still offers "Show less". Hide the toggle when there is nothing collapsed. Product-wide, surfaced in the P1336 review.

Reviewed 2026-12-18 (monthly): keep — not checked in the browser; Show less toggles are still gated per component

---

## 0–10 rating buttons too small on phones (letter drawer) (due: month)

**ID:** INBOX-103
**Date:** 2026-10-01
**Status:** proposed
**due:** month

The 0–10 rating buttons in the letter drawer are below a comfortable touch target at phone width. Surfaced in the P1336 review.

Reviewed 2026-12-18 (monthly): keep — not checked (needs a phone-width render of the letter drawer)

---

## Feed VideoThumbnailCard uses 480px thumbnails (due: month)

**ID:** INBOX-104
**Date:** 2026-10-01
**Status:** proposed
**due:** month

The feed's VideoThumbnailCard loads 480px thumbnails, which look soft on high-density screens. Surfaced in the P1336 review.

Reviewed 2026-12-18 (monthly): keep — not checked (thumbnail size not traced through getThumbnailUrl)

---

## Pulsating play button on all videos (idea) (due: month)

**ID:** INBOX-105
**Date:** 2026-10-01
**Status:** proposed
**due:** month

Idea: a subtle pulsating play button on every video facade to signal it is playable. Surfaced in the P1336 review; validate before building.

Reviewed 2026-12-18 (monthly): keep — idea; a ping ring exists as an opt-in on some players, not decided for all videos

---

## Readable research-programme page with "Copy for AI" (later task) (due: month)

**ID:** INBOX-106
**Date:** 2026-10-01
**Status:** proposed
**due:** month

The research-programme link points at the GitHub doc. A readable product page with a "Copy for AI" action is a later separate task (out of P1336).

Reviewed 2026-12-18 (monthly): keep — no Copy for AI page in src/app; links still point at the GitHub doc

---

## Mechanical guard: 'tsc --noEmit -p .' typechecks nothing (tsconfig.json has files: [])

**ID:** INBOX-107
**Date:** 2026-10-01
**Status:** proposed
**due:** month

`npx tsc --noEmit -p .` exits 0 with zero errors in this repo because the root tsconfig.json is a references-only file (`files: []`). The real check is `-p tsconfig.app.json` (baseline ~1100 errors). Agents have reported "tsc clean" from the wrong command 5 times (decisions.md 2026-10-01 [process], item 4); during P1369 it hid 8 real type errors.
Candidate guards: a PreToolUse hook that rejects `tsc ... -p .` / bare `tsc --noEmit` in cp, or an npm script `typecheck` that is the only documented path plus a baseline-count comparison. Fail-first: run the hook against `npx tsc --noEmit -p .` (must block) and `-p tsconfig.app.json` (must pass).

Reviewed 2026-12-18 (monthly): keep — typecheck-gate.sh guards commits, but nothing blocks the empty tsc -p . command

---

## P1369 follow-ups: post-deploy rechecks + accepted LOW review items

**ID:** INBOX-108
**Date:** 2026-10-01
**Status:** proposed
**due:** week

After the P1369 push reaches prod:
- Installed prod PWA: open a visited point/story/stake list offline; strip reads "Offline · saved copy from {age}".
- Screenshot the live transcription bar together with the offline strip.
- Letters offline: the test DB has no letters, so the letter path is only unit-tested; check one real letter on prod.
Accepted, not fixed (decide fix vs. keep):
- A 5xx/429 on an unrelated request during a page read shows the stored copy + Offline strip until the next request succeeds (decisions.md 2026-10-01 [technical] P1369).
- Point, story, profile and letter vote paths do not use saveInOrder (no ordering across surfaces).
- Sign-out cache delete waits while an old-build tab holds the database open.
- /finish LOWs: letter instant read does not kick in behind a captive portal; currentBuildId returns '' silently; removal dialog repeats the offline check instead of the shared guard; viewerId: undefined semantics.
- Earlier known gaps: embedded point card vote revert outside the feed; use-active-session uses the app-wide failure signal; edit/delete/image writes show generic errors offline.

Reviewed 2026-10-27 (weekly): keep (unverified) — Offline strip implemented; post-deploy rechecks and LOW items not checked

---

## transcribe-room-batch: unbounded background concurrency and stale-claim reclaim of running jobs

**ID:** INBOX-110
**Date:** 2026-10-01
**Status:** proposed
**due:** month

Found by the room-sweep cost-leak review 2026-10-01 (Codex Sol executed it; Gemini concurred). Both predate the hourly change. (1) /process starts an unbounded background task per request and returns 202, so Cloud Tasks max 5 / Cloud Run concurrency 5 do not bound work: 20 requests ran 20 jobs at once on one instance. (2) STALE_PROCESSING_MINUTES=30 with no heartbeat, but a 180-min member recording is ~36 sequential 5-min Gemini calls, so /sweep can reset a job that is still running and a second worker re-processes it (double Gemini spend, racing transcript writes, can burn all 3 attempts). Low live risk today (8 jobs ever). Fix needs a service redeploy: semaphore around background work + heartbeat claimed_at (or stale threshold above the service 3600 s timeout).

Reviewed 2026-12-18 (monthly): keep — no heartbeat found; room stale threshold is still 30 minutes

---

<!-- Resolved 2026-10-02: P1379 applied to prod via migrate.sh --env prod --only (founder-approved); prod smoke 8/8. -->

## Story-1 path for first-time visitors: pinned st1 story -> st1 letter -> verify live

**ID:** INBOX-112
**Date:** 2026-10-02
**Status:** proposed
**due:** month

Founder idea (2026-10-02, during P1392): bring the st1 story forward for first-time visitors (pinned at the top of the Stories tab for signed-out visitors only), connect it to the st1 letter, and from there invite them to verify it live in /live with the founder.
Deferred until P1392 (feed-first homepage) has run long enough to show whether the new "/" alone produces discovery-call bookings, so the two changes can be measured separately.
Before building: write the success signal up front (e.g. N visitors reach the letter, M book or start a /live). Rejected for now: product walkthroughs, letter demo with dummy data, Clarity Organization explainer (explain-before-they-care pattern).

Reviewed 2026-12-18 (monthly): keep — the pinned st1 story for signed-out visitors exists in feed-page; the letter and live invite are not evidenced

---

<!-- Resolved 2026-10-16: ST1 video switched to the founder clip and verified playing on /feed (1280x720, 84.4 s, currentTime advancing, no media error) -->

## Rework goals.md into weekly measurable goals (P1399 goals review)

**ID:** INBOX-116
**Date:** 2026-10-04
**Status:** proposed
**due:** week

The P1399 goals review found the Next Steps are one-off checkboxes with no pace, so they cannot be plotted, and the champion falsifier has no weekly rate. It proposes five weekly goals: champion talks, pilots held, follow-ups per pilot, events per week, and zero broken sessions; every target is a founder decision. Review text: .private/p1399-day-design/p1399-goals-review.md. Route the edit through /slava:maintain:docs-strategy-update. The Day page Stats tab reads these goals.

Reviewed 2026-11-04 (weekly): keep, not checked against its artifact this run, still open

---

## /prepare statements step can load with 0 points and a dimmed Continue

**ID:** INBOX-117
**Date:** 2026-10-04
**Status:** proposed
**due:** week

Seen once in 4 runs of e2e/p1402-standalone-prepare.spec.ts smoke (2026-10-04, P1412 session): the cmp7 step rendered no cards and "Set your position on all 0 points to continue." The points read returned an empty list (not an error), so PreparePage snapshotted [] as the step's cards. Also flagged by the P1402 round review (LOW: a failed or empty read leaves a statements step with no cards and a misleading hint). Fix direction: treat an empty list as "couldn't load" (retry, or a short message) and never hint "0 points". Cause of the empty read unknown (VPN was on; unproven).

---

- [ ] **Event publish: warn when the meeting venue is closed at the meet time** (due: week). 2026-10-05 hike: meet 9:30 at a cafe that opens 10:00 Sun; research noted it in passing, publish went ahead and the description said "coffee after", against the founder's default of coffee/breakfast first at the meet point. Fix: /publish-event (and select-hike) compare venue opening hours to meet time and STOP with a warning; default copy = coffee first.
- [ ] **P1530/P1538: downgrade the prod Supabase org and pause the old TEST project** (due: week). 2026-10-21. Prod org went to Pro to free a project slot; a paid-plan project cannot be paused. Decide on two signals: Supabase support's reply (ticket sent 21 Oct) and prod-only usage read 24-26 Oct. Then: pause new TEST briefly, downgrade the prod org, pause old TEST, restore new TEST. Do it before the Pro renewal date. Full sequence in P1530 findings.
- [ ] **TEST is missing the storage-signing service-account key** (due: month). 2026-10-21, P1538. `generate-story-image-url` and `explain-back-signed-url` return 500 on TEST until a key for the GCS-writing service account is provided; no local copy exists. Founder decision whether to mint one.
- [ ] **Stale e2e tests found during the P1538 parity run** (due: month). 2026-10-21. Fail on old TEST too, or against main's own code: `03-login-flow` (signup link, email-field focus); `edge-fn-authz-regression` 409 test still sends terms `v1.3` but `create-and-sign` accepts only the current version since P1487; that spec's wrong-Authorization and wrong-webhook-secret tests.
- [ ] **setup-verify-listener/partner check only the first page of listUsers** (due: month). 2026-10-21, P1538. With more than 50 users they miss the existing account and fail with "already registered". Look the account up by email instead.
- [ ] **Drop the old TEST ref from P1532's cleanup guard once old TEST is paused** (due: month). 2026-10-21. `_e2e_purge_allowed` accepts both refs during the move.
Reviewed 2026-11-04 (weekly): keep, not checked against its artifact this run, still open

<!-- Resolved 2026-10-14: shipped as P1198 (ship refuses on drift) — see decisions.md 2026-10-14 -->

## Follow-ups from the 2026-10-05 bug batch (P1415-P1422)

**ID:** INBOX-120
**Date:** 2026-10-05
**Status:** proposed
**due:** week

(1) Server-enforced position write ordering, a client sequence plus conditional upsert/delete, closes the P1420 accepted limits. (2) /feed overflows horizontally at 320px (header and Stories/Points+Sort row; pre-existing, noted in P1415). (3) e2e p1364 "tab or sort change then Back" targets a removed sort button, and search-then-Back sees offline-stake prefetch reads while typing. (4) next-p-number.sh gave the same number to parallel agents whose specs were still only in worktrees (P1420 and P1421 collided); reserve numbers in a ledger. (5) P1417 skill text edits for re-create-event abort and publish-run 8b (drafts in the P1417 spec) and P1419 hike banners on GCS still full size. Drop any item already covered by a spec.

Reviewed 2026-11-04 (weekly): keep, not checked against its artifact this run, still open

---

## Point page embed: 'Expand linked stories' renders no story

**ID:** INBOX-121
**Date:** 2026-10-05
**Status:** proposed
**due:** week

Found 2026-10-06 while writing P1424's e2e guard. On /point/:id?embed=true (no ?from=), clicking 'Expand linked stories' (label '1 story') renders no QuotedStory, even though the point has a linked public story. Reproduced on main at the P1424 base commit (e2e/p1424-nested-details-only.spec.ts, the test.fixme guard). Suspect: PointCardWithLinks's expansion condition (!isDetailView && storiesExpanded && (liveSessionMode || profileOwner || isEmbed)): check whether isEmbed reaches the card. Once fixed, turn the fixme back into a test.

Reviewed 2026-11-04 (weekly): keep, not checked against its artifact this run, still open

---

## Profile e2e specs time out when the owner has points (fails on main too)

**ID:** INBOX-122
**Date:** 2026-10-05
**Status:** proposed
**due:** week

A profile whose owner has points stayed on its loading skeleton ("Stories (0)") on the test DB, so every getByText of a seeded point timed out. Control run on unchanged main (f856dc899): e2e/p154-position-persistence-profile.spec.ts failed 6/6 at the first getByText; the same pattern hit p151-profile-position-loading, p151-regression, point-position-persistence and manual-points. Found during P1423 under heavy machine load, so first rerun p154 on an idle machine: drop this if it passes there, otherwise check console/network on /p/<slug> for an owner with one public point.

Reviewed 2026-11-04 (weekly): keep, not checked against its artifact this run, still open

---

## Horizontal scroll at 320px on the story page footer and the letters header

**ID:** INBOX-123
**Date:** 2026-10-05
**Status:** proposed
**due:** week

At 320px the story page card footer (points count, Add a point, edit, delete, share, open icons) runs past the card and the page scrolls sideways: measured scrollWidth 349 on main, 346 after P1423. The letters page header (three tabs plus New Draft) overflows the same way, and draft metadata wraps mid-phrase. Found by the P1423 visual review; both predate it. Done when /story/<id> and /letters?tab=drafts have scrollWidth equal to 320 at 320px; drop if 320px support is retired.

Reviewed 2026-11-04 (weekly): keep, not checked against its artifact this run, still open

---

## De-flake p1270-profile-story-media under full-suite load

**ID:** INBOX-124
**Date:** 2026-10-05
**Status:** proposed
**due:** week

src/tests/p1270-profile-story-media.test.tsx failed 2 tests under full-suite load on 2026-10-06 (findByRole 'Your story' timed out) but passed 3/3 in isolation; one pre-commit retry went green. Reviewers also saw load flakes at HEAD in p1296-card-footer, p1366-card-footer and p1364-list-return-cache. Done when these pass 5 consecutive full-suite runs; droppable if none recur in the next 10 hook runs.

Reviewed 2026-11-04 (weekly): keep, a different suite test (p1607 loadtest switch) flaked under full-suite load today, so flakes still recur

---

## Browser-verify the PositionButtons menu clamp at 320/375px

**ID:** INBOX-125
**Date:** 2026-10-05
**Status:** proposed
**due:** week

The dropdown clamp in src/app/components/shared/menu-clamp.ts (branch overnight/2026-10-06) is unit-tested and mutation-checked but not browser-verified, because opening the menu needs a logged-in test user who already holds a position (a first click casts a vote). Open the Agree menu at 320 and 375px and confirm its right edge stays at least 8px inside the viewport. Droppable if the overnight branch is not merged.

Reviewed 2026-11-04 (weekly): keep, not checked against its artifact this run, still open

---

<!-- cleared by /day 2026-10-15: "A new browser error: invalid regular expression on an event prepare page [day:0e1b7e7c]", check cp.sentry ran and reported ok -->

<!-- cleared by /day 2026-10-15: "The GPU billed-hours check cannot run from the day script [day:da4cc7eb]", check cp.cost ran and reported ok -->

<!-- cleared by /day 2026-10-16: "The sign-in canary reports Google sign-in may be broken [day:584cdc87]", check cp.ops ran and reported ok -->

<!-- Resolved 2026-10-16: "Stranded signups alert is open and escalated" — see decisions.md 2026-10-16 [process] -->

## P1181 is built and waiting for you [day:8d2338f0]

**ID:** INBOX-131
**Date:** 2026-10-06
**Status:** proposed
**due:** week

Found by /day on 2026-10-06 (check: cp.w1, severity: medium).

features/p1181_community_scoped_visibility.md status qa, filed 2026-08-28 (39 days).

Still open on 2026-10-07 (/day cp.w1).

Reviewed 2026-11-04 (weekly): the spec is now in features/archive/2026-10, no longer in qa; the day board owns this card, nothing to close here

---

<!-- Resolved 2026-10-16: "P1274 is closed but still sits in features" — see decisions.md 2026-10-16 [process] -->

<!-- Resolved 2026-10-16: "A ship of P1389 started and never finished" — see decisions.md 2026-10-16 [process] -->

## Give worktrees tools/kanban/node_modules safely (link helper, nested exemptions, dep opt-out)

**ID:** INBOX-135
**Date:** 2026-10-07
**Status:** proposed
**due:** month

Worktrees lack tools/kanban/node_modules, so kanban tests, scripts/inbox.sh and the gen-thumbnail / video-question-beats / video-brand-pass assets fail in any worktree (test-p1324-day-ledger.sh already works around it). A plain symlink in setup-worktree.sh is NO-GO (Codex review 2026-10-07, verified in code): (1) scripts/lib/worktree-changes.sh exempts only top-level node_modules/test-results, so a nested link, or nested tools/kanban/test-results (hit on the P1432 ship), makes /ship retain the worktree; (2) `ln -sf` over an existing directory symlink creates a link INSIDE the shared install on re-run; (3) a branch that changes tools/kanban/package.json must not share main's install. Separately safe: .gitignore `node_modules/` → `node_modules` (Codex ran 12 matcher assertions), which clears the `?? node_modules` noise in w1/w3/w6. Done when: a small spec ships an idempotent link helper, nested exemptions, a dependency-change opt-out, and a sentinel teardown test.

Reviewed 2026-12-18 (monthly): keep — .gitignore still has node_modules/ and no link helper exists

---

## Drop the ear badge on the host's grouped participant rows (P1430 decision 2)

**ID:** INBOX-136
**Date:** 2026-10-07
**Status:** proposed
**due:** week

Founder-approved: on the event page, the host's grouped participant rows pass showEarBadge false so names stop truncating to three letters at 375px; keep "understood N/10". One-line change in EventDetail plus an assertion in the P1429 A2 e2e (no ear badge inside the host groups, name not cut off). Not landed because the browser test could not run. Droppable if P1430 is built and covers it.

Reviewed 2026-11-04 (weekly): keep, not checked against its artifact this run, still open

---

<!-- cleared by /day 2026-10-15: "A browser abort error was logged on a hike event page [day:3571e5ad]", check cp.sentry ran and reported ok -->

<!-- cleared by /day 2026-11-24: "The deferred-work inbox holds a large backlog with no exit [day:299d2a5b]", check cp.weekly ran and reported ok -->

<!-- cleared by /day 2026-11-24: "Transcript efficiency counts are far above last week's baseline [day:658fd703]", check cp.weekly ran and reported ok -->

<!-- Resolved 2026-10-16: "CLAUDE.md is at its 350-line budget" — see decisions.md 2026-10-16 [process] -->

## A CLAUDE.md change since the last run was not run through the claude-md gate [day:3038e55b]

**ID:** INBOX-141
**Date:** 2026-10-07
**Status:** proposed
**due:** month

Found by /day on 2026-10-07 (check: cp.reflect, severity: low).

Wave 1 CLAUDE.MD CHANGES listed a4ee700c5. The CLAUDE.md-gate subagent was not run here.

---

## Header event button: refetch while mounted; hoist StaticNavLinks; p887 flake

**ID:** INBOX-142
**Date:** 2026-10-07
**Status:** proposed
**due:** month

Surfaced by P1434 reviews, pre-existing, not fixed there. (1) useTonightsEvent refetches only when userId changes, so a header left mounted past local midnight keeps yesterday's registered event and a new RSVP stays invisible past the 5-minute cache until a remount (src/app/hooks/useTonightsEvent.ts, since P1351). (2) SimpleNavigation declares StaticNavLinks inside its render body, so the nav-links subtree remounts on every re-render, e.g. crossing the 20px scroll threshold. (3) src/tests/p887-reproduce.test.ts failed once under the full pre-commit run and passed alone 11/11. Droppable if no event-night report shows a stale button and p887 does not fail again by the next /monthly.

---

<!-- Resolved 2026-10-09: "Let a withdrawn spec close without the founder override" — delivered by P1444; P1274 closed on that route -->

## Day page: land on the first open card in the same render; test the no-landing paths

**ID:** INBOX-144
**Date:** 2026-10-07
**Status:** proposed
**due:** month

Follow-ups from P1435. (1) On a run's first load the Day page shows card 1 for a frame before jumping to the first open card, because the landing runs in reload().then after setRun; apply the index in the same render. (2) Add e2e tests that an earlier (read-only) run does not jump, and that a fully rated Reflection reloads on statement 1. Done when both hold; droppable if the flash is never noticed.

---

<!-- cleared by /day 2026-10-15: "An event RSVP was refused by a database security rule [day:641f9da8]", check cp.sentry ran and reported ok -->

## After P1441 deploys, confirm a failed auto-RSVP reaches Sentry

**ID:** INBOX-148
**Date:** 2026-10-08
**Status:** proposed
**due:** week

After P1441 deploys, confirm a failed auto-RSVP appears in Sentry as "DB error in rsvpToEvent" (the post-signup path previously logged to the console only; locally only the unit test proves it). Droppable if no failure occurs within 30 days.

Reviewed 2026-11-04 (weekly): keep, P1441 is in features/done; droppable after 2026-11-07 if no failure appears in Sentry

---

## Repair integration specs that fail at their fixtures before reaching their subject

**ID:** INBOX-150
**Date:** 2026-10-08
**Status:** proposed
**due:** week

Found during P1321 regressions: get_inbox_items(p_user_id) callers in p690, p695 and two 20260412 specs (20260412150407_fix_invitation_token_uuid_cast also fails at its clarity_docs fixture insert); p778 inserts clarity_letters without source_doc_id (23502); p707-db-schema inserts clarity_letters.title, which no longer exists (PGRST204); p511 calls update_last_activity as service role; security-backlog-rls inserts stories.title (PGRST204); p1010 asserts terms_version 4 or 5 but the server writes 6. Done when each either passes or is deleted as superseded; droppable per spec if a newer spec already covers its subject.

Reviewed 2026-11-04 (weekly): keep, not checked against its artifact this run, still open

---

## Stop integration specs signing in on the shared supabaseAdmin client

**ID:** INBOX-151
**Date:** 2026-10-08
**Status:** proposed
**due:** week

p707-db-schema and p778-db-schema call supabaseAdmin.auth.signInWithPassword, which replaces the client's service-role session, so every later admin read and teardown runs as the signed-in user and test fixtures leak. Sign in on a throwaway client instead (pattern in e2e/integration/p1321-letter-delivery-guard.spec.ts) and grep e2e/ for other instances. Droppable if both specs are deleted under the fixture-repair note.

Reviewed 2026-11-04 (weekly): keep, e2e/integration/p707-db-schema.spec.ts and p778-db-schema.spec.ts still exist

---

## /day step refuses a body with a placeholder token instead of the real script

**ID:** INBOX-152
**Date:** 2026-10-09
**Status:** proposed
**due:** week

On 2026-10-09 the report-sections step of /day failed because the agent running it (Sonnet 5.5) sent the literal token PYEOF_PLACEHOLDER instead of the step's python body; the retry was refused as already recorded, and the sections were recorded later via the data command. Fix: the step runner refuses a body containing an obvious placeholder token, so the failure names itself. Droppable if /day is only ever run on Opus and this does not recur within two weeks.

Reviewed 2026-11-04 (weekly): keep, ~/.claude/scripts/day-step.sh contains no placeholder-token check

---

## Day board overflows below about 340px: header, date bar and Daily-report cards

**ID:** INBOX-153
**Date:** 2026-10-09
**Status:** proposed
**due:** week

Measured 2026-10-09: at a 320px viewport the Day page lays out at 337-339px (live board and preview alike); the sidebar does not collapse and the tabs overlap at 375px. Pre-existing, not P1449. Fix the board chrome for phone widths, or record that the board is desktop-only. Droppable if the founder never opens the board on a phone.

Reviewed 2026-11-04 (weekly): keep, not re-measured this run

---

## Reflection answers are keyed by slot id, so a re-recorded reflection shows another statement's answer

**ID:** INBOX-154
**Date:** 2026-10-09
**Status:** proposed
**due:** week

Found 2026-10-09 redoing a run's reflection: the card showed the founder's story and a Done chip from a different statement that had held the same r-id. Normal runs never re-record, so this bites only on a redo or regeneration. Fix: key answers by the statement hash as well as the id. Droppable if reflections are never regenerated.

Reviewed 2026-11-12 (weekly): keep — unverified: no statement-hash keying found by grep in tools/kanban; fix not located

---

## publish-spec leaves the embargo stub in place, so the duplicate-spec check blocks it

**ID:** INBOX-155
**Date:** 2026-10-09
**Status:** proposed
**due:** week

2026-10-09 (P1448): git-ops publish-spec staged the published spec into done/ but did not remove features/pN_security-review-pending.md, so pre-commit refused the commit; also it could not find migrations named after the spec when the files carry the parent spec's name. Fix: publish-spec removes the stub in the same commit and accepts --migrations naming the files. Droppable if no embargo spec is filed again.

Reviewed 2026-11-12 (weekly): keep — unverified: no stub-removal in git-ops publish-spec found by grep

---

## Screenshot re-edit hook treats tool output as founder text

**ID:** INBOX-158
**Date:** 2026-10-09
**Status:** proposed
**due:** week

The hook that blocks UI edits after the founder says a change is not visible scans every transcript entry of type user, and tool results are of that type. So a command that prints its trigger phrases, or a test log, blocks every .tsx edit until a later browser call. Fix: match only entries that are plain user text, with no tool_result blocks. Droppable if the hook is retired. Hit 2026-10-09 by the P1437 v3 builder subagent.

Reviewed 2026-11-12 (weekly): keep — unverified: hook not located by grep for tool_result+screenshot

---

<!-- Resolved 2026-10-16: "A ship of P1446 started and never finished" — see decisions.md 2026-10-16 [process] -->

<!-- cleared by /day 2026-10-15: "A new calendar source suggestion waits for review [day:81f2fee1]", check cp.sources ran and reported ok -->

<!-- Resolved 2026-10-16: "Open alert: stranded signups, people started signup and never got in" — see decisions.md 2026-10-16 [process] -->

## Day page: shorten card copy written by /day (P1463 follow-up)

**ID:** INBOX-162
**Date:** 2026-10-12
**Status:** proposed
**due:** month

From the P1463 copy review (2026-10-12). The Day card text is written by the /day run, not the board, so P1463 left it alone. Findings: Point A/Obstacle/Point B repeat the same nouns (~60 words could be ~15); dates show up as an ISO date plus "about 3 days ago" plus the "3 days" pill; option labels and "Main risk" lines run to two lines; agent rows are full sentences, and several agent rows name the same root problem (Beeper token) that already has a founder card. Fix belongs in the /day card-writing step: one short line per field, one date, merge or dedupe agent rows that share a root cause.

---

## Day page: answered cards collapse; Send N names what changed; compact pager (P1463 follow-up)

**ID:** INBOX-163
**Date:** 2026-10-12
**Status:** proposed
**due:** month

Deferred from the P1463 copy and visual review (2026-10-12): (1) an answered card still shows the full Point A/B and four option rows; collapse it to "You chose: X · Change". (2) After sending, "Send N changes" carries a number nothing on screen explains; mark the changed rows or name them. (3) Previous / 1 of N / Next could be one compact "‹ 1/3 ›" control. Board UI only (tools/kanban).

---

## Event prep: in-person sales-practice event

**ID:** INBOX-164
**Date:** 2026-10-13
**Status:** proposed
**due:** week

Prepare the in-person sales-practice event (goals.md 3a) in its own session. Founder confirmed in-person first (2026-10-13). Founder's addition to the format: an attendee brings either one stuck customer conversation OR the conversations they are not having (why they can't reach out), and works on that under the explain-back rule.

Reviewed 2026-11-12 (weekly): keep — event not yet prepared; no artifact found

---

## Day page feedback (tools/kanban)

**ID:** INBOX-165
**Date:** 2026-10-13
**Status:** proposed
**due:** week

Day page feedback from the founder (2026-10-13, screenshots in ~/Screenshots 14-23 and 14-26), to spec before building (tools/kanban): (1) one left list that stays the same when moving between cards and stories, instead of two layouts; (2) the agent's reading of a story ("AGENT on Slava · Agrees") moves down into the "Their story" block; (3) "Add your story" uses the app's existing components: a button that expands the input, open by default only when it already has text; (4) "Agent: N tasks" appears twice (panel and footer): keep one, and label it as what was sent to the fixing agent; (5) Stats "From this run": drop "shipped since last run" and the cloud spend estimate (Monitoring has it); chat help requests become reply cards, not a reading tile; replace the section with goals and what's next in plain words. Founder rule: no custom components; reuse cards, points and buttons.
Reviewed 2026-11-12 (weekly): keep — unverified: Day page feedback items not checked against tools/kanban UI


## Prod health smoke times out on /cm every run (networkidle never reached)

**ID:** INBOX-166
**Date:** 2026-10-13
**Status:** proposed
**due:** week

The post-deploy smoke fails on /cm on every run: page.goto waits for networkidle and hits the 45s timeout although the page renders (HTTP 200 in under a second, snapshot shows content). Seen 2026-10-12 before the P1453 push and again after it, so it is not a deploy regression. Likely a persistent request on /cm (P1447 surface) keeps the network busy; fix either that request or the smoke's wait condition for the route. Done when smoke:prod passes 8/8; droppable if /cm leaves the smoke route list. It matters because a permanently red step 6 teaches every /ship to wave real failures through.

Reviewed 2026-11-12 (weekly): keep — e2e/app-boot-smoke.spec.ts still waits for networkidle (lines 24/43/55)

---

## Flaky under load: P1364 list-return cache test

**ID:** INBOX-167
**Date:** 2026-10-13
**Status:** proposed
**due:** week

src/tests/p1364-list-return-cache.test.tsx ('POP serves the cached list on the same tab with no refetch') failed once inside the pre-commit full suite on 2026-10-13 (P1468 build), then passed 5 of 5 run alone in both a worktree and main. Load-dependent timing. Make it deterministic (fake timers or await the cache read) rather than retrying.

2026-10-13: a second load-flaky test: tools/kanban/e2e-day/day-page.spec.ts:1219 'paging past an issue answered with your own text' failed once in 2 full Day e2e runs ([data-chosen] not found at :1230), passed 8/8 with --repeat-each=8.

Reviewed 2026-11-12 (weekly): keep — p1364 half likely fixed by b7527b375 (P1394 deterministic tests); day-page.spec.ts:1219 half unverified

---

## Remove day-cp's unread spend estimate after P1468 ships

**ID:** INBOX-168
**Date:** 2026-10-13
**Status:** proposed
**due:** month

P1468 removed the only reader of day-cp Wave 1's spend estimate (the dropped spend line). The EST_PER_DAY computation (day-cp.md Wave 1, ~lines 282-352 on the P1468 branch) still runs every /day and nothing reads it. After P1468 ships: grep for readers again and remove it if none (Monitoring has its own spend source).

/prioritize 2026-10-16: P1468 shipped 2026-10-13; grep for EST_PER_DAY/EST_SINCE_LAST finds only its producer in day-cp.md (lines 303-373), no reader. Ready to remove; needs skill-edit approval.

---

## P1468 post-ship checks after the next /day run

**ID:** INBOX-169
**Date:** 2026-10-13
**Status:** proposed
**due:** week

P1468 Post-ship verification (spec section of the same name). After the first real /day run following the P1468 ship: PS-1, the report has goals with the goal line and none of the four dropped notes, and both pipeline findings are exercised (really or via a fixture). PS-2, a founder-addressed chat item becomes a reply card keyed reply:<chat>:<message key>, and a group ask does not. Tick the boxes in the shipped spec with the run's evidence.

Reviewed 2026-11-12 (weekly): keep — unverified: PS-1/PS-2 boxes not checked

---

## Event page and RSVP confirmation show the same time in two formats (12h+zone vs 24h, no zone)

**ID:** INBOX-170
**Date:** 2026-10-13
**Status:** proposed
**due:** month

Split out of P1476 (which fixes only the DST offset label). The RSVP confirmation page (RsvpConfirm, under src/app/prototypes/events/) shows 24-hour time with no timezone, while the event page shows 12-hour time plus a zone label, so the same event reads differently on two pages. Which format both should use is a product call: [FOUNDER DECISION: 12h vs 24h, and whether the confirmation page shows a zone label]. Done when both pages render one agreed format; droppable if event pages stop showing times this way. Found in P1441 UAT, 2026-10-08.

---

## P907 post-push checks: X-Frame-Options SAMEORIGIN on prod and the /live letter overlay

**ID:** INBOX-171
**Date:** 2026-10-13
**Status:** proposed
**due:** week

P907 changed the global `/(.*)` route in `vercel.json` from `X-Frame-Options: DENY` to
`SAMEORIGIN` to match its CSP `frame-ancestors 'self'`. Neither half is observable locally (Vite
sends no security headers), so after the next `/push` deploys it:

1. `curl -sI https://claritypledge.com/ | grep -i x-frame-options` → expect `SAMEORIGIN`.
2. Open a letter's live overlay on prod and confirm the `/live` iframe renders.

If either fails, reopen via `/change-request` on P907. Delete this note once both pass.

/prioritize 2026-10-16: check 1 passes on prod (curl -sI shows x-frame-options: SAMEORIGIN). Check 2 (letter live overlay iframe renders) not yet observed.

Reviewed 2026-11-12 (weekly): keep — prod sends x-frame-options SAMEORIGIN (curl -I 2026-11-12, verified); /live letter overlay half unverified

---

## point_config writes are read-modify-write from the client: P1427 residual race and doc-detail-page.tsx

**ID:** INBOX-172
**Date:** 2026-10-13
**Status:** proposed
**due:** week

P1427 (shipped 2026-10-13) made the letter seal re-read `doc_stories.point_config` right before
writing the default `order`, which closes the page-load-snapshot case. Two things it deliberately
left open:

1. **Residual race.** The read and the write are still two round trips, so a `hidden` /
   `lead_count` change landing between them is overwritten. Closing it needs a server-side
   single-key write (`jsonb_set` / `||` inside an RPC) — a migration, out of scope for P1427.
2. **Same class elsewhere.** `src/app/pages/doc-detail-page.tsx` (~L107) writes `point_config`
   from a spread of state loaded earlier — the same lost-update shape P1427 fixed in the composer.
   Sibling of P1426 (`/demo` jsonb lost update) and P1427.

Likely one spec: a `patch_point_config(doc_id, story_id, patch jsonb)` RPC used by every writer.

Reviewed 2026-11-12 (weekly): keep — doc-detail-page.tsx still read-modify-writes point_config from client state (line 99-115)

---

## More unit tests fail only under machine load (measured during P1394)

**ID:** INBOX-173
**Date:** 2026-10-13
**Status:** proposed
**due:** week

P1394 (2026-10-13) fixed the named load flakes (p1364 stake, p1366, p1296, p1270, p1424,
jsx-comment-leak). Its 20+20 full-suite stress runs at load average 100-160 found more, not yet
fixed. Counts are failed runs out of 20 (after-fix run / final run):

- `src/tests/p1364-back-drift-guard.test.ts` "no FocusHeader onBack and no bare history pop…" — 11 / 9; hits the 5s test timeout; likely a file-scan cost like jsx-comment-leak (unmeasured).
- `src/tests/p1337-profile-points-cap.test.tsx` "renders 50 of 60… reveals the rest on Show more" — 6 / 6; 1s findBy expires during the profile render (same cause as p1270).
- `src/tests/p1366-profile-story-menu.test.tsx` "Delete that fails: error toast…" — 5 / 0 (also blocked a real commit tonight).
- `src/tests/p1364-point-filter.test.tsx` "a filter press REPLACES ?filter=…" — 4 / 0.
- `src/tests/p1310-mobile-nav.test.tsx` "keeps Groups marked as the current page…" — 3 / 0.
- `navigation-acceptance-full.test.tsx`, `p1414-event-topic-vote.test.tsx` — 1 each.

Apply P1394's method (measure loaded runtime, then a named per-test bound or wait on the real
condition; never retries/skips). Tonight these blocked several commits when ~10 agents ran suites.

Reviewed 2026-11-12 (weekly): keep — unverified: remaining load flakes not re-measured

---

## Post-ship checks: the new pre-commit gates from the 2026-10-13 overnight batch fire on a real commit

**ID:** INBOX-174
**Date:** 2026-10-13
**Status:** proposed
**due:** week

Every worktree commit runs the main checkout's `pre-commit-checks.sh` (worktree-setup.md, "The commit
hook is main's"), so the gates added on these branches were proven only by extracting their section
and running it against a real index — never by a real commit. After each ships, from a disposable
worktree, stage a must-fail input and confirm a real `git commit` is refused (then discard the branch):

- P1474 §4.5b kanban typecheck — stage a TS2322 in `tools/kanban/lib/*.ts`.
- P1102 §14.97 grant-order gate — stage a migration re-granting a function an earlier one revoked.
- P1473 client-safety gate — stage a migration with an unannotated `DROP FUNCTION`.
- P1009 §13e SINGLE-VALUE canary — stage a doc with two dated leads under one marker.
- P1472 agent-skills sync gate — (if shipped) move `scripts/sync-agent-skills.sh` aside.

Observed 2026-10-14: a probe commit staging a kanban type error on P1474's own branch was accepted,
exactly as the doc predicts. Delete each line once its real-commit refusal is observed.

Reviewed 2026-11-12 (weekly): keep — unverified: real-commit refusal of the new gates not exercised

---

## Worktree dev origins w9+ are missing from the edge-function CORS regex and the GCS bucket CORS list

**ID:** INBOX-175
**Date:** 2026-10-13
**Status:** proposed
**due:** week

Found by /finish on P1480 (2026-10-14), which made `scripts/lib/worktree-port.mjs` the single source
for worktree dev ports (w10 now 6050). Two hand-typed copies of the port range remain and were left
out of P1480 because both need a deploy/infra step:

1. `supabase/functions/_shared/cors.ts:5` — `DEV_ORIGIN_RE` allows 5001 and 5100–5899 only, so a dev
   server on w9 (5900) or w10 (6050) gets the prod origin back and the browser blocks every edge
   function call. Pre-existing for w9. Fix: cover the real ports (derive from the .mjs in a test if
   Deno cannot import it), add cors.test.ts cases, redeploy the shared functions.
2. `scripts/gcs-cors.json:5-12` — bucket CORS origins cover 5001–5700; w8+ and named worktrees are
   absent, so GCS uploads fail there. Needs the bucket CORS re-applied after editing.

A drift test asserting both lists cover every port `worktree-port.mjs` yields would stop it recurring.

Reviewed 2026-11-24 (weekly): keep — cors.ts now uses a generated exact origin set with drift tests and gcs-cors.json lists ports to 9900; still unchecked: bucket CORS applied live and functions redeployed (unverified)

---

## No check runs on migrations after /ship cherry-picks them together (P1102 grant-order gate scope)

**ID:** INBOX-176
**Date:** 2026-10-13
**Status:** proposed
**due:** week

P1102's grant-order gate runs at pre-commit on a branch's own index. `/ship` lands commits with
`git cherry-pick`, which runs no hook, so a contradiction that exists only after two branches
combine (main revokes `f` at T1; a branch grants it at T2) is never checked. Found by an Opus
adversarial review of P1102 (2026-10-14) with a temp-repo probe: the hook ran 0 times; the merged
tree's `--tree` showed an UNACKNOWLEDGED transition ending in grant.

P1102 round 5 adds a whole-tree invariant that fires on the next commit touching
supabase/migrations, which narrows the window but does not close it. Close it by running
`scripts/check-migration-grant-order.py --tree --index` (or the invariant mode) after the cherry-pick
in `git-ops.sh ship`, and in CI on main. Not done in P1102 because P1198 was rewriting `ship` the
same night.

Reviewed 2026-11-24 (weekly): keep — no check-migration-grant-order call in git-ops.sh or any workflow; still missing

---

## Event page date line on narrow phones: end time splits from AM/PM, calendar icon centres on the wrapped block

**ID:** INBOX-177
**Date:** 2026-10-13
**Status:** proposed
**due:** month

Found by independent visual QA of P1476 (2026-10-14), pre-existing and out of that spec's scope:

1. At 320px the event date line breaks inside a time: "12:47" / "AM (UTC-7 Los Angeles)" and
   "4:00" / "AM". Keep each time token unbroken (non-breaking space before AM/PM, or nowrap per time).
2. On mobile the calendar icon is vertically centred on the 2–3 line wrapped date block, while the
   location icon top-aligns with its single line — the two rows don't match (cosmetic).

Screenshots: P1476's `test-results/p1476/*-r2.png` (local, w1 — gone once the worktree is reclaimed;
recapture via /verify on any in-person event at 320px). Component: `src/app/prototypes/events/components/EventDetail.tsx` (~:900-910).

---

## p1434 tonight's-event tests fail every day 22:00-24:00 UTC and block every commit

**ID:** INBOX-178
**Date:** 2026-10-13
**Status:** proposed
**due:** week

`src/tests/p1434-tonights-event-account-switch.test.tsx` builds its fixture event at `Date.now() + 2h`
with `timezone: 'UTC'`, while the hook's pick (`pickTonightsEvent`) keeps only an event that is
"tonight" in its own timezone. From 22:00 to 24:00 UTC the +2h start lands on tomorrow's UTC date, so
both tests fail deterministically — on main too (verified 2026-10-14 05:17 +07, 2/2 failed on main and
on a branch). Because pre-commit runs the unit suite, EVERY commit in the repo is blocked for two hours
a day (it blocked an overnight-batch commit).

Fix: pin the clock (`vi.useFakeTimers({ toFake: ['Date'] })` + `vi.setSystemTime` at a fixed midday UTC)
or build the fixture at a fixed offset inside the same UTC day; add a case at 23:30 UTC that would
have failed. Test-only; no product change. Same family as INBOX-142 (midnight refetch).

Reviewed 2026-11-24 (weekly): resolve — p1434 test pins Date with fake timers (commit 47ed3cf91)

---

<!-- cleared by /day 2026-10-15: "New Sentry issue: SecurityError request denied on /cm [day:e433904b]", check cp.sentry ran and reported ok -->

<!-- cleared by /day 2026-10-15: "New Sentry issue: Minified error kr on /cm [day:e338c2c1]", check cp.sentry ran and reported ok -->

<!-- cleared by /day 2026-10-15: "New Sentry issue: Service worker registration denied on /cm [day:a94d2ce6]", check cp.sentry ran and reported ok -->

<!-- cleared by /day 2026-10-15: "New Sentry issue: Service worker script fetch failed on /events [day:093dfbc7]", check cp.sentry ran and reported ok -->

<!-- Resolved 2026-10-16: "Deploy drift detected on prod" — see decisions.md 2026-10-16 [process] -->

## Fix the screenshot-before-re-edit hook blocking subagents

**ID:** INBOX-184
**Date:** 2026-10-16
**Status:** proposed
**due:** week

Diagnosed 2026-10-15 and confirmed by replaying real transcripts: inside a subagent the PreToolUse hook receives the parent session's transcript, so a founder complaint in the parent arms the block and the subagent's own screenshots (its own subagents transcript) can never clear it. Proposed fix, awaiting the founder's yes: arm only from the parent, also accept screenshot evidence from the subagent's own transcript after the complaint (fall back to today's behaviour if that file is absent), and stop teammate messages from arming it; open founder call: should a complaint inside pasted text still arm it? Droppable if the hook is retired or Claude Code starts passing the subagent transcript itself.

Reviewed 2026-11-24 (weekly): resolve — the hook returns early when agent_id is set, subagents exempt (P1634, commits 972344a2c and 6e4e51a1e)

---

## inbox.sh run in a worktree writes to the main checkout's inbox store

**ID:** INBOX-185
**Date:** 2026-10-16
**Status:** proposed
**due:** week

During the first rotating inbox review (2026-10-16), inbox.sh annotate and delete run inside an agent worktree edited the main checkout's docs/process-learnings.md, not the worktree copy; the edits had to be reverted by hand. Suspect tools/kanban/inbox-cli.ts resolves the store via the git common dir despite INBOX_PROJECT_ROOT. Done when a worktree run edits only the worktree copy (with a test); droppable if inbox writes are moved to main-only by design.

Reviewed 2026-11-24 (weekly): keep — inbox-cli.ts still reads INBOX_PROJECT_ROOT or cwd; not re-tested from a worktree (unverified)

---

## Reconcile the use-case landings with /hospitals (norm wording, norm path, shared helpers)

**ID:** INBOX-186
**Date:** 2026-10-16
**Status:** proposed
**due:** week

Founder asked (P1506 redesign round) whether the other landings need updating once /hospitals ships. Decide, via /create-spec: (1) the norm wording, /hospitals says "make it normal to ask how well we understand each other" while /builders says "make it normal to admit I don't understand"; (2) whether the five-step "how revealing gaps becomes a team norm" path should replace or sit beside HowPlatformWorks on /builders and /hiring; (3) extracting the Reveal / CountUpPercent / RefSup helpers now duplicated in three landing files. Done when a spec exists or the founder drops it.

Reviewed 2026-11-24 (weekly): keep — the norm wording 'make it normal to admit' still sits in builders-fable.tsx; no spec found

---

## requires-frontend must be repointed by hand after every cherry-pick

**ID:** INBOX-187
**Date:** 2026-10-16
**Status:** proposed
**due:** week

A migration's `-- requires-frontend: <sha>` names the client commit on the feature branch; `/ship` cherry-picks, so main carries a different SHA and the annotation points at a commit main does not contain. It was repointed by hand four times in the 2026-10-14 batch (e.g. `1a0f489fa p1493: repoint requires-frontend ... (P1106)`). Proposed fix: have `git-ops.sh ship` rewrite the annotation to the landed SHA from its own journal (source_sha : landed_sha), in the same close commit, and fail loudly when a named SHA is not in the journal.

Reviewed 2026-11-24 (weekly): keep — git-ops.sh still says to fix the requires-frontend sha by hand, nothing applies it

---

## A kanban vite run inside a worktree creates a real tools/kanban/node_modules that blocks the dependency symlink

**ID:** INBOX-188
**Date:** 2026-10-16
**Status:** proposed
**due:** week

vite's `cacheDir` is `node_modules/.vite-<port>` (tools/kanban/vite.config.ts). Started from a worktree whose `tools/kanban/node_modules` is absent, it creates a real directory there; a later `ln -s` then lands inside it, and pre-commit's "Kanban typecheck" blocks with "node_modules is missing" (P1507, 2026-10-16). Proposed fix: `setup-worktree.sh` creates the tools/kanban/node_modules symlink the pre-commit check already tells agents to make, or move cacheDir outside node_modules.

Reviewed 2026-11-24 (weekly): keep — setup-worktree.sh symlinks only the root node_modules and tools/kanban vite cacheDir is unchanged

---

## Events with a linked transcription room cannot be deleted

**ID:** INBOX-189
**Date:** 2026-10-17
**Status:** proposed
**due:** week

Found in the P1509 v16 seed review, outside its scope. transcribe_rooms.event_id is REFERENCES events ON DELETE SET NULL (migration 20260823190000_p1149_transcribe_room_tables.sql, line 35), but the BEFORE UPDATE trigger transcribe_rooms_guard_immutable_columns (20260824000000_p1149_room_end_policy_column_guard.sql) raises on any event_id change, so the FK's SET NULL action errors and the event delete fails, on every delete path including prod. Fix options: let the trigger accept NEW.event_id IS NULL when pg_trigger_depth() > 1 (a cascade), or choose CASCADE or RESTRICT deliberately. Route: /create-bug then /fix. Droppable if events are never deleted by design (then make the FK RESTRICT and say so).

Reviewed 2026-11-24 (weekly): keep — only the P1149 migration defines the immutable-columns trigger; no later redefinition found

---

## read-ops-email.mjs marks mail read even without --mark-read

**ID:** INBOX-190
**Date:** 2026-10-19
**Status:** proposed
**due:** week

2026-10-19 (/day follow-up). Every FETCH in `scripts/read-ops-email.mjs` uses `BODY[...]`, not `BODY.PEEK[...]` (lines 86, 90, 108-110). Under IMAP that sets the Seen flag, so a plain `--unread` listing clears the unread state it reports, and `--mark-read` is a no-op distinction. Likely why the 2026-10-19 weekly saw 5 unread and an hour later there were 0. Fix: switch the three fetches to BODY.PEEK and let only `--mark-read` set the flag; add a test that `--unread` twice returns the same count. Done when listing twice in a row shows the same unread set.

Reviewed 2026-11-24 (weekly): keep — read-ops-email.mjs has no BODY.PEEK, still marks mail read on listing

---

## Efficiency scanner counts parallel tool calls as sequential, and compares unequal windows

**ID:** INBOX-191
**Date:** 2026-10-19
**Status:** proposed
**due:** month

2026-10-19 (/day follow-up). `scripts/scan-transcript-efficiency.py` builds one event per transcript record (lines 182-197). Claude Code writes each parallel tool_use of a single turn as its own record, so P3 flags already-parallel calls: in 3 hotlist sessions, 54/139, 60/311 and 28/153 consecutive read-only record pairs shared one API message id. Its spot-check sample is dominated by sub-second Read->Read pairs, the same shape. Separately the week-over-week table compared a 7-day/89-session baseline to a 12-day/144-session run; per session P3 was flat (2.94 -> 2.89). Fix: merge records by message.id before P3/P1, and print per-session rates or refuse unequal windows. Done when a re-run shows the merged count and per-session columns.

---

## P1509/P1512 persona test password trips the history secret scan

**ID:** INBOX-192
**Date:** 2026-10-19
**Status:** proposed
**due:** week

2026-10-19 (/day follow-up). `audit-secrets-history.sh` reports 1 leak: hardcoded-password-assignment in `src/app/prototypes/clarity-chat-v16/personas.ts` (commit 4c708057, branch feature/p1509-clarity-chat-v12, not pushed). Classified: deliberate test-only password for `.invalid` persona accounts on the TEST project, same model as the e2e test password; no rotation needed. Fix belongs on that branch before it ships: path-scoped `.gitleaks.toml` allowlist for the personas file (or commit-scoped, as for e8f3e391), so the weekly scan reads clean. Done when the history scan exits 0 or this commit is allowlisted.

Reviewed 2026-11-24 (weekly): resolve — today's history secret scan reports no leaks found

---

## verify-prod-p886-auth test A: no navigation landmark on prod

**ID:** INBOX-193
**Date:** 2026-10-19
**Status:** proposed
**due:** week

e2e/verify-prod-p886-auth.spec.ts test A fails against prod: getByRole('navigation') is not found for a signed-in user, though the page renders the story feed. Reproduced 2026-10-19 with main's unmodified spec, so it is UI drift, not an auth failure. Done when the header exposes a navigation landmark again or the test's positive gate targets what the header renders now; droppable if that spec is retired.

Reviewed 2026-11-24 (weekly): keep — spec still asserts getByRole navigation; not re-run against prod (unverified)

---

## Fix pre-existing phone/desktop visual defects on live pages found during P1512 visual QA

**ID:** INBOX-194
**Date:** 2026-10-19
**Status:** proposed
**due:** week

Found by the P1512 screenshot review; not caused by P1512 (its diff touches none of these pages, and its spec forbids changing live pages). (1) /letters at 320px: the New Draft button is cut off at the right edge (the page lays out about 362px wide from a no-wrap button), flush at 375. (2) /story/:id at 320: the footer action row overflows the card (share icon over the border, external-link action missing, "0 points" wraps); author name centered against left-aligned meta. (3) /feed at 320: an orphaned middle dot in the story header, "Points (1)" touching "Newest", search placeholder cut; the Next event widget takes about 300px above the feed on phones. (4) Phone touch targets under 40px: Add a story / Add a point pills, edit/trash/share icons, Back link, topic stars, Details buttons. (5) /agreements/new/create: low-contrast placeholder and blue headings that are not actions. (6) Desktop page titles shift position and width between Events, Groups, Letters and Partners; Partners shows a Back link on a top-level page. (7) /live at 320: End Session overflows by about 5px (p1323 AC-9 fails the same before P1512). Each is its own small proposal per P1512 founder decision 1. Droppable per item once a 320/375 screenshot shows it fixed or the page is redesigned.

Reviewed 2026-11-24 (weekly): keep — visual defects not re-screenshotted this week (unverified)

---

## deploy-functions.sh --env prod cannot find .env.prod from a worktree

**ID:** INBOX-195
**Date:** 2026-10-20
**Status:** proposed
**due:** week

The script's fallback for a missing .env.prod is dirname of its own scripts directory, but scripts/ is a native checkout in every worktree, so the fallback resolves to the worktree and fails. Seen 2026-10-20 deploying a new function to prod; worked around with a temporary symlink. Done when the fallback resolves the main checkout from git's common dir; droppable if prod deploys move off this script.

Reviewed 2026-11-24 (weekly): resolve — deploy-functions.sh falls back to the main checkout's .env.prod via git's common dir

---

## Live pages: more pre-existing visual defects found by P1512 round-2 visual QA

**ID:** INBOX-196
**Date:** 2026-10-20
**Status:** proposed
**due:** week

Found by a screenshot-only visual QA pass on P1512 round 2; each predates P1512 (round 2 changed only the title row of these pages) and adds to INBOX-194: (1) /groups at 375 and 320: the "You're a member" pill overlaps the group card title, which breaks one word per line with an orphaned dot at 320; (2) /letters on phone: the letter title, the only unique text in a row, is truncated, and the date reads "Oct 6 ago"; "0 of 1 steps" is not singular; three filled blue buttons per view; (3) /events/list: cancelled events are listed under Upcoming, dimmed to about 3:1 contrast; (4) the "You're Hosting" badge is green but is a status, not a success state; (5) three different tab styles across Feed, Events and Letters; (6) feed card overflow button about 20px, under the 40px target; (7) overlapping avatar stacks clip their initials, and white initials on light-blue avatars are about 3:1. Each fix is a separate small proposal; droppable once each is fixed or rejected.

Reviewed 2026-11-24 (weekly): keep — visual defects not re-screenshotted this week (unverified)

---

## Give frontend-coupled migrations a marker that survives /ship

**ID:** INBOX-197
**Date:** 2026-10-20
**Status:** proposed
**due:** month

A requires-frontend sha marker points at the branch commit, but /ship cherry-picks onto main, so the commit gets a new sha and the marker can never become an ancestor of origin/main; authors fall back to client-safe plus a checklist (decisions.md 2026 entry on the trust-column accessor, and again 2026-10-20). Done when a coupling marker names something stable across the cherry-pick (a P-number, or a file the frontend must contain) and migrate.sh checks it; droppable if frontend-coupled migrations stay rare.

---

## Decide whether the canvas position spread belongs on /feed and /stake cards

**ID:** INBOX-198
**Date:** 2026-10-20
**Status:** proposed
**due:** month

P1508 round 5 (D11) kept the seven-bar neutral spread and the "Contested" mark to the canvas cards and the point page's position block, because feed cards already show counts on their position buttons. After the canvas event, check whether people used the spread on the canvas and on /point/:id; add it to feed cards only if they did. Drop this if the spread goes unused or the canvas is retired.

---

## Infra changes since the last run have no KDD capture [day:bb605dec]

**ID:** INBOX-199
**Date:** 2026-10-20
**Status:** proposed
**due:** month

Found by /day on 2026-10-20 (check: cp.reflect, severity: low).

79d82b41f (feat login account check via check-login-email) touched docs/technical, scripts/ and supabase/functions. git log --since SINCE -- docs/decisions.md is empty.

Still open on 2026-11-25 (/day cp.reflect).

Still open on 2026-11-30 (/day cp.reflect).

---

<!-- cleared by /day 2026-12-04: "Every page polls letter shortcodes and events every few seconds", resolved: P1522 added the idle request budget e2e (e2e/p1522-idle-request-budget.spec.ts); no refetchInterval or setInterval left in the shortcode, short-link or event-link data modules. Founder decision 2026-12-04 -->

<!-- cleared by /day 2026-12-04: "Check Supabase org quota before 11 Nov restriction", dropped: founder stopped the Supabase charges; done, do not raise again (2026-12-04) -->

## P1512 follow-up: Clarify in flight while switching chats

**ID:** INBOX-202
**Date:** 2026-10-20
**Status:** proposed
**due:** week

From the third P1512 review round: switching chats while a Clarify is still sending can apply its follow-up (attachment send, reload) to the newly opened chat; a stalled reload keeps Send disabled; a Clarify staged during another's send is cleared when the first lands; a failed send can overwrite a newer draft. Fix with a test per case, guarded by the submitting conversation id. Droppable if P1512 is reworked so ConversationPane remounts per conversation.

Reviewed 2026-12-04 (weekly): keep - not checked beyond finding no remount key; P1512 follow-up cases unverified

---

## Finish and verify the P1522 test-user purge

**ID:** INBOX-204
**Date:** 2026-10-20
**Status:** proposed
**due:** week

P1522 shipped before its test-user purge finished (founder call, so the egress fix reached production sooner). The purge of ~19,400 leftover e2e users on the test project runs in batches. Done when the e2e-namespace user count older than 24h is near zero (dry run of scripts/sweep-e2e-test-users.ts) and one full e2e run leaves the count unchanged within the teardown batch; record both counts in the P1522 spec. Droppable never: without the check, a regression in cleanup goes unseen.

Reviewed 2026-12-04 (weekly): keep - P1522 spec says the purge counts were moved here; counts not measured

---

<!-- cleared by /day 2026-12-04: "Edge function CORS rejects the w9 and w10 dev servers (ports 5900, 6050)", resolved: commit b96a2891b (P1705); supabase/functions/_shared/cors.test.ts 11 passed 0 failed on 2026-12-04. Founder decision 2026-12-04 -->

<!-- cleared by /day 2026-10-24: "Sentry: Error invoking postMessage, Java object is gone, on the Social Hike event page [day:d0e2fed3]", check cp.sentry ran and reported ok -->

## /status: end with safe-to-close verdict and continue/compact/fresh recommendation

**ID:** INBOX-208
**Date:** 2026-10-21
**Status:** proposed
**due:** week

Founder approved 2026-10-21. /status ends with one line, "safe to close" or "not safe: <reasons>", computed from git status of this session's worktrees, unanswered questions and unmet ACs. The same block recommends continue, compact, or a fresh session, judged on context size and whether the context is still valuable; for a fresh session it prints a paste-ready hand-off prompt (branch, spec, next step, open decisions). No separate /handoff skill. Droppable if /status already does both.

Reviewed 2026-12-04 (weekly): keep - status.md has no safe-to-close or fresh-session line

---

## Delete the 9 old agent-avatar PNGs from Supabase Storage after a clean week (P1528)

**ID:** INBOX-209
**Date:** 2026-10-21
**Status:** proposed
**due:** week

P1528 moved prod agent avatars to the public media host on 2026-10-21 and left the originals in the agent-avatars Supabase bucket as the rollback target. After 2026-10-28, if no rollback was needed, delete them (prod storage delete: ask the founder first). Once deleted, the P1528 script's --rollback refuses by design (old URL no longer an image). Also decide whether the agent-avatars bucket and its P1135 upload policies should be dropped.

Reviewed 2026-12-04 (weekly): keep - bucket contents not checked; deletion needs founder

---

## Revisit: gate prod one-off scripts' recovery paths before the first prod --apply

**ID:** INBOX-210
**Date:** 2026-10-21
**Status:** proposed
**due:** month

UNTESTED, from the P1528 KDD. P1528's backfill wrote 9 prod rows before /finish found its apply was not resumable and its rollback was unsafe (fixed after). The lesson is recorded only as intent in decisions.md 2026-10-21 (P1528). Falsifier/trigger: if a second prod-write script reaches --apply on prod missing resume, idempotent re-run, or safe rollback, add a dev.md pre-apply step requiring those (stubs ok) reviewed before the first prod write.

---

<!-- Dropped 2026-10-21: not needed, the test project is being rebuilt as a new project (P1530) and the old one paused, so its leftover e2e users stop costing anything. -->

## p402 and p407 e2e specs fail on main (7 tests)

**ID:** INBOX-212
**Date:** 2026-10-21
**Status:** proposed
**due:** week

Found by P1532's regression sample (2026-10-21): e2e/p402-points-tab.spec.ts fails 4 tests (three 30 s timeouts, one missing position badge) and e2e/p407-story-detail-points.spec.ts fails 3 (the Add Point button never becomes visible or enabled). Main with unchanged helpers fails the same 7, and the P1532 branch fails the same set with its user pool on and off, so the cause is not cleanup. Done when both files pass on main or their tests are repaired; droppable if either feature is retired. speak-freely-button.spec.ts failed too (7 tests, waitForDBPresence joiner_name timeouts); that is the selector drift already in this inbox.

Reviewed 2026-12-04 (weekly): keep - no commits to p402 or p407 e2e since filed; not rerun

---

## /reproduce's vitest canary blocks every commit from the main checkout

**ID:** INBOX-213
**Date:** 2026-10-21
**Status:** proposed
**due:** week

/reproduce leaves the deliberately failing src/tests/pN-*.test.ts canary uncommitted in main's working tree for /fix to pick up. But pre-commit-checks runs npm test against the working tree, so the next commit from main fails on that canary, including /reproduce's own spec commit (hit on P1532; worked around by moving the file out until the fix worktree existed). Proposed fix: /reproduce writes the vitest canary to the session scratchpad and /fix copies it into the claimed worktree. Done when the /reproduce and /fix skill text match that handoff; droppable if vitest canaries move into the fix branch some other way.

Reviewed 2026-12-04 (weekly): keep - reproduce.md still says leave the vitest canary in the working tree

---

## App retries organization/events reads several times during a Supabase outage

**ID:** INBOX-214
**Date:** 2026-10-21
**Status:** proposed
**due:** month

Under a simulated outage (scripts/measure-idle-requests.mjs --block /rest/v1/, /feed, 1 minute, 2026-10-21) the page sent GET rest:organization 5 times and rest:events 4 times. Check those retry paths against docs/technical/metered-services.md rule 4 (bounded, with backoff and jitter, and carrying a request-volume assertion). Done when each path is shown bounded, or fixed; droppable if the retries turn out to be distinct callers rather than retries.

---

## Decide which prepare/close recipe a second organizer's events get

**ID:** INBOX-215
**Date:** 2026-10-22
**Status:** proposed
**due:** month

Today (P1542) any event without a series recipe gets the Clarity Night recipe, and the enable-prepare toggle makes that full preparation a required room gate. Fine while the founder is the only host. Do this when another organizer actually hosts; drop it if no second organizer appears.

---

## Revisit branch feature/p1390-letter-review-proto when the mirror agent supports letters

**ID:** INBOX-216
**Date:** 2026-10-22
**Status:** proposed
**due:** month

The branch holds 12 commits of letter-chat and letter-review prototypes. They were committed under the P1390 label, but P1390's spec is about room audio filling /live, so the two are unrelated. The branch has no worktree and is kept. Revisit it when the mirror agent (P1437) is extended to support letters; related to the P1431 letter chat. Droppable if P1437 settles on a different letter surface.

---

## Test project API times out reloading its schema after every migration

**ID:** INBOX-218
**Date:** 2026-10-22
**Status:** proposed
**due:** week

After the P1546 migration the test project's REST API answered 503 (schema cache) for about an hour, and again after a re-apply; its schema-cache queries took up to 6.3 s against an 8 s role timeout. Measure one reload on a quiet project, then choose larger compute or a smaller reload; see decisions.md 2026-10-22 [process] "The test project's API falls over on schema reload". Drop it if the next two migrations apply without an outage. Re-run the p1512 read/write and p1520 canaries once it is healthy (they never reached an assertion during P1546).

Reviewed 2026-12-04 (weekly): keep - no later decision found closing it; unverified

---

<!-- Resolved 2026-12-14: "Edge-function CORS accepts dev ports for every worktree slot" - cors.ts uses the generated dev-origins.ts set (P1705), slot ports up to 6900 -->

## Fix p1512-chat-live smoke: group General channel missing from the chat list

**ID:** INBOX-220
**Date:** 2026-10-23
**Status:** proposed
**due:** week

e2e/p1512-chat-live.spec.ts fails at line 198 on main: the group's General channel row never appears in user A's chat list, so the 14 serial tests after the smoke never run. Reproduced 2026-10-23 with main's app code (control run during P1554); P1543 (one community, online group hidden) is the first suspect. Fix via /reproduce then /fix; done when the file runs green, droppable if the file is retired. Until then the two P1554 Rename steps in that file (now via the About window) are unexercised.

Reviewed 2026-12-14 (weekly): keep: the smoke test still asserts the General channel row; not run today, unverified

---

<!-- Resolved 2026-10-25: "Mirror engine fires one request after it unmounts" — fixed in P1564 -->

## Visual nits on the canvas panel at 320px (from P1535 visual QA)

**ID:** INBOX-222
**Date:** 2026-10-23
**Status:** proposed
**due:** month

From the P1535 visual QA, 2026-10-24: the owner name in the panel owner row truncates at 320px ('P1535 ...'); filter tabs Disagree/Unsure/Agree cramped with ~30px tap targets; Next button ~28px tall at 320. Pre-existing except the owner row, which P1535 moved above the card.

---

## create-spec tells authors to put post-merge-only steps in the Pre-deploy Checklist, which ship gate 3.5 then blocks forever

**ID:** INBOX-224
**Date:** 2026-10-26
**Status:** proposed
**due:** week

create-spec SKILL.md (Done-When section, "[post-deploy] is a CLAUSE") says a criterion with no pre-deploy half "is a deploy step: put it in ## Pre-deploy Checklist, which gate 3.5 owns". Gate 3.5 fails on any unticked box there, and a step that needs the merged code (push, redeploy, image rebuild, prod smoke) cannot be ticked before the merge. Hit on 2026-10-26: five such items blocked /ship until moved to a "Post-deploy verification" section, the convention 15 shipped specs already use. Fix: point that sentence at a Post-deploy verification section (not gated by /ship), keep Pre-deploy Checklist for steps applied before the merge. Skill file edit, lands on main.

Reviewed 2026-12-14 (weekly): keep: create-spec.md line 227 still sends post-merge steps to the Pre-deploy Checklist

---

## Alert workflows copied from edge-smoke.yml lack GH_REPO, persist-credentials: false and a concurrency group

**ID:** INBOX-225
**Date:** 2026-10-26
**Status:** proposed
**due:** month

P1567 (2026-10-26) found by Codex probe that an alert step whose gh calls infer the repo from the checkout cannot alert when the checkout failed, and that overlapping runs duplicate issues. edge-smoke.yml has none of GH_REPO, persist-credentials: false, concurrency. Check every .github/workflows file with `issues: write` and apply the P1567 fixes (decisions.md 2026-10-26 [technical]).

---

## Button rule breaks found by the P1568 visual sweep (pre-existing)

**ID:** INBOX-226
**Date:** 2026-10-26
**Status:** proposed
**due:** week

Three button problems already on main, seen in the P1568 screenshot sweep, not caused by it. Settings shows a disabled blue Save Changes with No changes to save in the initial state (dead control, P955 rule), and at 320 the hint wraps under it. The top-bar Tools button is a tinted bordered button that matches no button rule and outweighs the page's real primary on Events and Live. On Live at phone width, Join next to the code input reads as plain gray text, not a button. Done when each follows the Button Decision Rules in docs/design-system.md; droppable if those pages are redesigned.

Reviewed 2026-12-14 (weekly): keep: settings-page.tsx still renders No changes to save; the other two breaks not checked

---

## pre-commit ESLint step re-stages working-tree content after --fix

**ID:** INBOX-227
**Date:** 2026-10-26
**Status:** proposed
**due:** week

scripts/pre-commit-checks.sh section 2 runs `eslint --fix` on staged files and then `git add`s them, which stages the WORKING TREE copy, including any unstaged edit (a co-tenant's or your own) in those files. Same class as P1279. Found while building P1566, deferred there by its spec. Done when the fix runs on index blobs or the re-stage is removed; droppable if commits move entirely to worktrees.

Reviewed 2026-12-14 (weekly): keep: pre-commit-checks.sh lines 195-196 still run eslint --fix then git add

---

## p1512-shell test fails under CPU load

**ID:** INBOX-228
**Date:** 2026-10-26
**Status:** proposed
**due:** week

src/tests/p1512-shell.test.tsx ("signed out, the public menu is exactly as before") failed once in a pre-commit run while the machine was busy with other node jobs, and passed on the run before. Likely a timing-sensitive wait. Done when it is made deterministic; droppable if it does not recur in a month of hook runs.

Reviewed 2026-12-14 (weekly): keep: recurrence not measured; a load-related run failed p1512-shell on 2026-11-23

---

## three different time-ago formats in the UI; the shared helper lives in a mock file

**ID:** INBOX-229
**Date:** 2026-10-26
**Status:** proposed
**due:** month

Relative times render differently by page: formatRelativeTime (src/lib/utils.ts, "5m ago"), formatTimeAgo (src/app/utils/format-time.ts, "5m"), and a "Today / Yesterday / 3d ago" helper copied three times (feed-story-card, StoryCardDetail, and exported from src/app/data/mock-profile-data.ts). Found by the P1566 duplicates trial. Done when one format is chosen (a founder call) and one helper serves it; droppable if the differing formats are intended.

---

## landing-v4.tsx imports two prototype modules that do not exist

**ID:** INBOX-230
**Date:** 2026-10-26
**Status:** proposed
**due:** month

src/app/pages/landing-v4.tsx imports @/app/prototypes/shared/types and @/app/prototypes/linkedin-like/components/shared; neither path exists. Found by the P1566 import-graph trial. Done when the imports are fixed or the page is deleted; droppable if the page is already unreachable dead code and is removed by other cleanup.

---

## Check Gemini's mirror-provider findings (unverified)

**ID:** INBOX-231
**Date:** 2026-10-26
**Status:** proposed
**due:** week

A whole-file Gemini 4 Argon read of src/app/pages/chat/mirror-provider.tsx on 2026-10-26 (an older copy, before P1564) claimed 1 HIGH and 3 MEDIUM. HIGH: switching accounts without a reload can carry the previous user's mirror state and in-flight loads across. MEDIUM: status loads requested before the availability check are dropped; loadStatuses resets the staleness clock of running jobs; New portrait releases its lock while a job is still running. None was verified against current main. Done when each is confirmed with a failing test and filed, or disproved; droppable if the provider is rewritten.

Reviewed 2026-12-14 (weekly): keep: mirror-provider findings not tested against current main, unverified

---


## Pre-commit privacy spend scan passes silently in a worktree that is behind main

**ID:** INBOX-234
**Date:** 2026-10-26
**Status:** proposed
**due:** week

The installed hook is main's pre-commit-checks.sh, but it sources scripts/lib/privacy-figure-scan.sh from the committing worktree's toplevel. A worktree behind main lacks privacy_spend_scan, the call fails with "command not found", and `|| true` turns that into a green check (seen 2026-10-26 committing P1566 from a worktree 51 commits behind). Done when the hook sources its libs from its own location or fails closed on a missing function; droppable if hooks stop sourcing worktree-relative libs.

Reviewed 2026-12-14 (weekly): keep: pre-commit-checks.sh line 2556 still sources the lib from the committing worktree

---

## Show a point's author on its details page once owners can supersede via the mirror

**ID:** INBOX-235
**Date:** 2026-10-26
**Status:** proposed
**due:** month

P1536 lets the mirror link a reworded canvas point to its predecessor (supersede) at Publish. Authorship is what grants that right to redirect readers, so readers should be able to see who did it: add "First posted by ..." on the point details page when owner supersede ships. Founder 2026-10-26: not now, later. Not needed while only the founder supersedes.

---

<!-- Resolved 2026-12-14: "Run the self-hosted test server checks on a schedule" - .github/workflows/selfhosted-health.yml runs on a cron, last green run 2026-12-13 -->

## Fix two checks already failing on main: day registry control and decisions.md dead links

**ID:** INBOX-237
**Date:** 2026-10-27
**Status:** proposed
**due:** week

Found during P1557, not caused by it. scripts/test-p1399-day-registry.sh fails on main: "weekly/SKILL.md has no recommending line with --risk". docs/decisions.md on main has 5 dead links to the p1566 and p1575 specs, which now live under features/done/. Any branch that merges main trips the doc-link ratchet on these.

Reviewed 2026-12-14 (weekly): keep: test-p1399-day-registry.sh still exits 1; decisions.md still has 4 old-path lines

---

## Fix the p964 schema test: it signs in with a password field test users no longer have

**ID:** INBOX-238
**Date:** 2026-10-27
**Status:** proposed
**due:** week

Found during P1557, fails on hosted and self-hosted alike. e2e/integration/p964-db-schema.spec.ts signs in with caller.password, but TestUser (e2e/helpers/test-user.ts) has no password field, so the sign-in silently fails and the RPC runs as anon: "permission denied for function get_letter_position_stories". Grants are correct (authenticated may execute). A test change, so it needs the founder's OK (tests.md). Likely fix: sign in with TEST_PASSWORD and assert the sign-in succeeded.

Reviewed 2026-12-22 (weekly): keep — the test still signs in with caller.password; whether it fails today was not run

---

## Spec: keep processed canvas material after Publish, then the talking canvas

**ID:** INBOX-239
**Date:** 2026-10-27
**Status:** proposed
**due:** month

Founder ask from P1536: keep each owner's processed canvas material (text extracted from uploads and links, never the files) privately after Publish, so later canvas versions reason over everything they gave. Later step: the canvas becomes an agent that explains itself to readers and onboards them. P1536 deletes the extracted text at Publish today; its retention hook carries the founder-decision marker. Done when a spec exists via /create-spec; droppable if the founder decides material should never outlive a draft.

---

## Investigate flaky _shared/banner-small.test.ts

**ID:** INBOX-240
**Date:** 2026-10-27
**Status:** proposed
**due:** week

supabase/functions/_shared/banner-small.test.ts failed 4 tests in 1 of 9 full Deno runs during P1576 (2026-10-27); the P1576 branch never touched that file. Done when the flake is reproduced and fixed, or shown to be environment-only and the test made deterministic.

Reviewed 2026-12-22 (weekly): keep — the flake was not reproduced or disproved

---

## Ship teardown should honour holds and pin a recovery ref before removing a slot

**ID:** INBOX-242
**Date:** 2026-10-27
**Status:** proposed
**due:** week

From the P1450 final review (2026-10-27): the shared teardown used by ship, park and archive-spec ignores a valid hold, writes no recovery record before removing a slot, and a forced removal blocked by ignored output can leave a half-deleted slot with its bookkeeping gone. Align it with the P1450 tidy invariants. Droppable if teardown is replaced by the tidy removal path.

Reviewed 2026-12-22 (weekly): keep — teardown now honours holds, but no recovery record before removing a slot was found

---

## Hosted TEST function deploys refused by a secrets check that names nothing

**ID:** INBOX-243
**Date:** 2026-10-28
**Status:** proposed
**due:** week

Found during P1557. ./scripts/check-edge-function-secrets.sh --env test exits 1 with "FAIL: required edge function secrets missing" and an EMPTY list. The token it uses works (Management API secrets and functions endpoints answer 200), so this is the check, not the credential. Effect: ./scripts/deploy-functions.sh refuses every hosted TEST deploy, and the P1557 two-target deploy stops before the self-hosted half. Workaround: scripts/selfhosted/deploy-functions.sh deploys the self-hosted server directly.

Reviewed 2026-12-22 (weekly): keep — the check script changed since, but the empty-list failure was not re-run

---

## Clear the 20 integration tests that fail on the self-hosted TEST server (P1557 follow-up)

**ID:** INBOX-244
**Date:** 2026-10-28
**Status:** proposed
**due:** week

After Mailgun was restored on 2026-10-28, 20 integration tests still fail on the self-hosted TEST server; none is a server defect (evidence: .private/archive/p1557/rerun-mailgun.json). (a) 9 needed the storage or AI key then kept off the test server (reversed: decisions.md 2026-10-29, "Self-hosted TEST now holds AI and storage credentials"; those keys are on it now, so re-run these): the edge-fn-authz-regression banner, upload and playback 403 cases, the p1223 participant forward step, and the p1544 mirror-reply case; those functions check config before auth, so decide whether such tests skip when the key is absent or the functions authorize first. (b) 6 in p1275-create-transcribe-room-rpc call create_transcribe_room without p_consent, a signature migration 20260909100000 dropped; they pass on hosted only through a stale overload there (hosted schema drift). (c) the p1178-reproduce canary expects create-and-sign to seal and send the accepted email, which it no longer does. (d) p630-system-tags-migration scans every point and trips on rows other tests left. (e) 2 edge-fn-authz cases get the right 401 with the self-hosted router's body rather than the hosted gateway's, and enqueue-transcription sent with only the anon header (no Authorization) is refused by the router where hosted lets it through; decide whether supabase/selfhosted/functions-main/index.ts should mirror hosted's fallback to that header. Droppable once each group is fixed or deliberately skipped, or if TEST goes back to hosted.

Reviewed 2026-12-22 (weekly): keep — integration tests were not re-run

---

## Review WhatsApp-only hike transport after the next 15+ hike

**ID:** INBOX-245
**Date:** 2026-10-28
**Status:** proposed
**due:** month

After the next social hike with more than 15 people, review whether WhatsApp-only transport (a transport lead per hike plus the private driver list) worked. If people still got stuck, reconsider an in-app ride question next to the recording question on the prepare page (it would overturn P1542 decision 1).

Parked hike ideas from the same 2026-10-28 conversation, unchanged: buddy matching, fun roles growing into Clarity champions, mirroring WhatsApp into Clarity Chat, multi-day hikes and exporting the format to other cities, an agent running hike coordination. Context: P1571.

---

## Migration-applied pre-commit gate never checks the self-hosted TEST server

**ID:** INBOX-246
**Date:** 2026-10-28
**Status:** proposed
**due:** week

The pre-commit check that blocks a migration not yet on TEST reads only the hosted section of deploy-manifest.json, while e2e now runs against the self-hosted server (P1557): a migration applied only to hosted passes while self-hosted lags. The stamp script also builds its list from main's migration files, so a migration still on its feature branch cannot be stamped without a hand edit (P1583 needed one). Done when the gate checks the self-hosted ledger, or drop if the hosted server is retired.

Reviewed 2026-12-22 (weekly): keep — no self-hosted check found in the pre-commit gate

---

## stamp-deploy-manifest.sh --help runs a real stamp

**ID:** INBOX-247
**Date:** 2026-10-28
**Status:** proposed
**due:** week

Passing --help to scripts/stamp-deploy-manifest.sh rewrote main's deploy-manifest.json (test function hashes and timestamp) instead of printing usage (2026-10-28). It should print help and touch nothing. Done when --help exits 0 with usage and leaves the manifest untouched.

Reviewed 2026-12-22 (weekly): keep — the stamp script has no help handling

---

<!-- Resolved 2026-12-22: "P1584 failure drill" - a real alert opened and closed by itself 2026-10-30 (issue 29). -->

## Pre-commit on an older worktree fails: main's hook calls scripts the branch lacks

**ID:** INBOX-249
**Date:** 2026-10-28
**Status:** proposed
**due:** week

2026-10-28, seen committing in w9 (feature/p1559-ledger-prototype, branched before P1566). The pre-commit run is main's pre-commit-checks.sh, but it resolves scripts/quality-ratchet.cjs and scripts/check-nested-guides.cjs against the worktree root, where the older branch has neither. Result: MODULE_NOT_FOUND, two "errors", commit blocked, for a one-file prototype change. Every worktree branched before P1566 hits this until rebased. Fix idea: skip a check whose script is absent in the worktree with a visible warning, or have the hook run the worktree's own pre-commit-checks.sh. Workaround today: rebase the branch onto main (needs a clean tree, so commit first, which is what is blocked).

2026-10-29, /kdd review: the same stale base (w9 was 319 commits behind main, merge-base 2026-10-24) also explains the three earlier load-sensitive test failures in that worktree: their fixes (P1573 325a3e226, P1570 e41ab95b1) are on main, not on the branch. Prefer the second fix idea (run the worktree's own pre-commit-checks.sh): skipping an absent blocking check with a warning fails open. A "base far behind main" warning was considered and deferred; revisit on a second incident.
---

## Pre-commit: explain a missing helper as 'branch predates check — merge main'

**ID:** INBOX-250
**Date:** 2026-10-29
**Status:** proposed
**due:** month

When pre-commit-checks.sh invokes a helper missing from the committing worktree (branch cut before that check landed on main), it fails with a bare "No such file"; print "this branch predates check NAME (SCRIPT); run git merge main" instead, still failing loud (never skip). Seen 2026-10-29 with P1591's check-hosted-test-readers.sh during P1593, where the opaque failure tempted a banned hook bypass. Loading helpers from main's checkout was rejected the same day: helpers such as check-hosted-test-readers.sh derive their scan root from their own location, so they would check main's tree. Drop if new checks stop landing while branches are open.

---

## Chat list at 320px clips the Channels tab and crowds the time

**ID:** INBOX-251
**Date:** 2026-10-29
**Status:** proposed
**due:** month

At 320px the "Channels" tab is clipped to "Channel" at the right edge (the tab row neither wraps nor scrolls), and a long event title leaves about 6px before the "Now" time. Seen by visual QA during P1592 (chat-list-preview-320); it was already on main, since P1592 only changed the preview text. Done when the tab row fits or scrolls with a visible cue at 320px and the time keeps its gap; drop if the chat list tabs are redesigned first.

---

## p1512 chat UI grouping test fails between 00:00 and 01:00 local time

**ID:** INBOX-252
**Date:** 2026-10-29
**Status:** proposed
**due:** week

src/tests/p1512-chat-ui.test.tsx "renders messages with author, grouping..." dates its fixture messages about 60 minutes before Date.now(), so a run that starts just after midnight puts them across a day boundary, a date divider splits Ada's two messages, and the grouping assertion sees 3 name headers instead of 2 (seen in a full run that started at 00:58; passes alone at other hours). Fix: pin NOW to a fixed midday time (or use fake timers) so the fixtures never cross midnight. Droppable if the grouping test is rewritten without wall-clock dates.

---

## p1114 room e2e 'a rating save that fails offers the one way off the card' fails on main against the self-hosted TEST

**ID:** INBOX-253
**Date:** 2026-10-30
**Status:** proposed
**due:** week

Fails identically on main 2e946349a and on the P1542 quote-consent branch: after a forced set_room_rating 500 the re-read succeeds but reports the person as not opted in, so the "That didn't save. Try again." message never shows. Passed earlier the same day. Suspect a change to the self-hosted TEST room functions or data; confirm by capturing the get_my_room_status response. Droppable if it passes again on a fresh TEST run.

---

## Boot splash should start where the in-shell loader sits (desktop sidebar)

**ID:** INBOX-254
**Date:** 2026-10-30
**Status:** proposed
**due:** month

P1595 centred the in-shell loader on the content column, so on a signed-in desktop cold load the mark slides sideways once from the viewport-centred boot splash (about 124px with the sidebar open, 32px collapsed; phones unaffected). Make the index.html splash read the remembered sidebar state so it starts in the same place. Droppable if nobody notices the slide.

---

## Make /day stories aware of in-flight worktree work before proposing

**ID:** INBOX-255
**Date:** 2026-10-30
**Status:** proposed
**due:** week

/day story generation ignores what neighbouring worktree sessions are building or have planned, so it proposes things the founder already decided against or already has in progress (2026-10-30 story r3, "run the event room with two outside people this week"; founder: "you are not taking into account what current neighbouring sessions work on... I don't want to re-explain"). Fix: feed the story generator the live worktree branches with their spec titles, status and open Done-When, and have each story name the in-flight spec it does not contradict. Done when a /day run's stories cite in-flight specs and none of them repeats an already-decided direction.

---

## Spec: mirror agent reachable from any page (Intercom-style launcher)

**ID:** INBOX-256
**Date:** 2026-11-01
**Status:** proposed
**due:** month

Founder idea 2026-11-01 (P1536 walkthrough, W2): a launcher that opens the mirror agent from any page, built on the P1536 W1 thread panel. Needs /create-spec once W1 ships, covering mobile placement and which pages carry it. Droppable if the W1 panel plus the mirror chat prove enough in event use.

---

## Spec: event gallery serves small previews, full size only on tap

**ID:** INBOX-257
**Date:** 2026-11-01
**Status:** proposed
**due:** month

The hike gallery loads full photos into 224 px tiles. On 2026-11-01 the six largest were shrunk by hand (6.0 MB to 2.9 MB), which does not cover future uploads or the rest. Build small copies at upload, as event banners already do (P1417). A cold first load on a phone has still not been timed: measure before and after. Needs /create-spec.

---

## Spec: regenerating a profile banner can destroy a custom one with no undo

**ID:** INBOX-258
**Date:** 2026-11-01
**Status:** proposed
**due:** week

On 2026-11-01 three regenerations in about 80 seconds replaced the founder's hand-set Communication Activism banner; it was restored by hand from public/banners. Who or what triggered them is unknown. Older generated files from 14, 16 and 21 October exist, so it may have happened before. Add confirmation or undo, and find the trigger. Needs /reproduce or /create-spec.

---

## Fix three gaps in the canvas eval checker before the real-model S2 eval runs

**ID:** INBOX-259
**Date:** 2026-11-01
**Status:** proposed
**due:** week

P1536 review found three LOW gaps in the canvas eval rules: the banned-opening check does not strip the sale-role label (Pays:, Uses:, Approves:); the demographics pattern is case-sensitive, so a sentence starting with Women, Seniors or Aged is missed; the number check does not normalise thousands separators (1000 vs 1,000). Done when each has a labelled fixture and passes. Droppable if the real-model eval is retired.

---

## Run the P1536 Q1 real-model eval for Customer Segments once

**ID:** INBOX-260
**Date:** 2026-11-01
**Status:** proposed
**due:** week

The Q1 rule (a role plus two other dimensions) is proven only on labelled fixtures; the keyword checker has never judged real model output, and it can miss forms. Run the eval once on hosted TEST and read a sample by hand. Done when the result is recorded in the spec. Droppable if Q1 is rewritten.

---

## Remove the unreachable carry path from useStartCanvas

**ID:** INBOX-261
**Date:** 2026-11-01
**Status:** proposed
**due:** month

carryIntoThread in use-start-canvas.tsx and its toast copy have no caller that passes carry since New version became Clone. Grep the callers, then delete it. Droppable if a caller appears.

---

## Generalise the walk-before-UAT step in the /dev UAT gate

**ID:** INBOX-262
**Date:** 2026-11-01
**Status:** proposed
**due:** month

On P1536, walking the journeys in a real browser with a separate visual-QA subagent caught defects that every reviewer and unit test had missed, including a page stuck on skeletons until a reload and a regression that refused ordinary chat replies. Propose making the walk a default step for user-facing journeys, through the claude-md gate. Droppable if the founder prefers it per spec.

---

## Check get_canvas cost before P1536 reaches prod

**ID:** INBOX-263
**Date:** 2026-11-01
**Status:** proposed
**due:** week

During the final P1536 walk the page's canvas read hit database statement timeouts (57014) on hosted TEST under load, showing "Could not load this canvas" until a re-run. TEST is the smallest size and was busy, and the P1536 migration restates get_canvas, so it is unknown whether the read got slower. Compare the read's plan or timing before and after the migration on a canvas with several versions. Droppable if the plan is unchanged.

---

## Schedule the event group checks and prove the email audience script

**ID:** INBOX-264
**Date:** 2026-11-02
**Status:** proposed
**due:** month

Run scripts/events/group-check.py on the Mac (it needs local Beeper, so not GitHub Actions): recheck a few hours after each group send and preflight before a timed send, alerting only on failure. Run scripts/events/email-audience.sh live on the next hike, because its prod path is untested. Droppable if event group sends stop or a later run shows manual checks cost nothing.

---

## Reviewer lists founder asks that have no acceptance criterion

**ID:** INBOX-265
**Date:** 2026-11-02
**Status:** proposed
**due:** week

After each spec amendment, as a /finish specs step, one reviewer reads the founder's messages since the last spec commit and lists asks with no acceptance criterion. Advisory: the builder answers one line per ask (criterion added, declined, or escalated). Prove it first: the 2026-10-29 voice agreement against P1536's spec before S3c must be flagged, with a known-good control through the same probe. Awaiting the founder's yes from the 2026-11-02 KDD; droppable if declined there.

---

## Fixture standing in for a product path must show that path is unreachable

**ID:** INBOX-266
**Date:** 2026-11-02
**Status:** proposed
**due:** month

UNTESTED, one instance. A P1536 walkthrough fixture labelled a draft opener legacy and tagged points with the service role, while users could still reach that opener through the paperclip, so a real bug stayed hidden. Idea: a /finish reviewer asks that a FALLBACK or service-role note cite the grep showing the path is unreachable. Falsifier: a second fixture-masked reachable path, then promote to a rule; droppable if none appears by the next monthly.

---

## Ship gate 2.5 reads main's spec copy for a fix/pN branch

**ID:** INBOX-267
**Date:** 2026-11-02
**Status:** proposed
**due:** month

`scripts/ship-gates.sh` sets `feature_branch` from `feature/pN-*` only, while gate 3.8 and `git-ops.sh ship` also accept `fix/pN-*`. A `fix/` branch with a fully ticked spec is refused from the main checkout, yet passes when the gates run inside its worktree. P1599 got past this by renaming its branch. Fix: resolve the spec branch with the same patterns as `resolve_ship_branch`. Rare, since only 1 of 11 local spec branches was `fix/`.

---

## Renumber P1592's colliding migration and bring hosted TEST level

**ID:** INBOX-268
**Date:** 2026-11-02
**Status:** proposed
**due:** week

Main's 20261029180000_p1592_event_transcripts_round_threads.sql shares its version with p1542_quote_ok_click_order in hosted TEST's ledger, so P1592 never applied there and migrate.sh aborts for every session. P1536 needed P1592's three empty tables and _erase_lock_canvas_owners on hosted, added by hand; 20261030090000 is unapplied there. Done when the file is renumbered, hosted matches self-hosted, and migrate.sh runs clean. Droppable if hosted TEST is retired.

---

## p1434's tonight test fails two hours a day on main until P1536 ships

**ID:** INBOX-269
**Date:** 2026-11-02
**Status:** proposed
**due:** week

p1434-tonights-event-account-switch places an event two hours ahead, which crosses into tomorrow late in the event's zone, so it fails then and blocks commits. Its clock is pinned on the P1536 branch (1cc49ac30). If P1536 ships within the week this closes itself; otherwise pin it on main as well.

---

## Hosted TEST ran out of I/O under one night of walks and integration runs

**ID:** INBOX-270
**Date:** 2026-11-02
**Status:** proposed
**due:** week

On 2026-11-03 trivial cron jobs took a minute and REST returned 503 PGRST002 for hours after long parallel walks and integration suites. Decide between a larger compute and a load budget for overnight builds (one walk at a time, a pause between groups). Droppable if self-hosted becomes the only walk target.

---

## Subagents waiting on background runs stall silently

**ID:** INBOX-271
**Date:** 2026-11-02
**Status:** proposed
**due:** week

Agents that wait on run_in_background runs or a Monitor were not always woken, and a stale idle message read as progress: on P1536 the main session reported work running for an hour while nothing ran. Decide whether /dev and the shared brief should say foreground only, and whether an orchestrator checks liveness before reporting progress. Droppable if the harness starts waking them reliably.

---

## Three moved integration tests fail for reasons shared with hosted TEST

**ID:** INBOX-272
**Date:** 2026-11-03
**Status:** proposed
**due:** week

P1606 moved the raw-SQL specs onto self-hosted, which surfaced failures the skip had hidden. p506 "existing non-empty tags are not overwritten" conflicts with the hashtag trigger from 2026-03-27, which rewrites tags on insert. p1515 AC1 and AC2 expect a superseded point hidden, while P1536's deliberate rule shows a version's own points; P1536 should update them when it ships, and most of p1515 cannot run until then. p520's census is filed separately. Done when these specs pass. Droppable when each is rewritten or removed.

---

## Small leftovers from switching hosted TEST off

**ID:** INBOX-273
**Date:** 2026-11-03
**Status:** proposed
**due:** month

From P1606's reviews. test-p1584's "a run older than 3 h is unknown" also fails on main. overnight-e2e.sh labels a self-hosted fallback as the throttled hosted project and excuses failures with it. Self-hosted function deploys never stamp the manifest, so a plain check-deploy-manifest.sh compares test against stale data. agent-banner and event-banner-small refuse --env test instead of following the active server. Type generation now names prod's project. Done when each is fixed or dropped with a reason.

---

<!-- Resolved 2026-11-05: INBOX-274 "Before P1604 ships: rebuild its _mirror_limits()" closed: limits kept in 20261105100000; privacy line live on the prod bundle (P1619). Tombstoned 2026-11-12 by /day triage. -->


## Add a promote-only path to push-docs for an already-green staging branch

**ID:** INBOX-275
**Date:** 2026-11-05
**Status:** proposed
**due:** week

Plain and resume runs both delete staging and rescan, so a green result is never reused. Reuse an exact successful privacy-scan run only when it proves the same SHA, event=push, before=zeros and full-range coverage, and keep the lock, the schema checks and the compare-and-swap. Re-measure after the scanner rewrite: droppable if a full rescan is cheap enough not to matter.

---

## Stop repeating the local privacy scan on promote when CI already scanned that SHA

**ID:** INBOX-276
**Date:** 2026-11-05
**Status:** proposed
**due:** week

A big push scans four times, not three: local hook on staging, CI on staging, local hook on main, and CI again on the main push (seen 2026-11-05, privacy-scan on main in progress for the same SHA). Keep the scan before first publication to staging, since CI runs too late to prevent disclosure. Tie any skip to range, scanner and allowlist versions. Re-measure after the scanner rewrite: droppable if the repeat costs little.

---

## Warn when an unpushed stack grows too large, at authoring time

**ID:** INBOX-277
**Date:** 2026-11-05
**Status:** proposed
**due:** month

A 93-commit stack took about a day to land, and slicing failed because quality-ratchet fails on intermediate prefixes (cuts at 11, 26, 49, 66 failed; about 88 to 90 passed). Warn on patch volume and age, and run the ratchet at intended publish points rather than forcing arbitrary prefixes through it. Droppable if pushes stay cheap after the scanner rewrite and no stack passes 30 commits for a quarter.

---

## Make a push report and offer what it did not deploy (functions, secrets, flags)

**ID:** INBOX-278
**Date:** 2026-11-05
**Status:** proposed
**due:** week

A push lands the site and migrations, but prod edge functions, secrets and flags stay separate, and the push output does not list them. On 2026-11-05 the drift check showed stale prod functions while the founder's working assumption was that a push brings everything up to date. After promote, /push should run the prod drift check, deploy changed functions behind the normal key dialog, and end with one line saying what is live and what is not. Droppable if a different release flow replaces /push.

---

## Event room Back should return where you came from

**ID:** INBOX-279
**Date:** 2026-11-05
**Status:** proposed
**due:** week

From a chat, Back in the event room goes to the event, so people cannot return to the chat. Recommended: Back returns to the origin, and the event name at the top opens the event page. Founder agreed it is worth fixing.

---

## Forward of a transcript sends one line only

**ID:** INBOX-280
**Date:** 2026-11-05
**Status:** proposed
**due:** week

Forward carries one message by design; Clarify now carries the thread. Forwarding a whole transcript raises a privacy question, since speakers agreed to their chat reading it. Founder decision.

---

## Older transcripts keep a deleted person's text and name

**ID:** INBOX-281
**Date:** 2026-11-05
**Status:** proposed
**due:** week

transcribe_room_transcripts from the older per-person pass is not touched by account erasure (found in P1604). Predates P1604. Fix or retire with the older pass after the friends test.

---

## p1275 create-transcribe-room spec is stale

**ID:** INBOX-282
**Date:** 2026-11-05
**Status:** proposed
**due:** week

It calls create_transcribe_room without p_consent, so 6 tests fail. Update the spec.

---

## Clean text on TEST needs a scheduled worker sweep

**ID:** INBOX-283
**Date:** 2026-11-05
**Status:** proposed
**due:** week

Self-hosted TEST has no schedule for the clean worker and no dispatch config, so clean jobs wait unless someone runs its sweep. Founder decision on adding a job.

---

## Diagnose four script tests that fail the same way on clean main

**ID:** INBOX-284
**Date:** 2026-11-05
**Status:** proposed
**due:** week

Found during P1620, unrelated to it, not diagnosed: test-p1042-version-collision.sh (8 failures), test-p1168-noop-stamp.sh (test-env-fallback-noop-also-clean), test-p1173-manifest-stamp-concurrency.sh (primary-path-guarded), test-p1174-pending-set-integrity.sh (test-env-unaffected). A shared cause in the TEST fallback path is possible but unverified. Done when each passes or is retired; droppable if they already pass on current main.

---

## Clean job hand-off is not retried after a failure

**ID:** INBOX-285
**Date:** 2026-11-05
**Status:** proposed
**due:** week

transcribe_round_clean_tick dispatches a job once (dispatched_at IS NULL). If the hand-off fails, the job waits for the hourly sweep and the chat shows Cleaning up meanwhile. Retry after a minute or two. Found in P1604.

---

## git-ops tidy reads a maintenance-refreshed reflog time as recent branch activity

**ID:** INBOX-286
**Date:** 2026-11-05
**Status:** proposed
**due:** week

On 2026-11-05 tidy marked every slot-less branch KEEP as moved in the last 12 hours, including branches untouched for weeks. Every reflog carried the same mtime, 03:24:57. Hypothesis, unproven: git maintenance rewrites reflogs. Disproof: compare reflog mtimes after a known gc run. Fix would read the newest reflog entry's own timestamp, not the file mtime. Same concern for a worktree's logs/HEAD idle test.

---

## A hold on a closed spec outlives it and cannot be cleared once the slot lock is gone

**ID:** INBOX-287
**Date:** 2026-11-05
**Status:** proposed
**due:** week

P1608 (w4) and P1611 (w8) closed with founder holds still present, both have no .lock, and hold --clear needs the lock's nonce. Tidy will not REMOVE a held slot. Follow-up: drop the hold at close, or let tidy offer it as ASK. Once tidy can see them idle, run tidy --apply --confirm w4 --confirm w8 if they appear as ASK. The founder approved removing both on 2026-11-05. Also owed from P1608: the rule-off control was never confirmed run.

---

## supabase/.temp/cli-latest is tracked though ignored, so it keeps showing as modified

**ID:** INBOX-288
**Date:** 2026-11-05
**Status:** proposed
**due:** month

Tool stamp, tracked before the ignore rule. Untrack with git rm --cached through the locked commit path.

---

## P1630: read ten /finish runs and decide whether GLM stays

**ID:** INBOX-289
**Date:** 2026-11-05
**Status:** proposed
**due:** month

Read ten /finish runs from the 30 days after P1630 merged. If GLM produced no verified defect the other reviewers missed, fall back to Alternative B in the spec (GLM only when Codex does not run), or remove GLM if it is no better there. Done when that call is recorded.

---

## Point model-watch at OPENROUTER_MODEL so a newer GLM is noticed

**ID:** INBOX-290
**Date:** 2026-11-05
**Status:** proposed
**due:** month

model-watch reads the OpenRouter catalog, but its bump plan checks google ids and nothing points it at the OPENROUTER_MODEL key (P1630 risk, deferred). Done when a newer GLM version is surfaced, or this is dropped because GLM left /finish.

---
- 2026-11-05 due: week. Kanban shell overflows at 375px and 320px (page measures 446px wide, header select clipped), seen during P1629. Fix or file a bug.
- 2026-11-05 due: week. `tools/kanban/scripts/day-mutation-controls.sh` exits 1 on main: 3 controls drifted, 1 missed, 2 unmodified-copy reds, and the P1468 live goals test fails because `docs/goals.md` has no `**Goal:**` line under Next Steps. Repair so the gate means something again.
- 2026-11-05 due: month. Two flakes seen during P1629: `src/tests/p1607-e2e-slot-lock.test.ts` (serialized admission) and kanban `opportunities.test.ts` under a parallel run. Each passed on rerun.

## P1630: one real /finish on a throwaway change after merge

**ID:** INBOX-291
**Date:** 2026-11-05
**Status:** proposed
**due:** week

Moved out of P1630's Done-When by the founder so the spec can close at ship. After /ship p1630, run one real /finish on a throwaway change and confirm the report line, the receipt's vendors field and a refused GLM-only write. Done when that output is recorded here.

---

## P1630: confirm Codex completes on an embargoed one-file change

**ID:** INBOX-292
**Date:** 2026-11-05
**Status:** proposed
**due:** week

At ship, Codex was launched on the embargoed one-file case but hit its usage limit, so only the routing was proven. Re-run that case once with the limit reset, on throwaway code. Done when a Codex run with exit 0 is recorded here.

---

## Guard the ship canary suite against a duplicate scenario P-number

**ID:** INBOX-293
**Date:** 2026-11-05
**Status:** proposed
**due:** month

A new scenario in scripts/test-git-ops-ship.sh that reuses a P-number a later scenario owns kills the whole suite with exit 1 and no FAIL line, after the last PASS. Add a check that fails loudly on a duplicate scenario P-number or fixture branch. Seen once, in P1637 on 2026-11-05, where a new fixture collided with scenario S. Drop it if the suite is split or stops using P-number fixtures.

---

## P1634: re-run the typed-asks count after slice 3 ships

**ID:** INBOX-294
**Date:** 2026-11-05
**Status:** proposed
**due:** month

Re-run the keyword count of founder-typed review and build-roster asks for the 30 days after P1634 ships. Below 2 a day confirms it; otherwise read which asks remain and say why. Also record the result against P1505's falsifier, whose own 30-day window ends first. Done when the number and the reading are recorded here.

---

<!-- Resolved 2026-11-06: privacy scan refused branch deletes, fixed by P1641, see decisions.md 2026-11-06 -->


## Re-check TEST edge-function drift after P1529 ships

**ID:** INBOX-297
**Date:** 2026-11-05
**Status:** proposed
**due:** week

On 2026-11-05 deploy-drift.sh reported the shared TEST server differs from main for _shared, dispatch-event-emails and send-event-emails (branch-only). Likely a P1529 branch deploy from w13 (its commit 25a0864b0 adds a series block to its emails), but no content comparison was run, so this is unverified. Do not redeploy main over it while P1529 is in flight. Done when main's functions are redeployed to TEST after P1529 ships and deploy-drift.sh prints in sync. Drop if the P1529 owner says the deploy was unintended and it is already cleared.

---

## test-hook-sha-gate.sh fails 4 of 10 cases

**ID:** INBOX-298
**Date:** 2026-11-05
**Status:** proposed
**due:** week

On 2026-11-05 deploy-drift.sh reported the shared TEST server differs from main for _shared, dispatch-event-emails and send-event-emails (branch-only). Likely a P1529 branch deploy from w13 (its commit 25a0864b0 adds a series block to its emails), but no content comparison was run, so this is unverified. Do not redeploy main over it while P1529 is in flight. Done when main's functions are redeployed to TEST after P1529 ships and deploy-drift.sh prints in sync. Drop if the P1529 owner says the deploy was unintended and it is already cleared.
scripts/test-hook-sha-gate.sh reports 6 passed, 4 failed (AC2, AC5, AC6-nonwatched, AC6 stamp update: expected exit 0, got 1). The result is the same with and without P1641's hook change, so it predates it. Done when the cause is known and the suite is green or retired.

---

## Revisit a QR invite for plain /transcribe only if a real table needs it

**ID:** INBOX-300
**Date:** 2026-11-05
**Status:** proposed
**due:** month

Parked 2026-11-05, not built. A QR adds little in chats: people in a chat already have Join, a 1:1 holds two people, a group needs learning and terms, an event needs an RSVP. Its one real use is a plain /transcribe session, where a second person has no way to get the room code today. Build it if a real session has people with their own phones and no shared chat. Drop it if P1601 (one phone, several speakers) covers those sessions.

---


## p1607 slot-lock test fails under the full pre-commit suite and passes alone

**ID:** INBOX-302
**Date:** 2026-11-06
**Status:** proposed
**due:** week

On 2026-11-06 the pre-commit full suite failed src/tests/p1607-e2e-slot-lock.test.ts ("admission is serialized ... failing control", expected '' to be 'HELD') while committing unrelated P1556 work; the same file passed alone (40 of 40). It looks timing-sensitive under 3-worker load. Done when the control waits on a condition instead of a fixed time, or drop it if it does not recur in a week of commits.
## P1641 checks that need the fix live

**ID:** INBOX-299
**Date:** 2026-11-05
**Status:** proposed
**due:** week

Confirm a real /push runs staging push, promote and cleanup on the fixed hook, leaving no staging branch. Delete the leftovers on origin in one push: staging/doc-20f511708, staging/doc-4af0e39e4, staging/doc-f37654208, staging/doc-9c7514044, after re-listing them and checking their commits are on origin/main. Check --resume at its next real use, since only its delete step was tested. Done when the first two are done and --resume is confirmed or has failed visibly.

---

## Stop agent multi-step shell commands at the first failed step

**ID:** INBOX-303
**Date:** 2026-11-06
**Status:** proposed
**due:** week

In the zsh agent shell, a failed step inside a multi-line Bash call did not stop the rest: in P1641 this caused five no-op push probes (an unbraced $S:refs applied a zsh modifier), two partial commits after failed python assertions, and an inbox Next ID reset below IDs in use. The zsh modifier trap is already recorded in docs/decisions.md and still recurred, so the fix is a mechanical guard (a PreToolUse check for unbraced $var: and for multi-line blocks with no stop-on-failure, or a standard preamble), not another note. Rules and hooks need the founder's claude-md gate. Drop if two weeks of sessions show no recurrence.

---

## Decide on /cm prod-health false alarm from Google Calendar report-only CSP

**ID:** INBOX-304
**Date:** 2026-11-06
**Status:** proposed
**due:** week

prod-health-smoke on /cm intermittently fails on a console error from the embedded Google Calendar iframe: Framing calendar.google.com violates a report-only frame-ancestors 'self' directive (Google's own report-only policy, not ours). Seen during P1648 verification; the same route passed 8 of 8 earlier that day. Decide whether to add a narrow PROD_HEALTH_ALLOWLIST.consolePatterns entry (exact substring including "report-only" and calendar.google.com, reviewed per that file's rule) or leave it. Droppable if no /cm prod-health failure of this shape recurs within two weeks.

---

## Check whether Enter stops sending in the canvas thread after a hand edit

**ID:** INBOX-305
**Date:** 2026-11-06
**Status:** proposed
**due:** week

Found by the P1646 real-model e2e on TEST (2026-11-06, case 3c, run 2): on the owner's canvas draft, after editing a point with the pencil and Save, pressing Enter in the thread composer did not send the typed "A" (text stayed in the active textbox, Send enabled, no toast, no reply in 180 s). Evidence: e2e failure screenshot and error-context for case 3c in the P1646 worktree's test-results. Not reproduced by hand. Cheapest disproof: same flow, press Enter vs click Send; drop this if Enter sends.

---

## Plan how agent replies are laid out in chat (paragraphs, lists, emphasis), like Claude and ChatGPT

**ID:** INBOX-306
**Date:** 2026-11-06
**Status:** proposed
**due:** week

Founder ask (2026-11-06, P1646 test): agent replies in canvas and chat threads render as plain text, so longer answers like the P1646 choice read as one block. Decide a formatting contract for every agent reply: blank-line paragraphs, lists, bold, maybe safe markdown rendering in the thread, and motion where it helps. Start with /create-spec. Droppable if the founder decides plain text with blank lines is enough.

---

## Canvas agent: a message about a different business should offer a separate canvas, not a conflict choice

**ID:** INBOX-307
**Date:** 2026-11-06
**Status:** proposed
**due:** week

Seen in the founder's P1646 test (2026-11-06): a message describing a different offer was treated as a Customer Segments conflict, while the agent's own reason said it "belongs on a separate canvas". The engine already has other_canvases offers; the choice prompt should route a different business there instead of offering a replace. Start with /create-spec. Droppable if offers already cover it after a prompt tweak in a later spec.

---

## P1649 post-push: confirm series short links on prod

**ID:** INBOX-308
**Date:** 2026-11-06
**Status:** proposed
**due:** week

After /push applies 20261106164500_p1649_series_alias_resolution.sql to prod (it must land before the redirect deploys), curl -sI claritypledge.com/sales, /drum, /next and /hike and record which event each one 307s to. Under public-wins, /sales should reach the hidden sales mastermind test while no public session exists, and /drum the hidden 24 Nov drum circle. Also re-run scripts/function-grant-drift-check.py so resolve_series_alias no longer reads as test-only. Droppable once all four resolve as expected on prod.

---

## P1646 follow-up: a message that both contradicts a point and adds a new fact loses the new fact

**ID:** INBOX-309
**Date:** 2026-11-09
**Status:** proposed
**due:** week

The canvas agent offers the choice and writes neither, so the owner must repeat the new fact. Decide after real use: write the non-conflicting facts in the same run, or accept it. Droppable if no owner hits this within a month of P1646 reaching prod.

---

## P1646 before prod: read the log-ingestion figure and accept the Gemini spend

**ID:** INBOX-310
**Date:** 2026-11-09
**Status:** proposed
**due:** week

The P1646 Cost Budget cannot compare its log row because the registry has no log-ingestion limit; read it from the Supabase usage page and record it. Gemini is about $0.012 per offer and needs the founder's acceptance. Done when both are recorded; droppable if P1646 is reverted.

---

## P1650 follow-ups: People list ranking, blocked pairs, stale share specs

**ID:** INBOX-311
**Date:** 2026-11-09
**Status:** proposed
**due:** month

Public-letter readers rank in the on-focus Share People list and can push out real relationships; rank self-enrolled deliveries lower (older sent rows have no created_by_sender marker, so this needs a backfill decision). Blocked pairs also appear in that list. The stale p1515 Phase 4 canvas-byline e2e blocks its 320/375 panel checks, and the p1515 AC1 and p1536 A5 live failures are untraced. Droppable if members do not report the list as wrong and the specs are fixed elsewhere.

---

## Decide on chat alerts and mute for new messages

**ID:** INBOX-312
**Date:** 2026-11-09
**Status:** proposed
**due:** month

P1652 deferred new-message alerts and mute to a later founder decision. Decide whether and when to build them. Drop this if people do not miss alerts once chat has regular use.

---

## Main's send-event-emails fails its boot probe on self-hosted TEST

**ID:** INBOX-313
**Date:** 2026-11-10
**Status:** proposed
**due:** week

Deploying main's tip plus P1653 to self-hosted TEST on 2026-11-10, send-event-emails answered 500 to the OPTIONS boot probe, while the P1529 branch's version answered 200 right after. Find whether main's version or its shared imports break on self-hosted. Droppable if a later deploy of main's tip probes 200.

---

## p1607 slot-lock race test flakes under machine load

**ID:** INBOX-314
**Date:** 2026-11-10
**Status:** proposed
**due:** week

On 2026-11-10 src/tests/p1607-e2e-slot-lock.test.ts ("two racing runs never exceed the limit") failed once in a pre-commit run at load average above 10 (expected 1 to be 2), then passed 40 of 40 alone and on the next commit. Make the race test robust to slow process start, or mark the timing assumption. Droppable if it does not recur in a month of commits.

---

## Before mastermind session 1 (2026-11-16): answer "Mastermind isn't a real test" with L5

**ID:** INBOX-315
**Date:** 2026-11-10
**Status:** proposed
**due:** week

If someone says the mastermind is not a real test, it is: it has a pre-registered prediction, ledger row L5 in docs/research-programme.md (founder-confirmed 2026-10-21, before the run). Falsifier: attendees sent by someone else ask to come back at the same rate as self-motivated ones, or motivated attendees report no change in their view of the other person. Session signals are in docs/goals.md 3a (owners return to session 2 unchased, canvas changed between sessions, fewer explain-back tries in session 2). Keep it honest: session 1 tests whether the features work, not willingness to pay. Droppable once session 1 has run and L5 is read against its outcome.

---

## Canvas agent adds an unstated status word (live) to points

**ID:** INBOX-316
**Date:** 2026-11-10
**Status:** proposed
**due:** week

Seen in the P1653 replay on 2026-11-10: points such as "I sell juice to office workers; live." and a price "...; live offer." The box guide's shape line says "Status: planned / piloted / live", so the model tags a status the owner never stated. It predates P1653 (the control fixture shows it too) and breaks the rule that nothing is added that the owner did not say. Decide whether the status suffix is dropped from the guide or only written when the owner states it. Droppable if the founder decides an inferred status is acceptable.

---

## Shrink or justify the main.lock span in git-ops push-docs and ship-to-prod

**ID:** INBOX-317
**Date:** 2026-11-10
**Status:** proposed
**due:** week

Both commands hold main.lock through the staging push, the CI poll (up to 2400s), the unit-report wait and the y/N prompt, which stalled every commit-to-main on the shared checkout for 20-25 minutes twice (the p1209 incident and the 2026-11-10/11 overnight batch). The P1290 decision already calls releasing the lock across the CI poll the obvious next change, and nothing tracks it. Done when a spec either releases the lock across the poll with proof that commits made meanwhile cannot change the pinned SHA that gets promoted, or records why the hold must stay; recording phase and command in the lockfile for waiters is the small independent half. Droppable if push-docs and ship-to-prod stop being run by hand on the shared checkout.

---

## Spec: inline hashtags keep their word when the tag is stripped

**ID:** INBOX-318
**Date:** 2026-11-11
**Status:** proposed
**due:** week

Founder call 2026-11-11 (decisions.md, "Founder calls on the P1659/P1660 follow-ups"): "We need #climate action now" should display "We need climate action now"; trailing tag lists are still removed and system tags always removed. Change src/tests/stripHashtags.test.ts deliberately in the same spec. Droppable if the founder reverses the call.

---

## P1653 follow-up: readable link gets an assumption with options, plus two live checks

**ID:** INBOX-319
**Date:** 2026-11-11
**Status:** proposed
**due:** week

Moved out of P1653 by the founder on 2026-11-11 to ship the proven part. (1) F2 for a READABLE page: state an assumption sourced from the page's own words with options A (recommended), B, C before drafting from it; today a readable link is drafted from directly. The founder has seen owners paste sites that are not theirs, so this matters. (2) Retry control proven on TEST for a stubbed timeout, a refusal and the daily limit (today proven in unit tests only). (3) No-reply paths proven through the real posting path (today proven by shape tests only). Spec it with /create-spec; done when all three are proven on TEST.

---

## Stop-hook review gate misses shell-edited files

**ID:** INBOX-320
**Date:** 2026-11-11
**Status:** proposed
**due:** week

Implement the proposed 2026-11-11 [process] decision: the Stop hook also counts files whose content changed since a session-start baseline (not plain git diff, which flags co-tenant work on main). Add legitimate-flow cases to scripts/test-p1505-review-gate.sh first. Droppable if subagent shell edits stop recurring for a month.

---

## Make a production build refuse to ship a mock data service

**ID:** INBOX-321
**Date:** 2026-11-11
**Status:** proposed
**due:** month

The VITE_USE_REAL_* switches (agreements-service.ts and siblings) only log console.error when a production build would select the non-persisting mock. Consider failing the build instead, so a missing flag can never ship a mock. Deferred from P1666 review (GLM) as an app-behaviour change outside that spec. Droppable if the prod deploy path is shown to always set the flags (e.g. a deploy check already fails on a missing flag).

---

## After the P1666 push, report the CI unit-test green streak and the required-check recommendation

**ID:** INBOX-322
**Date:** 2026-11-11
**Status:** proposed
**due:** week

Once P1666 is pushed, count consecutive green unit-test runs (CI workflow, test job) on main and on the staging hop, and report them to the founder with the recommendation to make the unit-test job a required check, per the P1635 founder decision of 2026-11-05. Done when the founder has the count and has decided on the ruleset flip; droppable if the job is made required anyway.

---

<!-- cleared by /day 2026-11-24: "A public inbox entry cannot be read by the inbox tool [day:f46d7542]", check cp.weekly ran and reported ok -->

## CM Events: retry a third-party source outage later in the day instead of handing it to an agent

**ID:** INBOX-324
**Date:** 2026-11-12
**Status:** proposed
**due:** month

From /day 2026-11-12 triage. Sola returned 502 (site-wide, also off-VPN; control site 200), so the strict run wrote nothing and the Day page routed it "With the agent", where nothing could be fixed. Proposal: when the only failure is an upstream 5xx, the pipeline schedules its own retry (e.g. +3h) and the row reads Waiting, not With the agent. Done when an upstream 5xx lands in Waiting with a retry time, or dropped with a reason.

---

## Privacy policy: align erasure audit-row and consent-record wording with erase_my_account()

**ID:** INBOX-325
**Date:** 2026-11-12
**Status:** proposed
**due:** month

Policy says the erasure audit row holds only the account id; it also holds erased_at and same_name_sessions (erased_subjects). Policy also says consent records are both kept for claims and deleted with the account. Correct both sentences in src/app/content/privacy.md. Also consider whether a casual event participant meets the voice/biometric/AI wording up front before using those features (a requester cited it). Source: P1668.

---

## Fix three visual defects in the shared landing components (found by the P1667 screenshot review)

**ID:** INBOX-326
**Date:** 2026-11-12
**Status:** proposed
**due:** week

All three are in components shared by the live use-case pages, so they were out of scope for P1667. (1) PledgerAvatarStack: the overlapping avatars cut off the initials ("KT" reads as "K") at every width, on /builders and /change-managers. (2) MisunderstandingVenn on /builders: a purple dot sits on the word "understand" at desktop (purple is banned by the design system), the labels "they think it's here" and "it's actually here" are about 10px and pale, and the caption under the diagram is near-invisible in some animation states. (3) HardTruthChat on /change-managers: the contact "Marco" is drawn with the portrait used for "Maya" on /builders. Also check: the site menu carries a link with the same label as each page's call button, a second primary action on desktop. Done when (1) and (2) have a bug spec filed or are fixed; droppable if the redesign in /tree/landing-fable is adopted and replaces these sections.

---

## P1529: host 'Preview round 3 tables' sometimes does not appear

**ID:** INBOX-327
**Date:** 2026-11-12
**Status:** proposed
**due:** week

Walk e2e/p1529-mastermind.spec.ts AC6 step 9c (openHostPreview, e2e/helpers/test-event-room.ts:167): host-preview not visible after the host presses the primary for round 3. Failed 2 of 4 runs on 2026-11-12, passed on the final code. Cause unknown (timing while an owner drafts, or fixes landing mid-run). Reproduce by rerunning the walk 3x; if it recurs, capture the host screen state.

---

## P1529: one-tap publish trusts the first ready revision after a reload

**ID:** INBOX-328
**Date:** 2026-11-12
**Status:** proposed
**due:** month

Limitation recorded in the P1529 spec: the AI run's output revision is not stored server-side (canvas_draft_runs.created_revision is the revision at run START). After a full reload, a hand edit made before the room first reads the offer can be auto-published once. Fix: add canvas_draft_runs.finished_revision written where the run completes, and compare it in get_my_next_version_offer.

---

## P1529: 'nothing to add' next-version card has no transcript link

**ID:** INBOX-329
**Date:** 2026-11-12
**Status:** proposed
**due:** month

MastermindUpdateTask supports chatHref ('Open the transcript') but the offer data carries no chat link, so it never renders. Add the round's transcript/chat link to the offer.

---

## Idea: first Clarity Canvas drafted from a round transcript

**ID:** INBOX-330
**Date:** 2026-11-12
**Status:** proposed
**due:** month

An owner who arrives without a canvas gets no next version (server answers no_canvas). Idea from the 2026-11-12 UAT: let round 1's transcript create their first canvas draft. New feature, needs a spec.

---

## Idea: reading part shows one point at a time

**ID:** INBOX-331
**Date:** 2026-11-12
**Status:** proposed
**due:** month

Visual review (Codex, 2026-11-12) suggested 'Point 1 of 6' with one point at a time during the silent reading part instead of the long list. Deferred; needs founder decision.

---

## main red: p1667-landing-fable test drift fixed only on feature/p1529

**ID:** INBOX-332
**Date:** 2026-11-12
**Status:** proposed
**due:** week

src/tests/p1667-landing-fable.test.tsx fails on main (3 tests) because shared landing components changed copy (gap-exchange heading, why-nobody-verifies hierarchyTitle). Fixed on feature/p1529-sales-mastermind-room (merge commit 2bd019129). Main stays red until P1529 ships, or cherry-pick that test change to main.

---

## Dead taps on /cm and hike pages: what people expected to be tappable (P1669)

**ID:** INBOX-333
**Date:** 2026-11-12
**Status:** proposed
**due:** week

Source: P1669 replay and dead-click review, Mixpanel `$mp_dead_click`, 2026-10-14 to 2026-11-12. Counts are small; treat as directional. Replay links (they carry device ids) stay in Mixpanel, not here.

**/cm (82 dead taps, 49 people):**
1. "Subscribe to calendar" link: 47 dead taps, often repeated (3 taps in 2 minutes). The link works but gives no visible response, so people tap again. Fix idea: show a confirmation or a "Opening Google Calendar" state on tap. Confidence high.
2. Blank page and the "Loading the events calendar" overlay: 19 taps on the empty body, 9 on the overlay and spinner; one visitor tapped 17 times over 6 minutes. The calendar may be slow or stuck to load for some people. Check load time on a phone. Confidence high.
3. Header bar: 4 taps, probably wanting a menu or Back. Confidence low.

**Hike event pages (about 130 dead taps):**
4. AllTrails and Google Maps links (about 50 taps) and the WhatsApp group button on /confirm (11 taps, 12 people): links that open another app give no feedback first. Confidence medium.
5. Opened gallery photo (22 taps): people expect zoom, swipe or close on tap. Confidence medium.
6. Full-bleed video on /prepare and /meet (10 taps): people expect it to play or show controls. Confidence medium.
7. Event hero image and text blocks (about 15 taps): expected to open or expand. Confidence low.

Element text is not captured (no `$el_text` in this project), so items are identified by tag, classes and link target.

---

## deploy-functions.sh silently deploys only the LAST function name when given several

**ID:** INBOX-334
**Date:** 2026-11-13
**Status:** proposed
**due:** week

scripts/selfhosted/deploy-functions.sh takes one optional [fn]; each extra positional arg overwrites FUNCTION_NAME, so `deploy-functions.sh a b c` deploys only c (+ _shared) and prints success. Hit 2026-11-13 on P1529: TEST kept serving main's send-event-emails/canvas-draft after "redeploys", costing founder UAT time ("updating forever" again). Fix: accept several names (loop) or die on a second positional arg. Gate 7: show it failing on two names first.

---

## Full vitest run deletes test-results/ under a running Playwright walk

**ID:** INBOX-335
**Date:** 2026-11-13
**Status:** proposed
**due:** week

Twice on 2026-11-13 (P1529 worktree w13) a running `npx playwright test e2e/p1529-mastermind.spec.ts` failed with ENOENT on test-results/p1529/notes.log / results.jsonl while a full `npx vitest run` ran in the same worktree. Suspect: a vitest test (candidate src/tests/p1607-e2e-loadtest-switch.test.ts, or anything spawning playwright, which clears outputDir) wipes test-results/. Fix: tests must use a temp outputDir, never the shared test-results/; or the walk writes outside test-results. Verify by running both concurrently before and after.

---

## Audio archive bucket CORS is not in the repo and misses worktree ports 6xxx

**ID:** INBOX-336
**Date:** 2026-11-13
**Status:** proposed
**due:** week

2026-11-13 (P1529, founder approved): added http://localhost:6300 to the CORS list of the audio-archive bucket (claritypledge-ml-training) by hand, keeping all existing origins, because worktree w13 runs on hash-assigned port 6300 and every browser audio-chunk PUT from it was refused, so the clean round transcripts never reached the event chat (worker error 'incomplete_table'). That bucket's CORS is not checked in anywhere (scripts/gcs-cors.json covers the story-images bucket only). Fix: check the ml-training CORS into the repo with an apply script, and cover every port setup-worktree can assign (or derive the list from the port map), so a new worktree port never silently breaks transcripts again.

---

## Repair erase_my_account drift on self-hosted TEST, then check prod's live body

**ID:** INBOX-337
**Date:** 2026-11-13
**Status:** proposed
**due:** week

The live erase_my_account on self-hosted TEST is not the repo's newest definition (20261030090000): it has neither the p1536 nor the p1592 erasure marker and never calls _erase_lock_canvas_owners, although the ledger records that migration as applied and no unknown migration is applied (found 2026-11-13 during P1631, see the 20261113230000 header). Erasure tests on TEST therefore run an older body. Done when the drift's cause is known, TEST runs the newest body, and prod's live body is confirmed to match; droppable if prod already matches and TEST is rebuilt from the ledger.

---

## Transcription: surface failed chunk uploads, log all-empty transcriptions, check unposted channel lines

**ID:** INBOX-338
**Date:** 2026-11-13
**Status:** proposed
**due:** week

From the P1529 test on 2026-11-13 (event sales-mastermind-test-1113-1828, TEST): (1) a member's first audio chunks (000-006) were numbered but never uploaded, with nothing shown to the person; surface a failed upload in the recording bar. (2) the round worker marked the job 'partial_table' with 0 texts when transcription of present audio came back empty (quiet audio); log/mark "transcribed N chunks, all empty" distinctly. (3) 8 outside-round live lines (dest_kind channel) stayed unposted (posted_at null) with channel posting enabled; find out why. Diagnosis notes were in the session; re-derive from transcribe_round_clean_jobs and the worker log.

---

## GLM reviewer returns nothing on large review prompts (reasoning cap)

**ID:** INBOX-339
**Date:** 2026-11-13
**Status:** proposed
**due:** week

In the P1674 session, ask-model openrouter (GLM) failed 5 of 5 review runs with verified=failed exit=5 and reasoning_tokens at the 16000 cap, empty output, on prompts from 20 KB to 260 KB (spec review round 2, code review, /finish). Gemini and Codex succeeded on the same prompts, so every review ran one lens short. Next step: read ask-model's openrouter path and model-defaults.env OPENROUTER_MODEL settings (reasoning budget / max tokens), reproduce with one 20 KB prompt, and either raise the output budget or lower the reasoning effort so GLM returns a review. Done when one /finish run shows GLM ok.

---

## Change the Contested rule on points: smaller side at least a quarter

**ID:** INBOX-340
**Date:** 2026-11-16
**Status:** proposed
**due:** week

Founder approved on 2026-11-16 (P1683 exploration session): a point is Contested only when at least two people are on each side AND the smaller side is at least a quarter of those who took a side. Measured on production the same day: the current rule (two on each side) marks 17 of 38 current points, and 15 of the 23 points with ten or more people, including one at 26 agree and 2 disagree; the new rule leaves 9 of 38. Touches isContested in src/lib/position-spread.ts, the spread's info text ("at least two people on each side") and the P1508 tests; whether the feed's ordering score changes too is undecided. This is a change to a shipped design: file it with /change-request against P1508. Droppable if the founder decides to remove the Contested label instead.

---

## Worktree slot w20 gets test port 7000, which macOS AirPlay holds

**ID:** INBOX-341
**Date:** 2026-11-16
**Status:** proposed
**due:** week

The port scheme in scripts/lib/worktree-port.mjs gives slot w20 port 7000 (5000 + N*100), and macOS AirPlay Receiver holds 7000 as well as 5000. In w20 the standard Playwright config cannot reach its own dev server and the dev launcher refuses to start because something already answers on 7000. Found on P1688, worked around with a short-lived config on port 7100. Do: shift 7000 the way 6000 is already shifted, and add a test that no slot resolves to a port AirPlay holds. Droppable if worktree slots are capped below w20.

---

## Position buttons overflow a point card inside the 400 px thread panel (window 1024–1279 px)

**ID:** INBOX-342
**Date:** 2026-11-15
**Status:** proposed
**due:** week

Found in the P1631 live re-test: in a group thread opened as the 400 px side panel at a 1100 px window, a point card's position row overflows its card (the last segment ends about 14 px past the card edge). Cause: `position-buttons.tsx` gives each segment `sm:min-w-[90px]`, a breakpoint that follows the window, not the panel, so 3 × 90 px is forced into a 240 px row. Pre-existing on main (P1445), not caused by P1631; P1631 makes it more visible because points now publish into threads. Fix shape: size the segments by container (container query or a prop from narrow hosts) instead of the window breakpoint.

---

## A ?m= link to an older card scrolls to its placeholder and then off screen

**ID:** INBOX-343
**Date:** 2026-11-15
**Status:** proposed
**due:** week

Found in the P1631 live re-test: opening a chat with `?m=<id>` for an older point card scrolls to the card while it is still a small loading placeholder; the cards above it then load, grow, and push it off screen (the jump-down button shows). The jump code (`ensureLoaded` / `jumpTo`) is unchanged from main; publishing's own jump was fixed separately in P1631. Fix shape: re-anchor the jump target after the rows above it finish measuring (the list already observes sizes), or reserve card height before load.

---

<!-- Resolved 2026-11-17: fixed in P1685 (afterEach act flush in p1539-loading.test.tsx); 3 of 3 runs on main clean -->

## Reconcile the Verification Threshold definition with the exactly-10 rule

**ID:** INBOX-345
**Date:** 2026-11-16
**Status:** proposed
**due:** week

The definitions page (section Verification Threshold) says 8 or more out of 10 counts as verified understanding, but the stored rule since P272 is exactly 10, and the founder restated on 2026-11-16 (P1683 exploration, decisions.md 2026-11-16 [product]) that verified means the author rated the explain-back exactly 10. Reconcile it through the strategy-docs update skill, which is the gated path for that page; check first whether the 8-or-more wording describes a different thing (the two-party live threshold) before changing it. Found while recording the P1683 rulings. Droppable if the founder confirms the two numbers are meant for two different things and the page already says so clearly.

---

## Deploy wrapper ignores unknown flags and treats any non-prod --env value as TEST

**ID:** INBOX-346
**Date:** 2026-11-17
**Status:** proposed
**due:** week

scripts/deploy-functions.sh drops flags it does not know (so --help deploys every function to the active TEST server), and any --env value other than prod, for example a typo like prdo, silently deploys to TEST. Found in P1690 (a Non-Goal there). Do: refuse unknown flags and refuse an --env value outside an explicit list, with canary cases in scripts/test-p1690-deploy-args.sh. Droppable if the wrapper is replaced by a caller-checked entry point.

---

## deploy-functions.sh --check-secrets exits 1 when nothing is missing

**ID:** INBOX-347
**Date:** 2026-11-17
**Status:** proposed
**due:** week

The missing-secrets list is built with printf, sort and tr, which turns an empty list into one space, so the emptiness test fails: the command exits 1 and prints a blank instead of none. Reproduced in isolation during P1690; test-p1602 prints the exit code but does not assert it. Do: trim the list before the test and assert exit 0 on a complete set. Done when a run with every secret present exits 0.

---

## Wire the P1690 deploy canary and the ship-embargo canary into pre-commit

**ID:** INBOX-348
**Date:** 2026-11-17
**Status:** proposed
**due:** week

scripts/test-p1690-deploy-args.sh and scripts/test-p1464-ship-embargo.sh run only by hand, so a change to the deploy wrapper or to the ship tool can break them unnoticed. Do: add each to pre-commit-checks.sh, triggered only when its target script is staged (the way test-p890 runs when deploy-functions.sh is staged), and prove the wiring fires by staging a deliberately broken copy. The embargo suite took 78 seconds before P1689; measure it again first. Droppable if CI runs both on every push.

---


## test-p924-sigterm-orphan-reap.sh skips and exits 0

**ID:** INBOX-350
**Date:** 2026-11-17
**Status:** proposed
**due:** week

The canary prints SKIP when the ship finishes before the first landed sha is seen, then exits 0, so a fast machine reports it green without exercising the orphan path. Do: slow the ship deterministically (SHIP_DEBUG_SLEEP_SECS already exists) so the path is always reached, and make a skip exit non-zero. Done when three runs in a row exercise the path.

---

## Supply-chain audit workflow cannot find its own open issue

**ID:** INBOX-351
**Date:** 2026-11-17
**Status:** proposed
**due:** week

.github/workflows/supply-chain-audit.yml looks its issue up with gh issue list --author app/github-actions, which does not match how the issue's author comes back, so every failing run opens or misses instead of updating issue 30. Its canary test-p1567-supply-chain-alert.sh stubs gh with the same string, and test-producer-author-bind.sh leaves this workflow off its hand-kept list. Do: use the --json author plus jq lookup the other alert workflows use, make the canary check the real output shape, add the workflow to the list. Takes effect after a push.

---

## Close about 27 inbox entries and specs P1044, P742, P612, P1654 that look already resolved

**ID:** INBOX-352
**Date:** 2026-11-17
**Status:** proposed
**due:** week

The 2026-11-16 improvement run checked these against code and found them done. Public entries: INBOX-178, 269, 205, 219, 175 item 1, 66, 261, 259, 136, 332, 236, 185, 323, 131, 216, 69, 55 (re-run half), 247 (half). Specs: P1044 fixed by 9c0f900e9, P742 documented in docs/technical/authentication.md, P612 superseded by P818, P1654 fixed in 24835cffa with one box left to tick. Private entries are listed in the run's inbox report in the private audits folder. Do: close each with a decisions.md graduation line, spot-checking the evidence first. Droppable entry by entry if a check shows it still open.

---

## Correct the Subagent I/O rule: a background subagent was blocked from writing its report file

**ID:** INBOX-353
**Date:** 2026-11-17
**Status:** proposed
**due:** week

.claude/rules/skills.md (Subagent I/O) says to have each background subagent write its deliverable to a file. On 2026-11-17 the harness blocked the P1694 adversary from writing its report to the scratchpad, and the report came back only as messages, the first truncated. See decisions.md 2026-11-17 on waiting for subagents. Do: run the claude-md gate, then reword the rule to read both the file and the agent's messages and to ask for the rest when a message ends mid-finding. Droppable if the next three spawns that ask for a report file all write it.

---

## Spec the Stop hook change: completion words from the final message only

**ID:** INBOX-354
**Date:** 2026-11-17
**Status:** proposed
**due:** week

decisions.md 2026-11-17 (Status: proposed): the Stop hook gate 3 matches completion words anywhere in the turn, so long orchestration turns are blocked on progress notes while subagent edits lack receipts. Do: file a spec with create-spec (reading only the final assistant message; whether a held package's subagent edits should block), with cases in scripts/test-p1505-review-gate.sh for the legitimate flows; hooks are a gate, so the Opus adversary applies. Droppable if the next long orchestration session stops without a spurious block.

---

## P1694 low findings set aside at landing

**ID:** INBOX-355
**Date:** 2026-11-17
**Status:** proposed
**due:** month

Set aside at the P1694 landing (all LOW, none changes what lands): the test file's AF header lists AF-a to AF-n but not AF-o to AF-s; the HEAD read before each pick in the ship loop has no failure message (a failure exits non-zero with nothing recorded); af_check_stopped does not assert the pick is still paused, so scenarios repeat it inline; the AF-h and AF-l stand-in gits match their trigger by argument position; the resume check runs one git status per 200 paths. Do them together in one small pass on scripts/test-git-ops-ship.sh and scripts/git-ops.sh. Droppable item by item.

---

## P1608 transcription harness: owed Codex review found 8 HIGH defects; do not rerun the live harness until fixed

**ID:** INBOX-356
**Date:** 2026-11-17
**Status:** proposed
**due:** week

The owed after-the-fact Codex review of the P1608 live-transcription e2e harness (already on main) returned FAIL with 8 HIGH and 1 MEDIUM findings, each with file, line and smallest fix: UI or watch mode bypasses the paid-run guard; the standalone rule-off control accepts any target and job; concurrent runs share one recovery journal; failed cleanup can delete its own recovery record; the matcher can print PASS over a qualifying stray (reproduced on a real corpus phrase); the rule-off result does not prove duplication; direct-dispatch retries have no backoff or cap; cleanup deletes users one at a time; the traffic budget undercounts users and requests. Full text in the private improvement-run audit folder (review/p1608). Do: file a bug spec with create-bug and fix them before the next live run. Droppable only if the harness is retired.

---

## tidy ASK delete has no agent path after the founder says yes

**ID:** INBOX-357
**Date:** 2026-11-17
**Status:** proposed
**due:** month

2026-11-17: tidy's ASK verdict for a shipped branch's worktree holding stale staged edits asks 'Delete them anyway?'. After a yes, the git-work-loss hook blocks worktree remove --force, --no-verify is banned, and a wip commit fails the pre-commit build on stale code, so only the founder running it with ! works. Proposed: git-ops.sh tidy --apply accepts a founder-confirmed ASK id, saves a patch to .private/patches, then removes. Also: check-deploy-drift.yml still closes only the first matching issue with --limit 100 across authors (P1697 fixed the smoke gates only).

---

## Embed the Listening Game and the Demo 3 video where they answer the visitor's question

**ID:** INBOX-358
**Date:** 2026-11-17
**Status:** proposed
**due:** week

Founder asked (2026-11-17) where to embed the new videos. Recommendation given: Listening Game video on the Clarity Practice Community About section; the Demo 3 product video on the use-case landing pages once it is finished; on /manifesto only a "See it in practice" link to /game, not a second embed; no home or landing embeds until manifesto_film_play and /game views show people play them (decisions.md P1682 and P1696 entries). File one spec when Demo 3 is ready. Droppable if the founder decides against embeds.

---

## Decide whether the own-spend check should fire on a vendor's quoted sentence in the metered-services registry

**ID:** INBOX-359
**Date:** 2026-11-17
**Status:** proposed
**due:** month

The pre-commit own-spend check (privacy_spend_scan in scripts/lib/privacy-figure-scan.sh) blocked a commit on a registry row in docs/technical/metered-services.md that quoted a vendor sentence containing the word billed within 80 characters of a list price: a public price, not our spend. It was worked around by rewording the row without the quote (P1688). Decide whether the scan should skip own-account words inside a quoted vendor sentence in that table, or whether rewording is the accepted cost. Drop this if it does not happen a second time.

---

## Privacy page: name Clarity Hikes and the new hike registration answers

**ID:** INBOX-360
**Date:** 2026-11-17
**Status:** proposed
**due:** week

P1675 renamed hikes to Clarity Hike and collects how people travel, free seats, a help role and an Other text. The privacy page still says "Social Hikes" and lists none of these. Update with the next policy version; droppable if the hike questions are removed.

---

## Spec members-only events: visible to all, only members can register

**ID:** INBOX-361
**Date:** 2026-11-17
**Status:** proposed
**due:** week

Founder direction 2026-11-17 (P1675 conversation): a members-only event is visible to everyone, only members can register, and a non-member tapping Reserve is invited to become a member. Nothing exists today beyond hidden link-only events. Done when a spec is filed; droppable if the founder drops members-only events.

---

## Extract one ChoiceRow and question shell for both registration forms

**ID:** INBOX-362
**Date:** 2026-11-17
**Status:** proposed
**due:** month

ChoiceRow and the missing-answer ring and focus logic are duplicated between RegistrationQuestions.tsx (mastermind) and HikeRegistrationQuestions.tsx (P1675). Extract one shared primitive. Droppable if either form is retired.

---

## Move useHostOptIns to startVisiblePoll (hidden tab makes no request)

**ID:** INBOX-363
**Date:** 2026-11-17
**Status:** proposed
**due:** week

The host's opt-in groups poll every 30 s with setInterval even in a hidden tab, against metered-services rule 3. P1675 now also enables them on hike host pages. Move it to startVisiblePoll like useEventRoomCounts. Done when a hidden-tab test passes.

---

## Decide whether hikes get the starting-soon email

**ID:** INBOX-364
**Date:** 2026-11-17
**Status:** proposed
**due:** month

starting-soon.ts keys on events.preparation_enabled, which is false on every hike, so hikes get no starting-soon email while P1675 now gives them the introduction link in confirmation and reminder. Ask the founder; droppable if he says no.

---

## re-create-event: add a same-date duplicate check

**ID:** INBOX-365
**Date:** 2026-11-17
**Status:** proposed
**due:** month

re-create-event has no check that an event for the target date already exists, under any title prefix (the hike series now has two, Social Hike and Clarity Hike). Add one before creating. Droppable if re-create-event is retired.

---

## Check whether an e2e-only change should send pre-commit to the full unit suite

**ID:** INBOX-366
**Date:** 2026-11-17
**Status:** proposed
**due:** month

In P1698 (2026-11-17), adding a new e2e spec made pre-commit run the FULL unit suite ("build-affecting file with no import edge to a unit test"), capped at 1 worker with 5 other runs live, about 10 minutes per commit across 5 commits. UNTESTED whether an e2e-only change should count as build-affecting at all. Falsifier: commit a change touching only one e2e spec and read the "Tests plan" line; if it says FULL suite, decide whether e2e/ should be excluded from the unit-test plan. Droppable if the plan already exempts e2e-only changes or the full run is under 2 minutes.

---

## Home page next-events rail never shows You're Going to a registered guest

**ID:** INBOX-367
**Date:** 2026-11-17
**Status:** proposed
**due:** month

Found in P1698 review round 4 (2026-11-17): the home page's next-events rail renders the event card without the viewer's RSVP, so a registered guest never sees "You're Going" there (the Events page does show it). Present on main before P1698. Fixing it needs the viewer's RSVPs for the rail's few events, one batched read like the Events page's marks read. Droppable if the founder decides the rail should stay badge-free.

---

## Review event publishing skills after the Sales Mastermind promo

**ID:** INBOX-368
**Date:** 2026-11-17
**Status:** proposed
**due:** week

From the 2026-11-17 Sales Mastermind promotion: (1) promote-all skips Social Layer when the event has no series doc with sola_group, though the founder calls Sola very important; default to the 4seas group for Chiang Mai events. (2) Promotion started without confirming the prod event date against the founder's intended date; prod said 19 Nov instead of 26 Nov and a Facebook event went live with the wrong date, so add a date-confirm gate before filling any platform. (3) No Facebook group fits one-off event types like sales-mastermind. (4) The Sola cover did not auto-unfurl from the /sales short link. (5) The Sola venue picker books a 4Seas room, so the skill should ask which room. Done when promote-all and promote-sola carry these fixes; droppable if the event pipeline is replaced.

---

## Sola venue default for Clarity events: Zuzalu Library Event Space, 1st Floor, Building F

**ID:** INBOX-369
**Date:** 2026-11-17
**Status:** proposed
**due:** week

Founder 2026-11-17: our 4Seas events always run in the Zuzalu Library Event Space on the 1st floor of Building F, so promote-sola should select that venue without asking. Adds to INBOX-368 point 5. Done when promote-sola selects it by default; droppable if the events move venue.

---

## publish-run takes the two per-event hike question settings

**ID:** INBOX-370
**Date:** 2026-11-17
**Status:** proposed
**due:** month

P1675 added per-event settings for whether a hike asks how people are coming and whether they would like to help; today a host can change them only on Edit event after publishing. Let the publish-run skill accept both on insert (skill edit lands on main), so an in-city event can be published with the questions already off. Droppable if the founder keeps unticking on Edit without friction.

---

<!-- Resolved 2026-12-03: "Founder decision: drop the after-event feedback email for every event" — see decisions.md 2026-12-03 [product] -->

## Replace the preparation-time correction factor with measured times

**ID:** INBOX-372
**Date:** 2026-11-17
**Status:** proposed
**due:** month

P1675 multiplies every computed preparation estimate by one observed ratio (the founder timed the hike introduction at about 15 minutes against a computed 8), so Clarity Night and the join page estimates rose too. Once enough real preparations have a start and finish time, set the allowances from the measured middle time and remove the factor. Droppable if founders and attendees report the numbers feel right.

---

## Cancel a person's queued reminder when they unregister or are removed

**ID:** INBOX-373
**Date:** 2026-11-17
**Status:** proposed
**due:** week

Unregistering or being removed by the host deletes the registration but never cancels that person's reminder already handed to the mail service (it is queued up to 72 hours ahead), so they still get it. Since P1675 a hike reminder also carries the event's group chat link, so a removed person can receive it. Fix: on registration delete, cancel that row's queued reminder and starting-soon ids, as the event-cancel path already does. Done when a removed attendee receives no reminder.

---

## Fix the flaky cancel-participants test that intermittently blocks /ship picks

**ID:** INBOX-374
**Date:** 2026-11-17
**Status:** proposed
**due:** week

src/tests/p1441-cancel-participants.test.tsx line 160 (waitFor on mockCancelRsvp) timed out once in the full pre-commit suite during a /ship cherry-pick (1 of 15,803 tests) and 1 of 3 runs in isolation on main; the pick touched no event files. Recent commits on that surface are the P1700 removal notice. Done when the test passes 20 isolated runs and a full-suite run; droppable if it has not failed again by the next /weekly.

---

## P1687 explorable: its mistake model lets a Taker share by accident

**ID:** INBOX-375
**Date:** 2026-11-17
**Status:** proposed
**due:** week

The engine of the unshipped explorable page (branch feature/p1687-third-condition-explorable) flips ANY move on a mistake, so a Taker shares by accident one move in four and Matchers reward it; that accident, not misunderstanding, is what makes the Takers win the mistake rooms. The published Third Condition film had the same flaw: a viewer found it, and a control confirmed it on 2026-11-17 (with one-sided mistakes the Takers lead 1 room of 30 at one mistake in four, not 29). Before P1687 ships: pick the mistake model the page's story tells (the film's draft 6 uses "a share is made, paid for, and never arrives") and add a check that a Taker never earns from its own move. Droppable if P1687 is abandoned or its page drops the mistake rooms.

---

## Decide whether the event room join should refuse a person the host removed

**ID:** INBOX-376
**Date:** 2026-11-17
**Status:** proposed
**due:** week

join_event_room never reads event_removals, so a person removed before entering the room (or whose join commits while the removal runs) can still enter it and shows as here, seatable (P1703 DEFER row; reviewers on P1703 also noted the join race). Decide refuse-at-join (and what the removed person then sees) or accept it: for a public event any signed-in person can already join the room. Done when that decision is recorded and, if refuse, specced; droppable if hosts never meet it.

---

## Check whether p1441-cancel-participants flakes under full-suite load

**ID:** INBOX-377
**Date:** 2026-11-18
**Status:** proposed
**due:** week

src/tests/p1441-cancel-participants.test.tsx failed once inside the full pre-commit suite on 2026-11-18 (a waitFor timeout, on the P1688 branch, which never touches it); it passed alone (2 of 2) and in the next two full-suite runs. Check whether its waitFor timeout is too tight under load. Droppable if it has not failed again in any pre-commit run by the next weekly.

---

## Silence the teardown-time console.log in p1272-reproduce that fails full pre-commit runs

**ID:** INBOX-378
**Date:** 2026-11-18
**Status:** proposed
**due:** week

A full pre-commit vitest run on 2026-11-18 had 15792 tests pass and still blocked on one unhandled EnvironmentTeardownError ("Closing rpc while onUserConsoleLog was pending"), attributed to src/tests/p1272-reproduce.test.tsx. The file passes alone and the retried commit passed, so a console.log is likely still in flight when the worker closes. Done when that test awaits or silences the log; droppable if no full run hits it again within a month.

---

## Confirm button on event prepare shows nothing while the rating saves

**ID:** INBOX-379
**Date:** 2026-11-19
**Status:** proposed
**due:** week

confirmRating in src/app/prototypes/events/prep/EventPrepPage.tsx waits for a queued save with no pending state, so a slow network reads as a dead tap (3 dead clicks by 2 visitors, 11-05..11-07, no replay). Done when the button shows a pending state during save(); drop if the prepare flow is replaced.

---

## Check the Google Calendar subscribe link on /cm completes on a phone

**ID:** INBOX-380
**Date:** 2026-11-19
**Status:** proposed
**due:** week

14 of 15 taps on the /cm calendar subscribe link were dead clicks; most is new-tab noise, but two visitors tapped it 4 and 2 times across days, which suggests the add-calendar flow may not finish on mobile browsers (unverified). Done when one Android and one iPhone subscribe successfully, or the link is changed; drop if nobody repeats taps for a month.

---

## Find out why visitors saw the Refresh Page error screen and a 404 on /prepare

**ID:** INBOX-381
**Date:** 2026-11-19
**Status:** proposed
**due:** week

Two visitors tapped "Refresh Page" (App.tsx ~275 new version, or ~314 something went wrong; which one is unknown) on /cm and /signup, 11-05..11-14. One device on 11-18 got a 404 on /prepare with console "AuthApiError: Legacy API keys are disabled", suggesting a months-old cached app copy (PWA) that never updated (unverified). Done when the screen is identified and stale clients are known to refresh; drop if Sentry and Mixpanel show neither again by month end.

---

## Two P1707 day-page e2e tests fail on main: note wrapping at 320px

**ID:** INBOX-382
**Date:** 2026-11-19
**Status:** proposed
**due:** week

tools/kanban/e2e-day/day-analytics.spec.ts "a long unbroken carried note wraps at 320px" and "a folded note with a long URL wraps at 320px" both fail on clean main (ffb952906, run 2026-11-19 with DAY_E2E_PORT_BASE=9170): the first finds the "Your note:" label added in cb1f714f7, the second measures a 326px card against a 321px limit. Done when both pass or the assertion is corrected with a reason; drop if the note layout is replaced.

---

## Confirm P1712's monthly/weekly Due Board behaviour on the next /day run

**ID:** INBOX-383
**Date:** 2026-11-19
**Status:** proposed
**due:** week

On the next /day with the monthly review overdue and chosen: the dispatcher asks one yes/no before the cp sub-day; on no, or with nobody at the keyboard, the weekly review runs and writes a new analytics read (~/.claude-analytics/reads). These two checks were moved out of P1712's Acceptance Criteria at ship time by founder decision. Done when one run shows both; reopen P1712 if weekly does not run.

---

## Drop the cached test session after p1508's sign-out case

**ID:** INBOX-384
**Date:** 2026-11-20
**Status:** proposed
**due:** week

e2e/p1508-clarity-canvas.spec.ts (around line 740) signs a page out through the app's supabase client. supabase-js signOut, even with scope local, posts /logout and ends that session on the server, while e2e/helpers/test-user.ts keeps reusing the cached tokens for that email in the same worker, so a later case for the same user gets 401s. P1688 hit exactly this (case 15 after case 14, 2026-11-20) and fixed it with forgetTestSession(email) from test-user.ts, once that lands on main. Done when p1508 calls forgetTestSession after its sign-out; droppable if that user is never reused after the sign-out in the same worker.

---

## Add jitter to the shared e2e sign-in retry ladders (metered rule 4)

**ID:** INBOX-385
**Date:** 2026-11-23
**Status:** proposed
**due:** week

The e2e sign-in helper (signIn in e2e/helpers/test-chat.ts, fixed delays 3, 8, 20, 45 s) and the profile check in setTestSession (e2e/helpers/test-user.ts, 500 ms x attempt) retry with fixed delays and no jitter, which docs/technical/metered-services.md rule 4 grades HIGH. Codex raised it three times in the P1688 two-network review as inherited by the new lane; it predates P1688 and affects every e2e file that signs in. Done when both ladders multiply each delay by a random factor (for example 0.75 to 1.25) with the attempt count unchanged. Drop if the founder rules rule 4 out of scope for test helpers.

---

## Lone .mjs/.sql/.json/.sh commits skip the pre-commit Tests step

**ID:** INBOX-386
**Date:** 2026-11-23
**Status:** proposed
**due:** week

BUILD_AFFECTING_RE matches only ts/tsx/js/jsx (plus config and lock shapes), so a commit staging only scripts/lib/*.mjs, a migration, a JSON file or a shell script never reaches the Tests step, including a lone edit to a module the vitest config loads (P1719 measured one such commit). Decide whether those extensions should open the Tests step without also starting typecheck and build. Droppable if the staging-hop full suite is judged enough for these.

---

## A unit test spawns npx tsx scripts/p1536-real-model-eval.ts

**ID:** INBOX-387
**Date:** 2026-11-23
**Status:** proposed
**due:** week

During the P1719 end-to-end run a PATH shim recorded a unit test spawning npx tsx scripts/p1536-real-model-eval.ts --packs cafe. Find the test and confirm it cannot reach a real model or spend money when it runs in the pre-commit suite. Droppable once the test is shown to stub the call.

---

## Four UI test files time out under heavy load

**ID:** INBOX-388
**Date:** 2026-11-23
**Status:** proposed
**due:** week

p1512-chat-ui, p1512-shell, p1536-canvas-workspace and p1586-loading-states-guard failed 21 tests (waitFor misses, one 60 s timeout) in a single-worker run at load about 150, and passed 403 of 403 when re-run at load about 10 (P1719, 2026-11-23). Raise their timeouts or make the waits load-independent if a hook fails on them again. Droppable if no hook run fails on them within a month.

---

## Other name-only readers in pre-commit-checks.sh C-quote non-ASCII paths

**ID:** INBOX-389
**Date:** 2026-11-23
**Status:** proposed
**due:** month

P1719 made the BUILD_AFFECTING gate read NUL-separated names. Other readers in the same hook (the index guard, PCT_RAW, the kanban and browser-evidence lists) still use git diff --cached --name-only, which C-quotes a non-ASCII or newline path. Check whether any of them can skip a check that way. Droppable if each one only adds work for a quoted name.

---

## A deploy from main removes a branch's own functions from the test server

**ID:** INBOX-390
**Date:** 2026-11-23
**Status:** proposed
**due:** week

During the P1688 two-network check (2026-11-23), a functions deploy from main replaced the test server's edge functions with main's, which removed the call functions that exist only on the P1688 branch; phone runs then failed until the branch's functions were redeployed by hand. The P1312 run-start check reports the mismatch but cannot stop another session's deploy. Propose a lane: either a deploy from main refuses (or warns) while a live e2e run holds the slot lock with branch functions, or branch-only functions are named so main's deploy leaves them in place. Droppable once P1688's call functions are on main, since then no branch-only function remains.

---

## P1711: TEST server lost the calls build (call-pass pruned) on 2026-11-24; redeploy from w11 before testing

**ID:** INBOX-391
**Date:** 2026-11-24
**Status:** proposed
**due:** week

On 2026-11-24 a /day fix session ran scripts/deploy-functions.sh --help, which has no help flag and deployed main to the self-hosted TEST server. That replaced the P1711 branch build (deployed from w11 at 05:46Z, uncommitted) and pruned call-pass, so calls fail on TEST. Founder decision: leave it; the P1711 session redeploys its own work from w11 when it resumes. Also: deploy-functions.sh should print usage for --help/-h instead of deploying. Done when P1711 is redeployed to TEST and the script refuses unknown flags.

---

## P1529 mastermind e2e WALK2 fails on main (seating fixture owner undefined)

**ID:** INBOX-392
**Date:** 2026-11-24
**Status:** proposed
**due:** week

e2e/p1529-mastermind.spec.ts, run on main 2026-11-24 during P1718: WALK2 fails with "TypeError: Cannot read properties of undefined (reading 'owner')" where the walk reads ownerA/ownerB/ownerC, and the 7 serial tests after it are skipped. Reproduces on main, so it is not P1718's. Likely stale against P1685's seating change. Fix the fixture or the walk; until then P1529's mastermind walk proves nothing past round 1.

---

## p1114-event-room e2e: 4 failures reproduce on main

**ID:** INBOX-393
**Date:** 2026-11-24
**Status:** proposed
**due:** week

e2e/p1114-event-room.spec.ts on main (control run 2026-11-24, P1718): (1) "Details" static label not found; (2) a returning attendee's "Join now" lands on /meet, not /ready; (3) a signed-out "Join now" times out at 30s; (4) back navigation /meet -> /ready lands on the event page. Same four on the P1718 branch. Probably the spec has drifted from shipped room changes; decide per test whether the code or the expectation is current.

---

## P1631 UAT test flaked once under full-suite load

**ID:** INBOX-394
**Date:** 2026-11-24
**Status:** proposed
**due:** month

src/tests/p1631-uat-publish-reveal.test.tsx > "CONTROL: a search jump to an older message still pages back and lands on it" failed once in a full vitest run (1 of 15963) on 2026-11-23 and passed alone. Check for a timing-dependent wait before it masks a real failure.

---

## Clarity Night /meet showed 'Something went wrong' on main's dev server

**ID:** INBOX-395
**Date:** 2026-11-24
**Status:** proposed
**due:** week

During P1718 visual probing (2026-11-23/24), main's dev server (port 5001) rendered the error boundary on a Clarity Night /meet and the room-meet locator timed out. Not investigated (unrelated to P1718, whose e2e Clarity Night /meet passes on its own server). Reproduce on main and read the console error.

---

## Ready slider end labels collide at 320px

**ID:** INBOX-396
**Date:** 2026-11-24
**Status:** proposed
**due:** month

On the room's Ready screen at 320px, "Stay on the surface" and "Neutral" sit about 5-7px apart and read as one phrase (mastermind and Clarity Night alike; pre-existing, seen in P1718 visual QA). A layout fix (stack or shrink the end labels below 375px) or shorter copy; copy is a founder decision.

---

## Chat transcribing line: first read runs even when the tab is hidden

**ID:** INBOX-397
**Date:** 2026-11-24
**Status:** proposed
**due:** week

src/app/pages/chat/ChatTranscribe.tsx reads the live-transcription row once on mount without checking tab visibility, so a chat opened in a background tab makes one database request (metered-services rule 3: a hidden tab makes no requests). Its poll already waits for visibility. Fix: wrap the mount read in whenVisible from src/lib/visible-poll.ts, with a test. Found in P1711 review round 11 (Codex 4); pre-existing, not P1711 code. Droppable if the chat page stops reading that row on mount.

---

## Recorder: two pre-existing start races found in P1711 review round 12

**ID:** INBOX-398
**Date:** 2026-11-24
**Status:** proposed
**due:** week

Gemini (P1711 review round 12, findings 2 and 6) flagged two issues that P1711 did not introduce. First, explain-back: switching to text while the browser's microphone prompt is open can leave the recording start running after the switch. Second, use-audio-recorder: two startRecording calls that overlap can each open a microphone stream and one is never released. Reproduce each with a unit test before fixing. Drop if a reproduction shows the current guards already prevent both.

---

## Event create/edit forms store the time in the browser's timezone, not the event's

**ID:** INBOX-399
**Date:** 2026-11-24
**Status:** proposed
**due:** week

CreateEvent.tsx and EditEvent.tsx build `datetime` as `new Date(`${date}T${time}:00`).toISOString()`, which reads date+time in the BROWSER's timezone and ignores the Timezone select. Repro 2026-11-24 on localhost (TEST), browser in Asia/Bangkok: create an event at 15:00 with timezone Europe/Paris; the event page shows 9:00 AM - 10:30 AM (UTC+1 Paris). The edit form then shows 15:00 again (same browser-local conversion), so the error round-trips invisibly. Any host creating an event for another timezone than their own gets it shifted by the offset difference. Workaround used: entered 21:00 so it stored 15:00 Paris. Fix: interpret date+time in the selected timezone on create and edit (and display it in that timezone in the edit form); file via /create-bug. Done when an event created at 15:00 Europe/Paris from a Bangkok browser shows 3:00 PM Paris on its page and 15:00 in its edit form.

---

## Ship refuses a stacked branch while its base feature is still in progress

**ID:** INBOX-400
**Date:** 2026-11-24
**Status:** proposed
**due:** week

The commit check now lets a branch stacked on another in-progress feature update that feature's tests (decisions.md 2026-11-25, P1711), and its safety rests on the base shipping first. git-ops.sh ship does not check that: it would cherry-pick the base's commits with the stacked branch. Add a refusal in cmd_ship when an in-progress feature's branch is an ancestor of the branch being shipped, naming the base to ship first, with a canary. Droppable once no stacked branch exists and the exception is removed.

---

## Canary guard reads the branch's feature number case-sensitively and from anywhere in the name

**ID:** INBOX-401
**Date:** 2026-11-24
**Status:** proposed
**due:** week

scripts/pre-commit-checks.sh (canary guard, around line 302) takes the first lowercase p-number anywhere in the branch name, so a branch like feature/P1711-x or fix/p12-for-p1711 reads the wrong number or none. Fix: anchor it on the feature/fix prefix and accept either case, with a canary test covering both shapes. Droppable if no branch outside the lowercase feature/pN- shape is ever created (git-ops.sh claim only makes that shape).

---

## Transcribe room: three visual problems on main found during P1711 visual QA

**ID:** INBOX-402
**Date:** 2026-11-24
**Status:** proposed
**due:** week

Seen in the P1711 screenshots, all in code P1711 does not change (transcribe-room-frame.tsx gets only the call bar slot): at 320 px the ended view's back arrow touches "Session ended" with no gap; "See your transcript", the ended view's only action, is a grey button rather than blue (founder rule, visual-qa no white buttons); the join view shows a disabled full-width "Join room" before the consent row is ticked (p955 dead control), and that consent row reads as disabled. Done when each is fixed or ruled acceptable by the founder.

---

## Point page person graph: verification labels overlap when two stories verify the same person inside one interval

**ID:** INBOX-403
**Date:** 2026-11-25
**Status:** proposed
**due:** week

In LogChart each verification is drawn at entryIndexAt(entries, at) + 0.5, so two verifications inside the same interval paint their author names on one spot. Exists since P1061 and becomes more frequent after P1728, since one-position people have a single interval. Do: check whether any production point has a person verified by two or more stories inside one interval, and if so offset or stack the labels. Droppable if no such person exists on production by the next monthly review.

---

## Tailored product demo film per use-case page (P1704 follow-up)

**ID:** INBOX-404
**Date:** 2026-11-25
**Status:** proposed
**due:** month

Make a product demo film per use-case page, same five steps as the shared demo (v4.8), each with its own people and meeting: /change-managers a rollout meeting (first, closest to the current film), /hiring founder and new key hire, /founder co-founders, /coach coach and client, /hospitals a shift handover. Swap each in via DEMO_BY_PAGE in src/app/content/how-it-works-demo.ts (/hospitals currently shows no film). Use per-page demo_video_seen / demo_video_play to decide which page needs its film most.

---

## TEST lanes: route removal should always reload Caddy and confirm the route is gone

**ID:** INBOX-405
**Date:** 2026-11-25
**Status:** proposed
**due:** month

From P1724's final review (Known limitations in features/done/2026-06-10/p1724_lane_config_parity_check.md). If Caddy's reload fails, a quarantined lane's route can stay live in memory, and a later removal skips the reload because the file is already gone. Fix in caddy_route_remove: reload every time, then verify. Founder accepted the other two limitations by default (2026-11-25).

---

## Lint src/app/prototypes/** for rules-of-hooks, or move prod-served components out of it

**ID:** INBOX-406
**Date:** 2026-11-25
**Status:** proposed
**due:** week

eslint.config.js ignores src/app/prototypes/**, so react-hooks/rules-of-hooks never runs on components the app serves in production (EventRoomMeet.tsx at /events/:slug/meet, EventDetail, the RSVP and prepare pages). P1730 (React #310 crashing every event room on prod) got through this way. A one-off rules-of-hooks run over all 162 files in that tree found 1 violation (P1730's) before the fix and 0 after, so turning the rule on for that tree costs no cleanup today. Decide: enable rules-of-hooks (only) for src/app/prototypes/**, or move prod-served components out of prototypes/. Done when a conditional hook in EventRoomMeet.tsx fails lint at commit; droppable if prototypes/ stops serving prod routes.

---

## deleteTestEvent warns and resolves on a delete error, so e2e cleanup can orphan events on TEST

**ID:** INBOX-407
**Date:** 2026-11-25
**Status:** proposed
**due:** week

e2e/helpers/test-event.ts deleteTestEvent logs a warning and resolves when the PostgREST delete returns an error ("event might already be deleted"), so a caller's .catch never fires and a failed cleanup reads as success. Once the run deletes the host user, the leftover event keeps host_id NULL with nothing to sweep it. Found in P1730 review (round 13). Done when a real delete error (not 0 rows) rejects or is counted, and the callers that rely on the silent resolve are checked; droppable if the run ledger starts sweeping orphaned events.

Seen again 2026-12-22 (P1857): TEST holds 78 `test-event-…` events dated within three days and all older than three hours; 579 of the 583 such rows have no host left. A likely reason is that registering for an event writes an `email_send_log` row whose foreign key has no cascade (`p1858-meeting-registration-form.spec.ts` says so), so the event cannot be deleted; no delete error was captured. If a sweep is added, take events without a host and older than some hours, never by slug alone: seed events carry similar slugs.

---

## review_receipt.py refuses a valid review whose output does not start with the ASK-MODEL header

**ID:** INBOX-408
**Date:** 2026-11-25
**Status:** proposed
**due:** month

The receipt parser reads only line 1. On 2026-11-25 a valid delegate-gemini fallback run put its "ask-model: FALLBACK" notice on line 1 (header on line 3) and the receipt was refused. On 2026-11-24 a codex-review output started with a process-setup warning (header on line 2). Current workaround: re-run naming the fallback model with --model. Fix: let the parser accept the header within the first few lines, or have the wrappers print notices to stderr. Droppable if no further refusal of this shape occurs by the next monthly review.

---

## Decide: handoff line opens with the founder's next step and its order

**ID:** INBOX-409
**Date:** 2026-11-26
**Status:** proposed
**due:** week

A /kdd proposal from the P1658 session, awaiting the founder's yes or skip. Reword the Handoff line rule in CLAUDE.md (Commit Discipline) so the line opens with the founder's next action and its order relative to the agent's next step, for example "You: test the dev server, then say ship. Then I merge; prod waits for your push." Keep "Handoff: nothing open" as the no-action case and add no lines; run /slava:maintain:claude-md first. Evidence: two "what now, do I test or you deploy first?" asks after handoffs that already named the founder's step; three critics agreed the step was present but unordered and last. Droppable if the founder skips it, or if "what now" asks after a Handoff line do not recur within two weeks.

---

## p1631 UAT test fails on main: CONTROL search jump to an older message

**ID:** INBOX-410
**Date:** 2026-11-26
**Status:** proposed
**due:** week

src/tests/p1631-uat-publish-reveal.test.tsx "CONTROL: a search jump to an older message still pages back and lands on it" fails on main (seen 2026-11-26 at d1455d224, alone and in the full suite; the paging mock is never called with the older id). It blocks any commit whose pre-commit related set includes it, which is nearly every src commit. Done when it passes on main, or is shown to fail only under heavy machine load (it failed at load average about 90); droppable if a later main commit already fixed it.

---

## Chat search: exact @handle match, and anyone can find the admin

**ID:** INBOX-411
**Date:** 2026-11-26
**Status:** proposed
**due:** week

Founder decision 2026-11-26 (calls test): typing a person's full handle in chat search (list box and new message) finds that one person; partial handles do not browse. Every user can find the admin there, as search_profiles already allows (decisions.md 2026-06-06, whose "no handle syntax" line this reverses). Block stays the backstop. Promote with /create-spec; done when both searches find an exact handle and the admin, and a partial handle finds nobody new.

---

## A new Clarity Partner takes 5-10 s to appear in Chats

**ID:** INBOX-412
**Date:** 2026-11-26
**Status:** proposed
**due:** week

Seen 2026-11-26 on localhost: after a partner agreement was made, the new direct chat showed in the chat list only after 5 to 10 seconds, not at once. Find what refreshes the list (timer or event) and make a new partnership appear immediately. Droppable if the list already updates live and the delay was the dev server under load.

---

## e2e p1236 'two arrivals with no code join the SAME room' is stale since P1604

**ID:** INBOX-413
**Date:** 2026-11-26
**Status:** proposed
**due:** week

P1604 (de9569e75, on main) made a no-code /transcribe start create a NEW plain room, reversing P1236 (f). e2e/p1236-one-shared-room.spec.ts still asserts both arrivals share one room and fails on TEST (found 2026-11-26 during P1722 round 5). Decide: rewrite the criterion to the P1604 rule or retire the test.

---

## p1536-review-fixes canvas-clone test fails under machine load

**ID:** INBOX-414
**Date:** 2026-11-26
**Status:** proposed
**due:** week

src/tests/p1536-review-fixes.test.tsx failed once in a pre-commit run at load average about 33 (findByTestId canvas-clone at line 295 timed out) and passed 23 of 23 alone right after. Same family as the p1631 load failure. Done when the test waits on the app's own signal instead of the default findBy timeout, or droppable if it does not recur in two weeks of commits.

---

<!-- cleared by /day 2026-11-30: "Event room meet crashes with Rendered more hooks than during the previous render [day:6a9558c9]", check cp.sentry ran and reported ok -->

<!-- cleared by /day 2026-11-30: "Service worker registration timed out on the calendar page [day:b6e8af7b]", check cp.sentry ran and reported ok -->

## Calls: give the call service a random per-call identity instead of the account id

**ID:** INBOX-417
**Date:** 2026-11-26
**Status:** proposed
**due:** month

The call pass sends the account id as the participant identity, so the call service's own usage records (which it keeps as a controller) hold our account ids. A random identity per call, mapped back on our side, would keep them out (privacy by design). Done when the pass carries a random identity and the call screen still names people correctly; droppable if the call service stops keeping per-participant records.

---

## Make scripts/deploy-prod-functions.sh executable and make /push step 7 fail loudly when it is not

**ID:** INBOX-418
**Date:** 2026-11-26
**Status:** proposed
**due:** week

scripts/deploy-prod-functions.sh is committed as mode 100644, so the /push step 7 guard `[ -x scripts/deploy-prod-functions.sh ]` printed "step 7 not installed yet (P1732 not shipped)" and exited 0 without deploying anything. Found 2026-11-26 on the first /push after P1732 shipped: it read as a clean run while 24 prod functions were stale. That session worked around it once by calling the script through bash (24 deployed, 0 not). Fix: set the executable bit with `git update-index --chmod=+x` (also check the modes of scripts/lib/prod-functions.sh and scripts/stamp-deploy-manifest.sh), and change the skill's else-branch to exit non-zero when the file exists but is not executable. Droppable once the bit is set and the else-branch distinguishes "missing" from "not executable".

---

## Offline cold load with a near-expiry token reads as anonymous (P1297 follow-up)

**ID:** INBOX-419
**Date:** 2026-11-26
**Status:** proposed
**due:** month

Pre-existing, not fixed by P1297: when a cold load is offline and the stored access token is near expiry, auth-js returns no session, so offline readers that key the offline read cache on the session (feed, stake, point-detail, story-detail) read as the anonymous reader until the network returns, and a signed-in person's cached private reads are not shown in that window. Check by opening such a page offline with an expired stored access token; possible remedy is keying offline reads on storedSessionUserId() in src/lib/offline-read-cache.ts when getSession() reports a retryable error. Droppable if the check shows the signed-in cached copy does appear, or if no offline reader is ever used with a token older than an hour.

---

## P1711: read the first month of calls on prod against the Supabase egress budget

**ID:** INBOX-420
**Date:** 2026-11-26
**Status:** proposed
**due:** month

After P1711 has run a month on prod, read the organisation's egress and the visible hours of chats and calls, and check them against the 10x threshold in P1711's Cost Budget (private reading p1711-cost-budget.md). Done when the 10x verdict there says fits or does not fit; droppable if P1711 never ships.

---

<!-- Resolved 2026-11-27: "P1734: confirm the first real spec-review round records a tally" — P1735 spec review rounds 3dd1ca6d04df63f4 and 7fbcbce43a8a0981 tallied, P1735 stamped from round 2 (c06ee3567) -->

## P1734: confirm a fresh session's /finish and founder waiver tally on real transcripts

**ID:** INBOX-422
**Date:** 2026-11-27
**Status:** proposed
**due:** week

P1734's fresh-session behaviour (a new session id, the Stop hook's founder waiver over a long real transcript, the 14 s waiver-tail deadline) was proved by test proxies and one read-only timing probe, not by a live new session. In the next session that runs /finish or says "skip review", check that review_receipt.py tally --show lists that session's rounds and that the hook did not time out (no lost waiver note). Drop it once one such session is seen working.

---

## Stop hook passes silently when the receipt store cannot be read and no waiver was given

**ID:** INBOX-423
**Date:** 2026-11-27
**Status:** proposed
**due:** week

Pre-existing on main (found by the P1734 round-7 GLM review): in verify-before-stop.py unreviewed_edits, when there is no founder waiver and rr.unreviewed raises (receipt store unreadable or corrupt), the outer except returns an empty list, so a turn with unreviewed edits passes the P1505 gate with no message. Fix by failing closed with a note naming the read error, plus a canary next to test-p1664-receipt-unreadable.sh. Drop if P1664's canary already covers this exact path.

---

## Later review rounds send only what changed, not the whole batch

**ID:** INBOX-424
**Date:** 2026-11-27
**Status:** proposed
**due:** week

The external review step in /finish resends the entire uncommitted batch every round. On 2026-11-26 the P1711 review rounds sent it 96 times at about 490 KB each, about 55 EUR in one day (24 Nov about 30, 25 Nov about 19). Founder approved 2026-11-27: write a spec so that a re-review after fixes sends the changes since the previous reviewed snapshot plus the context a reviewer needs, not the full batch. Done when that spec exists; droppable if a review-model price change makes full resends cost a few euros a day.

---

## test-p1734-tally [40] waiver-note check fails under heavy load

**ID:** INBOX-425
**Date:** 2026-11-27
**Status:** proposed
**due:** week

Seen 2026-11-27 on main at 014fd4516, load average 86-160: "...and its reviewed round gets the waiver note" fails because past the waiver-tail deadline the Stop hook gives the waived tally a fixed 0.5 s floor (.claude/hooks/verify-before-stop.py, the max(0.5, ...) deadline), which a loaded machine cannot meet, so no waiver note is written. Control: the same suite with the floor raised to 5 s passed that check at the same load; only the check pinning the 0.5 s floor failed, as intended. Decide: make the test load-independent (inject the clock), or accept that a waived round past the deadline on a loaded machine loses its note. The production cost is a missing note in the yield report, never a missed review block. Done when the suite passes at load 100+ or the trade-off is recorded.

---

## Check whether the P1631 publish-reveal test is flaky under full-suite load

**ID:** INBOX-426
**Date:** 2026-11-27
**Status:** proposed
**due:** week

src/tests/p1631-uat-publish-reveal.test.tsx line 176 (the waitFor on scrolled being called with old-1) failed once in the full pre-commit suite at 3 workers on 2026-11-27, on a commit with no src/ changes, then passed 3 of 3 when run alone. Check its waitFor timeout against the suite default and whether it relies on real timers. Drop this if it has not failed again in a month of pre-commit runs.

---

## P1297 leftovers: tighten four tests, one-line device-check pointer in /fix, review-script help text

**ID:** INBOX-427
**Date:** 2026-11-28
**Status:** proposed
**due:** week

After P1297 shipped: (1) tighten four regression tests a post-merge review flagged (the fallback sign-out test should assert the loader ends; the e2e outage should count requests instead of using the clock; a test title overclaims another-tab coverage; an unmount test waits 1.5 s against a 2 s retry). (2) Add one line to the /fix QA gate: before handing a device check to the founder, run adb devices and see docs/technical/browser-tools.md "A real Android phone" (skill edit, needs founder OK). (3) The review receipt script's help text cites a one-extra-round cap that the 2026-10-14 stopping rule does not contain; correct the wording. (4) The session-expired notice copy is still a placeholder awaiting founder wording. Droppable item by item if the founder declines.

---

## Give the Clarify draft card's Retry a request deadline (P1733 follow-up)

**ID:** INBOX-428
**Date:** 2026-11-28
**Status:** proposed
**due:** month

The draft card's own Retry has no request deadline, so an unanswered retry call holds the card's action guard for the rest of the visit; give it the topic row's 15 s deadline and its rule that a late started answer still starts the run. Also ask the founder whether a topic row shows a pending state while its pick or retry call is in flight. Droppable if request deadlines become a shared default in the data layer, or if no hang is ever seen in Sentry.

---

## Fix-round reviews could send only what changed (deferred from P1743)

**ID:** INBOX-429
**Date:** 2026-11-28
**Status:** proposed
**due:** month

P1743 shipped a round counter (STOP every round from 10) instead of delta prompts. The delta half was approved by the founder 2026-11-28 but deferred after the P1743 spec review (Opus + Codex, round 1): a delta changes what a review receipt means. To do it safely: bind `delta` to two snapshots' stored content (reuse `.review-tally-content`, keyed by the snapshot's own sha256, not git blobs); take the file list from the new snapshot, never the caller; fix the base to the last round with a valid Gemini or Codex run (a round where every reviewer failed is not a base); send the full prompt to any reviewer that did not read that base (Codex often joins on round 2+); define deleted, renamed, symlinked and cross-repo transitions; record the base in the tally and refuse a mismatch. Data: tallied /dev chains already send 21-49 KB fix rounds, so measure against the previous round's recorded prompt bytes, not a hypothetical full prompt. Revisit only if the counter does not stop the large loops.

---

## P1733 follow-up: measure one real Clarify thread's draft-read response size

**ID:** INBOX-430
**Date:** 2026-11-28
**Status:** proposed
**due:** month

P1733's budget estimates the get_clarify_thread response at about 4 KB a draft (ceiling about 160 KB), UNTESTED, because TEST holds too few real drafts. Measure one real thread's draft-read response size in the browser network panel after a few picks; if it is above about 10 KB a draft, redo the P1733 thread-read row and the 10x egress check. Droppable once one real measurement is recorded in the spec or the metered-services registry.

---

## P1631 follow-up: the Clarify thread's 3 s draft poll has no backoff while reads fail

**ID:** INBOX-431
**Date:** 2026-11-28
**Status:** proposed
**due:** month

use-clarify-thread.ts polls get_clarify_thread every 3 s while the last applied read showed a draft queued or running. If reads then keep failing (or hang), a visible tab keeps starting a new read every 3 s with no backoff or bound until one succeeds, and hung reads can pile up. Found by the P1733 round 40 review (a lost pick answer can now reveal a queued draft and start that poll). Add a bound and jittered backoff on consecutive failed reads, per metered-services rule 4. Droppable if the poll is replaced by a push channel.

---

<!-- Resolved 2026-12-09: "P1631 search-jump control test is flaky on main" — fixed at its cause by P1786 (2026-12-04); measured clean by P1814: 40 of 40 stressed runs, 12 of 12 quiet runs, no push failure since 12-04 -->

<!-- Resolved 2026-12-03: "Before calls open beyond the founder" (INBOX-433): caps tested (P1711 tests), privacy, wording and cost decided (P1750), card after a call (P1770) — see decisions.md 2026-12-03 [product] -->

## metered-services rule 6 still says test traffic spends the hosted TEST organisation's free quota

**ID:** INBOX-434
**Date:** 2026-11-30
**Status:** proposed
**due:** month

Rule 6 and the Supabase Free-plan registry row describe test traffic as spending the hosted TEST organisation's quota (P1538), but e2e runs default to the self-hosted TEST server (e2e-testing-guide.md:79, P1557/P1607), whose cost is Compute Engine internet egress with no figure in the registry. Two P1744 reviewers read the rule against a spec that followed the guide. Done when rule 6 and the registry name the default lane and its unit price; droppable if hosted TEST becomes the default again.

---

## Clarify event-driven reads (Retry, first read, run-ended and touch events) have no deadline and no cancel

**ID:** INBOX-435
**Date:** 2026-11-30
**Status:** proposed
**due:** month

P1744 gave the poll read and the show catch-up a 10 s deadline and an AbortController; reload() still calls read() with no signal, so a hung Retry or event read never settles (no error, no Retry state) and its request is not cancelled on thread change or unmount (its answer is already dropped). Raised by GLM in P1744 review round 10 and dropped there as pre-existing and out of P1744's scope. Done when reload() carries a controller with the same deadline and cleanup as the catch-up, or droppable if no hung event read is seen in Sentry by the next monthly review.

---

## Red unit test: p1733-clarify-model-topics 'deeply nested target' throws RangeError in its own helper

**ID:** INBOX-436
**Date:** 2026-11-30
**Status:** proposed
**due:** week

src/tests/p1733-clarify-model-topics.test.ts, case "deeply nested target", fails with a RangeError raised inside the test's own helper (gem, line 38), not in app code. Seen 2026-11-30 while fixing the prod build. Fix the helper (likely unbounded recursion), never the assertion.

---

## P1744: measure show reads against the cost ceiling

**ID:** INBOX-437
**Date:** 2026-11-30
**Status:** proposed
**due:** month

After P1744 is live on prod, count get_clarify_thread requests for one month in the prod API request log. That count is at least active users x S (every show read is one), so if it is under the ceiling in the private P1744 cost-budget file, the spec's conditional verdict becomes "fits". Droppable if the Clarify thread pane is removed or the poll is replaced by realtime.

---

## P1744 show-read measurement: correction, logs keep 1 day

**ID:** INBOX-438
**Date:** 2026-11-30
**Status:** proposed
**due:** month

Correction to INBOX-437: the prod API request log keeps 1 day on the Free plan, so a monthly count cannot be read at once. Instead take a daily count of get_clarify_thread and get_clarify_topics requests on 30 days and sum them; a single day's count x 30 is an estimate, not a bound. Drop both entries together when the sum has been compared against the ceiling, or if the poll is replaced by realtime.

---

## P1744 show-read measurement: count every day of the billing period, thread and topic reads combined

**ID:** INBOX-439
**Date:** 2026-11-30
**Status:** proposed
**due:** month

Supersedes INBOX-437 and INBOX-438. After P1744 ships, take a daily count of all get_clarify_thread and all get_clarify_topics requests from the prod API request log (it keeps 1 day on the Free plan) on every day of one billing period, with no gap; a missed day leaves that period unchecked. The counts include existing traffic, so they bound P1744's added requests from above. Compare them with the private ceiling in the P1744 cost-budget file, then drop all three entries; also drop them if the poll is replaced by realtime.

---

## P1744 cost check: compare the first billing period's dashboard egress and log readings with the plan limits

**ID:** INBOX-440
**Date:** 2026-11-30
**Status:** proposed
**due:** month

Supersedes INBOX-437, INBOX-438 and INBOX-439. After P1744 ships, read the organisation's dashboard egress and log-ingestion usage for the first full billing period and compare each with the plan limit; these are measured bytes, so no response size is assumed and no traffic is counted twice. Only if a reading is near a limit, take daily counts of get_clarify_thread and get_clarify_topics requests from the prod API request log (it keeps 1 day) to attribute the share. Drop all four entries once the comparison is recorded, or if the poll is replaced by realtime.

---

## P1744: measure the e2e suite's bytes before a hosted TEST lane runs it

**ID:** INBOX-441
**Date:** 2026-11-30
**Status:** proposed
**due:** month

P1744's cost budget checks a newly enabled hosted TEST lane against its whole traffic, but P1733 counted the suite's requests only (about 133 a run), never response or log bytes. Before anyone turns a hosted TEST lane on for e2e, measure one full run's egress and log bytes and add them to the budget. Droppable if e2e stays on the self-hosted TEST server.

---

## P1733 e2e: assert console and page errors after every serial test, not only the smoke test

**ID:** INBOX-442
**Date:** 2026-11-30
**Status:** proposed
**due:** week

e2e/p1733-clarify-topics.spec.ts collects console and page errors for the whole serial group but asserts the list is empty only in the first (smoke) test, so an error thrown during the pick, Show 5 more, no-more or held-tap flows is never asserted. Move the assertion to the group's afterAll or assert per test, then run the spec once on TEST. Droppable if the spec is retired or replaced.

---

<!-- cleared by /day 2026-12-02: "Vitest test suite had test failures and timed out [day:cea81164]", check cp.baseline ran and reported ok -->

## Benchmark Sonnet (subscription) and Luna as Tier 1/2 reviewers alongside GLM

**ID:** INBOX-444
**Date:** 2026-12-01
**Status:** proposed
**due:** week

Add Claude Sonnet (via subscription) and/or Luna on Tier 1/2 reviews alongside GLM, selecting the model family independent of whichever harness authored the change (e.g. Sonnet when Gemini/Codex wrote the code). Collect yield data in the P1734 ledger over normal rounds and compare unique verified defects, unique HIGHs, and dropped/run against GLM's baseline before deciding whether to drop or keep GLM. Droppable if P1734 review budget or OpenRouter spend stops mattering or a newer model supersedes both.

---

## P1753 30-day falsifier: check Codex/Opus call reduction and post-ship HIGH escapes

**ID:** INBOX-445
**Date:** 2026-12-02
**Status:** proposed
**due:** month

On 2027-01-01 (30 days after P1753 shipped), run review_yield_report.py against the frozen pre-P1753 private baseline to measure Codex + Opus calls per chain and scan /create-bug specs and /postmortem reports referencing changes shipped under P1753. Falsifier: if any post-ship HIGH bug escaped on a Tier 1 path or on a MEDIUM-only freshness fix within 30 days, revert that relaxation and tighten the allowlist or freshness rule; otherwise close as corroborated.

---

## Let service reads take an abort signal so hidden or closed views send no request

**ID:** INBOX-446
**Date:** 2026-12-02
**Status:** proposed
**due:** month

The shared points service (like every Supabase-backed service) takes no abort signal, and the Supabase client awaits the auth session before each fetch, so a tab that hides or a component that unmounts during that wait still sends one request (metered-services rule 3). Callers can gate up to the service call, as the P1725 round point card does, but cannot close that last window. Fix: let service reads accept a signal and pass it to the query builder's abortSignal, with a visibility check at the fetch boundary. Droppable if the metered-services rule is relaxed to allow one in-flight request, or if the measured cost of these stray reads stays negligible. Found by Codex review of P1725.

---

## Check whether the p1631 publish-reveal chat test is flaky in CI

**ID:** INBOX-447
**Date:** 2026-12-02
**Status:** proposed
**due:** week

The test "CONTROL: a search jump to an older message still pages back and lands on it" in src/tests/p1631-uat-publish-reveal.test.tsx failed once on GitHub CI (staging/doc-d12c3929e, 2026-12-02, expected vi.fn() called with old-1) while the pushed range touched no chat files; it passed 3 of 3 runs locally on main. Suspect timing under CI load. Re-check CI history for this test: if it fails again, file it as a real P1631 bug; if it stays green across a week of runs, drop this note.

---

## call-pass: give the switched-off refusal its own error code so internal 55000 faults stop reading as refused

**ID:** INBOX-448
**Date:** 2026-12-02
**Status:** proposed
**due:** week

call-pass maps SQLSTATE 55000 to refused, but 55000 is also Postgres's own code for internal faults (P1760: an unassigned record read showed as "You cannot join a call in this chat" and reached prod unnoticed). Give chat_call_check_join's switched-off refusal its own CC code, map stray 55000 to a 500, and change the matching catch in chat_call_sweep_call. Droppable if calls in chats are retired.

---

## Calls e2e (p1711-chat-calls) fails intermittently in transcription steps

**ID:** INBOX-449
**Date:** 2026-12-03
**Status:** proposed
**due:** week

Two full runs of e2e/p1711-chat-calls.spec.ts on the P1725 branch (2026-12-03) failed in different tests: once a transcribe-slice upload refused 410 about 65 s after End, once the transcribing test's page.evaluate read .disconnect of an undefined room handle. Neither touches the listening-game layout change under test. Done when three consecutive full runs on main pass, or the failing step is fixed; drop if main passes three in a row unchanged.

---

## P1766 30-day check: did the two-clean-rounds rule stop any job too early?

**ID:** INBOX-450
**Date:** 2026-12-03
**Status:** proposed
**due:** month

On or after 2027-01-02, run scripts/review_yield_report.py for the 30 days since P1766 landed. Read every serious claim listed as lowered, dropped or unverified and every held answer. For each serious bug found after release in work finished under the rule, ask whether more review would have caught it. One yes: tighten the rule (P1766 spec, "After 30 days"). None: drop this note. Also drop it if the rule was replaced before then.

---

## P1766 small review findings left unfixed by the stop rule

**ID:** INBOX-451
**Date:** 2026-12-03
**Status:** proposed
**due:** month

From the last clean code review. In review_receipt.py: a write that fails halfway over two repos may not be retryable (not reproduced here); the reopen line lists bug ids of another repo. In /finish: one old sentence says to leave out every recorded defect, the next limits it to open ones; a committed deletion should be left out of the next snapshot; the HOLD row does not mention a bug still open. In review_yield_report.py: the docstring says "not counted", but Tier 3 unverified HIGHs count. In the P1766 cost budget: round 11 after a clean round 10 is missing. Fix with the next edit of these files; drop any line whose text is gone.

---

## Finished hike sign-ups are never counted in analytics

**ID:** INBOX-452
**Date:** 2026-12-03
**Status:** proposed
**due:** week

Track event_rsvp_completed when registerForHike succeeds (use-registration-step.ts:131). Every hike sign-up since launch is uncounted: 27-30 Nov had 10 clicks, 6 saved in prod, 0 counted. Also one sales-mastermind registration on 2026-11-26 was saved but not counted, cause unknown: check that path too. Until fixed, the weekly RSVP numbers under-count. Past rows cannot be added by the client.

---

## Record the last question reached on the hike form (with P1714)

**ID:** INBOX-453
**Date:** 2026-12-03
**Status:** proposed
**due:** week

P1714 counts form opens but not where people stop. Also record the last question answered, without storing the answers. Done when the host can see, per hike, at which question people left. Drop it if P1714 is withdrawn.

---

## Ship does not check the manifest on commits that apply cleanly (P1769 D3)

**ID:** INBOX-454
**Date:** 2026-12-03
**Status:** proposed
**due:** month

P1769 checks the deploy manifest only when it clashes. A commit that applies cleanly can still change the prod section, move a date back, or drop a version, and ship does not look. Done when ship checks the manifest after every commit that changes it. Drop it if no shipped branch has ever done this by the time it is picked up.

---

## Test ship's decisions-log resolver and empty-commit skip against other sessions acting at the same moment

**ID:** INBOX-455
**Date:** 2026-12-03
**Status:** proposed
**due:** month

While building P1769, two older parts of git-ops.sh ship looked open to another session changing the shared checkout in the same instant. The empty-commit skip can throw away work staged in that instant (confirmed in a scratch repo). The decisions-log resolver has the same shape as a bug fixed in the manifest resolver, where another session's paused revert was taken for ship's own (not tested). Done when each has a test and a fix, or is shown to be safe. Drop it if ship stops running on the shared checkout.

---

## test-p924-sigterm-orphan-reap.sh skips itself and still counts as a pass

**ID:** INBOX-456
**Date:** 2026-12-03
**Status:** proposed
**due:** month

The test prints SKIP (ship finished before the first landed_sha was observed) and exits 0, so pre-commit shows a green tick though nothing was tested. It does the same on main without P1769. Done when it exercises the orphan path again or fails loudly when it cannot. Drop it if the test is removed.

---

## Two event-date tests fail in the ten minutes after midnight

**ID:** INBOX-457
**Date:** 2026-12-04
**Status:** proposed
**due:** month

`src/tests/p1757-same-day-and-duplicate.test.tsx` ("rejects a start 10 minutes ago", "moving the start into the past is rejected") builds its past time as now minus ten minutes, so just after local midnight the date is yesterday and the form gives another message. Failed at 00:08 and passed under TZ=UTC in the same minute (2026-12-04). Done when the test fixes its own clock.

---

## Offline regression tests fail against a self-hosted TEST server

**ID:** INBOX-458
**Date:** 2026-12-04
**Status:** proposed
**due:** month

16 tests in `e2e/offline/p1369-regressions.spec.ts` fail because the built site's CSP blocks a TEST server that is not on `.supabase.co`, and the spec matches `.supabase.co` in its request pattern. Seen 2026-12-03 while building P1765, not caused by it. Done when they pass on self-hosted TEST, or are dropped.

---

## P1764/P1765 after release: check addresses, headers and /cm on a preview, then live

**ID:** INBOX-459
**Date:** 2026-12-04
**Status:** proposed
**due:** week

Before the push goes live, open the nine filled pages on a preview deployment: exact address, no redirect, same headers as the plain frame. After: fetch each live with JavaScript off, and one real address per noindex pattern (has the header; `/meet` does not). Then resubmit the sitemap in Search Console.

---

## Filled pages: buttons that do nothing without JavaScript, and two weak tests

**ID:** INBOX-460
**Date:** 2026-12-04
**Status:** proposed
**due:** month

Codex, 2026-12-04, P1765. "Watch demo video" and the manifesto's contents button do nothing with JavaScript off. The filled signed-in test checks only the stored session (a one-off probe on three pages showed the app signed in). `/cm` would accept the generic default description if its own were removed. Done when fixed or judged not worth it.

---

---

## P1791 post-push: confirm the stalled-producer mail stops; decide on a reliable trigger for production checks

**ID:** INBOX-535
**Date:** 2026-12-04
**Status:** proposed
**due:** week

After P1791 is pushed, read the next two `alert-escalator.yml` runs: no "stalled producer" mail while every producer ran within 36h (`gh run list --workflow <file> -L1`). Separately, backup-staleness.yml asserts the newest backup is under 25h old while GitHub has started db-backup up to ~12h late; check its issues for false staleness. Founder decision still open (P1791 spec): whether production checks need a trigger outside GitHub cron. Droppable once two clean escalator runs are seen and the founder has decided.

## P1785 leftovers: five small fixes to /fix, /dev no-spec mode and the spec-review hash

**ID:** INBOX-461
**Date:** 2026-12-04
**Status:** proposed
**due:** week

Found by P1785's last review round and its skill walk; all fail safe today (at worst one extra spec re-review, or a held fix whose handoff wording is wrong). (1) /fix QA gate step 7 lacks the "Cannot mark as ready" line /dev step 7 has for an ordinary unticked item, and always names a fix/ branch. (2) /fix step 0b says "No output = gate not passed" for the clean case. (3) /fix step 2 sets qa without /dev's locked_at and status guards. (4) /dev no-spec mode reaches step 7, whose texts assume a spec. (5) scripts/spec_review_stamp.py: a fenced block with a blank line under an owed box is partly hashed, a one-line triple-backtick span flips fence state, an indented heading after an owed box is skipped. Details: the Known Limitations section of the P1785 spec in features/done. Done when each is fixed or judged not worth it; drop if /fix and /dev are rewritten first.

---

---

## Test lanes delete chat_voice_anon_key, which canvas drafts and mirror replies also need

**ID:** INBOX-536
**Date:** 2026-12-04
**Status:** proposed
**due:** month

Found in P1790 review (Codex): `VAULT_DENY_PREFIXES` in scripts/selfhosted/lanes/vm/lanectl.py deletes every `chat_voice_*` vault entry in a lane, but `chat_voice_anon_key` also authenticates canvas draft and mirror reply dispatch (migrations 20261029100000 and 20261027120700). In an e2e lane those runs stay queued or skip dispatch. Pre-existing since the deny list was written; not changed by P1790. Fix: classify `chat_voice_anon_key` as a lane secret (rotated) instead of deny, with a parity test. Also check whether `chat_call_sweep` should be unscheduled in lanes. Droppable if no e2e covers canvas or mirror in a lane.

## Canvas header reads the transcription bar's height as 0 and slides under it

**ID:** INBOX-462
**Date:** 2026-12-08
**Status:** proposed
**due:** week

use-capture-banner-height.ts looks for the room-capture-slot as a direct child of the page's main element, but since P1711 the slot sits inside the layout's top-bars block (clarity-landing-layout.tsx), so the canvas always reads the bar height as 0 and its sticky header can scroll half-hidden under a running transcription bar; P1632 decision 37 makes the phone bar two lines tall, so it shows more. Done when the hook watches the top-bars block (or finds the slot anywhere under main) with a test using the real layout nesting; droppable if the canvas header stops being sticky under the bar. Found by P1632 review round 37, verified by grep.

---

## Fix two stale e2e tests found during P1798 (p684 point-response fixture, p1379 overview copy)

**ID:** INBOX-463
**Date:** 2026-12-08
**Status:** proposed
**due:** week

Both fail on TEST independent of P1798 (found 2026-12-08). (1) e2e/integration/p684-rpc-auth-guards.spec.ts "submit_point_response_by_token: authenticated caller succeeds" returns false because its letter fixture predates P1631's sealed-point check (the point must be in the letter snapshot's point_config); fix the fixture, not the function. (2) e2e/p1379-public-letter-no-prediction.spec.ts "author overview of a public letter (A4)" expects the text "Their rating", which P1545 (commit e1b1ee085) removed from src; update the assertion to the current overview copy. Route via /fix. Droppable if either test file is deleted or already fixed.

---

## Remove P1798's transitional letter-rating trigger once no client sends 0

**ID:** INBOX-464
**Date:** 2026-12-08
**Status:** proposed
**due:** month

P1798 added a before-insert trigger on story_verifications that turns a letter row's speaker_rating 0 into NULL, so clients loaded before the release keep working. Remove it (and update the e2e setups that still insert 0, plus src/tests/p1278-live-calibration-write.test.ts, which reads the old rule) once no deployed client, edge function or SQL writer sends 0: check that prod has no letter row inserted with 0 for a week after the P1798 deploy. Droppable if the trigger is judged harmless to keep forever.

---

## Document P1798's calibration functions and NULL letter rating in database.md

**ID:** INBOX-465
**Date:** 2026-12-08
**Status:** proposed
**due:** week

docs/technical/database.md has no entry for _calibration_records, get_profile_calibration (Speaker numbers owner-only), the wider get_my_listener_calibration_diffs, the letter-rating trigger, or letters storing speaker_rating NULL. Add them, usually in P1798's /kdd. Droppable once database.md describes them.

---

## After P1798 reaches prod, check the calibration score and letter ratings there

**ID:** INBOX-466
**Date:** 2026-12-08
**Status:** proposed
**due:** week

Once P1798 is pushed: open one profile with call rounds and one without, signed out, on prod, and confirm the calibration shows; confirm no getCalibration error reached Sentry; run a read-only prod count of letter rows in story_verifications with speaker_rating = 0 and expect 0. Droppable once those three are seen.

---

## Call screen: one top bar for Minimise, name and timer, people count

**ID:** INBOX-467
**Date:** 2026-12-08
**Status:** proposed
**due:** week

In a call, Minimise, the name and timer, and the people count sit at three different heights (founder UAT during P1779). Make one top bar: Minimise left, name and timer centred, people count right, with the transcript banner sliding in below it. Belongs to the P1711 call room; mock it first and check group calls and phones. Droppable if the call header is redesigned anyway.

---

## Canvas round points: search that ignores spaces

**ID:** INBOX-468
**Date:** 2026-12-08
**Status:** proposed
**due:** week

The P1779 canvas point search matches the typed text literally, so a query with different spacing misses a point. Make the match ignore spaces. Droppable if nobody searches canvas points in rounds within a month of P1779 shipping.

---

## Canvas round points: refresh the picker while it is open

**ID:** INBOX-469
**Date:** 2026-12-08
**Status:** proposed
**due:** week

A canvas shared with the listener mid-call shows in the P1779 picker only after the panel is closed and reopened. Refresh the list when the picker opens or on a share. Droppable if sharing mid-call never happens in practice.

---

## Canvas round points: browse canvas then box

**ID:** INBOX-470
**Date:** 2026-12-08
**Status:** proposed
**due:** week

The P1779 picker lists canvas points grouped flat; with many canvases a canvas-then-box drill-down may find points faster. Decide after watching real use. Droppable if lists stay short.

---

## Canvas round points: require an active call for the point list

**ID:** INBOX-471
**Date:** 2026-12-08
**Status:** proposed
**due:** week

The canvas point listing for rounds checks the chat and opt-ins but not that a call is live. Decide whether the list should need an active call. Droppable if the round can only be drafted from a call anyway.

---

## Canvas round points: a public canvas exception?

**ID:** INBOX-472
**Date:** 2026-12-08
**Status:** proposed
**due:** week

P1779 offers only canvases both players can open; a link alone never counts. Decide whether a public canvas should count for both. Droppable if no founder or user asks for it.

---



## Feed Points tab overflows 41 px at 320 px (tabs plus Latest plus sort row)

**ID:** INBOX-475
**Date:** 2026-12-08
**Status:** proposed
**due:** week

Signed in, on /feed with the Points tab open at 320 px wide, the row holding "Stories (N)", "Points (N)", the P1337 "Latest" marker and the sort control is 41 px wider than the screen, so the page scrolls sideways (measured by the P1632 stories e2e, 2026-12-08). Signed out, the feed does not overflow. Older than P1632, which did not touch that row. Done when the row fits at 320 px; droppable if the row is redesigned.

---

## Fix the remote-tile selector in the live Android call e2e

**ID:** INBOX-476
**Date:** 2026-12-08
**Status:** proposed
**due:** week

e2e/p1688-android.spec.ts matches the remote call tile with [data-local="false"] in 4 places, but since P1725 (commit bf1c0b5e8) call-tile.tsx sets data-local only on your own tile, so those selectors match nothing and the live Android cases fail at their first remote-tile step. Fix: match `[data-testid="call-tile"]:not([data-local="true"])`, as P1802 did in e2e/p1688-calls.spec.ts. Droppable if the Android spec is retired or the tile writes data-local="false" again.

---

## Mirror and chat cards: visual findings older than P1632 (visual QA 2026-12-08)

**ID:** INBOX-477
**Date:** 2026-12-08
**Status:** proposed
**due:** week

A visual QA pass on the P1632 screenshots found these, each checked against main and older than P1632:
(1) A point published from the Mirror keeps its grey "Draft" pill, with "Published" under the card (ClarifyDraftCard DraftBadge draws the pill whatever the state; same on main).
(2) At 320 px a story card inside a chat runs its text in a column about 120 px wide and its "1 point" expander reads "1 po..." (story card layout, unchanged by P1632).
(3) While a draft is being edited, the filled Save and the filled Publish under it are both on screen, two primaries (the point card since P1631; the story card copies it). Fix for both: hide or demote the Publish row while that card is in edit mode.
(4) "+ Add a story" / "+ Add a point" pills are about 24 px tall, under the 40 px touch rule; "Details" is a white grey-bordered button.
(5) The Mirror composer placeholder "Tell the Mirror what to change" truncates at 320 and 375.
Done when each is fixed or explicitly accepted by the founder.

---

## e2e/p1366-card-footer-layout.spec.ts fails on main: 2 failed, 6 never run

**ID:** INBOX-478
**Date:** 2026-12-08
**Status:** proposed
**due:** week

Run on main at 0cc1fa0e3 on 2026-12-08 (control for P1632), identical on feature/p1632-story-mockups:
(1) "A, someone else's profile" fails "A @375: first footer control left 36 vs card content left 0", so its serial siblings B to G never run.
(2) "feed Points and Stories tabs" finds no article[aria-label^="Point: "] on the anonymous feed within 20 s.
Likely drift from later card and feed work (P1415, P1801 Home becomes Feed) or TEST data; not diagnosed.
Done when the spec passes on main, or its checks are updated with the proof tests.md asks for.

---

## 320 px: point page position filter row touches the card edges; feed 'Next events' is an empty grey block

**ID:** INBOX-479
**Date:** 2026-12-08
**Status:** proposed
**due:** week

Visual QA on 2026-12-08 (P1632 screenshots, files these code paths do not change on that branch):
(1) Point page, Positions tab at 320 px: the "Disagree (0) Unsure (0) Agree (1)" filter row runs to the card's left and right edges with no padding (point-positions-block.tsx, unchanged by P1632).
(2) Feed at 320 px: the "Next events" side-rail card renders as an empty grey block about half the screen tall, pushing the stories below the fold (home-side-rail.tsx, unchanged by P1632). Check whether it is a loading state that never resolves on TEST.
Done when both are fixed or accepted.

---

## P1632: a story's Mirror card misses '1 point' when the point was added later from the story page (another thread)

**ID:** INBOX-480
**Date:** 2026-12-08
**Status:** proposed
**due:** week

Review round 5 of P1632 (2026-12-09), confirmed by reading the code. The Mirror story card finds its point from the drafts of its own thread only: link_point_id when the point came first, laterPartnerPointId (clarify-story-chat.ts) when the story came first in the same thread. A point added later through "+ Add a point" on the story page is drafted in a new thread, so the first thread's story card shows no "1 point", while feed, profile, story page and point page do.
Fix direction: return the published story's linked point from story_points in the drafts read (_clarify_draft_story_json) and drop the client-side lookup. Done when the story card in the first thread shows "1 point" in that case, with an e2e.

---

## P1799: fold the end-of-build review follow-ups into the next recording build

**ID:** INBOX-481
**Date:** 2026-12-09
**Status:** proposed
**due:** week

Written down (not fixed) at the end of the P1799 foundation review, branch feature/p1799-studio-recording: (1) call_recording_start should lock the running recording it found FOR SHARE and answer not_running when its unique_violation handler finds none (LOW); (2) combine job: the due_combine re-run branch must ignore devices with no span (MEDIUM), its final update must require deleted_at IS NULL, retry running and failed combines, and purge must not race an in-flight combine or signed upload; (3) ServerClock: sample in bursts within each 60 s window and never adopt a stalled sample at rollover (spec section 9); (4) SegmentStore: skip IndexedDB deletes while degraded, set retryAt on a delete timeout, cap or batch the retried deletes; (5) nextPieceLength zero-length last piece, raw constraint errors on malformed arguments, container per span; (6) docs/technical/database.md, generated types and e2e/integration/p1799-db-schema.spec.ts (P270) are not written yet, and an IndexedDB backend unit test needs fake-indexeddb (an install, founder decision). Droppable once the P1799 session that builds the recorder, signer and combine job has taken each item in or ruled it out.

---

## Duplicate P-number check should not block on another session's untracked specs

**ID:** INBOX-482
**Date:** 2026-12-09
**Status:** proposed
**due:** month

scripts/check-duplicate-p-numbers.sh lists specs with find, so two untracked specs with the same P-number left on the shared main checkout block every commit there, even ones touching no spec (hit 2026-12-09 during P1808, cleared when the other session renumbered). Block when a colliding file is tracked or staged or the commit touches that P-number, warn otherwise, and test that a staged duplicate still blocks; separately weigh atomic reservation in next-p-number.sh. Drop it if no further false block shows up by the next monthly review.

---

## Check whether the Codex run budget (P1808) matches the real weekly quota

**ID:** INBOX-483
**Date:** 2026-12-09
**Status:** proposed
**due:** week

After two weekly Codex resets under the P1808 budget, check two things. Did Codex run out before its reset, or did it end the week with quota unused? Did `codex-budget` report week-full on most days? If it ran out early, lower CODEX_REVIEW_BUDGET_WEEK and _DAY in the shared model-defaults file. If it reached the reset with quota unused, raise them. Drop this note once a week ends with Codex running out about one day before the reset.

---

## Decide whether the Codex budget may read Codex's own /status limits instead of our run count

**ID:** INBOX-484
**Date:** 2026-12-09
**Status:** proposed
**due:** week

The Codex CLI's /status shows the real 5-hour and weekly limit used, which is better than P1808's run count, a proxy calibrated by hand. Today the shared routing rule forbids one harness reading another harness's quota, so this needs the founder's decision to narrow that rule for Codex. If allowed: verify /status spends no tokens and can be read without the interactive screen, then feed it to codex-budget and keep the run count as the fallback. Drop this note if the founder keeps the rule or INBOX-483 shows the run count is good enough.

---

## Decide on required hike preparation (P1675) after the 13 Dec hike

**ID:** INBOX-485
**Date:** 2026-12-09
**Status:** proposed
**due:** week

Data so far: 8 Nov baseline (optional) 19 registered, 4 prepared, score 5/10; 6 Dec (required) 6 registered, 4 prepared, no score taken, two meaningful conversations both with people who prepared, founder prefers two prepared people over many unknown ones; 13 Dec 10 registered, 5 prepared as of 9 Dec. After 13 Dec: take the founder's 0-10 (before dinner), re-pull counts, apply the 2026-11-17 decisions.md rule (keep if clearly above 5/10, drop if flat, a third hike if mixed); if kept, consider P1708 to shorten preparation. Droppable if the founder decides the requirement earlier.

---

## Two stale assertions in the P1512 chat read canary fail on main

**ID:** INBOX-486
**Date:** 2026-12-09
**Status:** proposed
**due:** week

Found during P1817 /dev; both fail without P1817's migration and read nothing it changed. (1) e2e/integration/p1512-chat-read-canary.spec.ts "search: an outsider finds neither A's messages nor A" (~line 177) expects a blank search_chat_people from an outsider to return an empty list, but TEST returns the admin profile with shared "Clarity Pledge" (the P1751 admin arm): decide whether that arm is meant for outsiders (then change the assertion with the tests.md proof) or is a leak (then fix the RPC). (2) "thread stats: server-side counts are exact" (~line 604) deep-equals get_thread_stats rows without the people_reply_count/people_author_ids columns P1624 added; widen the expected rows. Done when both tests pass on TEST; droppable if the canary is rewritten.

---

## p1576 voice-notes realtime test trips the 10-per-minute limit when the file runs fast

**ID:** INBOX-487
**Date:** 2026-12-09
**Status:** proposed
**due:** week

e2e/integration/p1576-chat-voice-notes.spec.ts "realtime: the other person gets the note..." commits as author A, who already committed about 14 notes in tests 1 to 6; when tests 7 to 21 finish inside a minute the commit is refused with "chat: too many voice notes" (reproduced alone on TEST, 21 passed 1 failed). Fix by giving the realtime test its own author or clearing A's chat_voice_rate_limits rows first. Done when the file passes twice in a row; droppable if the test moves.

---

## P1748 must be rebased onto P1817 if P1817 ships first

**ID:** INBOX-488
**Date:** 2026-12-09
**Status:** proposed
**due:** week

P1748's 20261208135956_p1748_meeting_chats.sql re-creates _chat_access_since and _chat_my_conversations. P1817 (20261209101907) renames the old _chat_access_since to _chat_joined_at, makes _chat_access_since return -infinity for members, and points _chat_my_conversations at _chat_joined_at. Prod applies by ledger difference, so if P1817 ships first and P1748 ships unchanged, its older migration overwrites both: RPC reads fall back to the join time while RLS (chat_my_access) keeps full history, which is inconsistent but never wider. Fix in P1748 before its ship: keep the circle branch inside _chat_joined_at, leave _chat_access_since as P1817's wrapper, and have _chat_my_conversations call _chat_joined_at. Droppable if P1748 ships before P1817 (P1817's rename then carries the circle branch).

---

## P1810 live re-check no longer re-applies the join time after P1817

**ID:** INBOX-489
**Date:** 2026-12-09
**Status:** proposed
**due:** week

In 20261209101815_p1810_message_alerts.sql, message_alert_email_items_live (the re-check just before sending) bounds only by _chat_access_since, which P1817 makes -infinity for members; only the candidate query uses _message_alert_joined_at. A person who leaves and rejoins between the pick and the send could be emailed an item picked under the earlier membership. Fix in P1810: also require m.created_at >= _message_alert_joined_at(c.id, it.profile_id) in the live re-check. Droppable if P1810 drops the live re-check or ships with that bound.

---

## Purge spent and expired email stop tickets (P1815 follow-up)

**ID:** INBOX-490
**Date:** 2026-12-09
**Status:** proposed
**due:** month

P1815 mints one email_stop_tickets row per notification email, and nothing deletes used or expired rows (the expires_at index has no consumer yet). Add a scheduled delete of rows where used_at is set or expires_at is past, once message alerts (P1810) raise the volume. Droppable if P1810 never ships and reminder volume stays small.

---

## Flaky chat test: Mark as unread after a thread view (p1512) fails about 1 in 100 under load

**ID:** INBOX-491
**Date:** 2026-12-09
**Status:** proposed
**due:** week

`src/tests/p1512-chat-ui.test.tsx` › "freshness fixes › a cold chat -> thread -> Mark as unread ends unread: nothing reads the chat on the way out" failed 3 times in about 300 stressed runs of the file during P1814 (22 CPU burners plus 8 to 12 parallel runs; logs kept under the P1814 session scratchpad, diag and after rounds), at `findByRole('img'…)` inside `rowFor('Builders · General')` (~line 3423). Not diagnosed. At this rate it will fail about one push in a hundred, since the unit job is a required check. Done when its cause is found with the P1814 method (ordering trace under stress, fix the wait on the real precondition, 80 stressed runs clean, a control that still fails); droppable if the test is rewritten.

---

## Edit/Delete chat test (p1512) did not reproduce under stress; watch for a recurrence

**ID:** INBOX-492
**Date:** 2026-12-09
**Status:** proposed
**due:** month

P1814 could not reproduce the CI failure of `src/tests/p1512-chat-ui.test.tsx` › "offers Edit and Delete on my own message only; edit and delete call the service" (`findByText('better words')` empty after Save, staging CI 2026-12-09): 0 failures in 304 stressed single-file runs and 0 in one full-suite run under load (1375 files, 19576 tests, `--maxWorkers=2`). Code read: `chat-view-model.ts` keeps the later `editedAt` over the mock's original row, so a refetch overwrite looks unlikely; a CPU-starved default `findBy` wait is the remaining candidate. No code changed. A red push now prints the failing test name, so a recurrence is visible. Done when it recurs and is fixed at its cause; droppable if it does not fail again by 2027-01-15.

---

## P1814 review leftovers: ResizeObserver test stub fidelity and red-check guidance small items

**ID:** INBOX-493
**Date:** 2026-12-09
**Status:** proposed
**due:** month

Written down, not fixed, at P1814's review finish. (1) The ResizeObserver stub in `src/tests/p1512-chat-ui.test.tsx` (P1554 resize test) keeps every callback and its disconnect does nothing, so a future premature-disconnect regression in `MessageList` would not fail the test; a per-instance stub that drops targets on disconnect and fires only observers of the scroller closes it. (2) `scripts/lib-required-checks.sh` red-check guidance: the gh time bound signals gh only, not its process group (a grandchild holding the output pipe is unverified); escape stripping misses CSI parameters with ? or : (not seen in real logs); the printed fallback leaves the workflow name unquoted; the canary does not assert that every `rc_status == 2` site calls the helper; the canary's display line prints helper output unscrubbed on a regression run. Done when each is fixed or judged not worth it in one line; droppable if the files are rewritten.

---

## P1554 jump-down resize unit test fails under heavy machine load

**ID:** INBOX-494
**Date:** 2026-12-09
**Status:** proposed
**due:** week

src/tests/p1512-chat-ui.test.tsx "P1554: a window resized while scrolled up re-decides the jump-down button without a scroll" failed at line 1379 (findByTestId jump-down timed out) inside a pre-commit vitest-related run at load average about 108 on 2026-12-09, while the same file passed 216 of 216 run alone minutes later; the staged change was comment-only. Likely the default findBy timeout racing a slow re-render under load. Fix: make the re-decision observable without a wall-clock wait (await the ResizeObserver callback's state update, or raise that one findBy timeout with a comment). Droppable if it does not recur in a month of pre-commit runs.

---

## Make two wall-clock tests robust to machine load

**ID:** INBOX-495
**Date:** 2026-12-09
**Status:** proposed
**due:** week

Two load-sensitive tests blocked pre-commit on an unrelated branch at machine load 80-125: src/tests/p1659-audio-check-polarity.test.ts "a long transcript stays fast" (5000 ms wall-clock budget, measured 5259 and 5585 ms; passes alone) and src/tests/p1607-e2e-server-wide-detector.test.ts "on the REAL tree" (15 s vitest timeout; passes alone). Each block costs a full pre-commit rerun. Done when the first uses an operation-count or CPU-time bound and the second a timeout that holds under load; droppable if neither blocks a commit again within a month.

---

## P1815 follow-ups: small review findings set aside at FINISH

**ID:** INBOX-496
**Date:** 2026-12-09
**Status:** proposed
**due:** week

Review rounds on P1815 ended FINISH with these LOWs set aside, each verified true and none a wrong-result bug in normal use. mail-health: a DNS timeout reads as no DMARC (false alert, should exit 2); the could-not-run issue reads its reason from stdout, not stderr; orgDomain assumes a one-label suffix. Settings Emails: no loading state while the two reads resolve; a partial load shows the error line above live switches; the switch label text is not clickable. Stop page: already-off kinds show pre-checked with no "already off". sendEmail: a ticket mint failure is logged as a Mailgun failure. email-stop: the ticket give-back after a failed stop ignores its own error. Also: tests for starting-soon and removal-email stop paths; /day may read an in-progress mail-health run as not-run. Done when each is fixed or explicitly dropped; drop the lot if P1815 is reworked.

---

## P1815 stop page: pin the router dependency the ticket fix relies on

**ID:** INBOX-497
**Date:** 2026-12-09
**Status:** proposed
**due:** week

The /emails/stop fix keeps the ticket across the shell's remount by keying it to React Router's history.state.idx, an internal of the browser router. A router upgrade that renames it would silently bring back "every email link shows expired", and the unit test stubs history.state so it cannot catch that. Add a test that drives the real browser router, replaces the URL, and asserts idx is still a number. Also from the same review: going Back to the page after a completed stop shows "expired" (as before the fix), and promote-email.md's curl templates still show bare "Slava" and a text-only body against its own From and Format rules. Droppable if the remount itself is removed from the app shell.

---

## P1815 follow-ups from P1810: read the alert heartbeat in /day, and tell a refusal from a 5xx

**ID:** INBOX-498
**Date:** 2026-12-09
**Status:** proposed
**due:** month

P1810 (message alerts by email) depends on two P1815 changes. First, P1815's /day mail-health check should read message_alerts_health() (stale, failed_24h, unknown_24h); until it does, someone reads it by hand every day alerts are on. Second, P1815's sendEmail returns null for any non-2xx, so P1810 treats every provider error as unknown and never retries a real refusal; returning the status, or a 5xx sentinel, would let refusals be retried without risking a second copy. Droppable once P1815 does both, or if message alerts are withdrawn.

---

## Pre-existing src/App.tsx issues found by the P1810 review

**ID:** INBOX-499
**Date:** 2026-12-09
**Status:** proposed
**due:** month

A review of src/App.tsx (unchanged by P1810) raised issues in existing code, none fixed there. LetterRoute keeps resolved/notFound/offlineMiss when :id changes, so a second shortcode opened without leaving the route could redirect to the previous letter (no in-app link does this today). ChunkErrorBoundary sets originalError only in componentDidCatch; ChunkErrorFallback checks reachability once, never on reconnect, and has no rejection handler; the /chats/* stable key can leave the boundary stuck until a reload. Sentry.ErrorBoundary showDialog adds Sentry's dialog over ErrorFallback; two Refresh Page buttons are raw buttons without the design-system Button; the catch-all 404 always uses public chrome; OrgLegacyRedirect builds its target by string replace. Droppable item by item once each is checked and found not reachable.

---

## P1748 and P1813 both redefine get_my_chats: whichever ships second must merge both

**ID:** INBOX-500
**Date:** 2026-12-09
**Status:** proposed
**due:** week

P1813 (photos and videos in chat) redefines get_my_chats from main, which lacks P1748's meeting-chat branch; on shared TEST it replaced P1748's version, so P1748 integration test 1 (meeting titles in the chat list) fails there until both changes are merged. Done when the second of P1748 and P1813 to ship carries one get_my_chats with both the circle branch and P1813's change, and P1748 integration test 1 passes on TEST; droppable if either spec is abandoned.

---

## P1351 event-day header e2e fails on the event room page, on main too

**ID:** INBOX-501
**Date:** 2026-12-09
**Status:** proposed
**due:** week

e2e/p1351-header-contexts.spec.ts:262 ('signed in on the event day') times out waiting for the signed-in avatar on /events/<slug>/room. Reproduced 2026-12-09 on the P1794 branch twice and on a detached main checkout (control), same line, so it predates P1794. TEST's edge functions held other branches' undeployed code during the runs (P1312 'started-on-other-code'), which may be the cause; re-run after TEST is redeployed from main before diagnosing.

---

## Prerender js-on signed-in suite: 27 failures from TEST mirror-reply CORS

**ID:** INBOX-502
**Date:** 2026-12-09
**Status:** proposed
**due:** week

e2e/filled (p1765-js-on 'signed in', all 9 pages x 3 widths) failed 2026-12-09: TEST's mirror-reply function answers with Access-Control-Allow-Origin https://claritypledge.com to a localhost origin, and the plain and filled builds differ only in the preflight wording of that CORS error. Signed-out and address tests passed. Likely TEST holding another branch's function code (P1312 drift); re-run after a redeploy from main.

---

## Pin the clock in the p1757 same-day event form test (fails just after midnight)

**ID:** INBOX-503
**Date:** 2026-12-09
**Status:** proposed
**due:** week

src/tests/p1757-same-day-and-duplicate.test.tsx failed 2 tests ("Event must start in the future" not shown) in a pre-commit run that started at 00:04 local time; the same file passed 11/11 at 00:12 on main and on the P1787 branch. It builds a "past" time with localTime(), so it likely breaks in the minutes after local midnight. Done when the test pins the clock (vi.setSystemTime) and passes at 00:05; droppable if the test is removed.

---

## Fix the one-on-one call controls overflowing a 320 px screen

**ID:** INBOX-504
**Date:** 2026-12-10
**Status:** proposed
**due:** week

On a 320 px wide phone the call screen's control row overflows: Mute sits 20 px past the left edge (e2e/p1711-chat-calls.spec.ts, the "screenshots at 1280, 375 and 320 widths" test, fails with "chat-call-mute left edge at 320, Received -20"). Reproduced on main 276c0852c with main's own code, so it predates P1793; the row likely grew with the Share (P1780) or Pop out (P1796) button. Done when /create-bug then /fix makes that test pass again; droppable if a later layout change already fixed it (re-run the test first).

---

## Chat list call mark can stay green after an offline spell

**ID:** INBOX-537
**Date:** 2026-12-10
**Status:** proposed
**due:** week

The running-call map (useRunningCalls in src/app/contexts/call-provider.tsx) is fed only by live chat events, so a call that ends while this tab is offline stays in the map. The open chat's call control and (since P1793) the leave screen re-read their chat on resync, but ChatListCallMark for a chat that is not open keeps showing a running call until that chat is opened. Predates P1793. Done when a browser goes offline, the other side ends the call, and back online the chat-list mark clears without opening the chat; drop if the chat list re-reads calls on resync by then.

---

## See who is in a chat: members list from the chat header (meetings, groups, channels)

**ID:** INBOX-505
**Date:** 2026-12-10
**Status:** proposed
**due:** week

Founder UAT of P1748, 2026-12-10: pressing a meeting chat's title should show everyone in it, and the same is missing for groups and channels ("how can i see all people inside a given channel/group-chat/meeting-chat?"). No spec covers it; P1825 is admission only. Done when /create-spec files it for every chat kind.

---

## Clean up unregistered held guest accounts once P1809 ships

**ID:** INBOX-538
**Date:** 2026-12-10
**Status:** proposed
**due:** month

P1809 creates held (unregistered) accounts for meeting guests. Deferred: once held accounts exceed a few hundred, delete unregistered accounts unused for 30 days (30 is a placeholder, founder may change). Check the count monthly after P1809 ships.

---

## Settings page: notification settings fail to load; red "Withdraw my pledge"; "Show my reports" with no reports

**ID:** INBOX-506
**Date:** 2026-12-10
**Status:** proposed
**due:** week

Founder screenshots of /settings on a :6300 dev server (a different checkout than P1748's), 2026-12-10: (1) "Could not load all of your notification settings." with Try again, a real failure, needs /reproduce; (2) "Withdraw my pledge" is red text, founder asks whether it should be a blue button; (3) "Show my reports" shows when the person has no reports. (2) and (3) are [FOUNDER DECISION]. Done when (1) is reproduced or ruled environment-only and (2)/(3) are decided.

---

## "Fixed" was claimed from a probe of a different path; and an unshipped edge function on TEST is erased by every landing

**ID:** INBOX-507
**Date:** 2026-12-10
**Status:** proposed
**due:** week

P1748 UAT, 2026-12-10: the agent told the founder email invites were fixed after a `peek` call with a fake ticket answered 400. That proved only that the function booted at that moment; the founder's path is `send`, signed in, from Add people, and it failed in the founder's hands. Two causes, both found only by running the real path: (1) every main-tip deploy to TEST is a full deploy that prunes functions main lacks, so a branch's new function vanishes at each landing; (2) it also replaces `_shared`, so a branch's change there (here one `export`) is reverted. Proposed: before saying "fixed" on a user flow, run that flow (the same action, same signed-in role, in a browser or the same API call) immediately before handing over, and paste its result; and either let a landing deploy keep functions that an open worktree has deployed to TEST, or have `/push` warn which branch functions it is about to prune. Done when one of the two is decided and the other filed or dropped.

---

## Check phone auth_callback_failed in test-call event room against P1240/P1297

**ID:** INBOX-508
**Date:** 2026-12-11
**Status:** proposed
**due:** week

A phone user hit `auth_callback_failed` twice on 2026-12-10 in the test-call event room before Google sign-in worked. Check whether it matches P1240 (mobile session loss) or P1297 (signed-in user bounced to login on cold load), using Sentry/Mixpanel for that date. Filed 2026-12-11 during P1830 spec work.

Evidence 2026-12-14 (weekly insight): 5 auth_callback_failed events from 4 people in the week of 2026-12-07 (4 no_session, 1 profile_upsert_failed); all 4 also have a successful sign-in or a new account that week, so nobody was locked out. 2026-12-03 to 05 had 5 more. The profile_upsert_failed (2026-12-08 10:45 UTC, Edge on Android) came in the same second as three 'permission denied for function' Sentry errors (JAVASCRIPT-REACT-4E, 44, 42), which fits requests sent without a session (hypothesis, not proven). Sentry: JAVASCRIPT-REACT-31.

---

## Run edge-function Deno tests in some automation

**ID:** INBOX-509
**Date:** 2026-12-11
**Status:** proposed
**due:** month

Edge-function Deno tests (supabase/functions/**/*.test.ts) are never run by any automation: pre-commit runs only `deno check`, vitest excludes supabase/functions, and no workflow or script runs `deno test`. Found in the P1832 review: reverting email-stop-link.ts's `(x ?? d) || d` to `x ?? d` passes every gate and only a hand-run `deno test` catches it. Done when pre-commit (for staged supabase/functions files) or CI runs `deno test --config supabase/functions/deno.json -A`; droppable if edge-function tests move to a runner that already executes.

---

## Deploy-secret guard parser misses reads the P834 regex does not shape-match

**ID:** INBOX-510
**Date:** 2026-12-11
**Status:** proposed
**due:** month

Found in P1832 review round 4 (Codex), reproduced on main's parser: scripts/check-edge-function-secrets.sh drops Deno.env.get( 'X') with whitespace inside the parens (the read is neither required nor optional, so deploy preflight never checks that secret); classes ?? undefined and ?? null as optional; and a parse_functions loop whose pipeline returns sort's status lets an unreadable file vanish from the scan. Fix: tolerate whitespace around the argument, treat ?? undefined/null as required, and propagate find/awk failures; add a fixture per case to --self-test. Droppable if no edge function ever uses those forms (grep shows none today).

---

## Trim the notify-domain secret before treating it as set

**ID:** INBOX-511
**Date:** 2026-12-11
**Status:** proposed
**due:** month

A whitespace-only MAILGUN_DOMAIN_NOTIFY counts as set in domainForClass (_shared/email-stop-link.ts) and in send-message-alerts' production gate, so the alert pass would run and every send would fail at Mailgun instead of skipping with a 503. Pre-existing and unchanged by P1834, which promised no behaviour change; found in its review (Gemini). Fix: trim inside domainForClass and add a whitespace case to p1832-notify-domain.test.ts and alert-domain.test.ts. Droppable once the founder has set the notify domain and it is confirmed non-blank.

---

## Harden the P1834 canary's structural checks

**ID:** INBOX-512
**Date:** 2026-12-11
**Status:** proposed
**due:** month

Left after P1834's two review rounds (verdict FINISH, written down not fixed): check 4 in scripts/test-p1834-notify-domain-reads.sh still passes when the 503 gate is wrapped in a block comment whose inner lines have no leading star; control 3b does not assert preflight.fatal is empty or that email-stop still deploys; the single-reader check interpolates the checkout path into a sed pattern. Fix all three in one pass. Droppable if the send-message-alerts handler gets a behavioural test (exported handler, 503 asserted), which makes check 4 redundant.

---

## Run P1738 after-push phone checks on the Play build

**ID:** INBOX-513
**Date:** 2026-12-11
**Status:** proposed
**due:** week

Done 2026-12-14 on a Samsung phone with Play build 2: calls ring when the phone is locked, can be answered, and go on with the screen off; no Pricing in the menu. Still open: run the spec's "Checked after the push" section against claritypledge.com (links from mail, chat, calendar and Chrome; the banner; sign-in; payments) plus the call checks with a second phone, ticking each in features/done/2026-06-10/p1738_android_app_with_ringing_calls.md. Also get the founder's call on the banner: overlay the top nav or push the page down. Droppable if the Android app is withdrawn from Play.

---

## Check Play memory metrics before the 2027-02-15 Play requirement

**ID:** INBOX-514
**Date:** 2026-12-11
**Status:** proposed
**due:** month

After the Android app's public launch, open Play Console > Android vitals overview and check the daily P90 memory metrics (anonymous RSS plus swap, and bitmap) against Google's thresholds. On 2026-12-12 vitals had no data (internal track, 100 or fewer installs). The DEX rule is already settled: install size is 3.88 MB, so it is exempt. Done when the metrics are under the thresholds. Drop it if the app is withdrawn from Play.

---

## Turn on P1810 message alerts: Mailgun plan allows only one sending domain

**ID:** INBOX-515
**Date:** 2026-12-11
**Status:** proposed
**due:** week

P1810 is live with alerts switched off. Adding notify.claritypledge.com in Mailgun failed because the plan's limit is 1 domain (mg.claritypledge.com uses it). Decide: upgrade the plan (spec: Basic from about $15/month) so alerts get their own sending domain, or send alerts from mg. (shared reputation with event and sign-in mail; needs the code guard changed). After that: DNS records at the DNS host, MAILGUN_DOMAIN_NOTIFY and the vault send_message_alerts_url on prod, one test alert, then the switch. Droppable if message alerts are withdrawn.

---

## Make p1757 past-start tests clock-independent (fail just after midnight)

**ID:** INBOX-516
**Date:** 2026-12-11
**Status:** proposed
**due:** week

Two tests in src/tests/p1757-same-day-and-duplicate.test.tsx ("rejects a start 10 minutes ago", "moving the start into the past is rejected") fail when run just after local midnight: a start 10 minutes ago falls on the previous day. Reproduced on main, so it predates P1837. Done when the tests pin the clock with vi.setSystemTime and pass at 00:05.

---

## ship-check: warn when a branch migration re-creates a function main changed after the branch base

**ID:** INBOX-517
**Date:** 2026-12-12
**Status:** proposed
**due:** month

P1805 nearly reverted P1787's chat_call_issue_pass on prod: its migration re-created the function from a pre-P1787 body and ship-check only reports text clashes. A second case came the same day: P1805's repair dropped P1822's grace and Free call cap (on TEST only; restored in P1822). Reviews caught both before users were affected.

**Corrected 2026-12-14, founder decision: not now, no spec.** Do not build the version first filed here (flag functions main re-created after the merge base): replayed on both cases, it goes silent once the branch is rebased and missed P1822. Build this instead: ship-check warns when the branch's newest definition of a function has an earlier migration timestamp than main's newest definition. Replayed, it flags P1805 and P1822 even after a rebase and goes quiet once each was fixed. Known limits: it misses a newer-dated migration built from an old body (the P952 kind), so the compare-by-hand rule (decisions.md 2026-12-12, P1805) stays; the pattern occurs in 9 of 373 past cross-feature redefinitions and only 3 were matched to documented problems, so expect some false alarms.

Build it when an overwritten rule reaches users, or when reviews catch another case after 2026-12-14. Done when ship-check prints the warning on replays of both branches and stays quiet on their fixed tips. Drop if neither trigger has happened by the monthly review.

---

## /dev: try Playwright before recording an owed browser check

**ID:** INBOX-518
**Date:** 2026-12-12
**Status:** proposed
**due:** week

/dev step 3 records a box as owed when Chrome screenshots fail. On P1837 a Playwright run on test accounts then reached every owed state, found two visible defects that unit tests and review had missed, and showed P1800's browser test was broken by the change. Proposal: step 3 tries Playwright with test accounts first, and runs the existing e2e specs of the screens it changed. Needs the founder's approval because it edits a skill. Drop it if step 3 already does this.

---

## Founder wording for the P1837 group messages

**ID:** INBOX-519
**Date:** 2026-12-12
**Status:** proposed
**due:** week

P1837 shipped with placeholder copy, marked FOUNDER DECISION in src/app/pages/chat/group/group-copy.ts: the Leave title, daily-limit line, full-group note, already-in note, Members count and Creator. Also decide whether meeting chats should say Leave group (as now) or Leave chat. Done when the founder confirms or rewrites the lines and the markers are gone.

---


## Fix classify-dirty-files.sh dropping git-quoted filenames

**ID:** INBOX-521
**Date:** 2026-12-12
**Status:** proposed
**due:** week

scripts/classify-dirty-files.sh calls emit (near line 83) before it is defined, so git-quoted filenames print "emit: command not found" and are left out of the classification while it exits 0. Seen 2026-12-12 with three 0-byte stray files named "<path> <blob-hash>" (dated 2026-12-09, origin unknown, still in the tree). Done when those names are reported as UNKNOWN and the strays are removed or explained.

---

## Update the packages held back on 2026-12-14

**ID:** INBOX-524
**Date:** 2026-12-14
**Status:** proposed
**due:** month

The 2026-12-14 package update (fd5b4d95a) left these at old versions. Supabase client: done in P1848 (the 18 failures were test mocks and Node 20, now 22). React 19.3 plus Radix UI updates fail 9 more (p1508 snapshots, p1517, p1711 outside click). jsdom 27.4 with its cssstyle fails p1705. eslint-plugin-react-refresh 0.4.26 adds lint warnings. npm audit still shows 18, mostly needing major upgrades. Update one group at a time in a worktree with its own npm ci. Drop when the other three groups are updated or deliberately kept.

---

## Spec the Supabase CLI 3 upgrade and unpin it

**ID:** INBOX-525
**Date:** 2026-12-14
**Status:** proposed
**due:** month

The CLI is brew-pinned at 2.117.0. Per the v3 release notes, db push targets the local database unless given --remote (scripts/migrate.sh passes no target), functions deploy and secrets set need --yes when unattended, and config.toml [inbucket] must become [local_smtp]. Fix scripts and config first, then upgrade and prove a migration lands on TEST. Drop if the CLI is replaced.

---

<!-- Resolved 2026-12-14: "Seven browser tests fail on main: sign-up after a letter, landing page, nav label" — all seven tests updated with P1842; the sign-up check also found and fixed the Google sign-up bug, see decisions.md 2026-12-14 [technical] (P1842) -->

## Look at the P1840 fix inside the Android app once it is live

**ID:** INBOX-527
**Date:** 2026-12-14
**Status:** proposed
**due:** week

After the push that carries P1840, open the installed Android app on a phone: the menu should have no Pricing item, and a plan limit message should have no upgrade button. Checked so far only in a desktop browser with the app marker set. Done when seen on a phone.

---

## git-ops.sh claim should refuse a P-number another session already holds

**ID:** INBOX-528
**Date:** 2026-12-14
**Status:** proposed
**due:** week

On 2026-12-14 two sessions claimed P1840 five minutes apart with different slugs, and both built the fix. Nothing warned either one; the clash showed up only by chance, and then the ship gates refused because two branches matched. Make claim fail, naming the slot and session, when a live lock or an unmerged feature/pN-* or fix/pN-* branch already exists.

## The VPN tunnel drops long e2e runs against the self-hosted TEST server

**ID:** INBOX-520
**Date:** 2026-12-11
**Status:** proposed
**due:** week

Two P1799 serverwide e2e runs (20 min each) died on `fetch failed` / `ECONNABORTED` to the TEST host while the default route was the VPN tunnel (utun); the server answered between drops, and the same run passed with the VPN off. Fix: add the self-hosted TEST host to the VPN bypass list (pp infra doc on the VPN), or have the e2e lock print the route at start so the cause is named in the first line. Droppable once a full serverwide run passes with the VPN on.

---

## Tell the owners: a flaky P1536 test, and CallShare missing from main's exports

**ID:** INBOX-607
**Date:** 2026-12-11
**Status:** proposed
**due:** week

Seen during P1799's merge onto main: a P1536 test failed once and passed on rerun (flaky, not investigated), and CallShareStage imports `CallShare`, which main does not export, so `npx tsc --noEmit` reports an error on main itself (the Vite build still passes). Neither is P1799's code. Update 2026-12-12: main's `npx tsc --noEmit -p tsconfig.app.json` still reports CallShare missing from use-call's exports (checked after P1799's second rebase; type only, the build passes). Route each to its owning spec's session or file a bug spec.

---

## P1830: confirm the hidden-button report arrives in Mixpanel from the live site

**ID:** INBOX-529
**Date:** 2026-12-14
**Status:** proposed
**due:** week

After P1830 is pushed and live, make one visit on a real phone with a main button pushed out of view, then check in Mixpanel that primary_action_offscreen arrived once, with no room code or token in any property. Mixpanel never loads on localhost, so this is the only open proof. Evidence so far is in the P1830 done spec. Droppable once the event has been seen from any real phone.

---

## Founder answer needed: the /create-spec check proposed after P1830

**ID:** INBOX-530
**Date:** 2026-12-14
**Status:** proposed
**due:** week

Choose A or B. A (recommended): a question about how to build a large part also offers leaving it out, and names the other screen where the same activity runs. B: look for a newer decision that replaces the older screen and ask about it. See docs/decisions.md 2026-12-14, Before building a large part. Then edit the skill and remove the proposed label. Droppable if the founder declines both.

---

## Founder answer needed: CLAUDE.md and lean-canvas.md still present /live as the core product

**ID:** INBOX-531
**Date:** 2026-12-14
**Status:** proposed
**due:** week

The focus moved to meeting rooms and calls (decisions.md 2026-12-12, P1830). CLAUDE.md Reference Guide and the matching line in docs/lean-canvas.md still name /live. Draft new wording for the founder, then apply it through the claude-md gate and docs-strategy-update. Droppable if the founder wants /live kept as the description.

---

## Investigate meeting replays and write a spec (P1830 step 2)

**ID:** INBOX-532
**Date:** 2026-12-14
**Status:** proposed
**due:** week

Founder asked for this after P1830 ships. The meeting link page /m/:code turns recording off because the address holds a private code. Find the smallest way to get replays without leaking the code or changing how people join. P1825 already has ask-to-join, a waiting screen and host Admit. No building: first tell the founder in plain words what they get, what changes for users and what they must test. Droppable if the founder no longer wants replays.

---

## Check whether a call tile goes black with two separate devices

**ID:** INBOX-533
**Date:** 2026-12-14
**Status:** proposed
**due:** week

Reported 2026-12-14: a video tile turned black while a listening round point was being picked. Both accounts were on one computer and one camera, in two browser windows. Not reproduced on TEST with stand-in cameras (P1843). Repeat with the second person on a phone. A black tile there is a bug to file; no black tile closes this note.

---

## Run two letter tests that may still expect the old rating dialog

**ID:** INBOX-534
**Date:** 2026-12-14
**Status:** proposed
**due:** week

Found during P1842, not run. e2e/a11y/p696-accessibility.spec.ts (around line 153) looks for a "Rate this story" drawer, the screen that made the four p684 tests out of date; e2e/p719-reproduce.spec.ts covers the same step and may be affected too. Done when both pass or are updated with proof; droppable if the files are retired.

---

## A ring in a visible tab has no timed re-read of the call's state

**ID:** INBOX-539
**Date:** 2026-12-14
**Status:** proposed
**due:** week

While a one-on-one call rings, the caller's tab learns of the answer only from the live event or a channel resubscribe; nothing re-reads on a timer. P1847 looked for a call delayed this way and found none, so it was not changed. Add a bounded re-read (visible tab only, within the metered-services rules) if a caller with a visible window is seen connecting more than 5 s after the answer. Droppable if that has not been seen by the end of January 2027.

---

## The calls e2e expects an Attach dialog the chat panel no longer opens

**ID:** INBOX-540
**Date:** 2026-12-14
**Status:** proposed
**due:** week

e2e/p1711-chat-calls.spec.ts, "desktop: Chat opens the chat panel with the composer beside the call", waits for a dialog named Attach that never appears. It fails the same with and without the P1847 change. The file runs in order, so this also stops every later test in it. Find out whether the Attach button changed on purpose (then fix the test, with proof) or broke inside a call (then file a bug).

---

## Call bar tells the person transcribing that they themselves are transcribing

**ID:** INBOX-541
**Date:** 2026-12-14
**Status:** proposed
**due:** week

Seen in the P1846 live run at 375 px (New meeting, call shrunk after Clarify): for a moment the host who started transcription reads "{own name} is transcribing" in place of their own transcription bar. `use-call-transcribe.ts` says the line is for someone else. Done when a person never sees their own name there, or droppable if it cannot be reproduced.

---

## In a call at 375 px the transcribing person's name is cut to 16 px

**ID:** INBOX-542
**Date:** 2026-12-14
**Status:** proposed
**due:** week

e2e/p1711-chat-calls.spec.ts, "A starts transcribing in the call", expects more than 40 px of the starter's name in the bar at 375 px and gets 15.6. It fails the same with and without the P1847 change. Either give the name room or, if the new bar layout is intended, change the test with proof. Droppable once that test passes.

---

<!-- cleared by P1857 2026-12-18: "p1711-use-call-commit-gap: the control test sometimes fails on a busy machine" (INBOX-543), resolved: the join also waits for the call engine, loaded on first use; src/tests/p1711-use-call-commit-gap.test.tsx loads it before the test -->

## Act on Google's answer about the Android app

**ID:** INBOX-544
**Date:** 2026-12-14
**Status:** proposed
**due:** week

In review since 2026-12-14 (production, build 2, all countries). Google says usually within 7 days; the answer comes by mail to ops@ and in Play Console, Publishing overview. Approval publishes the app at once. Then: (1) on a phone that never had the app, get it from Play, check that Android's notification question appears after sign-in and that a call shows full screen while locked, (2) turn on the Google Play button of the app page (P1761). If Google refuses, file what it names. Done when both checks are made and the button is live.

---

## Read two weeks of app-open data after P1848 (not before 2026-12-28)

**ID:** INBOX-545
**Date:** 2026-12-14
**Status:** proposed
**due:** week

P1848 went live on 2026-12-14. In Mixpanel, check offline_strip_episode with cause "deadline" is 0, watch the share of "probe_silent", and report median and 90th percentile of app_open duration_ms per surface, plus the share of left and gave_up. Opens on 2026-12-14 so far: 53, all ended in content. Done when the numbers are in the P1848 spec; reopen the bug if any "deadline" episode exists. Drop if app_open is removed.

---

## Feed on a slow connection: three small display points from the P1848 visual check

**ID:** INBOX-546
**Date:** 2026-12-14
**Status:** proposed
**due:** month

Older than P1848, seen at narrow widths: the feed shows "Stories (0)" and "Points (0)" while nothing has loaded yet, "Couldn't load events" stands beside the "taking longer" message, and "Go to home" is a small touch target. Done when the counts stay hidden until known, one message shows, and the button is at least 40 px high. Drop if the feed page is redesigned.

---

## Opening a second letter short code inside the app keeps the first letter

**ID:** INBOX-547
**Date:** 2026-12-14
**Status:** proposed
**due:** month

Found while reading code in the P1848 review, not seen by a person: going from one letter short code to another without a page load keeps the first result. Reproduce first. Drop if no screen links from one short code to another.

---

## /ship: say that the signed-in live check opens a password dialog

**ID:** INBOX-548
**Date:** 2026-12-14
**Status:** proposed
**due:** month

Step 6c of /ship runs prod-smoke-test.mjs, which reads a locked key, but the step does not tell the agent to announce the dialog. In the P1848 ship it ran unannounced. Done when step 6c says to announce it first. Drop if the check stops needing the key.

---

## publish-run: ask public or hidden in the review gate, and give a scripted hidden event the long link

**ID:** INBOX-549
**Date:** 2026-12-14
**Status:** proposed
**due:** week

On 2026-12-14 a hike was published from the script in publish-run step 8 and was public for a few minutes before the founder said it should be hidden. The skill never asks, and its slug recipe (6 random characters) is the one for public events. The app gives a hidden event a 16-character random ending (P1603, hiddenSlugEnding). Proposed: step 7.5 states "public or hidden" with the draft, and step 8 sets is_hidden and the long ending when hidden. Needs the founder's ok because it edits a skill.

---

## Guest sign-up: small gaps from the P1809 review

**ID:** INBOX-550
**Date:** 2026-12-14
**Status:** proposed
**due:** month

After P1809 ships: let a guest correct a mistyped email after "We sent a link" without a reload; show the sign-up offer when dictation in Clarify is refused; say something useful when the mailed link is opened on another device. Droppable if guests rarely sign up.

---

## Count guest accounts monthly

**ID:** INBOX-551
**Date:** 2026-12-14
**Status:** proposed
**due:** month

P1809 leaves one held account per guest. Once it is live, count them each month; above about 300, decide on a clean-up of guests who never signed up. Droppable if P1809 does not ship.

---

## p1757 tests fail when the run crosses midnight

**ID:** INBOX-552
**Date:** 2026-12-14
**Status:** proposed
**due:** week

Two p1757 unit tests failed on 2026-12-15 only because the full suite ran past midnight; they pass on a rerun. Pin the clock in them. Droppable if already pinned.

---


## P1587: decide whether the font precache should hold only the first screen's fonts

**ID:** INBOX-554
**Date:** 2026-12-15
**Status:** proposed
**due:** month

The offline precache downloads about 2.8 MB of fonts on a first visit; the founder chose on 2026-12-15 to leave it out of the app-opening part. Done when a measured first visit decides keep or trim; droppable if first-visit data use is not a complaint by then.

---

## P1587: guard AbortSignal.timeout in the installed-launch network fallback

**ID:** INBOX-555
**Date:** 2026-12-15
**Status:** proposed
**due:** week

In the service worker's installed-launch rule, handlerDidError calls AbortSignal.timeout without the feature check its sibling requestWillFetch has, so on iOS before 16 a launch with no precached shell shows the browser error page. Reached only when an installed worker has no shell. Done when the fallback builds its signal only where the feature exists.

---

## P1587: show something while a tapped Links sheet or install drawer is still loading

**ID:** INBOX-556
**Date:** 2026-12-15
**Status:** proposed
**due:** week

These parts now load after opening; a tap during a slow download shows nothing for up to 15 s, then the retries run. Founder decision on the look and any words. Droppable if phone tests never show a noticeable wait.

---

## P1587: check whether a browser replays a failed part download until reload

**ID:** INBOX-557
**Date:** 2026-12-15
**Status:** proposed
**due:** month

A reviewer claimed some engines remember a failed dynamic import and never fetch it again in that page, which would leave a part unavailable until reload after a dropped connection on a first visit. Not reproduced. Done when tested in Chrome and Safari; droppable if neither caches the failure.

---

## Make the P1757 same-day test independent of the time of day

**ID:** INBOX-558
**Date:** 2026-12-15
**Status:** proposed
**due:** week

src/tests/p1757-same-day-and-duplicate.test.tsx fails in the first minutes after local midnight ("rejects a start 10 minutes ago" and "moving the start into the past is rejected": ten minutes ago lands on the previous day). It blocked two commits on 2026-12-15 between 00:00 and 00:14 and passed on retry. Fix the test to use a fixed clock. Droppable if the test is rewritten or removed by other work.

---

## A recording whose join failed and then worked shows the old message until the chat is reopened

**ID:** INBOX-559
**Date:** 2026-12-16
**Status:** proposed
**due:** month

The chat stops re-reading the recordings once the only unfinished one is "failed", but the server tries a failed join again after 30 minutes or more. Someone who keeps the chat open keeps seeing "This recording couldn't be put together." although Download is ready. Found in P1853's review; older than P1853 (P1799, stillOpen in src/app/pages/chat/call/use-call-recordings.ts). Done when an open, visible chat picks up the recovered video; droppable if failed joins stay this rare.

---

## Dark mode: the loading screen leaves a strip at the right edge

**ID:** INBOX-560
**Date:** 2026-12-16
**Status:** proposed
**due:** month

Found by visual QA of P1587 at phone width; older than P1587. In dark mode the loading screen in index.html does not cover the right edge, so a narrow strip of another colour shows while the main file downloads. Done when the loader covers the full width in dark and light mode at 320 and 375 px; droppable if the loading screen is replaced.

---


## Page speed, for P1854: what still slows a first visit after P1587

**ID:** INBOX-562
**Date:** 2026-12-16
**Status:** proposed
**due:** month

Measured on production 2026-12-16 (slow 4G, first visit to /feed). Right after the app starts, about 310 KB that the page does not need at once competes with its data: the Inter font (225 KB), session replay (43 KB, meant to wait until the page is quiet) and the call overlays (44 KB). Also, 1 of 3 first visits on very weak internet (400 kbit/s) showed the needs-connection screen while online; the measurement did not record whether it said "offline" (P1848 forbids that) or "taking longer than usual" (allowed). Done when P1854 has weighed both; droppable if its own baseline shows neither.

---

## Schedule in calendar is cut off on a phone held sideways

**ID:** INBOX-563
**Date:** 2026-12-16
**Status:** proposed
**due:** week

Seen on a real Android phone during P1852: in landscape (274 px of visible height) the Schedule in calendar dialog is taller than the screen, so its title, X and Copy link are out of reach; the calendar rows still work. Likely fix: let the dialog scroll within the visible height, and check the other dialogs built on the same base. Done when every part is reachable at that height. Droppable if phones held sideways are not supported.

---

<!-- Resolved 2026-12-16: "Turn on phone alerts (P1812) on production" — on since 10:13 UTC, message and call alerts seen on the Android phone; see the P1812 spec -->

## The review gate flags a file in a worktree slot another session now owns

**ID:** INBOX-565
**Date:** 2026-12-16
**Status:** proposed
**due:** week

On 2026-12-16 the Stop hook's review gate (verify-before-stop.py, unreviewed_edits) blocked the P1812 session twice over w11/vite.config.ts. P1812 had shipped and released w11, P1587 had claimed it, and the file there was no longer P1812's. The slot gate in the same hook already skips a slot re-claimed after the session's last write; the review gate does not. Likely fix: apply that same check to edited paths under .claude/worktrees. Done when a re-claimed slot no longer blocks the earlier session; drop it if it has not recurred in a month.

---

## Day page: decide on the P1471 parts P1860 left out

**ID:** INBOX-566
**Date:** 2026-12-16
**Status:** proposed
**due:** month

P1860 replaced P1471 but did not build four small parts of it: the tint on Accept, an empty Start fixing button, R5, and the wording of Fit. Look at the new Day page after two weeks of runs; build only what still bothers the founder. Drop it if nobody misses them.

---

## Weekly to-do cards recommend the founder for routine closes

**ID:** INBOX-567
**Date:** 2026-12-16
**Status:** proposed
**due:** month

Found while building P1860. Cards the weekly run files for routine closing work recommend an answer only the founder can give, so each takes a card of its own on the Day page although an agent could do it. Change what the weekly producer recommends for those. Drop it if founder cards stay under 10 per run.

---

## Three Kanban tests fail under machine load

**ID:** INBOX-568
**Date:** 2026-12-16
**Status:** proposed
**due:** month

Found in P1860's full runs. GET /api/features (opportunities test) and /api/open (security test) take about 4 of their 5 allowed seconds, and the P1759 worktrees test requires an answer within 200 ms. With several sessions running they fail, and pass alone. Make them faster or stop timing them. Drop it if they have not failed for a month.

---

## The P1604 chat banner test fails on a slow machine

**ID:** INBOX-569
**Date:** 2026-12-16
**Status:** proposed
**due:** month

src/tests/p1604-chat-banner.test.tsx reads the hint as soon as it exists, before the chat name has loaded, so under load it sees "this chat" instead of the name and blocks commits (seen 2026-12-16, passes alone). Done when it waits for the link with the chat's name before comparing; drop it if the banner is rewritten.

---

## Check phone alerts (P1812) on an iPhone once P1816 ships

**ID:** INBOX-570
**Date:** 2026-12-16
**Status:** proposed
**due:** month

Phone alerts (P1812) are on in production since 2026-12-16 and checked on an Android phone only. Once P1816 ships, open the site from the Home Screen of an iPhone, allow alerts, then send it one message and one call. Two P1812 criteria were shipped unseen on this condition. Done when both alerts show and a push for the chat open in front does not end the registration; drop it if P1816 is dropped.

---

## Fix the grep -q pipeline in check-schema-ready that can skip the edited-migration check

**ID:** INBOX-571
**Date:** 2026-12-16
**Status:** proposed
**due:** week

`scripts/check-schema-ready.sh` line 240 pipes `printf` into `grep -qxF "$V" || continue` under pipefail; the /push of 2026-12-16 printed "printf: write error: Broken pipe" there. On a match the pipeline can read as failed, which skips that file's edited-after-applied check. Read from a process substitution instead and check the script's other such pipelines; drop this only if a test shows the pipeline cannot return non-zero on a match.

---

## Day page: small findings left after P1860

**ID:** INBOX-572
**Date:** 2026-12-16
**Status:** proposed
**due:** week

Left as small when P1860 shipped (ten review rounds, founder's waiver). None loses an answer or a story on its own.
- Owed: look at the bottom bar on a real phone (two rows at 375px). Emulation does not model the browser toolbar (P1830).
- Park, then a page reload, then Undo: the note typed before the Park is not given back.
- An empty note box closes only with Park or a reload. "Bring back" from the agent card stays on the agent card.
- The number on Start fixing can be off by one while a Park, Undo or story is being saved.
- "Accept & next" can land on a card whose answer is still being saved.
- Emptying a story during its own save: after a failure it needs another edit or Start fixing.
- Two causes inside one check give the same heading. On a phone the folded "Not working" row has no icon, and "All 0 answered" can show.
- Tries sent under a renamed label are not counted once the old report is gone. A raw `ask` answer without a question mark counts as a try (the page never sends one).
- "Accept it" ends early when a suite's total changes ("3 of 412" to "3 of 413"): it shows the card, the safe side.
- The terminal detail says "false" where the page says "false alarm".

---

## Close P1471, replaced by P1860 and never built

**ID:** INBOX-573
**Date:** 2026-12-16
**Status:** proposed
**due:** week

P1471 has `superseded_by: p1860` and nothing left to build. Add `withdrawn: 2026-12-16` to it, push, then `/ship p1471` (the administrative close reads the label from origin/main).

---

## Two hike texts to shorten after P1855

**ID:** INBOX-574
**Date:** 2026-12-16
**Status:** proposed
**due:** week

(1) Founder, 2026-12-16: "Required for this hike." is enough; drop "You'll do it at the meeting point." (`HIKE_REQUIRED_AT_EVENT` in `src/app/prototypes/events/components/hike-copy.ts`, asserted in `src/tests/p1675-r19-when-event.test.ts`).
(2) NOT decided, ask first: should the hike emails also drop "Please come at {time}" and the calendar entry that starts 15 minutes early (`supabase/functions/_shared`, `hikeArrivalLine`)? P1855 removed both from the site. In the email the line tells people who chose to do the introduction at the meeting point when to come. Needs a function deploy.

---

## Check the first real call_quality records in Mixpanel (P1862)

**ID:** INBOX-575
**Date:** 2026-12-16
**Status:** proposed
**due:** week

Live since 2026-12-16; no record existed yet that day. After the next real call, look for one call_quality event per person with plausible values (docs/technical/analytics.md lists them). Done when one real call shows both records; if a call took place and nothing arrived, open a bug.

---

## Leave is partly cut off in the call controls at 320 px

**ID:** INBOX-576
**Date:** 2026-12-16
**Status:** proposed
**due:** month

Seen during the P1862 visual check: at a 320 px wide screen the call control row runs past the right edge and Leave is partly cut. It was there before P1862 (CallControls.tsx untouched). Drop if 320 px phones are not supported for calls.

---

## Two-person call test fails on its last check after going offline

**ID:** INBOX-577
**Date:** 2026-12-16
**Status:** proposed
**due:** week

`e2e/p1711-chat-calls.spec.ts`, "A goes offline while minimised": Rejoin works, but the final "no unexpected console errors" check failed in 2 of 2 runs (one on matching TEST functions) because background polls log "Failed to fetch" while the test has the network cut (`get_call_recording_live`, listening-game `loadState`). Decide whether those polls should stay quiet while offline, or the test's allowed-offline list should name them. Done when the test passes on main.

---

## P1632: story drafts sometimes reuse an owner sentence word for word

**ID:** INBOX-578
**Date:** 2026-12-17
**Status:** proposed
**due:** month

Decisions 30 and 32 ask stories in fresh words; the founder shipped P1632 as is on 2026-12-17 while drafts sometimes repeat an owner sentence. Fix with a stricter story prompt or a check that rewrites any run of 8 or more words copied from the owner's lines, measured on the 10-input real-model set (e2e/p1632-real-files.spec.ts). Droppable if owners do not mind or edit these lines themselves.

---

## P1632: three minor review points on long-answer dictation

**ID:** INBOX-579
**Date:** 2026-12-17
**Status:** proposed
**due:** month

From P1632 review rounds 3 and 4, all judged minor: keep the dictation cap on the saved origin rather than in the hook; clamp fieldMax for a zero or negative limit; add one test combining tag pills with the 10,000 cap. Droppable if the Composer dictation code is rewritten first.

---

## Find why the P1632 build and ship path let a duplicate-block ratchet regression through

**ID:** INBOX-580
**Date:** 2026-12-17
**Status:** proposed
**due:** week

The P1632 commits reached /push step 2.2 with 2 code-shape findings: a 10-line duplicated complete-run block in clarify-draft guess-run.ts and story-run.ts, fixed on main in 242b3a1d4 (a second session fixed it while /push was running; the /push fix lane P1869 was abandoned as redundant). Neither the build-time hook nor /ship gate 3.8 caught it. Likely cause, unchecked: the ratchet judged each commit alone, while storeGuess and storeStory were added in separate commits, so only the whole push range showed the duplicate. Droppable if gate 3.8 is shown to judge the whole branch range already.

---

## Spec a better meeting waiting page

**ID:** INBOX-581
**Date:** 2026-12-17
**Status:** proposed
**due:** week

The founder, on seeing "Please wait until a meeting host brings you into the call" (P1825's page, a copy of Google Meet's) on 2026-12-17: "were we not supposed to improve this design? I thought we had better." The founder said yes to it being its own spec. P1857 leaves the lobby out, and P1809 changes the same meeting pages, so write it once P1809 has shipped. Done when /create-spec has filed it; droppable if P1809 or another spec already redesigns the waiting page.

---

## Diagnose the unit-test job failing on an unhandled supabase.channel error

**ID:** INBOX-582
**Date:** 2026-12-17
**Status:** proposed
**due:** week

The CI unit-test job exits 1 although all 22051 tests pass, because vitest catches an unhandled "TypeError: supabase.channel is not a function" thrown from a timer in src/app/data/live-point-positions.ts (syncChannel, line 295) while src/tests/p1632-client-buttons.test.tsx runs. Seen 2026-12-17 on main at 32910b019 (run 50016738334, red; the staging run for the same commit an hour earlier was green) and twice on the staging branch for 59ec555e6 (runs 50024469591 and 50030823855, identical), so it blocks every /push to main until fixed. Likely cause, untested: the test's supabase mock has no channel() and a timer left by the P1772 live positions code fires after the test ends; drop this note if a later CI run on main is green with no change to either file.

---

## Fix flaky p1632-client-buttons test (timer outlives teardown)

**ID:** INBOX-583
**Date:** 2026-12-17
**Status:** proposed
**due:** week

src/tests/p1632-client-buttons.test.tsx leaves a LivePointPositions timer running after teardown; it calls subscribeToPositions on a mocked supabase with no .channel, giving "TypeError: supabase.channel is not a function" (live-point-positions-service.ts:75). Reproduced in 1 of 2 isolated runs; it blocked one pre-commit run as "1 error" with every test passing. Done when the timer stops on unmount or the mock has .channel; droppable if the test is rewritten or removed.

---

## Flaky unit test p887-reproduce: live positions timer fires after its mock is gone

**ID:** INBOX-584
**Date:** 2026-12-17
**Status:** proposed
**due:** week

Under load (1 worker, 2026-12-17 P1871 commit) the pre-commit unit run failed once with an uncaught "supabase.channel is not a function" from LivePointPositions.syncChannel (src/app/data/live-point-positions.ts:266/295), a timer that outlives the test's supabase mock; src/tests/p887-reproduce.test.ts passed 17/17 twice alone. Fix: clear the resync timer on teardown or fake timers in that test. Done when the leak is closed; droppable if it never recurs in a month.

---

## P1868 follow-up: score one German call, then decide the live-text switch (by 2027-01-17)

**ID:** INBOX-585
**Date:** 2026-12-17
**Status:** proposed
**due:** week

P1868 shipped the joint fix (English held-out: live 11.6% errors vs cleanup 13.3%, 7.2 doubled words per 20 min). Founder postponed the rest: score the next own German call (keep audio locally, delete after scoring), check P1861 Decision Criterion 2 (2% limit) on new recordings, then the founder decides the switch; the four P1861 acceptance criteria move here too. If not decided by 2027-01-17, delete the shortcut (founder rule). Droppable only by that decision.

---

## Pin the clock in P1757's same-day tests: two fail in the ten minutes after local midnight

**ID:** INBOX-586
**Date:** 2026-12-17
**Status:** proposed
**due:** week

In src/tests/p1757-same-day-and-duplicate.test.tsx, "rejects a start 10 minutes ago with the message" and "moving the start into the past is rejected" expect "Event must be now or in the future", but between local 00:00 and 00:10 a start 10 minutes ago falls on yesterday's date, which the same-day rule treats differently. Seen 2026-12-18 at 00:05 local (UTC+7): 2 failed, 9 passed; the same code under TZ=UTC passed 11 of 11. Done when the tests pin the clock (vi.setSystemTime) or the form's same-day rule is corrected, whichever is wrong; droppable if P1757's same-day rule is removed.

---

<!-- cleared by P1857 2026-12-18: "P1711 useCall commit-gap test fails on main: the control case never reaches the microphone" (INBOX-587), resolved: the join also waits for the call engine, loaded on first use; src/tests/p1711-use-call-commit-gap.test.tsx loads it before the test -->

## P1632: hourly Clarify sweep stops for everyone when a file thread was hidden by an admin

**ID:** INBOX-588
**Date:** 2026-12-17
**Status:** proposed
**due:** week

Found in the P1521 review, already on main: the hourly Clarify source sweep (_clarify_source_expire) rewrites a file thread root's forward_snapshot before deleting the source. If an administrator has hidden that root (P1763), the moderation guard refuses the update (42501), the error is not caught inside the per-owner block, and the whole run rolls back, so nothing expires for anybody until the root is restored. Done when the sweep skips or handles a hidden root (test: a file source whose root is admin-removed, then run the sweep); droppable if P1632 stops rewriting the root snapshot.

---

## A hidden window reads the recording state when it joins a call: p1847's own test fails since P1799

**ID:** INBOX-589
**Date:** 2026-12-18
**Status:** proposed
**due:** week

e2e/p1847-hidden-window-call.spec.ts, "A calls B, A's window minimised while it rings", expects a hidden window to ask only for its call pass (docs/technical/metered-services.md, rule 3). Run on TEST on 2026-12-18 it also saw two get_call_recording_live and one get_chat_live_transcription: one-time reads at the join, not a repeating one. They come from use-recording-join-notice.ts and use-call-recording.ts (P1799, landed on main a day after P1847); found on the P1857 branch, whose copies of those files equal main's, and not yet run on main itself. The call connects and the other 11 tests pass. Done when the reads are either allowed by name in rule 3 and the test, or skipped while hidden; droppable if rule 3 is dropped.

---


## e2e runs that skipped everything end as a success

**ID:** INBOX-591
**Date:** 2026-12-18
**Status:** proposed
**due:** month

Opt-in live suites (P1809_LIVE=1, P1825_LIVE=1, P1846_LIVE=1) print "skipped" and exit 0 without their switch, so a suite that never ran reads as green. On P1857 a guest step broken by the redesign was found only when the switch was set by hand. Proposed, not confirmed by the founder: e2e/reporters/infra-cascade.ts (already loaded in playwright.config.ts) prints "NOT RUN: <file>" for each fully skipped file and fails the run when at least one test was skipped and none executed; never on --list; unit cases in src/tests/p1234-infra-cascade.test.ts. That a reporter may override the exit code is from Playwright's types, untested. Droppable if the founder prefers reading the skipped count.

---

## Support (Help) box: let members dictate their question

**ID:** INBOX-592
**Date:** 2026-12-18
**Status:** proposed
**due:** month

The founder asked on 2026-12-18, trying P1555, why Help does not take voice like the chat does. Agreed: add the chat's dictation (DictationControls, use-composer-dictation) to the support box after ship, as text only. Forwarded messages, photos and Clarify stay out. The privacy page must name the transcription step first. Done when a member can dictate a question on /support and the privacy row says so. Drop if Support is withdrawn (P1879).

---

## p1799-studio-recording e2e: the Stop question sometimes does not open

**ID:** INBOX-593
**Date:** 2026-12-18
**Status:** proposed
**due:** month

e2e/p1799-studio-recording.spec.ts, "A records a call with B", on the P1857 branch on 2026-12-18: the Stop press on B's recording label landed, but the question "This stops the recording for everyone. Stop?" never showed within 5 s and the label was folded again in the picture. The next run of the same test passed, and the recording code is unchanged by round 5. Not diagnosed. One thing to check: whether the label can fold away between the press and the question, which a person could also hit. Done when the cause is named, or drop if ten runs in a row pass.

---

<!-- Resolved 2026-12-19: support-agent got its deno.json and deployed to prod at ae63cd807 — see P1886 -->

## Delete "Ask the team" emails 12 months after they were answered

**ID:** INBOX-595
**Date:** 2026-12-19
**Status:** proposed
**due:** month

The privacy policy says messages sent with "Ask the team" are deleted 12 months after we answered (founder, 2026-12-19, P1879). Nothing deletes them from the support mailbox yet. The first deletion falls due 12 months after the first answer, so not before December 2027. Done when a scheduled step deletes answered requests and our replies at 12 months, and a test message older than that is seen deleted while a newer one stays. Drop if Support is withdrawn, or if the retention text changes.

---

## The host's plan notice counts down for people who already left the call

**ID:** INBOX-596
**Date:** 2026-12-19
**Status:** proposed
**due:** week

On a free host's call, "The call will end for {name} in m:ss" stays on screen after that person has left (seen in P1857's test calls on TEST). The server's plan state still lists them under `grace`, and `call-plan-banner-model.ts` shows every name in that list. Done when a person who left is gone from the notice within one read of the plan state, with a test for someone who leaves and comes back inside the time. Drop if the group-call limit for free hosts is removed.

---

## Decide whether a story can be published while its point stays private

**ID:** INBOX-598
**Date:** 2026-12-21
**Status:** proposed
**due:** month

Founder question from P1857 round 7: in a call, Your Mirror makes a point, then a story linked to it, and today the point must be published before the story. Should a person be able to publish only the story and keep its point private? The catch is that others would see a story linking to a point they cannot open, so either publishing the story also publishes the point, or the story goes out without the link. Needs a short spec about sharing rules, not the call screen; droppable if nobody asks for it again within a month.

---

## On a phone, the tonight's-event banner covers the bottom of the room page's transcript

**ID:** INBOX-599
**Date:** 2026-12-21
**Status:** proposed
**due:** week

On an event day the bottom navigation on a phone adds the tonight's-event line (tonights-event-cta, 40 px) above its tabs, and the transcribe room page leaves room only for the tabs, so the last 40 px of the transcript sit under it. Found by e2e/p1711-chat-calls.spec.ts, "the bar over the running and ended room", at 375 px: transcribe-chat's bottom is covered by tonights-event-cta. It fails only on days TEST has an event. Not caused by P1857 (no round 7 file touches the banner). Done when the page leaves room for the line, or the line is hidden on the room page; droppable if the room page leaves the bottom navigation.

2026-12-22 (P1857): the events that show the line on TEST are leftovers of test runs (INBOX-407), and the line shows only from 1 hour before such an event until 3 hours after its end. The page's gap: the layout keeps 7.5rem free for the line, the room frame a fixed 5rem (`transcribe-room-frame.tsx`). The 12 tests after this one in p1711-chat-calls.spec.ts do not run when it fails; `--grep-invert` on its title runs them.

---

## p1787-call-limits test 2 fails on TEST: a long event's call pass ends at start + 100 minutes, not 180

**ID:** INBOX-600
**Date:** 2026-12-21
**Status:** proposed
**due:** week

e2e/integration/p1787-call-limits.spec.ts, test 2 ("a long event ends at start + 180, a short one at its end + 15"), fails on TEST in both attempts: for an event that started 10 minutes ago and lasts 240 minutes, chat_call_issue_pass returns ends_at at start + 100 minutes, 80 minutes short of the 180 P1787 set. Found by P1857 round 7's integration run; P1857 changes no call-pass function (its migrations never mention it). Check whether TEST's live chat_call_issue_pass matches the newest migration that defines it, and whether a later change (P1805, P1822, P1809 re-created it) cut the length. Done when the test passes or the 100 is found to be intended and the test is updated with the reason.

---

## A chat jump keeps paging back for its message after the tab is hidden

**ID:** INBOX-601
**Date:** 2026-12-21
**Status:** proposed
**due:** week

use-conversation.ts ensureLoaded (P1786) pages back up to 20 times (50 rows each) for a jump target and checks only that the view is current, so a tab hidden mid-jump keeps reading history (metered-services rule 3: no reads from hidden tabs). Found by P1857 round 7's review round 9; more jumps reach it since "Open meeting chat" opens an exact card. Done when the loop waits for the tab to be visible before each next page and resumes only if the jump is still current, with a test; droppable if jumps are bounded to one page.

---

## Fix p1512-chat-live: Clarify on a message never shows the mirror's composer (fails on main too)

**ID:** INBOX-602
**Date:** 2026-12-21
**Status:** proposed
**due:** week

e2e/p1512-chat-live.spec.ts, "Clarify copies the message into A mirror only" (line 356), waits 30 s for the textbox "Write to your mirror" to be focused and finds none, so the 7 serial tests after it never run. Reproduced on main's code at 2d61adaf4 on 2026-12-22 as the control for P1857 round 7's suite run, which fails the same way (7 passed, 1 failed, 7 did not run on both). Done when the file runs green on main; droppable if the file is retired.

---

## P1857 review round 13: four MEDIUM call-chat findings left open to let the review converge

**ID:** INBOX-603
**Date:** 2026-12-21
**Status:** proposed
**due:** week

Left open after P1857 round 7's review round 13, when the policy became "fix HIGH only". (1) "Open meeting chat" keeps its target for 30 s only (PUBLISHED_WAIT_MS in call-chat-focus.ts), so a chat load that stalls or is retried past that opens at the newest message instead of the story's card. (2) The stop-recording question is now one stable dialog in CallActivityLabels, so a stop that settles after a second recording started and its question opened can carry the first stop's busy state and close the second question; key the dialog by recording id. (3) A jump to a card near the top of the loaded list can trigger the list's own auto page-back (onScroll under TOP_LOAD_PX) during the hold; consider skipping auto page-back while holding. (4) The round 7 walk presses "Open meeting chat" at 320 px only, not 375. Done when each is fixed or judged not worth it; droppable if the call chat is redesigned.

---

## A chat jump still paging back is not ended by a retried send or a canvas-thread reply (P1857 review round 18)

**ID:** INBOX-604
**Date:** 2026-12-21
**Status:** proposed
**due:** week

P1857 round 7 ends a chat jump that is still paging back when the reader sends, but only when the send shows as a local row at the tail (src/app/pages/chat/MessageList.tsx, the follow branch). Two sends do not: Retry on a failed send (it updates the same local row, then its confirmation arrives as a server row), and a reply in a canvas thread (ThreadPanel sends through sendCanvasWorkspaceMessage with no local row). In both, the jump's page can arrive after the send and pull the sent message out of view. Neither is worse than main, which never ended a paging jump on a send. Fix: the composer tells its list a send happened (covering retry and the canvas route), with a test for each. Drop if nobody reports a list jumping away right after a send.

---

## Measure how late a watcher's window shows a listening round (P1857 review round 20)

**ID:** INBOX-605
**Date:** 2026-12-22
**Status:** proposed
**due:** week

e2e/p1857-calm-call-screen.spec.ts, "D3, D5": the third person's window (a watcher) failed once in 3 runs to show the round's pair large within 5 s of the pair's own windows showing the round; the check now waits 20 s like the rest of the test's cross-window waits. A real watcher whose screen lags 5 to 19 s behind would pass it. Measure the delay from the pair's 6/10 to the watcher's pinned tiles over about 10 runs (log both timestamps), and sweep the file for other first checks on a second window that wait only 5 s. Drop if the delay is under 2 s in every run.

---

## Saved RSVPs are undercounted in Mixpanel

**ID:** INBOX-608
**Date:** 2026-12-22
**Status:** proposed
**due:** month

Between 2026-12-08 and 2026-12-12 the live database saved 22 RSVPs while Mixpanel recorded about 4 `event_rsvp_completed`; the one saved on 2026-12-18 was not recorded at all. The weekly read therefore reported "0 saved" for a week that had one. Find which path does not call `trackRsvpCompleted` (or whether ad blockers explain it), or have the weekly read count saved RSVPs from the database. Done when both numbers agree for one week.

---

## Nothing runs the Day page browser tests

**ID:** INBOX-610
**Date:** 2026-12-22
**Status:** proposed
**due:** month

P1883 (2026-12-18) made the Kanban menu start collapsed on a phone. About 40 of the 198 Day page browser tests could no longer open the page and failed on main for four days; it was found only because P1717 ran the suite by hand (repaired there, in `tools/kanban/e2e-day/sidebar.ts`). No npm script, CI job or commit check calls `tools/kanban/playwright.day.config.ts`. Fix: run it when a commit touches `tools/kanban/src` or `tools/kanban/server`. It takes about two minutes in four parts (`--fully-parallel --shard=n/4 --workers=1`, each with its own `DAY_E2E_PORT_BASE` and `DAY_E2E_DIR`; without `--fully-parallel` one part gets every test). Done when a broken Day test stops such a commit.

---

## Four new features have no usage event of their own

**ID:** INBOX-609
**Date:** 2026-12-22
**Status:** proposed
**due:** month

Weekly event check, 2026-12-22: searching the event names sent from `src/` found none for phone alerts (P1812), call recording (P1799), hike rides (P1811, P1855) or tagging a person with @ (P1521). We cannot see whether anyone uses them. Check for a server-side count first, then add one event each and list them in `docs/technical/analytics.md`.

---

## Realtime drops events after a burst of chat messages, and a listening round never re-reads

**ID:** INBOX-611
**Date:** 2026-12-22
**Status:** proposed
**due:** week

Measured on TEST on 2026-12-22 (P1857): 60 chat messages in one insert, with 4 people connected and 62 subscriptions, kept the realtime change query busy for over 14 s, until it was dropped. Every event waiting then was lost for everyone, a new listening round among them, while each browser stayed "subscribed", so nothing re-read: the person asked never saw the request. The cost grows with messages times subscribers. Check (1) what one message costs with 50 to 100 people connected on prod (event night), and whether the chat_messages read rule can be made cheaper, and (2) whether a pending request should be re-read by the person asked, as use-missing-check.ts does for a running round's numbers. Done when both are measured or built; droppable if one message with 100 people connected takes under 1 s.

---

## e2e/p1733-clarify-topics fails on main: the press's draft card is no longer shown beside the topic choices

**ID:** INBOX-612
**Date:** 2026-12-22
**Status:** proposed
**due:** week

The first test waits for the draft card of the press (line 167) and never finds it; the page shows "Which one do you mean?" with the topics instead. Seen 2026-12-23 on main and on the P1857 branch at the same line. Likely since P1632 (2026-12-17) shows the choices first. Confirm that this is meant, then bring the test up to it; drop when it passes on main.

---

## e2e/p1862-connection-bars: the sent_loss_max_pct check depends on luck

**ID:** INBOX-613
**Date:** 2026-12-22
**Status:** proposed
**due:** month

With 45 % simulated loss the call's own record measured 2.3 % in one run and 11.7 % in the next, and the test wants more than 5. Everything about the bars passed in both (2026-12-23). Keep the loss on until the record itself has seen more than 5 %, instead of a fixed sequence. Drop if it does not fail again in a month.

---

## Fix 9 Tools-menu and header e2e tests that fail on main

**ID:** INBOX-614
**Date:** 2026-12-23
**Status:** proposed
**due:** week

Seen 2026-12-23 while fixing P1905, on self-hosted TEST: p1179-links-menu (4), p1179-links-navigation:203, p1323-links-menu-surfaces (:90, :255, :355) and p1351-header-contexts:246 fail on unchanged main, mostly "Links trigger not found" plus one desktop popover anchoring assertion. Done when they pass or the stale assertions are retired; drop if they pass on a rerun on an idle machine.

---

## decisions.md 2026-04-13 drawer overlay rule no longer matches the code

**ID:** INBOX-615
**Date:** 2026-12-23
**Status:** proposed
**due:** week

The entry says drawer.tsx adds pointer-events-none to transparent overlays; commit 0641cf899 (2026-04-12) removed it. Seen during P1905, behavior on the live rating drawers unchanged. Done when the entry carries a reversal line or the code carries the rule again; drop if the rating drawers no longer use a transparent overlay.

---

## Swipe the Tools sheet closed once on an iPhone (P1905)

**ID:** INBOX-616
**Date:** 2026-12-23
**Status:** proposed
**due:** week

P1905 was checked on Android Chrome only. After it is live, on an iPhone in Safari: open Tools, pull the sheet down; it should close and the page should not refresh. Done when someone has tried it; drop if no iPhone is available within a month.

---

<!-- cleared by P1907 2026-12-23: "Cap the output of live transcription: one 14 s piece can bill 32,768 tokens and post them as text" (INBOX-617), resolved: all three senders carry an output limit; tests in gemini-transcribe.test.ts, handler.test.ts and test_p1907_output_limit.py -->

## Check that the first real call after the P1907 worker deploy gets its transcript

**ID:** INBOX-620
**Date:** 2026-12-24
**Status:** proposed
**due:** week

The worker with the P1907 output limit went live on 2026-12-24 (revision `00007-7jp`). It starts and answers its hourly sweep, but no call had ended since. After the next real call: its transcription job is completed and the transcript is there. If not, go back to image `p1867-2a16cd8b9`.

---

## Write the spec for trimming silence out of live call transcription (P1742 decision)

**ID:** INBOX-618
**Date:** 2026-12-23
**Status:** proposed
**due:** week

Decided in P1742 on 2026-12-23: send only the voiced parts of each microphone, built switched off. Run `/create-spec` for it, after INBOX-617. Settings, numbers and limits are in P1742 (`features/done/2026-06-10/p1742_cheaper_call_transcription.md`). It must include a live-microphone test on the founder's phone during a real call, and one real remote call recorded both ways; it is switched on only if at least 60% of audio is removed and at most 1 in 50 first words is lost. Fallback: drop only fully silent pieces.

---

## Give the call clean-up model an output limit too

**ID:** INBOX-619
**Date:** 2026-12-23
**Status:** proposed
**due:** month

`transcribe_verbatim_argon` in `services/transcribe-room-batch/gemini_client.py` sends no output limit. It already refuses an unfinished answer, so no repeated text is saved, but the job is retried and each try could be billed to the model's full limit. No repetition was ever seen on this model. Its thinking counts towards the limit, so measure real use first. Drop if a month of logs shows no unfinished answer. Found in the P1907 review.

---

## Give two refusals of an event call their own words on the call screen

**ID:** INBOX-621
**Date:** 2026-12-24
**Status:** proposed
**due:** month

`meeting_cancelled` and `meeting_not_open` have no text in `ROOM_CALL_COPY.ends` (`src/app/pages/chat/call/call-room-copy.ts`), so someone refused for either reason on the call screen reads the general line. The event page has both texts already. Found while building P1892, older than it. Done when both have a line there and a test that every refusal reason has one.

---

## Give p1809-kept-chat.test.tsx a fake meeting read, it can fail a whole commit

**ID:** INBOX-622
**Date:** 2026-12-24
**Status:** proposed
**due:** week

`src/tests/p1809-kept-chat.test.tsx` renders a chat without replacing `getMeetingInfo`, so `use-meeting-info.ts` starts a real read. On a busy machine that read fails after the test's page is gone ("window is not defined"), and the unit step is marked failed with all 13,323 tests passed (2026-12-24, load above 20; the file alone passed 3 of 3). Done when the test replaces that read, or droppable if it does not come back within a month.

---

## Check the LiveKit allowance on 12 January, before the online event

**ID:** INBOX-623
**Date:** 2026-12-24
**Status:** proposed
**due:** week

The free LiveKit plan resets on 1 January and gives 5,000 participant-minutes and 50 GB. The event on 13 January (about 12 people, one hour) needs about 720 minutes and, with every camera on, up to about 34 GB by our own estimate, which stops NEW calls at 45 GB. Read the daily LiveKit line on 12 January: under about 1,500 minutes and 8 GB used, nothing to do; above that, buy the $50 plan. Droppable after the event.

---

## Before the first paid subscription: LiveKit's paid plan, and raise the app-wide call limits with it

**ID:** INBOX-624
**Date:** 2026-12-24
**Status:** proposed
**due:** month

Moved here from P1892's checklist (it was marked "not before this ships"). A Premium host may hold 30 hours of meetings a month, more than the free LiveKit plan carries for a group. Not needed to go live (founder, 2026-12-24); on the day of the first sale: switch LiveKit to the paid plan and raise `month_minutes` and `month_mb` in `_chat_call_limits()`. Done when both are live.

---

## P1892 on a real phone, once it is live

**ID:** INBOX-625
**Date:** 2026-12-24
**Status:** proposed
**due:** week

Founder decided on 2026-12-24 to do this after the release. On a real Android phone: `/settings/usage`, and a call in a group chat as a host who is low on hours: the notice and its link are readable, every call button is above the browser's own bar, and in a call of six the phone receives only the cameras it shows. Do it before the online event on 13 January. Done when looked at; anything wrong becomes a bug.

---

## Add to promote-email: Mailgun events log cannot confirm delivery or bounces right after a send

**ID:** INBOX-626
**Date:** 2026-12-24
**Status:** proposed
**due:** week

On 23 Dec 2026 a hike email run got "Queued" for 48 sends (tag event_invitation). On 24 Dec, events queries (accepted and delivered, with and without the tag filter, from 23 Dec) showed none of them, while other mail from the same sending domain did show. The test mail was in Gmail and a recipient replied, so delivery worked; the event log was behind or incomplete, cause not found. Fix: add a line to the Conventions in promote-email.md that the events log is not a delivery oracle within about a day, check the test mail with a Gmail search over all mail plus any replies, and report "bounce check not available" rather than zero. Drop this if the skill already says so or the log is shown to be current within minutes.

---

## ship-check: list the type errors a branch adds to main, also when the trial merge is clean

**ID:** INBOX-627
**Date:** 2026-12-25
**Status:** proposed
**due:** week

P1909 was rebased onto a main where P1892 had changed a type it used. Git merged it without a word; 24,171 unit tests, three outside reviews and pre-commit passed, and only P1909's own browser test failed. `tsc -p tsconfig.app.json` did show both errors, but the typecheck gate blocks only a few error codes. Compare the errors on main and on the updated branch without line numbers and list the new ones outside tests. Prove it on `9952cdac9~1`: it must list both. Drop this if the standing type errors get cleaned up and tsc becomes a full gate.

---

## Android app: adding Google to a guest account may finish in Chrome instead of the app

**ID:** INBOX-628
**Date:** 2026-12-25
**Status:** proposed
**due:** week

`linkGoogleToHeld` (src/app/data/guest-account.ts) sends Google back to `/auth/callback`, while normal sign-in in the Android app returns through `/auth/app-return`. A meeting guest in the app who presses the Google button may therefore end up in Chrome, not back in their call. Older than P1913, found in its review by reading the code; not tried on a phone. Done when it is tried on an Android phone and either works or has a bug spec.

---
