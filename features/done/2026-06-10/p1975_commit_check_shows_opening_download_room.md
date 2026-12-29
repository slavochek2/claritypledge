---
status: all-done
type: task
rank: 493
workstream: foundation
created_date: '2026-12-30'
tags: [bundle, deploy, performance, pre-commit]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
exec_model: sonnet
exec_effort: medium
driver: anomaly
spec_review_hash: 12a954f6fcf6f3ca510454eaf4e20c5b528a33e333e45bc84c204c0debf75e1a
spec_review_vendors: [codex, gemini, openrouter]
completed_at: 2026-12-29
---

# P1975: The commit check shows how much room the opening download has left

## Problem

> Founder framing, verbatim (2026-12-30, on what an unattended night should improve): *"improving quality, improving code, improving stability, improving performance. if there are like obvious things improving usability I don't know loading time compatibility"*

**Situation.** The build fails when the code every opening of the app downloads (the entry file and the files it statically imports) passes 480 KB compressed (`src/pwa/entry-size-budget.ts`, P1587). A failed production build leaves the live site on the old version (P1885). P1917 closed on 2026-12-25 with 27 KB of room.

**Complication.** Four days later the room is nearly gone, and nothing said so on the way:

| Where | Measured | Opening | Room |
|---|---|---|---|
| Live site (release `e29efff4e`) | 2026-12-30, its four opening files fetched and compressed | 478.5 KB | 1.5 KB |
| Local `main` at `9033d3ed6`, 16 commits later (build of 2026-12-29) | the build's own method | 477.8 KB | 2.2 KB |

The two rows are different commits and different kinds of build, so their difference is not the gap between a local build and production. P1917 recorded that gap as about 1.2 KB for a local build with Sentry's injection on, and 0.7 KB more for a build without it, which is what the commit check makes. A reviewer's estimate from today's files puts it nearer 0.7 KB. Either way a commit can pass here and the production build can fail.

About 25 KB came back in four days: 56 modules that were not in the opening at P1917's close are in it now, mostly call features and the translation layer. The build prints its budget line on every run, but the commit check runs the build quietly and throws the output of a passing build away. The commit check's only size signal is a total of all JS and CSS in the build folder against a 7 MB level set in July. That total is 9 MB, so wherever a build folder exists the warning fires on every commit, and it says nothing about the opening.

**Question.** How does a person or agent committing learn, at that commit, how much room their branch's opening has left?

## Appetite

- **Blast radius:** high. Every commit on this machine runs `scripts/pre-commit-checks.sh`, and every production build runs the budget plugin.
- **Reversibility:** a `git revert`. No data, no migration.
- **Decision density:** zero. The limit and the target are the founder's numbers and are not touched.

## Invariants

- The limit (480 KB) and the target (450 KB) change only by a founder decision (`docs/decisions.md` 2026-12-15 and 2026-12-16, P1587). The commit check takes the limit from the build's own result and holds no copy.
- The build passes and fails exactly as before. A build that was not asked for a result writes nothing new anywhere, which is every production and preview build. A result that cannot be written does not fail a build.
- The commit check never prints a size from a build it did not make in that same run. That covers an older build folder, another session's build in the same checkout, and a build of this run that failed.
- This step never blocks a commit, whatever it finds or fails to find. Going over the limit is already a failed Build step.

## Solution

**1. The build records its result only when asked, to a path the asker names.** The budget plugin reads one environment variable. When it holds a path, the plugin writes its measurement there as JSON, straight after measuring and before the verdict: the total, the limit and the target in bytes, and the measured files with their sizes. When the variable is unset or empty the plugin does what it does today and nothing else. The numbers are the ones the build prints, not a second measurement.

**2. The commit check asks, and reports.** Before the Build step the check makes a private temporary path and hands it to that build in the variable. The size step then has these cases:

| Build step in this check | Result at the private path | The step prints |
|---|---|---|
| did not run | not looked at | that this check ran no build, so the opening was not measured; no size |
| ran and failed, for any reason | not looked at | that no size is shown because the Build step failed, and that its output says why; no size |
| ran and passed | a complete result | `Opening download (this branch's build): 477.8 KB of 480.0 KB, 2.2 KB of room` |
| ran and passed | absent, unreadable, or missing a number | one information line: this branch's build recorded no size (a branch from before P1975 records none; otherwise the build could not read its own files or write the result) |
| ran and passed | the check could not make its temporary file | one information line saying so; the build is asked for nothing |

The room is compared in bytes and shown rounded down to 0.1 KB; under 0.1 KB it is shown in bytes, and a result over its limit says by how many bytes. Under 5 KB (5,120 bytes) the step adds one warning, counted in the check's closing summary like any other, that says what to do: move code out of the opening (P1854) or ask the founder about the limit, and that the production build has read 1 to 2 KB higher than a local one (P1917). The private file is removed at the end.

