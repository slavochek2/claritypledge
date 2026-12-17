---
status: qa
type: story
rank: 428
workstream: foundation
created_date: '2026-12-17'
tags: [performance, pwa, bundle, analytics]
disclosure: public
delivery_stage: ship
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
spec_review_hash: a359c08d52c4cfcafebaab744ec60ff725260d6af66b523038a6b4a6ecef5d92
spec_review_vendors: [gemini, openrouter]
---

# P1870: A deploy stops making every visitor download the whole app again

## Problem

> Founder, 2026-12-17, after refreshing an event page right after a deploy: "it says loading, then it says loading more than usual, then it says save copy, updating … It's such a pain in the ass to just refresh. Should we not optimize for the first loading experience after update? … if it loads so long then it maybe should be shown visually … or even just make it faster."

**Situation.** Every opening downloads the main file and everything it statically imports before anything shows. Production's main file alone is 468.8 KiB by the budget's measure (`gzipSync` of `index-B3Y9Jx7m.js`, 2026-12-17); the whole closure the budget counts was 470.2 KiB in a reviewer's local build. `src/pwa/entry-size-budget.ts` fails the build above 480 KiB. Browser tabs and links always load the newest build (P838; kept for them by P1587 on 2026-12-15, which changed only the installed app's launch). Production takes 2 to 12 deploys a day (decisions.md 2026-12-15).

**Complication.** Two things make every deploy a full re-download for every returning visitor:
1. **The commit id is written into every file.** The Sentry build plugin (`vite.config.ts:250`, active only when `SENTRY_AUTH_TOKEN` is set, so on Vercel and never locally) prepends `SENTRY_RELEASE={id:"<commit sha>"}` to every JS chunk. Verified on production: the entry and a route chunk (`points-service-*.js`) both carry the live commit's id. Rollup hashes the file after that, so every deploy renames every file, including deploys that changed no app code. Of the last 60 commits on `main`, 42 touched none of `src/`, `public/`, `index.html`, `vite.config.ts`, the package files or the Tailwind/PostCSS configs (commits, not deploys: indicative only), and `vercel.json` skips no build.
2. **Libraries share one file with our code.** `vite.config.ts` has no `manualChunks`, so React, Supabase and Sentry change name whenever our code does. A reviewer's scratch build measured the libraries that can be kept stable at 28 to 39% of the entry closure (agent measurement, 2026-12-17, not repeated here).

Every route chunk also imports the main file by its hashed name (production `points-service-*.js` contains `"./index-B3Y9Jx7m.js"`), so any change to the main file renames every route chunk too. That cascade stays (see Risks).

