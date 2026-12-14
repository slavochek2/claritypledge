---
status: week
type: bug
rank: 414
severity: high
workstream: foundation
date_reported: '2026-12-14'
created_date: '2026-12-14'
drafted_by: opus
exec_model: opus
exec_effort: high
tags: [offline, pwa, auth, loading]
disclosure: public
delivery_stage: create-bug
pipeline_ran: [create-bug]
---

# P1848: Opening the app hangs on the loading screen, or says "You're offline", while the internet works

## Summary

With working internet, opening the app can stay on the loading screen without limit, or show "You're offline". Both were reproduced on prod on 2026-12-14, and one stall produces both.

> Founder: "on mobile opening the app is weird [...] sometimes it shows offline" · "the PWA sometimes is just hanging on the loading screen. And then after a while, it resolves. But it's much easier and faster for me to access the website." · "if I click and there is internet, it just needs to load."

## Root Cause

Two defects, both confirmed on prod:

1. **Every data read waits for the sign-in library, with no time limit.** auth-js 2.84.0 (`GoTrueClient.js`, `_acquireLock(-1, …)`) makes each request wait for a lock shared by all tabs of the site in that browser. If another tab holds the lock, or a token refresh gets no answer, no data request is sent at all. Nothing fails, so nothing recovers.
2. **The app says "offline" without checking.** `readThrough` (`src/lib/offline-read-cache.ts`) returns `{ source: 'offline' }` when a read with no saved copy passes 4.5 s (`UNCACHED_DEADLINE_MS`), even if no request failed. The page then mounts `NeedsConnection`, whose report turns the strip to "Offline" directly. P1540 (offline only after a failed probe) and P1337 (slow is not offline) cover the connectivity flag and reads *with* a saved copy. Neither covers this path. INBOX-241 is the same defect on the event room.

### Evidence (prod, signed out or with an expired made-up session, headless phone profile, `navigator.onLine` true throughout)

