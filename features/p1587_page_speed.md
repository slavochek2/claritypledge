---
status: in-progress
type: story
rank: 81
workstream: foundation
created_date: '2026-10-28'
tags: [performance, speed, bundle, queries]
disclosure: public
delivery_stage: dev
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
---

# P1587: Pages that load fast, first visit and after

The speed half of the founder's 2026-10-28 ask. The consistency half is **P1586** (one way of loading); the two ship independently. Revised the same day after a three-model spec review (Gemini review model, Codex, Opus; 3 of 3 reported, load-bearing claims re-run by command).

## Problem

**Situation.** Routes are already lazy-loaded (105 `lazy()` routes in `App.tsx`, P553), so the old bundle spec P119 ("no code-splitting") is out of date. Analytics are deferred and fonts are self-hosted (decisions.md 2026-03-19). P1527 cut `/feed` from 17 to 15 production requests by changing query shapes, and removed a client request dedupe because every write had to invalidate it (decisions.md 2026-10-21).

**Complication.** Measured 2026-10-28 on production, signed out, headless Chrome, through the measuring machine's VPN:

| Page | Visit | JS finished | Main content (LCP) | DB requests | Observed waves | Last DB answer |
|---|---|---|---|---|---|---|
| `/feed` (home) | first | 3.0s | **10.0s** | 14 | 4 | 8.7s |
| `/feed` | repeat | 0.8s | 0.6s | 7 | — | 1.6s |
| `/groups/cm` | repeat | 0.8s | 0.6s | 1 | 1 | 1.7s |
| `/events/:slug` (a hike) | first | 3.3s (66 files, 620 KB) | **7.0s** | 10 | 5 | 8.6s |

- **The VPN inflates every number above.** One small prod query took 1.21–1.36s through the VPN and 0.18–0.47s around it (curl, 3 runs each). So absolute times overstate a typical visitor's wait. The **shape** does not depend on the VPN: how many requests, how deep the chain, how much JavaScript.
- **"Observed waves" are not proven dependencies.** A request that starts after another ends may simply be a later effect. The event page shows a real chain, though:
  - `getEventBySlug` awaits the event, then its attendees (`events-service-real.ts:424`);
  - the footer-note and organizer effects (`EventDetail.tsx:253, 288`) each re-select `org_id` from `events` (`events-service-real.ts:508` and the footer helper), which the page already holds, before reading `organization`.
- **The entry JavaScript is large.** The entry file is 1,059 KB raw, 314 KB gzipped (local build of 2026-10-26). Every page downloads and runs it before its own chunk. It is held there by eager import chains, each checked on `main`:
  - `AuthContext.tsx:16` → `api.ts` (`getProfileResult`);
  - the `@/auth` barrel, whose header says "DO NOT MODIFY WITHOUT E2E TEST APPROVAL", eagerly exports `AuthCallbackPage`, `AuthVerifyPage` and `EventLinkPage`;
  - `App.tsx:19` → `offline-reads-letters` → `letters-service`, although that file's own header says "the app shell must not pull in the list services", and `simple-navigation` → `useUnreadLetterCount` → `letters-service`;
  - `chat-view-model.ts:6` imports one constant (`EVENT_GRACE_HOURS`) from `events-service-real`;
  - `chat-ui-helpers.ts:10-11` → the points and stories services;
  - `room-capture-context.tsx:55-57` → `transcribe-service` and the slice recorder;
  - `simple-navigation` → `event-links-menu` → `drawer` → `vaul`.

  A reviewer's sourcemap attribution puts the removable part near 250 KB minified. It is unverified here, so this spec sets no size target until B0 measures it.