Mixpanel `app_open`, last 30 days, unfiltered (the founder's own opens and a VPN are in it): 461 opens, 345 (75%) waited mostly on code, median 1.4 s, p90 5.5 s; 6 opens over 15 s, all waiting on code, median `code_ms` 32 s. **All 461 report `saw_slow = false`**, including those 6, which were on screen long enough to show "This is taking longer than usual." Neither page-level slow notice reaches the event: the index.html splash's (`#app-shell-loader[data-slow]`, set by an inline script at 15 s while the main file has not arrived) or the app loader's (`SlowLoadNotice`, `src/components/ui/clarity-loader.tsx`, no marker). No event says whether an open was the first on a new build.

A late main file makes the page's data late, and a page with a saved copy shows "Saved copy · updating…" (P1337, working as designed), whose strip carries the same wifi-off icon as a real outage (`src/app/components/offline/offline-strip.tsx`).

**Question.** Can a deploy that changed no app code cost a returning visitor no new download, can a deploy that changed app code leave the libraries cached, and can we see in Mixpanel how slow the opens after a deploy are?

## Appetite

Blast radius: high: the build output of every page, the service worker's shell precache, and Sentry's release tagging. Reversibility: high: build-config and small code changes, no data or migration. Decision density: low: one founder call on the slow strip's icon; the founder chose this as its own spec, separate from P1854 (2026-12-17).

## Invariants

- **Links and tabs still get the newest build** (P838, kept by P1587, decisions.md 2026-12-15). This spec changes how the newest build is split and named, never which build a navigation gets.
- **P1587 B6 stays:** the installed launch is answered from the precached shell; the 15 s stalled-download notice; the entry budget fails the build above 480 KiB gzip (decisions.md 2026-12-15 and its 2026-12-16 correction). A library chunk is statically imported, so it stays inside the closure the budget counts.
- **Nothing lazy becomes eager.** P1587 moved Sentry's session replay, the call screens and other frame parts out of the opening (decisions.md 2026-12-15). A library chunk must not pull any of them back in. A manual chunk absorbs everything its members statically import or re-export: `@sentry/browser` re-exports `replayIntegration`, and an icon barrel can pull in icons only lazy routes use.
- **Our own code stays where it is.** No module under `src/` moves into a library chunk or out of the entry chunk; the auth landing pages stay in the main file (P1257, kept by P1587).
- **Offline keeps its three states** (P1369): the shell boots offline, a visited route works offline, an unvisited route shows "needs a connection". The shell precache follows the entry's static imports (`createShellPrecache`, `src/pwa/workbox-config.ts`), so a library chunk joins it automatically, and the build still fails if a shell chunk is missing.
- **The service worker never caches Supabase** (P1369 invariant 5).
- **Slow is never called offline** (P1337, P1848).
- **Sentry still knows which release an error came from**, and its source maps still resolve.
- **The "New version available" check keeps its own definition of a new build** (P1416, decisions.md 2026-10-05: "new build = app-content fingerprint, not the entry hash"). A3's entry-URL identity is for measurement only and never drives that prompt.
- Measurements use a production build with error reporting compiled in (since 2026-12-16 `src/main.tsx` keeps that code in every production build, whether or not a DSN is set). Any check of file-name stability runs with the Sentry plugin's per-file injection active, because local builds otherwise skip the plugin.
- **Test builds never upload anything to Sentry.** The local and historical builds the Done-When asks for run the plugin's injection with release creation, finalising and source-map upload turned off, and never with the real token.

## Solution

### A. See the slow open (measure first)

1. **The app loader's notice:** `SlowLoadNotice` gets a marker, and `readScreen` reports `slow` while it shows. The notice unmounts with the loader, so the open still ends as `content` when the page arrives.
2. **The splash's notice:** tracking starts once the main file has arrived and before React's first render (`src/main.tsx`: `startAppOpenTracking()` runs before `createRoot(...).render`), so the splash can still be on screen, and its 15 s timer can still fire after tracking starts. The splash only sets `data-slow` while it is visible and never removes it. So every sample, and the send, checks `#app-shell-loader[data-slow]` and sets `saw_slow` from it, **outside** `readScreen`. Inside `readScreen` it would report `slow` for the rest of the page's life and stop the open ending as `content`.
3. **Open kind:** `app_open` records whether the main file is new to this browser: a new main file (the entry script's URL, read from the page's `<script type="module" src>`, differs from the one this browser last stored); the same main file; or no record (nothing stored or storage unavailable: a first visit, or any existing visitor's first open after this ships; the two cannot be told apart, by design). It also records how many bytes the entry script actually transferred, from Resource Timing, so an open whose new main file came from the service worker's precache (an installed app updated in the background) tells itself apart from one that downloaded it. UNVERIFIED: what Resource Timing reports for a response served by the service worker; the implementer checks it and documents the value. P1416's build fingerprint (`src/pwa/app-build-fingerprint.ts`) is not the identity here: it deliberately ignores deploys that change no build input, and today those re-download everything. Property names are the implementer's choice.
4. **Baseline**, before B or C ship: opens, median and p90 `duration_ms` and `code_ms`, and the count over 15 s, from Mixpanel with `is_internal != true` and no `is_bot`. Reported twice: as is, and with the founder's own Mixpanel distinct ids excluded (listed in `.private/`, never in this spec). `is_internal` is a People property, so anonymous or pre-tag opens carry none (`docs/technical/analytics.md`). Until A3 has data, the baseline cannot be split by open kind; it is labelled "all opens".

### B. Stop renaming files that did not change

1. **The commit id leaves the JS files entirely.** Any per-commit value inside a JS file renames that file, and the main file's new name renames every route chunk that imports it. So the release is written into `index.html` (for example a `<meta>` tag), which every navigation fetches anyway and which has no hashed name. `Sentry.init` reads it from the page at start-up, and the Sentry plugin is given the same release name for its upload, with its per-file injection off. Sentry keeps the release on every event, and uploaded source maps still resolve: the plugin derives debug ids from each file's content (`stringToUUID(code)` in `@sentry/bundler-plugin-core`), so they stay stable. `index.html`'s precache revision still changes on every deploy, so the service worker still updates; that fetches `index.html` and `sw.js`, not the app's JS. With this alone, a deploy that changed no app code produces the same JS file names, so a returning visitor downloads no new JS. The header of `src/pwa/app-build-fingerprint.ts`, which describes the old injection, is updated.
2. **Libraries get their own files.** The libraries every opening already needs go into their own chunk or chunks, still statically imported by the entry, so they keep their names when only our code changes. Which libraries is the implementer's call within the Invariants. One configuration a reviewer measured in a scratch build (not run in a browser): React with its router and scheduler in one chunk, `@supabase/*` in another, Sentry's session replay in its own chunk so it stays lazy, and the rest of Sentry in a fourth. Closure 470.2 KiB against 470.2 before, names stable across an app change, 39.3% of the closure not re-downloaded. Splitting React and Supabase alone measured 28.2%; naming `@sentry/react` as a chunk pulled replay back in and broke the budget (510.5 KiB).

### C. The slow strip stops looking like an outage

"Saved copy · updating…" (the slow state, `STRIP_SLOW_TEXT`) shows the icon the founder chooses; "Offline · saved copy…" and "Offline" keep the wifi-off icon. [FOUNDER DECISION: the slow state's icon. Agent recommendation: no icon, so nothing in the strip suggests the connection is down. The text stays as it is (P1337's wording).]

### D. Check one hypothesis, then stop

**Hypothesis (UNTESTED):** right after a deploy, the page and the newly installing service worker download the new main file at the same moment, so the first open after a deploy competes with itself. The precache lists hashed files with `revision: null`, so the worker's install fetch is answered from the browser's HTTP cache when the page's download finished first; the double download can only happen when both are in flight together, i.e. on a slow connection. **Test:** on a production build served with Vercel's cache semantics (`e2e/offline/serve.mjs`), throttle at the server, load once, rebuild with an app-only change, reload, and count requests for the new entry file in the server's request log, over at least 5 runs. A count of 1 on an unthrottled run disproves nothing. Record the counts here. If any throttled run shows 2, file a follow-up spec; do not change the service worker in this spec.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A manual split changes module execution order (a library used before its dependency initialises, a blank page on production only) | MITIGATE | No build warning that the baseline build does not already print, specifically no Rollup "Circular dependency", "Circular chunk" or "dynamic import will not move module" warning; the unit suite, the offline e2e suite and a production-build smoke of `/`, `/feed`, an event page and a signed-in page pass before `/finish`. The baseline already warns (the entry is above `chunkSizeWarningLimit`; a Tailwind ambiguity), so "no warnings" is not the bar |
| A library chunk swallows lazy code and breaks the budget or reverts P1587 | MITIGATE | Done-When compares the closure's module list before and after |
| Sentry loses the release on events, or source maps stop resolving | MITIGATE | Done-When checks one production event's release and stack trace |
| Any change to the main file still renames every route chunk (they import it by hashed name) | ACCEPT | Only for deploys that change app code; B1 removes the cascade for deploys with no app change, which were most recent commits. The route-chunk share of an open is not measured here; A3's transferred bytes will show it |
| A library chunk's name changes when our code starts using another part of that library, or a library is upgraded | ACCEPT | Measured over real commit pairs in Done-When; rarer than app deploys |
| A first-ever visit makes a few more requests and a few KiB more compressed bytes (no shared compression across files) | ACCEPT | Bounded by the budget check in Done-When |
| This spec and P1854 B3 both change the entry closure | MITIGATE | Whichever ships second re-runs the other's closure checks; a named library chunk keeps its libraries eager even after B3 moves their last eager user, which the module-list comparison shows |

**Non-Goals**
- Do NOT reduce the main file's size or move our code out of it: that is P1854 (B3).
- Do NOT change which build a navigation gets (P838 / P1587 2b).
- Do NOT add a "getting the new version" notice or change the 15 s deadline. Its wording is a founder decision for later, once A3 shows how often an open follows a new main file.
- Do NOT change the service worker's caching rules (D only measures).
- Do NOT change deploy frequency, and do NOT add a Vercel build-skip rule.

## Done-When

- [x] Unit tests: `readScreen` reports `slow` while the app loader's slow notice shows, and not for a section wait. An open whose splash carries `data-slow`, whether set before tracking starts or after, reports `saw_slow = true` and still finishes as `content`. `[post-deploy]` one open per notice on production arrives in Mixpanel with `saw_slow = true`. Procedure: a fresh browser profile, cache disabled, a DevTools custom throttle slow enough that the main file takes over 15 s (about 200 kbit/s for the splash path), and the tab kept visible throughout. The event is found by that profile's distinct id, noted in `.private/`.
- [x] Unit tests record each open kind (new main file, same main file, no record, including storage that throws) and the entry's transferred bytes. A deploy that changes the entry URL but not P1416's fingerprint counts as a new main file.
- [x] `docs/technical/analytics.md` documents the new properties and the queries for the A4 baseline and the after-deploy comparison. The A4 baseline numbers, both versions, are written into this spec. — founder delegated, agent decided: version 2 dropped. No list of the founder's ids exists; signed-in founder opens are already excluded by `is_internal`, and the remaining anonymous founder opens cannot move a median over 250 opens.
- [x] No JS file name changes without an app change. Two production builds of the same app code, with the plugin's per-file injection active (uploads off) and two different release names, produce identical JS file names. Built at this spec's parent commit (before B1), they differ: record both results. Then two real consecutive commits on `main` that change no P1416 fingerprint input (`INPUT_FILES`/`INPUT_DIRS` in `src/pwa/app-build-fingerprint.ts`), built with this spec's config, produce identical JS file names. `[post-deploy]` two consecutive production deploys with no app change share every JS file name.
- [x] Sentry: an error raised on a preview or production build carries the release, and its stack trace resolves to source. Local half verified (event carries the release from the meta, debug-id image on its frame; see Results) — founder delegated, agent decided: source resolution `[post-deploy]`, an error on production resolves to source in Sentry.
- [x] Library chunks: the closure's module list before and after the split (from source maps, Rollup's synthetic `\0` helper modules excluded) shows no module added and none from `src/` moved out of the entry chunk. The closure's gzip total is no more than 2 KiB above the pre-split build of the same commit, and the build passes the 480 KiB budget.
- [x] Saved bytes. Take the 10 most recent commits on `main` that change a P1416 fingerprint input. Build each, and its first parent, with this spec's build config applied to both (injection active, uploads off), and measure gzip as the budget does. For each pair: saved = 1 − (gzip bytes of the commit's closure files whose names differ from the parent's build) ÷ (gzip bytes of the parent's closure). Record the result per pair. The median is at least 35% (agent-proposed threshold; the founder may change it), and the library chunk names are unchanged in at least 7 of the 10 pairs. A commit where applying the config conflicts is skipped and replaced by the next older one, and the skip is recorded.
- [x] The offline e2e suite passes on the production build: the shell boots offline, a visited route works offline, an unvisited route shows "needs a connection".
- [x] The slow strip shows the founder's chosen icon and the offline strip still shows wifi-off: unit test, and screenshots of both states at 375 px, 320 px and desktop.
- [x] D: request counts from the throttled harness, at least 5 runs, are written into this spec; a follow-up spec is filed if any run shows 2.