| Case | `/feed` | `/` (the PWA's start page) |
|---|---|---|
| Control | content at 1.6 s | content at 1.2 s |
| Data answers take 5.5 s, all succeed | "You're offline" at 5.3 s, then flips between loading and offline about every 5 s until 24.7 s | same |
| Another tab holds the auth lock | "You're offline" at 5.3 s, **0 data requests sent, 0 failed**; loads once the lock is released | loading screen until the lock is released (24 s in the test), "This is taking longer than usual" at 15 s |
| Token refresh gets no answer | same flipping, 0 data requests sent | loading screen for the whole 28 s test |

The health probe answered normally in the lock and token cases on `/feed`, so the app had proof that it was online. Each flip also drops the read in progress and starts it again: 30 data requests instead of 12.

### What is still a hypothesis

**Which trigger hits the founder's phone.** Candidates: (a) a stale Chrome tab holds the lock, which the installed PWA shares with Chrome; (b) a token refresh stalls while the phone's connection wakes up; (c) the new version's code is still downloading after a deploy (P1587).

- For (a): seen once on a real phone during P1738 (1 lock held, 8 waiting; closing tabs cleared it; [decisions.md](../docs/decisions.md), "the auth library's tab lock has no timeout"). It would also explain why the website feels faster than the PWA.
- **Cheapest check:** when it hangs, read `navigator.locks.query()` in the PWA over USB debugging before touching any tab. A held `lock:sb-…-auth-token` confirms (a) or (b); its `clientId` tells which. An empty list points to (c).

### What the Mixpanel data can and cannot say

`offline_strip_episode`, 2026-11-13 to 2026-12-14: 418 episodes, 365 of them began as plain "Offline" and 50 as "Saved copy · updating…". Among visitors who touched the page, 10 of the 96 on Android saw "Offline" at least once (59 episodes; internal accounts not excluded, because the event carries no such flag).

It cannot tell a false "Offline" from a true one: `navigator_online` is read when the episode *ends*, so it is always true; the cause is not recorded; and time in the background counts as duration (30 of the 59 Android episodes last over a minute). P1677's decision criteria look only at `first_state = slow`, so they miss this defect. Nothing records time spent on the loading screen.

## Invariants

- "Offline" is shown only when the browser reports no network, or a request failed and a probe failed too (P1540). Slowness alone never shows it (P1337).
- A network that hangs without failing still ends in a clear state, never an endless spinner (P1369).
- Opening the app never signs a person out because the network is slow (P1297).
- No wait at startup is unbounded.
- A read in progress is not thrown away and repeated because it is slow.

## Reproduction Steps

1. In one tab open `https://claritypledge.com/robots.txt` and run in its console: `navigator.locks.request('lock:sb-besjtuodziykmjidubzw-auth-token', () => new Promise(() => {}))`
2. In a second tab of the same browser profile, with no saved site data, open `https://claritypledge.com/feed`.
3. Observe "You're offline · This page hasn't been saved yet." after about 5 s.
4. Open `https://claritypledge.com/` in the second tab. Observe the loading screen, which does not end.
5. Close the first tab. The page loads.

**Reproduction rate:** 100% with the stall in place. On the founder's phone: intermittent.

## Expected Behavior

With internet, the app loads. If something is slow, the screen says it is loading, never offline, and one stuck tab or request cannot hold up the app.

## Actual Behavior

See the evidence table.

## Affected Files

- `src/lib/offline-read-cache.ts`: the second deadline in `readThroughInner` returns `offline()` with no failure seen
- `src/app/components/offline/needs-connection.tsx`: mounting it reports "offline" unconditionally
- `src/app/contexts/offline-status-context.tsx`: `useOfflineStripText` shows "Offline" for any needs-connection report; `reconnectTick` restarts the slow read
- `src/lib/supabase.ts`: client options (no lock limit, no limit on the token refresh)
- `src/auth/AuthContext.tsx`: `getSession()` at startup has no limit
- `src/app/components/offline/offline-strip-episodes.ts`: no cause, no visible time
- Pages that render `NeedsConnection`: feed, stake, groups, point, story, letter, event detail and the event room (`grep -rln NeedsConnection src`)

**Android app:** it loads the live site (`MainActivity.java`, `setServerUrl`), so it has the same defects and a web fix reaches it without a store release. Its storage is separate from Chrome's, so a Chrome tab should not block it; a stalled token refresh and the false "Offline" should. From reading the code, not tested on a device.

## Severity

**High.** It hits the first screen, on phones, and tells people something false about their connection.

## Fix Approach

1. **Remove the unlimited wait.** Compare two options in `/reproduce`:
   - **Upgrade supabase-js (preferred).** auth-js 2.120.0 no longer uses the shared lock by default (checked in the package source). INBOX-524 records 18 failing tests with that version (p1386, p1542, p1562) that need a verdict first.
   - Stay on 2.84 and pass a custom `lock` with a time limit. Riskier: two tabs may then refresh at once.
   - Either way, limit the token refresh request itself. No limit was found in 2.120's `lib/fetch.js`. A refresh cut off after the server used the token must not sign the person out.
2. **Say "offline" only when confirmed.** When a read without a saved copy passes its deadline and nothing failed, ask the existing probe. Probe fails: offline, as today. Probe succeeds: keep the loading state (with the existing 15 s "taking longer" message), keep the same read, and show its answer when it arrives.
3. **Record enough to prove it.** Add to the strip event: cause (browser offline, failed request and probe, deadline), network state at the *start*, and visible time. Add one event per app open: time to content, and what it waited for (code, sign-in, data), and whether it ran as website, installed PWA or Android app.

**Not here:** the size of the app's main file and the wait after a deploy ([P1587](p1587_page_speed.md)).

## Acceptance Criteria

- [ ] With another tab holding the auth lock, `/` and `/feed` show content, and "offline" never appears
- [ ] With the token refresh unanswered, a signed-in person sees content or an honest loading state within a stated limit, is never told they are offline, and is still signed in afterwards
- [ ] With data answers delayed to 5.5 s, 8 s and 12 s, `/feed`, `/events/:slug` and a story never show "offline", do not flip between states, and send no more data requests than a normal load
- [ ] With the connection really down, or hanging so that the probe fails too, "You're offline" still appears (the offline suite passes: `npx playwright test --config e2e/offline/playwright.config.ts`)
- [ ] The new regression tests fail on the code before the fix
- [ ] The strip event carries cause, starting network state and visible time; the app-open event arrives with its waiting phase and its surface (website, PWA, Android app)
- [ ] On a real Android phone, opened 10 times each after more than an hour in the background (PWA with Chrome tabs open, and the Android app): no false "offline" and no endless loading screen
- [ ] `[post-deploy]` Two weeks of events: number of "Offline" episodes with cause "deadline" is 0, and time to content is reported per surface

## Related

P1540 · P1337 · P1369 · P1297 · P1677 · P1587 · P1738 · INBOX-241 · INBOX-524