- **Two cheap levers are open.** The Supabase preconnect in `index.html:47` has no `crossorigin`, so the anonymous CORS fetches supabase-js makes may not reuse it (UNVERIFIED; B0 checks connection reuse). `calendar.google.com` is preconnected on every page (`index.html:215`) though only two pages embed it.
- **Update 2026-12-14: the entry file is now 2,105 KB raw, 651 KB gzipped** (prod, `index-CFPuitqW.js`), against 1,059 KB and 314 KB above (that was a local build, so part of the gap may be build flags; what grew is not yet known). Measured on prod with nothing cached: the loading screen lasted 4.0 s at 1.6 Mbps and 15.1 s at 400 kbps. If that download stalls, the loading screen has no limit and no message (36 s observed).
- **An installed PWA pays this after a deploy.** The worker always takes the page from the network when online (P838), and that page names the new build's files. Prod had 8 to 10 deploys a day on 2026-12-08 to 12-11. P1416 now offers "New version available, tap to refresh", so opening the installed version at once is possible. **Founder decision 2026-12-15: the installed app opens the version it has and offers the new one** (B6).
- Signed-in pages were not measured (no session in the headless browser). They add session, profile and nav reads in front of everything above (UNVERIFIED until B0).

> **Founder framing, verbatim (2026-10-28):** "speed of loading of all pages because things are pretty slow"

**Question.** On every page, what stands between navigation and the main content (JavaScript, chained reads, connections), and which of it can go without changing what the page shows?

**"All pages"** ranges over every route in `App.tsx`, measured by B0's route manifest. A route over target is fixed here or set aside only as a [FOUNDER DECISION: scope], never silently.

## Appetite

- **Blast radius: high.** The shared data layer, the entry bundle, the service worker's shell. A wrong change shows stale or missing data, or breaks offline.
- **Reversibility: high.** Code only, one commit per batch.
- **Decision density: medium.** The targets are a founder call made after seeing the baseline (B0 gate). Overturning any existing ruling (P1527, `src.md` nested selects, the `@/auth` barrel note) is a founder call.

## Invariants

- **No client-side read cache or request dedupe.** Duplicate and chained reads are cut by changing query shape (decisions.md 2026-10-21, P1527). A proposal to overturn this needs new measurements and a founder decision.
- **No nested selects.** Fetch related rows separately and in parallel (`.claude/rules/src.md`; P1264). Pass ids you already hold rather than re-selecting them.
- **No migration, RPC, grant or RLS change.** If a target can only be met with one, stop and propose a separate spec with the measurement.
- **Offline keeps its three states** (P1369, `src/pwa/workbox-config.ts`):
  - the shell works offline;
  - a route visited online works offline;
  - an unvisited route shows "needs a connection".

  The shell precache is derived from the entry's static imports, and the build fails if a shell chunk is missing. So any module moved out of the entry that an offline route needs is added to the offline pack's route code (`ROUTE_CHUNKS`, `offline-pack.ts:137`).
- **Request numbers only go down.** `e2e/p1522-idle-request-budget.spec.ts` keeps passing (decisions.md 2026-10-21, P1522).
- Measurements report production-equivalent numbers (StrictMode off), per P1527.

## Solution

### B0. Measure first, then set targets (gate)

A measurement harness, extending `scripts/measure-idle-requests.mjs`, run on a **production build** with real-service flags:

