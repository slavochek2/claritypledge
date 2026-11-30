---
status: all-done
type: task
rank: 369
workstream: infrastructure
created_date: '2026-11-30'
tags: [pwa, bundle, calls, build]
disclosure: public
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
spec_review_hash: d3b66bb9aeb1ce8305c6ff98cea6585688f1f9a94f506d44568dd3509368a66b
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-11-30
---

# P1749: Lazy-load livekit-client out of the app shell (prod build is red)

## Problem

**Situation:** The production deploy of `ed3704cfc` (P1711 calls in chats) failed on Vercel. The
P1369 guard in `src/pwa/workbox-config.ts` threw: `p1369-shell-precache: shell chunks absent from
the precache glob: assets/index-nuT1UJld.js`. The live site still serves the previous build, so
the call button P1711 shipped is not live.

**Complication:** On Vercel that entry chunk was 2,189.18 kB. Workbox drops any file over its
default `maximumFileSizeToCacheInBytes` (2 MiB = 2,097,152 B) from the precache, and the guard then
correctly refuses a shell it cannot precache. Reproduced locally: with `VITE_SENTRY_DSN` set (a
Production-only Vercel variable, so `src/main.tsx` keeps Sentry tracing and replay in the entry)
the entry is 2,189.22 kB and the same guard error fires; without it the entry is 1,937.17 kB and
the build passes. No auth token was set, so nothing was uploaded.
`livekit-client` sits in the entry chunk because `App.tsx → contexts/chat-layer →
call-provider → lib/calls/use-call` imports it statically (`Room`, `LocalAudioTrack`,
`setLogLevel`), and `call-engine`, `call-join`, `call-mic`, `call-session` import its runtime
values (`AudioPresets`, `RoomEvent`, `Track`, `ConnectionError`, `DisconnectReason`). Its sources
are the largest dependency in the entry (1,437 kB of source per the source map).

**Question:** How do we get the shell back under the limit, keeping P1369's invariant and calls
working?

> Founder framing: "get the shell chunk back under the limit without breaking the p1369 invariant
> (precache exactly the shell's own JS) and without breaking calls. Recommended direction:
> lazy-load livekit-client (dynamic import at join time), so visitors who never call never
> download it."

## Appetite

Blast radius: medium — the app shell for every visitor, and the call join path (founder-only
today). Reversibility: high, git revert. Decision density: zero founder decisions; the direction
was chosen by the founder, and the module boundary is a technical call recorded in Solution.

## Solution

`use-call.ts` is the only module outside `lib/calls` that reaches the engine, so the boundary is
drawn there. The hook, the provider and the components stay in the shell. The engine library and
the modules that use its runtime values (`call-join`, `call-mic`, `call-session`, the engine-bound
parts of `call-engine`) move into one lazily-fetched chunk behind a single `import()`, which the
P1369 rules cache at runtime like any other lazy chunk.

- Shell-safe constants and types (limits, `CALL_ROOM_OPTIONS`, the reconnect policy, the session
  shape) move to a module with type-only engine imports; the existing modules re-export them, so
  every current import path keeps working. `AudioPresets.speech` becomes its literal value
  (`{ maxBitrate: 24_000 }`), which the existing p1688 test already pins to the vendor's value.
- The join starts the engine load alongside the pass request and awaits it **before** the
  microphone is opened, so a failed load holds nothing and ends as the existing `failed`; the wait
  checks the generation counter like every other step. The microphone prompt waits no longer than
  today unless the engine chunk is slower than the pass request.
- `setLogLevel(warn)` runs when the engine chunk loads, before any room exists, so no engine log is
  ever written above warn level.

## Alternatives Considered

- **Raise `maximumFileSizeToCacheInBytes`.** Rejected: every visitor's service worker would
  precache a shell that includes a call engine most visitors never use, and the next dependency
  would hit the new ceiling the same way.
- **Split livekit into its own vendor chunk (`manualChunks`).** Rejected: a static import keeps it
  in the shell's import closure, so P1369 still precaches it on every install.

## Invariants

- P1369: the precache holds exactly the shell's own JS (entry + its static imports); the
  `p1369-shell-precache` guard stays as is and must pass.
- `use-call.ts` note (round 17/18): `useCall` callers must stay outside any Suspense boundary that
  can re-suspend, so the lazy load is a plain `import()` inside the async join, never `React.lazy`.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| First join waits for the engine chunk (a few hundred kB) | ACCEPT | Fetched in parallel with the pass request, cached afterwards; founder-only today |
| Engine chunk fetch fails (offline, or an old tab after a deploy removed the hash) | MITIGATE | Load is awaited before anything is opened; the join ends as `failed`, and the next attempt retries the import |
| Production Sentry code keeps the shell near the limit as the app grows | DEFER | This fix restores headroom; a size budget check is a follow-up note |

**Non-Goals**
- Do NOT change the guard, Workbox limits or glob patterns.
- Do NOT change call behaviour or any test assertion.
- Do NOT provision `CALL_CRON_SECRET` (founder action) or touch the red p1733 unit test (tracked separately).

## Done-When

- [x] In a build with `VITE_SENTRY_DSN` set (the Production shape), no chunk in the generated `sw.js` precache list contains `livekit-client` sources (checked via each chunk's source map), with entry sizes before and after pasted Evidence: entry before 2,189,221 B (livekit sources 1, build exit 1), after 1,602,359 B on the final commit (livekit sources 0); engine chunk `call-runtime` 584.71 kB, not precached.
- [x] That build exits 0 with the `p1369-shell-precache` guard passing and every precached JS file under 2,097,152 B Evidence: `VITE_SENTRY_DSN=<dummy>` build with `SENTRY_AUTH_TOKEN` unset, exit 0; sw.js precaches 1 JS file, 0 over the limit.
- [x] Existing call tests (p1688, p1711, `src/tests/call*`) and P1369 SW tests pass with no test file changed Evidence: p1688/p1711/p1369/p864 75 files 1,409 passed (same as baseline); full vitest 1301 files passed; no `src/tests/call*` files exist. New test `p1749-call-engine-lazy.test.ts` added (guard seen failing on a mutation).
- [x] In a real browser on the local app with a founder test account, a call starts and joins, and the network log shows the engine chunk requested only after the call button is pressed Evidence: `e2e/p1711-chat-calls.spec.ts` real Chromium, founder allow list, TEST engine, FUNCTIONS trusted: 13 passed, re-run on the final commit b8951639c: 13 passed (first run, before the call-loader extraction, had 1 failure, call stayed ringing; not reproduced on re-run, main passed 13/13: unexplained flake). Built entry reaches the engine only via `import("./call-runtime-*.js")` inside the join loader; index.html has no preload of it.

## Review outcome

Three external review rounds (Gemini, Codex, GLM; receipt written). Fixed: no metered pass is spent once an engine load has failed on the page; a refused pass no longer waits for the download; the import guard scans all of `src`. Rejected: an idle warm-up (it would download the engine before the call button, against Done-When). Accepted residual: on a tab older than a deploy, the first failed join can spend one pass, because the existing tests specify the pass request starts at once on join. Follow-ups for the founder: a reload prompt instead of generic `failed` when the engine chunk is gone; two test-strength gaps (retry reaching the loader; a timer-advanced no-warm-up test).
