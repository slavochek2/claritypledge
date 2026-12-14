---
status: all-done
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
pipeline_ran: [create-bug, reproduce, fix, ship]
reproduce_artifact:
  test_file: e2e/offline/p1848-app-open.spec.ts
  root_cause: "every read waits without limit for the auth library's cross-tab lock or an unanswered token refresh; readThrough then says offline after 4.5 s of silence without asking whether the server is reachable"
  confidence: high
  surfaces_in_scope: [root-redirect, feed, stake, groups, point, story, letter, letter-code, event-detail, event-room]
  surfaces_deferred: []
  reproduced_at: 2026-12-14
  fix_shape: open
  fix_shape_why: "upgrade to the lockless auth library vs a custom lock with a time limit on the current version"
completed_at: 2026-12-14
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

- For (a): seen once on a real phone during P1738 (1 lock held, 8 waiting; closing tabs cleared it; [decisions.md](../../../docs/decisions.md), "the auth library's tab lock has no timeout"). It would also explain why the website feels faster than the PWA.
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

**Android app:** it loads the live site (`MainActivity.java`, `setServerUrl`), so it has the same defects and a web fix reaches it without a store release. Its storage is separate from Chrome's, so a Chrome tab should not block it (the P1738 note that the app shares Chrome's lock was about the earlier proof shell, which ran inside Chrome); a stalled token refresh and the false "Offline" should. Tested on a device after the fix only.

## Severity

**High.** It hits the first screen, on phones, and tells people something false about their connection.

## Fix Approach

1. **Remove the unlimited wait.** Compare two options in `/reproduce`:
   - **Upgrade supabase-js (preferred).** auth-js 2.120.0 no longer uses the shared lock by default (checked in the package source). INBOX-524 records 18 failing tests with that version (p1386, p1542, p1562) that need a verdict first.
   - Stay on 2.84 and pass a custom `lock` with a time limit. Riskier: two tabs may then refresh at once.
   - Either way, limit the token refresh request itself. No limit was found in 2.120's `lib/fetch.js`. A refresh cut off after the server used the token must not sign the person out.
2. **Say "offline" only when confirmed.** When a read without a saved copy passes its deadline and nothing failed, ask the existing probe. Probe fails: offline, as today. Probe succeeds: keep the loading state (with the existing 15 s "taking longer" message), keep the same read, and show its answer when it arrives.
3. **Record enough to prove it.** Add to the strip event: cause (browser offline, failed request and probe, deadline), network state at the *start*, and visible time. Add one event per app open: time to content, and what it waited for (code, sign-in, data), and whether it ran as website, installed PWA or Android app.

**Not here:** the size of the app's main file and the wait after a deploy ([P1587](../../p1587_page_speed.md)).

### Reproduced (2026-12-14, production build against TEST)

`e2e/offline/p1848-app-open.spec.ts`, one test per row of the evidence table. Before the fix: the three delay tests show
`loading, offline, loading, offline, …` (12 s: no content within 68 s), the held lock and the unanswered refresh end in no
content and no notice; the control and the "really down" case pass. With the fix: 7 of 7 pass.

**The offline suite itself was blind.** Since TEST moved off `*.supabase.co` (P1576), the production security policy made
the browser refuse every read, and the suite's network patterns matched nothing. 30 of its 42 older tests pass on the
unfixed code once the harness follows the configured server; the rest had drifted from later UI and P1420 decisions.

### Decisions in the fix

- **Wait limit:** the token refresh request is cut off after 8 s, then 12 s, then 20 s, and retried by the auth library (it
  starts no new try after 30 s). A busy answer (409, 429) counts as no answer, so it never signs anyone out. A
  page says "This is taking longer than usual." at 15 s at the latest.
- **Offline question:** asked after 1.5 s of silence, answered by 4.5 s. If the server answers, the same read goes on until
  15 s pass without any data answer (60 s at most). **Accepted limit:** when the check gets no answer either within that
  time, the app still says "offline" (the P1369 rule that a dead network ends in a clear state within 6 s), and the page
  repairs itself when the read's answer arrives.
- **Answered as nobody:** after a failed refresh the new library sends reads without the person's sign-in for up to a
  minute. Such an answer is never stored, never "not found" and never "offline"; the read is repeated when the sign-in is
  back.
- **Sign out** waits 5 s for the server at most, then signs out this device.
- **Words:** no new copy. The slow page uses the page loader's existing sentence.

- **Library upgrade chosen** (2.84 to 2.120) over a custom time-limited lock: with the custom lock two tabs may refresh at
  once on a version that does not expect it. INBOX-524's 18 failures were the test mocks and the Node version (the new
  library needs a built-in WebSocket, Node 22 or later), not the app; the full unit suite passes on the installed version.

