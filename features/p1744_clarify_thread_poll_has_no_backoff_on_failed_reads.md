---
status: in-progress
type: bug
rank: 365
severity: medium
workstream: clarify
date_reported: 2026-11-30
created_date: 2026-11-30
drafted_by: opus
exec_model: opus
exec_effort: high
tags: [clarify, polling, metered-services, retry]
disclosure: public
delivery_stage: fix
pipeline_ran: [create-bug, reproduce, fix]
reproduce_artifact:
  test_file: src/tests/p1744-clarify-thread-poll-backoff.test.tsx
  root_cause: "setInterval poll at use-clarify-thread.ts:84-90 keyed on `working` from the last applied answer; failed reads never change it, and nothing counts failures, guards an open read, or bounds a hung one"
  confidence: high
  surfaces_in_scope: [use-clarify-thread]
  surfaces_deferred: [P1745]
  reproduced_at: 2026-11-30
spec_review_hash: 28c52ab2131976349d9b250ed567e6a3906e7a4ec3af0207e232400eb45e8efa
spec_review_vendors: [gemini, openrouter]
---

# P1744: The Clarify thread poll has no backoff or bound when reads fail

## Summary

While a Clarify draft is queued or running, `use-clarify-thread.ts` reads `get_clarify_thread` every 3 s. If those reads keep failing or hang, a visible tab goes on starting a new read every 3 s with no backoff, no limit and no check for a read still in flight. That breaks rule 4 of `docs/technical/metered-services.md` (retries bounded, with backoff and jitter, and a request-volume assertion). Filed from INBOX-431. P1733 review round 40 found it: a lost pick answer can now reveal a queued draft, which starts this poll.

## Root Cause

`src/app/pages/chat/use-clarify-thread.ts:83-90` (read on main at `6c251ea97`):

```ts
const working = drafts.some((d) => d.state === 'queued' || d.state === 'running');
useEffect(() => {
  if (!working) return;
  const t = setInterval(() => {
    if (document.visibilityState !== 'hidden') void reload();
  }, POLL_MS);
  return () => clearInterval(t);
}, [working, reload]);
```

- `working` comes from the last applied answer. A failed read never changes `drafts`, so a backend that keeps failing leaves `working` true, and the interval runs until the thread changes or the pane unmounts.
- `reload()` (lines 37-52) has no deadline, and the interval never checks whether the previous read has finished. A read that hangs does not slow the next one, so hung requests stack up at one per 3 s.
- Nothing counts consecutive failures, so there is no backoff and no limit.
- Wrapping the read in `withDeadline` alone would not stop the stacking on the wire: it bounds how long the caller waits, never the request itself (`with-deadline.ts`: "This does NOT cancel the underlying work"). The request has to be cancelled too (`abortSignal`, which postgrest builders support and `event-list-reads.ts` already uses). Spec review, GLM #2.

`getClarifyThread` (`src/app/data/clarify-service.ts:185`) is a plain `supabase.rpc` with no timeout of its own. `src/lib/with-deadline.ts` exists, and P1733's topic reads already use it.

## Invariants