- **A route manifest**, one row per route in `App.tsx`: mode (public, signed in), viewer role, fixture it needs (a seeded event, a TEST user that is a member, attendee or host), expected destination, and a **main-content marker** (the element that means "the page is shown"). A redirect, login wall or 404 counts as the destination only when the manifest says so. Redirects, wildcard and DEV-only routes are listed and marked, never silently counted.
- **Per route, recorded:**
  - requests before the main-content marker, and identical requests (same URL, query and auth) made twice;
  - **critical-path depth**, proven by gating: hold one response and record which requests do not start until it is released. This separates real dependencies from late effects. It is reported separately from observed waves;
  - the entry closure (all JavaScript fetched before the route's own chunk) and the route's critical JavaScript;
  - LCP with its breakdown (TTFB, resource load, render delay);
  - main-thread time.
- **States, declared per run:** cold (empty HTTP cache, no service worker, no IndexedDB) and warm; offline pack on and off (`OFFLINE_PACK_ALLOW_AUTOMATION_KEY`, because the pack is off under automation by default, `offline-pack.ts:41-52`). Network: a fixed-latency lane (fixture-backed responses, so timings repeat) and a real-network lane, kept apart.
- Output: a report table plus raw traces under `.private/`, with commit, browser version and fixtures. Nothing in the repo root.

**Gate:** the founder sees the baseline.

[FOUNDER DECISION: targets, set from the baseline. Proposed starting points to react to:
- critical-path depth of at most 2 database rounds before main content;
- no identical request twice;
- an entry closure the baseline shows is reachable;
- a first-visit LCP for `/feed` and `/events/:slug` at a stated Lighthouse profile (version, device, network, cache state, median of 5).]

### B1. The event page

Pass the event's `org_id` to the organizer and footer-note reads instead of re-selecting it, read `organization` once, and run attendees, organization and series reads in parallel once the event is known. Separate what the main content needs (event, attendees) from optional sections (footer note, series blocks), which never block it. Expected: two database rounds before content, no new query types.

### B2. Every other route over target

For each route B0 shows over target, change query shape the same way: parallel instead of serial, ids passed instead of re-read, batched reads (`.in(...)`, as P1527's rail query does). `/feed` is in scope for depth, not for request count: its four events reads are different queries the founder accepted (P1527).

### B3. The entry closure

Break the eager chains named in Problem:

- split `getProfileResult` out of `api.ts`;
- move the constant out of `events-service-real`;
- load `letterCodeRead` without pulling in `letters-service` (restoring the file's own stated rule), and the unread count without the whole service;
- load the room capture, chat helpers and the drawer when used.

The `@/auth` barrel is changed only with its e2e tests run and named in the PR.

The budget is the **whole entry closure** (every byte fetched before the route chunk), not one file: moving code into another eager chunk is not a saving.

Verify by the build's own output, before and after. Run the full offline suite: `npx playwright test --config e2e/offline/playwright.config.ts`, covering all three offline states, a build-A → build-B update, and a route whose module moved out of the shell (it must still work offline once visited, via `ROUTE_CHUNKS`).

### B4. Signed-in boot and load-path auth calls

From B0's signed-in traces, remove any boot read the page does not need. Four `supabase.auth.getUser()` calls can run on page load: `getCurrentUser` (`api.ts:531`), `organizations-service.ts:232`, and the guards `requireUserId` (`organizations-service.ts:79`) and `requireAuth` (`docs-service.ts:162`), which reads also pass through. Each is a request to the auth server whenever a session exists (decisions.md 2026-04-11). Where the trace shows one on a page load and it is a routine identity check, read `getSession()` instead. Keep `getUser()` on the 13 write paths. Test an expired session and a denied write on each changed path.

### B5. Connections

Add `crossorigin` to the Supabase preconnect if B0's trace shows the connection is not reused. Move the `calendar.google.com` preconnect to the pages that embed it (`intro-page.tsx`, `chiang-mai-page.tsx`). Evaluate starting a route's first read when its chunk is preloaded on hover (`src/app/routes/route-preload.ts`); adopt it only if B0 shows a gain and it adds no request a visitor would not have made.

### B6. The app's opening (the first part to ship, scoped by the founder 2026-12-15)

Only the main file's size (part of B3) and the wait after a deploy. P1848's rules hold: never "offline" while online, no wait without a limit.

**Measured 2026-12-15** (production build with the live service flags, phone profile, shaped proxy, signed out, median of 3. Method: a production `vite build`, served locally behind a proxy that shapes bandwidth and latency to the rows below; each opening timed from navigation to the first content paint; the after-deploy case rebuilds with a changed entry and opens again with the old service worker still installed):

| `/`, time to content | first visit | opening again | first open after a deploy | live site, first visit |
|---|---|---|---|---|
| fast | 1.3 s | 1.1 s | 1.2 s | 2.1 s |
| slow 4G (1.6 Mbit/s, 150 ms) | 7.0 s | 2.1 s | 5.3 s | 9.8 s |
| weak (400 kbit/s, 400 ms) | 26.7 s | 3.7 s | 20.8 s | 29.6 s |

The main file was 666 KB compressed (431 KB in October, same build flags). The libraries barely changed; our own code went from 419 KB to 1,110 KB raw, mostly the call screen and what it pulls in. `app_open` (P1848, 3 days, early data): website median 1.6 s (14 people), PWA 0.8 s and Android app 1.8 s (one person each).

**Founder decisions 2026-12-15:** target 450 KB gzip; the build fails above 460 KB gzip. Measured after this part: 400.3 KB gzip at commit 47913faa6 (the size check's own line in `vite build`; 666 KB before). The fonts the offline copy downloads on a first visit (about 2.8 MB) are filed for later, not in this part.

1. **The installed app opens its own version.** The manifest's start_url is `/?pwa=1` with `id: '/'`; the service worker answers that navigation from its precached shell, and the app removes the parameter on boot. Links and tabs keep P838 (decisions.md 2026-12-15).
2. **Smaller main file.** The call screen, incoming call, call cards, transcript joiner, the phone Tools sheet and the iPhone install steps load right after opening. They join the precache (`FRAME_PART_MODULES`), so an installed app on an old version or a phone offline early still has them; a failed download retries and, if a newer build exists, offers it (the providers stay, so the ring and call state exist from the first render); Sentry's session replay is added after opening; eager chains to list services, the links-menu drawer and room capture are cut. The auth landing pages stay in the main file (P1257).
3. **A stalled main-file download** shows "This is taking longer than usual." with Reload after 15 s, from index.html itself.
4. **Size check:** `src/pwa/entry-size-budget.ts` fails the build over the limit, counting the entry and every chunk it statically imports (JS only, gzip, KiB).

**Known limits.** Existing iOS home-screen installs keep the start_url they were installed with (`/`) until reinstalled. An existing Android install (WebAPK) picks up the new start_url only after Chrome's own manifest update check, which can take days. Until then both keep the old behaviour, which is no worse than today. The Android store app loads its own start address and is unchanged by B6. Both platform facts are from documentation, not tested here.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A parallelised read applies out of order and shows stale data | MITIGATE | Each effect keeps its cancellation guard; the p1420 refresh-in-place and RSVP e2e keep passing |
| Moving modules out of the entry breaks offline or the update prompt | MITIGATE | Full offline suite, all three states plus build-A → build-B; `ROUTE_CHUNKS` updated for every moved module an offline route needs |
| `getSession()` trusts a revoked session on a read | MITIGATE | Reads only; RLS still enforces on the server; writes keep `getUser()`; an expired-session test per changed path |
| Targets set from VPN-inflated numbers | MITIGATE | Depth, counts and bytes from the fixed-latency lane; real-network LCP measured without a VPN |
| E2E timing assertions flake | MITIGATE | Assertions are on counts, depth and bytes from fixture-backed runs; wall-clock only in the separate real-network lane, reported, not asserted |
| Interception misses service-worker requests | ACCEPT | Service-worker runs are measured separately from interception runs (Playwright routing does not see SW-served requests) |
| The database region is far from the visitors | DEFER | Out of scope; B0 reports per-request latency so the case can be made with numbers |
| `fetchRoomRoster` leaves a timed-out request open on bad Wi-Fi | DEFER | From P1586's review; picked up if B0 shows connection starvation |

**Non-Goals**

- Do NOT change any loading state's look (P1586).
- Do NOT add a client read cache, request dedupe, or a data-fetching library (P1527).
- Do NOT retune pollers (P1522).
- Do NOT change who gets the shell (P1421/P1512) or how sessions restore (P1297).
- No migration, RPC, grant, RLS or table change.

## Done-When

**B6, the app's opening:**

- [x] The main file (entry closure) is at most 460 KB gzip in `vite build` output (target 450), and the build fails above it: shown by a real production build over the limit exiting non-zero with the size check's message. Evidence: at 47913faa6 the entry is 400.3 KB; with the limit lowered to 400 KB for the proof, `vite build` exited 1 printing "P1587 entry size budget: the code every opening downloads is 400.3 KB compressed, over the 400.0 KB limit"; limit restored.
- [x] After a deploy, the installed app's launch opens the installed version at once, shows "New version available, tap to refresh.", and the next launch is on the new version (`e2e/offline/p1587-installed-launch.spec.ts`).
- [x] After the same deploy a link or tab gets the new build (same file).
- [x] A stalled main-file download shows "This is taking longer than usual." and Reload after 15 s, never "offline" (same file).
- [x] The full offline suite passes, P1848's tests included: `npx playwright test --config e2e/offline/playwright.config.ts`. Evidence: 53 passed, 0 failed, 0 flaky at 47913faa6 (JSON reporter), including the 4 tests of `p1587-installed-launch.spec.ts` and the 7 of `p1848-app-open.spec.ts`.
- [x] Opening times measured again on the new build with the same method, and on claritypledge.com after deploy `[post-deploy]`. Evidence (local, median of 3, ms to content, before -> after): `/` repeat on slow 4G 2106 -> 536, weak 3669 -> 659; `/feed` first visit on slow 4G 6958 -> 5097, weak 24589 -> 18405; a tab after a deploy `/feed` slow 4G 6464 -> 4699, `/` slow 4G 5304 -> 5834 (the one slower case); no run showed "offline".
- [x] Browser check owed: any page while the main file is stalled (index.html loading screen after 15 s) at 375, 320 and desktop, light and dark: the notice sits under the mark, the Reload button is blue-bordered and at least 40 px tall, nothing overlaps. Seen: 12 screenshots (6 sizes, plain and keyboard-focused) from the 47913faa6 build, reviewed by a separate visual reviewer: Reload 40 px, blue-bordered, focus ring visible, no overflow, one line at 320. A pre-existing dark-mode strip on the right edge (the loader is 360 px wide in a 375 px window, same on a build without this change) is outside this part and filed separately.
- [ ] Founder's phone check, on an Android PWA installed (or reinstalled) after this deploy: after the next deploy, the launch shows the app within a few seconds with no "offline", "New version available, tap to refresh." appears, and tapping it (or the next launch) opens the new version. The Android store app still opens as before.

**The rest of P1587:**

- [ ] The B0 harness runs on a production build and outputs the report for every manifest route. The manifest lists every `App.tsx` route, each marked measured or excluded-with-reason. Controls prove the depth probe works: a known serial chain (today's `getEventBySlug` → `getEventAttendees`, `events-service-real.ts:424`) reads as depth ≥ 2, and two reads known to be independent read as depth 1. Raw traces are under `.private/`.
- [ ] The founder has seen the baseline and the targets are written into this spec.
- [ ] `/events/:slug`: critical-path depth before main content meets the target (expected 2), with no identical request twice (harness output before and after).
- [ ] Every other route B0 showed over target meets it, or is listed under a founder scope decision.
- [ ] The entry closure meets its target in `vite build` output and the harness. `npx playwright test --config e2e/offline/playwright.config.ts` passes with the cases named in B3.
- [ ] Each changed `getUser()` call has an expired-session test and a denied-write test (where it guards a write) passing; the signed-in boot trace shows the removed requests gone.
- [ ] `p1522-idle-request-budget`, the p1420 tests, the p1114/p1337 room suites and `src/tests/p1369-*` pass with request numbers no higher than before.
- [ ] Lighthouse mobile first-visit LCP for `/feed` and `/events/:slug`, measured locally on the production build at the profile named in the targets, meets them. `[post-deploy]` Re-measure on prod without a VPN.

## Open Questions

1. How much of the founder's own day-to-day slowness is the VPN? A one-minute check: open the same event page with the VPN on and off and compare.
2. Are signed-in pages slower in ways this measurement could not see? B0 answers it.

## Related

**P1586** (one way of loading) · P1527 (query shape, not dedupe; StrictMode-off counts; decisions.md 2026-10-21) · P1522 (request-volume guard, offline pack under automation) · P553 (route lazy-loading) · P119 (bundle size, out of date, superseded by B3) · P1369 (offline shell precache, `ROUTE_CHUNKS`) · P1264 (flat queries) · P1297 (cold-load session) · decisions.md 2026-03-19 (deferred analytics, lazy pages, fonts) · 2026-04-11 (`getUser()` hits the network)