### Known limitations (written down in review, not fixed)

- A health check that itself answers with a server error counts as "online": the page says "taking longer" at 15 s.
- A saved copy shown while the sign-in stays down reads "updating" until the sign-in is back or a request fails.
- After two unanswered sign-in tries, the 12 s and 20 s limits stay until any answer arrives, also on a new network.
- When the server answers nothing for about 40 s, the sign-in can take up to a further minute to recover.
- `app_open` attributes code downloads inside nested loaders to another phase; some rarely used skeletons are not marked.

## Cost Budget

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Mixpanel `app_open` | 1 per page load x 1 event = 1 | no timer | 0 (bots and dev send none) |
| Supabase health check | at most 1 per read with nothing saved that is silent for 1.5 s, shared by all reads in flight: 1 to 2 per slow open, 0 on a normal one | no timer added | same |
| Token refresh | up to 3 in 41 s when unanswered, then none for 60 s, instead of 1 that never ends | as before | as before |

1. **Fits the plan limit today?** Yes for what this adds: page loads per month x 1 event against Mixpanel Free's 1M events
   ([registry](../../../docs/technical/metered-services.md)). A page load already sends at least two events.
2. **Fits at 10x?** Yes on the same formula. Nothing here grows with time on the page: each event is sent once per load, and
   the health check is single-flight with a 2 s pause after a failure.
3. No upgrade needed. **Guards:** `src/tests/p1848-app-open.test.tsx` (sent once) and
   `e2e/offline/p1848-app-open.spec.ts` (no more data requests than a normal load).

## Acceptance Criteria

- [x] With another tab holding the auth lock, `/` and `/feed` show content, and "offline" never appears **Evidence:** offline suite row 3; real phone, 10 of 10 opens at 0.9 to 1.8 s with the lock held before and after.
- [x] With the token refresh unanswered, a signed-in person sees content or an honest loading state within a stated limit, is never told they are offline, and is still signed in afterwards **Evidence:** offline suite row 4 (limits 8, 12 and 20 s; notice at 15 s; session kept).
- [x] With data answers delayed to 5.5 s, 8 s and 12 s, `/feed`, `/events/:slug` and a story never show "offline", do not flip between states, and send no more data requests than a normal load **Evidence:** offline suite row 2, at 5.5, 8 and 12 s.
- [x] With the connection really down, or hanging so that the probe fails too, "You're offline" still appears (the offline suite passes: `npx playwright test --config e2e/offline/playwright.config.ts`) **Evidence:** 49 of 49 offline tests. In the complete run two failed: one when the Mac's Wi-Fi really dropped (system log, 17:58:24), one on an outdated assertion, changed with proof; each passed twice afterwards.
- [x] The new regression tests fail on the code before the fix **Evidence:** see Reproduced; the delay, lock and refresh tests failed before the fix.
- [x] The strip event carries cause, starting network state and visible time; the app-open event arrives with its waiting phase and its surface (website, PWA, Android app) **Evidence:** unit tests of both events; arrival in Mixpanel is checked after the push, because the test site sends no analytics.
- [x] On a real Android phone (Galaxy S22 Ultra, test site), opened 10 times each: no false "offline" and no endless loading screen. **Evidence 2026-12-14:** Android test app, cold start with an expired sign-in: 10 of 10, content at 1.9 to 2.5 s, still signed in. Chrome with a stuck tab: 10 of 10. The hour in the background was simulated by expiring the stored sign-in.

## Post-deploy verification

Only checkable on the live site, so not boxes:

- The same phone check on the installed PWA with Chrome tabs open (it only opens the live site). **Done 2026-12-14:** 10 of 10 opens, content at 1.1 to 2.6 s, never "offline"; 5 of them with a stuck tab holding the lock. The first open still ran the saved old version, the other nine the new one.
- The reproduction steps on claritypledge.com, with analytics blocked. **Done 2026-12-14**, the same script just before and after the deploy. Before: "offline" from 5.9 s with the lock held, with answers 8 s late and with the refresh unanswered; `/` ended in "could not load your account". After: content at 1.9 and 2.0 s with the lock held; the other two cases never said "offline".
- The `app_open` event and the new strip properties arrive in Mixpanel. **`app_open`: done**, from the website, PWA and Android app (53 events, all `content`). The strip properties are not yet checked (INBOX-545).
- Two weeks of events (INBOX-545): number of "Offline" episodes with cause "deadline" is 0, and time to content is reported per surface.

## Related

P1540 · P1337 · P1369 · P1297 · P1677 · P1587 · P1738 · INBOX-241 · INBOX-524