The check's script is run by every worktree through one hook that points at the main checkout's copy, while each build uses that worktree's own plugin. So a branch from before this change builds correctly and records nothing: that is the fourth row, and it is information, not a warning. A size is recorded only when every measured file was read from the build folder as written; if one was gone by then (another build emptied the folder), the build warns and records nothing, so the step falls to the same fourth row. When the build records nothing it also removes whatever was at the path; if that cannot be removed either (a read-only folder), its warning says the file there is not from this build. The commit check never meets that case, because it makes a new empty file each run.

**3. The old size step goes.** The total of all JS and CSS, its 7 MB warning and the "No dist folder" line are removed; the new step replaces them. Nothing reads those lines (searched: scripts, docs, skills, workflows, tests). The stale row in `docs/technical/git-workflow.md` ("Alerts if dist/ exceeds 20MB") is rewritten to describe the new step.

**The step's logic is one small file beside the check's script**, loaded the way the script loads `lib/run-quiet.sh` (found next to the script itself, never through the worktree's root), so it can be run alone against a result file. If that file is absent or fails, the check prints one information line and goes on.

The 5 KB level is an engineering default for a warning, not a budget. It is one named value.

## Alternatives Considered

**Move code out of the opening by splitting modules (this spec's first draft).** Rejected for an unattended run, after a trace and a three-reviewer round (Gemini, DeepSeek through OpenRouter, Opus; findings checked by command):

- A module leaves the opening only when every opening file stops importing it. For `src/app/data/api.ts` (29 kB minified in the entry; the opening uses 23 of its exported functions) those import lines sit in the sign-in files, one of which carries a do-not-modify header, in the terms files and in the recorder's upload path.
- `vi.mock` on the old path stops intercepting an opening module that imports the new path. 128 test files mock the old `api.ts` path, and 36 of them name functions that would move. The real function can then run while the suite still passes. Some tests also read `api.ts` as text.
- `api.ts`, `reaction-store.ts` and others hold module-level state that both halves write. `reaction-store.ts` cannot be split without changing function bodies.
- The saving: about 3 KB compressed for what moves with no test, sign-in or state change (own trace). A reviewer's simulation, not built, gives 8 KB with those limits kept and 15 KB with the sign-in import edits allowed. Four days of growth were 25 KB.

The larger cut is P1854's (its B3): the recording and capture code (about 50 kB minified in the entry), the call features, the sign-in pages (19 kB). Where the entry's bytes sit, from the source map of the 2026-12-29 build, for whoever takes it up: of about 938 kB minified, 728 kB is app code in 460 modules and 210 kB is libraries; by folder `src/app/data` 137, `src/lib` 135 (calls 36, recording 25), components 121, contexts 97, pages 54 (chat 52), auth 41, `App.tsx` 29.

**Write the result into the build folder under a fixed name.** Rejected after review: on the shared main checkout another session's build can refill that folder between this check's Build step and its size step, which are minutes apart, and the check would print that build's number as its own. A build that fails early also leaves the previous result in place. A path only this check knows has neither problem and publishes nothing.

**Recompute the opening from the build folder in the commit check.** Rejected: the folder holds no record of which files the entry statically imports, so a shell reconstruction would drift from the build's own measurement, and a second copy of the limit would drift from the first.

**Keep the output of the quiet Build step.** Rejected: `scripts/lib/run-quiet.sh` is shared by every step of the check. A result written by the one plugin that measures has one writer and one reader.

**Make the commit check's build production-equivalent (Sentry's injection on).** Not here: it changes what every commit check builds. The warning states the gap instead.

**Fail the commit when the room is small.** Rejected: the limit is the founder's line, and a second, lower line set here would be a budget decision.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| The plugin change breaks the production build | MITIGATE | With the variable unset the plugin's path is today's. The write is guarded. A test drives the plugin's own handler with and without the variable, with an unwritable path, and over the limit |
| The number is this branch's, not `main`'s | ACCEPT | Features reach `main` by cherry-pick, which runs no build, and a branch cut from an older `main` shows that `main`'s room plus its own change. Two branches can each show room and together pass the limit. The line says "this branch's build". Measuring `main` itself at ship or push is a follow-up, filed in the task inbox |
| The warning shows on every build-affecting commit while the room is under 5 KB | ACCEPT | It is true until P1854 lands or the founder moves the limit. The warning it replaces fired everywhere and said nothing |
| The step fails under `set -e` and blocks commits | MITIGATE | Every read has an explicit failure branch; shown for an absent result, a broken one, one with a field missing, and an absent step file |
| The Build step's own trigger does not match CSS or JSON under `src/` | ACCEPT | It predates this spec, and such a commit is not built today either. The step says only that this check ran no build |
| Worktrees from before this change | MITIGATE | They get the information line of the fourth row, not a warning |
| A local build reads lower than production | ACCEPT | The warning says so, with P1917's range. Measuring production is not part of a commit |
| This commit changes a file under `src/`, so installed apps see one "new version" prompt | ACCEPT | Every deploy does |

**Non-Goals**

- Do NOT split modules or move any code out of the opening. That is P1854.
- Do NOT change the limit, the target, or what the build measures.
- Do NOT change `scripts/lib/run-quiet.sh`.
- Do NOT add a blocking check.
- Do NOT write anything into the build folder.
- Do NOT edit a file another open worktree is editing. (No worktree is on P1854 or has changed its spec; checked 2026-12-30.)

## Done-When

- [x] A real build run with the variable set writes a result whose total and limit, shown in KB, equal the build's printed budget line. The same build with the variable unset writes no such file and prints the same line. Evidence: a build of the final code with the variable set printed `P1587 entry size budget: 477.8 KB compressed (limit 480.0 KB).` and wrote total 489,287 and limit 491,520 (477.8 KB of 480.0 KB; the four measured files sum to the total). The same build with the variable unset printed the same line and wrote no file.
- [x] A test drives the plugin's `writeBundle` handler itself with an entry, a file it statically imports and a lazy file: the written result holds the exact byte total, the limit, the target and the two measured files with their sizes, and not the lazy one. Over the limit the handler still errors with the same message; with a path that cannot be written it still passes; with the variable unset it writes nothing. The existing budget tests pass with no expectation changed. Evidence: the tests under "the build records its opening size only when asked" pass, and each fails when its part of the handler is broken (the size recorded with a file missing, the disk read removed, the total written under another name). `p1587-installed-launch` passes unchanged.
- [x] Run alone, the step prints the opening line and one warning for a result with 5,119 bytes of room, and the same line with no warning for 5,120. One of the two inputs is the real build's result unchanged or with only its total changed. Evidence: run on the real build's result with only its total changed: 5,119 bytes printed `475.0 KB of 480.0 KB, 4.9 KB of room.` with the warning (exit 3); 5,120 printed `5.0 KB of room.` and no warning (exit 0). The real result unchanged printed `477.8 KB of 480.0 KB, 2.1 KB of room.` with the warning.
- [x] Run alone for "did not run" and for "ran and failed", the step prints its not-measured line and no size, with an old complete result present at the path. Evidence: with the real, complete result at the path, `none` printed `Opening download: not measured, this check ran no build.` and `failed` printed `Opening download: no size shown, the Build step failed (its output above says why).`; neither printed a size; both exit 0.
- [x] Run alone for "ran and passed" with the result absent, unreadable, without a total, and with a total that is not a number, the step prints the one information line each time and exits zero. Evidence: an absent path, a folder, a result without a total and a result with a text total each printed the one line "this branch's build recorded no size …" and exit 0. Tests cover the same and more (empty, not JSON, a negative, a fractional number, a zero limit).
- [x] With the step's own file absent, the check prints one information line and goes on. Evidence: test "the step's own file is absent (a hook older or newer than the branch): one information line, and the check goes on" runs the real lines of the script with no step file and passes.
- [x] The full check, run by hand from the worktree on a staged build-affecting change, prints the opening line with the total that build recorded, and its closing summary counts the low-room warning when there is one. Run on a staged docs-only change, it prints the not-measured line. Both outputs are pasted. Evidence, build-affecting (the eight files of this change staged, exit 0, 1,765 test files passed): `>>> Opening download...` / `Opening download (this branch's build): 477.8 KB of 480.0 KB, 2.1 KB of room.` / `⚠ Under 5.0 KB of room. The production build has read 1 to 2 KB higher than a local one (P1917),` / `  and a build over the limit leaves the live site on the old version. Move code out of the opening (P1854),` / `  or ask the founder about the limit.` and the closing line `⚠ 2 warning(s) - review before committing` (this warning, and the figures check's false positive on this spec's public 480 KB and 5 KB numbers). Evidence, docs-only (this spec alone staged, exit 0, `✓ All checks passed`): `>>> Build... skipped (no build-affecting files staged)` and `>>> Opening download...` / `Opening download: not measured, this check ran no build.`
- [x] The total line, the 7 MB warning and the "No dist folder" line are gone, and the row in `docs/technical/git-workflow.md` describes the new step. Evidence: a search of `scripts/pre-commit-checks.sh` for those three finds nothing, and `docs/technical/git-workflow.md` has the row "Opening download".
- [x] `features/p1854_page_speed_beyond_opening.md` names this spec's "Alternatives Considered" section under its read-first notes, so the split analysis is not redone. Evidence: its read-first notes carry the bullet "Splitting modules out of the entry was traced on 2026-12-30 …", which names this spec and the section.

## Related

- P1587 (the budget), P1917 (the last cut), P1854 (the larger cut, open), P1885 (a failed build leaves the old version live).
