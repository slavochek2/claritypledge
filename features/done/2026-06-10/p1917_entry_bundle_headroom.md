---
status: all-done
type: bug
rank: 451
severity: high
workstream: foundation
date_reported: '2026-12-25'
created_date: '2026-12-25'
tags: [bundle, deploy, performance]
disclosure: public
pipeline_ran: [create-spec, reproduce, fix, finish, kdd, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
reproduce_artifact: "vite build of fadee147d on Vercel production: P1587 entry size budget 480.1 KB, over the 480.0 KB limit"
completed_at: 2026-12-25
---

# P1917: The app's opening is back at its size limit, so production cannot update

## Problem

**Situation:** `vite build` fails when the code every opening downloads passes 480 KB compressed (P1587, `src/pwa/entry-size-budget.ts`; target 450 KB). `/push` landed `087d9a890..fadee147d` on `main` on 2026-12-25.
**Complication:** Vercel's production build of `fadee147d` failed at 480.1 KB, so claritypledge.com kept the previous version. The staging build of the same commit passed, because a preview measures about 0.7 KB less than production.
**Question:** Get the opening clearly under the limit, without raising it, and make a preview measure what production measures.

## Root Cause

**1. The room was used up before this push.** Vercel's own logged production sizes:

| Commit | Production | Staging preview |
|---|---|---|
| `188b483`, `b604ae9`, `8e7a79d` | 477.1 KB | not read |
| `a2c0fc5` | 479.3 KB | 478.6 KB |
| `cf051bf` | 479.3 KB | 478.6 KB |
| `087d9a890` | 480.0 KB | 479.2 KB |
| `fadee147d` | **480.1 KB (failed)** | 479.4 KB (passed) |

The growth before this push (2.9 KB) falls in the range that carries P1892 and P1912; it was not split between them.

**2. In the failing push, only P1909 touched the opening** (commit `41ce535ad`), and by about 0.1 KB. Module-by-module comparison of two local builds: `room-style.ts` +358 bytes and `call-screen-copy.ts` +141 bytes before minifying, nothing else. The size went from 478.8 to 478.9 KB locally.

**3. Staging cannot catch the last 0.7 KB.** Production builds run the Sentry plugin, which adds a debug id to every file; previews have no token, so the plugin is off.

**4. `Vercel` is still not a required check on `main`.** P1885's step 3 was never applied: the ruleset lists nine checks and was last changed 2026-12-02. Only the founder can apply it (the agent's credential cannot edit rulesets, by design). On its own it would not have stopped this push, because the staging build was green.

## Appetite

Blast radius: medium. The bars a person sees during a minimised call or a running transcription now load after opening. Reversibility: `git revert`, no data. Decision density: zero.

## Solution

Parts that show only in certain states leave the opening and load right after it, through the mechanism P1587 already uses:

- the call bar and the recording-upload bar, in the call screen's own file;
- the room capture bar, with the "Transcript ready" toast, the refused-start notice and the early usage warning mounted beside it.

The terms dialog was moved out too, then put back after review: it saved 2.6 KB and gave a failed download a new way to skip the consent question.

**Measured, same machine and method (Sentry injection on, nothing uploaded):** 478.9 KB at `fadee147d`, **453.1 KB** with this fix on the main it ships on (P1913 included). Local builds read about 1.2 KB under Vercel production, so production should land near 454.5 KB; that is an estimate until the push.

The places these draw in stay in the opening. Each part joins the installed app's precache (`FRAME_PART_MODULES`).

A Vercel preview without a Sentry token now runs the same per-file injection production runs, uploading nothing.

## Invariants

- Nothing is recorded while the room capture bar's code is missing (P1307 D9). The recorder and the bar are awaited together.
- The microphone does not open until the bar is here: a bar that cannot load is a start that failed, and the start says so.
- A bar that is on screen does not blink when a person moves to another page.
- The call screen and the call bar are one file: a call cannot be minimised with no way back, and answering never waits for a second download.
- The terms dialog stays in the opening.
- Auth pages stay in the opening (P1257).
- The limit in `src/pwa/entry-size-budget.ts` changes only by founder decision (decisions.md 2026-12-15/16).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A bar's file fails to download | MITIGATE | Retried, and "New version available" is offered (P1587); the parts are precached for the installed app; no bar means no recording |
| The notices appear up to about two seconds later on a fresh opening | ACCEPT | Same as the parts P1587 moved |
| The preview's injection breaks a preview build | ACCEPT | Same code path as production; a preview failure is visible and blocks nothing today |
| The opening grows back | DEFER | P1854 owns the larger cut |

**Non-Goals**
- Do NOT raise the limit.
- Do NOT move auth pages, the ring, call state, or the studio recorder and its upload queue.
- Do NOT change wording, layout or behaviour.
- Do NOT edit the GitHub ruleset.

**Known limitations (review, 2026-12-25)**
- If the bar's file cannot be downloaded in three tries, the start fails safely but the message names the microphone. Better wording is a [FOUNDER DECISION].
- Pressing Pause while the bar is still loading is noticed only once the microphone opens; it then closes at once.
- A notice whose file keeps failing to download stays hidden until a retry succeeds.

## Done-When

- [x] A local production-equivalent build passes the budget with clear room; before and after sizes recorded here. *478.9 KB before, 453.1 KB after, on the main it ships on; debug ids in 396 of 396 files.*
- [x] A test shows the recorder is not handed out while the bar cannot load, and fails without the change. *`src/tests/p1917-bars-after-opening.test.tsx`; it fails with the wait taken out.*
- [x] A test shows a loaded bar is in the first render of a later mount. *Same file.*
- [x] A test shows a preview without a token injects, one with a token uploads as before, and production without a token stays off. *`src/tests/p1870-stable-file-names.test.ts`.*
- [x] The full unit suite passes with no expectation changed. *Ran in the commit's own check. Three mocks follow the moved files and two suites load the bars first; no expectation changed.*
- [x] The offline suite passes on the new build. *All 61 tests passed on the final build, not in one run: three (4a, the 5.5 s case, AC8) failed once on a busy machine and then passed 3 of 3, 3 of 3 and 5 of 5.*
- [x] In a browser, the call bar and the capture bar appear and look as before. *Chromium, TEST server: every test in `p1307-event-transcription` and `p1711-chat-calls` passed; `p1388-capture-controls` passed at 1280, 375 and 320 px. Screenshots at those widths looked at. Two tests failed on the way: the automatic join once (then 3 of 3; INBOX-449), and the level-meter check, which misses a moving meter on the old code too (INBOX-629). Not tried on a real phone.*

**After the push** (not a condition of closing): read the size Vercel's production build logs and check that the site serves the new version.

## Related

P1587 (the limit and the mechanism) · P1854 (page speed beyond opening, the larger cut) · P1885 (promote waits on Vercel) · P1909 · P1892 · P1870 (Sentry injection) · P1307 (capture never without its sign)