- A hidden tab makes no poll request (metered-services rule 3). The current code already does this, and the fix must keep it.
- Event-driven reads still happen: a run this tab started ending (`onClarifyRunEnded`), the thread being touched (`onClarifyThreadTouched`), and the catch-up read when the tab is shown again. The fix is not allowed to make the drafts go stale after a successful action.
- A successful read resets the backoff, and the 3 s cadence comes back while a draft is still queued or running. A draft running on another device must still show up as done within about one poll interval once reads work again.
- An answer older than one already applied is never applied (the existing `issued`/`applied` numbering).
- Only poll reads count toward the failure run. An event-driven read that fails does not advance it; one that works clears it. A poll read that fails after a newer read has already answered is not news and is not counted (spec review, Gemini #8 / GLM #9).
- Another thread starts with no failures behind it, and only one poll chain ever runs, including under React StrictMode's double effects (Gemini #4, #9 / GLM #6, #8).

## Reproduction Steps

1. Open a Clarify thread at `/chat` with a draft that is queued or running, so the last read shows `queued` or `running`.
2. Make `get_clarify_thread` fail on every call. In a test, mock `getClarifyThread` to reject, or never resolve, after the first answer.
3. Keep the tab visible and advance time by 60 s.
4. Observe: `getClarifyThread` is called about 20 more times (one per 3 s), with no growing gap and no stop. With a mock that never resolves, all 20 calls stay in flight together.

**Reproduction rate:** 100%. The canary `src/tests/p1744-clarify-thread-poll-backoff.test.tsx` was run before any fix, at main `72253b12f`: 4 failed, 2 passed (the 2 controls).
- Failing reads: `expected [ 3000, 6000, 9000, 12000, …(196) ] to deeply equal [ 3000, 6000, 12000, 24000, 48000 ]`, which is 200 reads in 10 minutes instead of 5.
- Hung reads: `expected [ 3000, 6000, 9000, 12000, …(16) ]` against `[ 3000, 16000, 32000, 54000 ]`, which is a new read every 3 s while the earlier ones are still open.
- Recovery tests: `expected 201 to be 6`, because the poll never stops.

## Expected Behavior

- The first retry after a failed poll read keeps the 3 s rhythm; from the second failure in a row on, each wait doubles. Every wait is stretched by jitter, so tabs do not ask in the same second. (The draft said "waits longer" after the first failure; the pinned numbers never did. Gemini #7.)
- After a bounded number of consecutive failed poll reads, the poll stops. It starts again when a read made elsewhere works (an event, Retry), when Try again queues a draft (`markQueued`), or when the tab is shown again.
- Numbers pinned by the canary (an engineering choice, not a founder one):
  - a working poll reads every 3 s;
  - after the f-th failed poll read in a row, the next one waits 3 s · 2^(f−1) · (1 + jitter·0.5): 3, 6, 12, 24 s before jitter;
  - the 5th failed poll read in a row stops the poll;
  - a poll read with no answer after 10 s counts as failed, and its request is cancelled.
- The 30 s cap cannot bind with a stop at 5 (the waits top out at 24 s). It stays in the shared helper as a guard for other callers (P1745) and is pinned on the helper itself (Gemini #5 / GLM #1).
- That comes to 6 calls in 10 minutes (the first read plus 5 failed poll reads), then none, against 201 today.
- No new poll read starts while the previous one is unanswered. Hung reads in a row come at 3, 16, 32, 54 and 88 s, and the poll stops after the 5th times out at 98 s.
- **Tab shown again (a behavior change, flagged by GLM #5):** when a poll read fell due while the tab was hidden (a tick, or a poll that started or was recovered while hidden), or the poll had stopped after failures, showing the tab makes one read at once and the poll resumes from there. That is at most one read per show, and only while a draft is queued or running. Before, the poll simply resumed on its next 3 s tick; the event catch-up (`missed`) is unchanged. A tab hidden mid-backoff keeps its failure count (GLM #4).
- A request-volume assertion in the test pins the number of reads made in a fixed window while reads keep failing (rule 4).

## Actual Behavior

The visible tab makes one `get_clarify_thread` call every 3 s for as long as reads fail, about 1,200 calls an hour per open tab. Each hung call stays open alongside the next ones.

## Affected Files

- `src/app/pages/chat/use-clarify-thread.ts:83-90`: the poll interval. Lines 37-52 hold `reload`, with no deadline and no failure count.
- `src/app/data/clarify-service.ts:185`: `getClarifyThread`, with no timeout of its own.
- Surface audit (`/reproduce` Phase 2b, every `setInterval` under `src/app/pages/chat/` and `src/app/data/`):
  - `use-canvas-thread.ts` + `use-run-poll.ts` (3 s): **same bug**. `load` swallows failures, so the poll keeps going. Deferred to **P1745**.
  - `chat-provider.tsx` safety poll (60 s) and list poll (120 s), `use-chat-home.ts` `useKeepFresh` (60 s, with an in-flight guard): fixed-cadence safety reads with no retry, 20 times slower. Not this bug.
  - `event-room-service.ts` (30 s) and `transcribe-service.ts` (15 s) reconcilers: an open read takes a new tick as "dirty" and runs it after it finishes, so reads never overlap. Not this bug.
  - `DictationControls.tsx`: a UI timer with no reads.

## Severity

**Medium.** It costs requests and egress only while the backend is already failing. Nothing breaks for the person, but it adds load at exactly the moment the service is struggling.

## Fix Approach

Replace the `setInterval` with a chain of `setTimeout` calls, where each one starts only after the previous poll read has settled. Built as a small hook, `src/app/pages/chat/use-backoff-poll.ts`, so P1745 can reuse it:
- On success, the next read comes after the interval (3 s).
- On failure, the wait is `interval × 2^(failures−1)`, capped, then stretched by up to half again. That is the same factor as `use-canvas-thread.ts:158`, which was checked by command.
- After 5 consecutive failures the poll stops. `recovered()` (called by a read made elsewhere that worked, and by `markQueued`) or the tab shown again restarts it. A tab-shown restart reads at once.
- A poll read gets a 10 s `withDeadline`, and the poll owns its request's `AbortSignal` (`getClarifyThread` takes an optional `signal`). The poll aborts it once the read is over, which cancels a request that hung past its deadline, and in the effect's cleanup. So a stop, a thread change, an unmount or a restart for new options never leaves a poll request open beside the next one. A recovery (`recovered()`, Try again) is the exception: since round 6 it never cancels a poll read in flight; that read settles or fails at its deadline and then schedules the next timed read itself, so two poll reads never overlap. Only a catch-up or an event read can be open beside it (counted in C). An answer that arrives after cancellation is dropped, and the next read brings the state (Gemini #2 / GLM #3).
- A read returns `'ok' | 'failed' | 'ignored'`. `'ignored'` covers an answer that is not news: an older read than one already applied, a thread the pane has left, an unmounted hook, or a request the poll cancelled. It counts neither way, and only an `'ok'` read made elsewhere calls `recovered()` (code review round 2).
- The poll has the only `visibilitychange` listener. On a tab show it asks the thread hook first (`onShown()`): when an event was missed while hidden, the hook makes its catch-up read itself, sent at the show, and the poll drops the show read it owed or had armed and keeps its rhythm. Otherwise the poll makes the show read. That keeps it to one read per show, beside at most a read that was already in flight across it. The catch-up is never left to the poll, because a poll read can be cancelled before it starts: an older answer saying every draft finished ends the poll (code review round 7, Codex #1, which reversed round 3's "the poll's read stands in for the catch-up"). The catch-up keeps the poll read's 10 s deadline, so a hung one shows the thread's error and Retry and its request is cancelled. When it replaces a stopped poll's show read, the poll stays stopped, and a failed catch-up leaves the event owed, so the next show reads once more even with no poll running: one read per show, never a retry loop (code review round 8). Any read that works and is applied settles a catch-up still owed (a Retry included), since a read sent before the missed event is dropped. The catch-up has one request at a time: a newer catch-up, an event missed while hidden, a Try again, a thread change or an unmount cancels the one still open, since its answer would be dropped anyway (code review rounds 9 and 10). What a cancelled catch-up was owed stays owed until a newer read is applied: a Try again that cancels it while the retry's own read then fails leaves the next show to read once (round 11). A poll stopped by failed reads stays stopped through the show read it owes until that read actually starts or a read elsewhere works, so a catch-up that replaces it re-stops the poll whatever its threshold now says (code review round 9).
- An event missed while the tab is hidden drops the answer of every read already in flight, as `markQueued` does: those reads were sent before what the event reports, so an older snapshot cannot land after the show's catch-up, whether the catch-up works, fails or is still open (code review round 8, Codex #4).
- Turning the poll off (no draft queued or running) forgets its failures and any read it owed a tab show, so the next poll starts fresh.
- A request the poll cancelled is never applied, even if it answered anyway (the pane can be back on the same thread by then), and an `'ignored'` answer changes nothing on screen, the end of the skeleton included (code review round 3).
- A second show before an armed show read starts adds no read: with no missed event the armed read still runs, and with one the hook's catch-up replaces it. A new thread drops any read the poll owed a show, since the thread does its own first read (code review round 3).
- A thread opened while the tab is hidden makes no request until the tab is shown (metered-services rule 3; this was already true of every later read, not of the first). Opening a thread also forgets an event missed for the previous one (code review round 3).
- A read that worked, or an accepted Try again, never cancels a read a tab show armed, and never cancels a poll read in flight: a read that answers after a show may have been sent before it, so it cannot stand in for the catch-up (code review round 6, which reversed round 4 and 5's "a working read replaces the armed one"). The cost is at most one extra read per show, when a read was in flight across it. A hung poll read is left to its 10 s deadline; its failure is older than the read that worked, so it counts neither way.
- The poll reschedules itself directly when a tab is shown or a read recovers it; it no longer restarts through a React state update, whose cleanup could land after its timer had fired. A poll that starts or is rescheduled while the tab is hidden keeps no timer and owes the show one read, so a Try again answered while hidden is read at once on show (code review round 6).
- The `reload` the thread hands to its cards waits while the tab is hidden, like the event reads: a Retry or a publish that answers after the tab was hidden reads once on show (metered-services rule 3; code review round 4, Codex #4). With no thread, nothing is read now or on show, whichever path asks.
- The effect's cleanup sets a per-run `stopped` flag that is checked after the await, so a read settling after unmount, a thread change or a StrictMode re-run never schedules a second chain.
- Changing the thread (a new `read`) resets the failure count. A poll stopped by failed reads stays stopped when it restarts for any other reason (new options, a raised threshold included), and reads again only on a show or a recovery (code review rounds 7 and 8).
- **Not in scope:** two races need one hook instance to move from thread A to B (and back) while A's requests are still open: an answer from A's earlier visit can end the skeleton on the return, and A's Retry can make B's first answer look stale (code review round 4, Codex #2 and #3). Every production caller keys the panel by thread (`ChatHomePage.tsx:66, 77, 78`, `workspace-chat.tsx:223`), so a thread change mounts a new hook and neither race can happen. Both predate this fix. A visible thread opened under React StrictMode in development still makes two first reads, as before (GLM #5).
- **Not in scope:** the first read and event-driven reads keep no deadline (the show's catch-up excepted, above). Each is one request per event, never repeated, so they cannot stack. A hung first read leaves the skeleton up, as it does today (Gemini #10).
- Fake-timer unit tests pin the read counts for failing and hanging reads, jitter, the cap, StrictMode, a thread change, Try again, and a tab hidden mid-backoff. Round 2 adds: a restart cancels the open request, an unmount cancels it, a late answer for a left thread does not reset the new thread's backoff, a late answer after a deadline is dropped, Retry through `reload()`, one read per tab show, the poll starting fresh after it is turned off, and `getClarifyThread` sending the signal. Round 6 replaces "a restart cancels the open request" with "a hung poll read is left to its deadline after a recovery, and counts neither way", replaces "a working read replaces an armed show read" with "it does not cancel it", and adds: a read sent before a hide that answers after the show keeps the catch-up, and Try again answered while hidden (stopped poll; no poll) reads at once on show. Each new or changed test fails on the round 5 hooks. Round 7 adds: an older answer saying every draft finished, landing after a show, does not lose the catch-up for a touch made while hidden; a stopped poll stays stopped when its options change (both fail on the round 6 hooks); and after a stop, 10 shows make 10 reads (a volume pin for rule 4, which passes on both). Round 8 adds: a hung catch-up on a stopped poll is cancelled at 10 s; a stopped poll stays stopped when a second show's catch-up replaces the first show's armed read, and when its threshold is raised; an older snapshot landing after a failed catch-up is dropped (these 4 fail on the round 7 hooks); and pins that pass on both: a second show's catch-up replaces an armed read, a show beside an open poll read adds only the catch-up, a touch read on show with no poll running, and 10 shows of a working poll read once each. Also: a failed catch-up with no poll running stays owed and the next show finds the queued run (fails without the fix line), and a failed catch-up keeps a backed-off poll's delay (a pin). Round 9 adds: a raised threshold plus a catch-up replacing the armed show read keeps the stop; three overlapping catch-ups leave one request open; a hung catch-up is cancelled on thread change and unmount; a Retry that works settles a failed catch-up (these 4 fail on the round 8 hooks); and pins that pass on both: a hung catch-up fails at 10 s with the thread's error even across a re-hide and the next show reads once, and a show with no missed event beside an open poll read adds no read. Round 10 adds: an event missed while hidden and a Try again cancel an open catch-up (fails on the round 9 hooks); and pins: a stop whose show read fell hidden holds across a raised threshold and reads once on the next show; it re-stops when a catch-up replaces that read; a read that works elsewhere lets it run again; a catch-up replaced by a newer one is cancelled, so its late failure changes nothing. Round 11 adds: a Try again that cancels a catch-up keeps the missed refresh owed (fails on the round 10 hooks); and pins: a catch-up overtaken by a poll read that works is dropped, not cancelled, so its late failure shows no error and owes nothing (fails when the older-than-applied check is removed from the failure path).

## Cost Budget

The change touches a timed Supabase RPC (`get_clarify_thread`, metered-services "When this applies", first bullet). It keeps the rate of working poll reads, bounds the failing ones, and adds at most one read per tab show while a draft is working (below).

**Why a timed read (rule 2).** The poll is P1631's, and this fix keeps it. `clarify_drafts` is not in the realtime publication: no migration adds it (`grep -l supabase_realtime supabase/migrations | xargs grep -l clarify_drafts` finds none). A run that ends on this device already reads on demand, through the run-ended event. The poll covers what no local event reports, once this tab has seen a draft queued or running: a draft that finishes on another device, or a run whose start answer was lost (the P1733 case that filed this bug). A draft started elsewhere while this tab shows only finished drafts is not polled for, as before. A push would need a server-side send from `clarify-draft` (a realtime broadcast, or a web push, which also needs a permission prompt) and a client subscription per open thread. Realtime on the table would need a publication change and its own access check. Each is a redesign of P1631's delivery, not a retry fix. The poll runs only while a draft is queued or running, and only in a visible tab. The server reports a draft queued or running for over 5 minutes as failed, which ends the poll.

**What changes against the old code.** The old code polled every 3 s with no bound while reads failed (1 every 3 s, hung ones included, with no deadline), and skipped hidden ticks without reading on show unless an event had been missed. The new code stops after 5 failed poll reads in a row, and a read that fell due while the tab was hidden is made once on show. The second point can add 1 read per show while a draft is working, against the old next tick at most 3 s later; with no failures it is pure addition.

**Named inputs** (never valued here; the current values are read where the registry row says). Per user in a month: **T** threads opened, **D** drafts, **E** events per draft (thread-touch events and run ends on this device), **K** card actions that read or requeue (Retry, Try again, publish answers), **S** tab shows that make a read, whatever starts it: the poll's show read (a draft working, the poll running or stopped), a catch-up for an event missed while hidden (a failed one stays owed, even when every draft looks finished), or the first read of a thread opened while hidden. Some of these are also counted under T or E, which keeps the totals an upper bound, **R** failure runs per draft (an outage episode; a working read or Try again ends one, so a draft can have more than one), **C** poll reads whose answer the poll never uses: cancelled in flight because the poll stopped (a run ended) or the thread closed, or left to its deadline after a recovery. Each stop or recovery leaves at most one such read, the poll stops once per run (a draft, or a draft run again by Try again) and once per thread closed, and a recovery follows a Try again (in K) or a read that worked (in N), and a restart for new options cancels at most one (O option changes; Clarify passes constant options, so O = 0; React StrictMode's second effect run is development-only and not production traffic), so C ≤ D + K + T + N + O. A cancelled read can also be one of the D x V x P ticks below; it is added again, which keeps the totals an upper bound. **P** poll reads per draft in one observing tab: a 7 s run (P1631's measured time) is read at 3, 6 and 9 s = 3; the longest is read every 3 s until the server reports it failed, which it does after 5 minutes queued (from `updated_at`) and again after 5 minutes running (`started_at` is set when it starts to run), so up to (300 / 3 + 1) x 2 = 202. **V** tabs observing a draft (each runs its own poll timer, so poll reads and poll failures scale with V). Also **active users**, **test runs per month**, **bytes per log row** (from the dashboard reading).

**Sizes.** A read returns every draft the user has in the thread, with no limit in the RPC (`20261125104835_p1722_solo_clarify_in_the_mirror.sql`, `get_clarify_thread`), so **B** bytes per working read = **V** + drafts in the thread x bytes per draft, where V is the response envelope (headers plus a JSON array), estimated at up to 1 KB, the same estimate as an error body. This fix changes neither. A failed read returns an error body (the error's code, message, details and hint as JSON, plus headers), estimated at up to 1 KB. A read the client gave up on at its 10 s deadline can still be answered in full, so a hung read is counted at B. A cancelled read can also be answered in full, so C is counted at B (2 log rows in the bound). A show read, after a stop or not, is one of N: at B when it works, at max(B, 1 KB) when it fails. A read whose answer the client drops (`'ignored'`: an older read, or a hung read left to its deadline after a recovery) still reaches the server, and is one of the reads counted here; since the server can end it either way, the log bound below counts 2 rows for every request.

**Totals used below.** One-shot reads **N** = T + D x E + K + S (each made once; each either works or fails; a catch-up for an event missed while hidden is one read counted under both E and S, so N counts it twice, an upper bound). Of those, **F1** fail (F1 ≤ N). Working reads **W** = (N - F1) + D x V x P + C. Failed reads **F** = F1 + D x V x R x 5. Requests = W + F = N + D x V x P + C + D x V x R x 5 (a failed poll read is also one of the D x V x P ticks, and a run can end before 5 failures, so D x V x R x 5 is an upper bound added on top): each one-shot read is counted once, whichever way it ends.

| Measure | Per user (a month) | Per hour (a visible tab with a draft queued or running) | Per test run |
|---|---|---|---|
| Requests | W + F = (T + D x E + K + S) + D x V x P + C + D x V x R x 5. Change against the old code: + S x 1 show reads (at most: only the poll's own show reads are new; catch-ups for a missed event and the first read of a thread opened hidden were made by the old code too, so all of S is an upper bound); the poll's failing share falls from 1 per 3 s while a stuck tab stays open to D x V x R x 5 (shows after a stop are among S) | Three disjoint terms: timed poll reads ≤ 3,600 / 3 = 1,200, working or failing (a failing poll makes at most 5 per failure run, then none: **ft** the timed reads actually made that end in an error: failed ones (≤ 5 per uninterrupted failure run) plus any cancelled or dropped one whose request still errored, priced as a failure), cancelled and dropped ones included; s = tab shows that read, whatever starts the read (as S), 1 read each whether the poll is running, stopped or off (a user action, never repeated by the poll), a poll show read that fails included even though it advances the poll's failure count; n = first reads + events + reloads, shows not included, of which f1 fail. Requests ≤ 1,200 + s + n. Old code: 1,200 timed reads, working or failing, with no stop | This change adds no e2e test. Its tests are the unit lane: 62 fake-timer tests x 0 network requests (every read is mocked) = 0 requests, 0 users created. Existing e2e runs that open Clarify (P1733's, about 133 requests to TEST a run, budgeted in that done spec) make no more requests than before: their pages are visible and TEST answers (S = 0, F = 0), and the new poll waits 3 s after each read settles where the old one fired every 3 s. Change: ≤ 0 requests a run |
| Egress (bytes) | (N - F1 + D x V x P + C) x B + (F1 + D x V x R x 5) x max(B, 1 KB) (a failed read is an error body, or a timed-out one answered in full, so each is counted at the larger). Change: + S x max(B, 1 KB); the poll's failing share falls from (1 per 3 s while open) x max(B, 1 KB) to (D x V x R x 5) x max(B, 1 KB) | (timed reads - ft + n - f1 + s - fs) x B + (ft + f1 + fs) x max(B, 1 KB), fs of the s show reads ending in an error (failed, or cancelled with the request still erroring), each read in exactly one term (a cancelled or dropped timed read is answered in full at most, so B); ≤ (1,200 + s + n) x max(B, 1 KB). Old code failing: 1,200 x max(B, 1 KB) for the poll alone | Unit lane: 0 requests x any size = 0 bytes. Existing e2e runs: ≤ 0 added requests x B = ≤ 0 added bytes, on whichever TEST lane they use (self-hosted by default, `docs/technical/e2e-testing-guide.md:79`), so ≤ 0 x any network price = $0 added |
| Log lines | client: 0 (a failed read sets the thread's error and logs nothing). Server, an estimate from the log sources in the 2026-10-21 Logs Explorer reading: 1 API row per request, plus at most 1 database error row per failed read: rows = W + F x 2 when each read ends as counted. Bound, since a dropped read can end either way at the server: rows ≤ (W + F) x 2; ingested bytes = rows x bytes per log row. Change: + S x 1 row (+ S x 2 in the bound); the poll's failing share falls from 2 rows per 3 s while open to D x V x R x 5 x 2 | (timed reads - ft + n - f1 + s - fs) x 1 + (ft + f1 + fs) x 2, each read in exactly one term, a timed read the client cancelled or dropped included in the first; since the server can end those either way, the bound counts 2 rows for every read: ≤ (1,200 + s + n) x 2. Old code failing: 1,200 x 2 = 2,400 for the poll alone | Unit lane: 0 requests x 2 rows = 0. Existing e2e runs: ≤ 0 added requests x 2 rows = ≤ 0 added rows (self-hosted TEST keeps its own logs, not a metered quota) |
| Service unit x registry price | No Gemini call and no edge function: 0 units x any price = $0. Supabase egress and log ingestion are plan quotas, compared in line 1 | 0 units x any price = $0 | 0 units x any price = $0 |

1. **Fits the plan limit today?** Conditionally, as a threshold, not an observed comparison: S is not measured, so the change fits while active users x S stays under the ceiling the private file solves for (a draft runs about 7 s, P1631, so a show during a run is rare). Prod's organisation is on the Free plan. Registry row "Supabase, Free plan": egress 5 GB a month. Log ingestion has no figure on the pricing page, so it is read from the dashboard (registry row "Supabase log ingestion"); the latest reading (2026-11-25) and the headroom arithmetic are in `.private/docs/usage/p1744-cost-budget.md`. The verdict credits no savings, so it holds when no read fails. Conversions: added monthly egress = active users x S x max(B, 1 KB) (a show read can work or fail; S counts every show that makes a read); added log bytes = active users x S x 2 rows (the bound) x bytes per log row; the change fits while each stays under the organisation's headroom (limit minus the reading), which the private file solves for the number of show reads a month. Egress binds first. Per hour x 730, the added term is at most 1 read, 2 rows and max(B, 1 KB) bytes per show. When reads fail, the change also removes up to 1,200 x 730 = 876,000 failing reads, 1,752,000 log rows and 876,000 x 1 KB of error bodies a month (B for a hung read answered in full) for every tab left open on a stuck draft. Those savings are not counted in the verdict. Test traffic: this change adds no e2e test and no e2e request (per-test-run column).
2. **Fits at 10x?** No, for the organisation, and not because of this change: its own baseline at 10x projects over both the egress limit and the free log-ingestion limit (private file: 10 x the reading). This change's term at 10x is 10 x active users x S x max(B, 1 KB) bytes of egress and 10 x active users x S x 2 x bytes per log row of logs, added to a total that is already over. With stuck tabs it removes up to 1,752,000 rows a month per tab. Which way it nets depends on how often reads fail, which no reading measures yet.
3. **Upgrade (for the 10x organisation):** Supabase Pro, from $25 a month, 250 GB egress then $0.09 per GB (registry): cost = $25 + max(0, projected GB - 250) x $0.09. The Pro log-ingestion limit is not in the registry, and the dashboard shows only the active plan's limit, so it cannot be read before the upgrade. That one limit in the 10x budget is unknown today: recorded as such, for the founder to accept.

## Acceptance Criteria

- [ ] With reads failing, a visible tab makes at most the bounded number of poll reads, then stops; a request-volume test pins the exact count over a 10-minute fake-timer window.
- [ ] With reads hanging, at most one poll read is in flight at a time, and a hung read is given up after its deadline.
- [ ] After failures, the next successful read (event-driven or re-armed) restores the 3 s poll while a draft is queued or running, and a finished draft shows as done.
- [ ] A hidden tab still makes no poll read, and the catch-up read on show still happens.
- [ ] Try again after the poll stopped brings back the 3 s poll; another thread starts with no failures behind it; StrictMode still runs one poll.
- [ ] A hung poll read's request is cancelled at its deadline (its abort signal fires).
- [ ] Regression test passes: `src/tests/p1744-clarify-thread-poll-backoff.test.tsx`.
- [ ] Existing Clarify thread tests still pass (P1631, P1733 suites).