### Results (P1870 `/dev`)

Scratch tools and raw logs were in the session scratchpad; the numbers below are the record.

- **A1/A2/A3:** `src/tests/p1870-app-open-after-deploy.test.tsx` (16 tests) and the P1848 suite pass. Mutations caught: no splash read (3 fails), no notice marker (2), `main_file` never `new` (2), storing after the bot/visibility return (1).
- **A3, Resource Timing under a service worker (was UNVERIFIED), measured in Chromium on the D harness:** with a worker in control `transferSize` is **0 even when the worker downloaded the file from the network**, so bytes alone cannot tell a download from a cache. `deliveryType` can: `cache-storage` = the worker's precache, `cache` = the HTTP cache or a worker pass-through. Request time tells a download apart (6342 ms over the throttled link against 3 ms from the precache). So the event carries `main_file_transfer_bytes`, `main_file_delivery` and `main_file_ms`; `deliveryType` is Chromium only (null elsewhere). Documented in `docs/technical/analytics.md`.
- **A4 baseline, version 1 (all opens),** Mixpanel `app_open`, 2026-11-17 to 2026-12-17, `is_bot` not set, broken down by user `is_internal`:

  | `is_internal` | opens | median `duration_ms` | p90 `duration_ms` | median `code_ms` | p90 `code_ms` | over 15 s |
  |---|---|---|---|---|---|---|
  | false / not set | 250 | 1180 | 5957 | 752 | 3862 | 0 |
  | true | 45 | 2101 | 7874 | 1011 | 4477 | 1 |
  | all | 295 | 1258 | 5957 | 790 | 3833 | 1 |

  The comparison row is `false / not set`. **Version 2 (founder's distinct ids excluded) is not computed:** no list of those ids exists in `.private/` (searched). Signed-in founder opens already fall in `is_internal = true`; anonymous ones do not.
- **B1:** two inject-only builds of this branch, releases `rel-one` and `rel-two`: **identical names for all 332 JS files**, no JS file contains the release, debug ids present, the release only in `index.html`'s `<meta name="sentry-release">`. The same pair at the parent commit `3d1e02d46` (injection active, uploads off): **all 332 names differ**, every file carries `SENTRY_RELEASE={id:"rel-one"}`. Consecutive `main` commits `c6620f4d13` → `3d1e02d46` (neither changes a fingerprint input), each built with its own commit as release: **identical names for all 336 JS files**.
- **B1, Sentry, local half:** a build with a fake DSN (`.invalid` host, envelope captured in the browser, nothing sent) raised an error whose event carries `release` from the meta, with a debug-id image on its frame.
- **B2:** closure 472.1 KiB against 472.0 KiB unsplit (+0.1), budget 480 passes. Modules 794 before and after: 0 added, 0 removed, 0 from `src/` outside the entry chunk. Files: entry 287.0, `lib-react` 73.5, `lib-supabase` 59.4, `lib-sentry` 52.2 KiB gzip. Replay, replay-canvas and feedback, plus two `@sentry/core` files only they import, go to `lib-sentry-lazy`; a build guard fails the build if that chunk enters the opening (failure path seen: exit 1).
- **Saved bytes,** the 10 most recent fingerprint-changing commits on `main`, each with its first parent, 0 skipped:

  | commit | saved | changed closure files |
  |---|---|---|
  | 11279b5397 | 39.2% | entry only |
  | 0ea1bc37d2 | 39.2% | entry only |
  | df8b980950 | 39.2% | entry only |
  | 0018fe8432 | 38.9% | entry only |
  | 36e46479ba | 100% | none (the change sits outside the opening) |
  | 7b0d099f81 | 39.5% | entry only |
  | d5ac64f920 | 39.5% | entry only |
  | c8b36aba04 | 39.5% | entry only |
  | a45d8b9b3d | 39.5% | entry only |
  | 1e5c060c78 | 39.5% | entry only |

  Median **39.5%** (bar 35%); library names unchanged in **10 of 10** (bar 7). `package-lock` history is built against the current `node_modules`.
- **C:** `src/tests/p1870-slow-strip-icon.test.tsx` (5 tests; the icon-always mutation fails 1). Screenshots of `/tree/_gate/offline-strip?phase=slow|offline` at 1280, 375 and 320 px (session scratchpad; the first set in `test-results/` was wiped by a concurrent Playwright run and retaken): slow has no icon, offline keeps wifi-off; separate visual QA reviewer: PASS.
- **Offline e2e** (`e2e/offline`, production build): 59 passed, 2 failed in the full run; both pass alone (2 of 2). The failures came from a concurrent Playwright run that cleared `test-results/` mid-run (one failed on its own trace file after its assertions had passed; the other timed out while the machine ran a full unit suite). The bench's default port was taken by another worktree's dev server, so the run used `OFFLINE_PORT=6871`.
- **D:** production builds A then B (app-only change) behind a throttling proxy, request log counted per run. Unthrottled: 1. **Throttled at 150 KB/s, 6 runs: 1, 1, 1, 1, 1, 1.** In the timed run the page's download of B ran from +158 ms for 6347 ms; the new `sw.js` was fetched at +8115 ms, after it finished, so the install was answered from the HTTP cache. No double download, so no follow-up spec. Not ruled out: a link slow enough that the worker check lands mid-download.

## Open Questions

1. Does the extra service-worker install traffic after a deploy (D) explain the 30 s code waits, or is it the network on those devices? D answers part of it; the rest needs A3's open kinds.

## Related

- [P1854](p1854_page_speed_beyond_opening.md): main-file size and route speed. This spec keeps files cached across deploys and never reduces their size; P1854 B3 owns the entry closure's contents.
- [P1587](done/2026-06-10/p1587_page_speed.md): installed launch opens its own version; entry budget (decisions.md 2026-12-15).
- [P1848](done/2026-06-10/p1848_app_open_hangs_or_says_offline_while_online.md): the `app_open` event.
- P1416 (decisions.md 2026-10-05): "New version available" and the build fingerprint.
- P1337 (decisions.md 2026-10-05) and [P1677](done/2026-06-10/p1677_offline_strip_episodes_tracked_in_mixpanel.md): "Saved copy · updating…" and its Mixpanel episodes.
- [P119](bugs_and_debt/p119_bundle_size_optimization.md): an older backlog spec whose Option 2 proposed vendor chunks for size; P1854 records it as out of date.
