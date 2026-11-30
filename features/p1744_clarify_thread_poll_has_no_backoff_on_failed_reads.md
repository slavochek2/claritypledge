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
- **Tab shown again (a behavior change, flagged by GLM #5):** when a poll tick fell while the tab was hidden, or the poll had stopped after failures, showing the tab makes one read at once and the poll resumes from there. That is at most one read per show, and only while a draft is queued or running. Before, the poll simply resumed on its next 3 s tick; the event catch-up (`missed`) is unchanged. A tab hidden mid-backoff keeps its failure count (GLM #4).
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
- A poll read gets a 10 s `withDeadline`, and the poll owns its request's `AbortSignal` (`getClarifyThread` takes an optional `signal`). The poll aborts it once the read is over, which cancels a request that hung past its deadline, and in the effect's cleanup. So a restart (`recovered()`, Try again), a stop, a thread change or an unmount never leaves a poll request open beside the next one. An answer that arrives after cancellation is dropped, and the next read brings the state (Gemini #2 / GLM #3).
- A read returns `'ok' | 'failed' | 'ignored'`. `'ignored'` covers an answer that is not news: an older read than one already applied, a thread the pane has left, an unmounted hook, or a request the poll cancelled. It counts neither way, and only an `'ok'` read made elsewhere calls `recovered()` (code review round 2).
- The poll has the only `visibilitychange` listener. On a tab show it tells the thread hook whether it is reading at once (`onShown(pollReads)`), and the hook's catch-up read for an event missed while hidden runs only when it is not. That keeps it to one read per show.
- Turning the poll off (no draft queued or running) forgets its failures and any read it owed a tab show, so the next poll starts fresh.
- A request the poll cancelled is never applied, even if it answered anyway (the pane can be back on the same thread by then), and an `'ignored'` answer changes nothing on screen, the end of the skeleton included (code review round 3).
- A read the poll has armed for a tab show counts as reading until it starts, so a second show before it starts adds no catch-up read. A new thread drops any read the poll owed a show, since the thread does its own first read (code review round 3).
- A thread opened while the tab is hidden makes no request until the tab is shown (metered-services rule 3; this was already true of every later read, not of the first). Opening a thread also forgets an event missed for the previous one (code review round 3).
- The effect's cleanup sets a per-run `stopped` flag that is checked after the await, so a read settling after unmount, a thread change or a StrictMode re-run never schedules a second chain.
- Changing the thread (a new `read`) resets the failure count.
- **Not in scope:** the first read and event-driven reads keep no deadline. Each is one request per event, never repeated, so they cannot stack. A hung first read leaves the skeleton up, as it does today (Gemini #10).
- Fake-timer unit tests pin the read counts for failing and hanging reads, jitter, the cap, StrictMode, a thread change, Try again, and a tab hidden mid-backoff. Round 2 adds: a restart cancels the open request, an unmount cancels it, a late answer for a left thread does not reset the new thread's backoff, a late answer after a deadline is dropped, Retry through `reload()`, one read per tab show, the poll starting fresh after it is turned off, and `getClarifyThread` sending the signal.

## Cost Budget

The change touches a timed Supabase RPC (`get_clarify_thread`, metered-services "When this applies", first bullet). It keeps the healthy poll rate and bounds the failing one, so it only removes traffic. Sizes are an estimate, not a measurement: a read returns the thread's drafts with their instruction, suggestions and cited lines, taken here as up to 20 KB per read (a few drafts at a few KB each).

| Measure | Per draft | Per hour (one visible tab) | Per test run |
|---|---|---|---|
| Requests, reads working | a draft runs about 7 s (P1631's measured run time), so 7 s / 3 s = about 3 poll reads; at most 5 min / 3 s = 100, because the server reports a draft queued or running for over 5 minutes as failed, which stops the poll | unchanged by this fix: at most 3,600 s / 3 s = 1,200 while drafts are queued back to back | 0: the unit tests use fake timers and a mocked client; no e2e test changes |
| Requests, reads failing | before: 1 every 3 s with no bound, so 1,200 per hour. After: 1 first read + 5 poll reads = 6, then none until a read works or the tab is shown; each show adds at most 1 + 5 = 6 more | 6 plus 6 per tab show, against 1,200 before | 0 |
| Egress (bytes) | 3 x 20 KB = 60 KB typical; 100 x 20 KB = 2 MB at most | at most 1,200 x 20 KB = 24 MB while drafts are queued back to back, the same as before; a failed read carries next to no body | 0 |
| Log lines | client: none (a failed read sets the thread's error, it logs nothing). Server: one API log line per request, so a failing draft writes 6 lines instead of 1,200 per hour | as requests | 0 |
| Service unit x registry price | Supabase egress only; no Gemini call, no edge function | see egress | 0 |

1. **Fits the plan limit today?** Yes. Registry row "Supabase, Free plan": egress 5 GB a month. Monthly egress = drafts per month x per-draft egress, which this fix leaves unchanged for working reads and cuts for failing ones from 1,200 reads an hour to 6. A design that reduces net traffic is not over the limit (metered-services, "The cost budget", line 1).
2. **Fits at 10x?** Yes, by the same argument: at 10x the number of drafts, this fix still adds no request and removes the unbounded retries.
3. **If either answer is no:** not applicable (Supabase Pro, from $25 a month, per the registry).

## Acceptance Criteria

- [ ] With reads failing, a visible tab makes at most the bounded number of poll reads, then stops; a request-volume test pins the exact count over a 10-minute fake-timer window.
- [ ] With reads hanging, at most one poll read is in flight at a time, and a hung read is given up after its deadline.
- [ ] After failures, the next successful read (event-driven or re-armed) restores the 3 s poll while a draft is queued or running, and a finished draft shows as done.
- [ ] A hidden tab still makes no poll read, and the catch-up read on show still happens.
- [ ] Try again after the poll stopped brings back the 3 s poll; another thread starts with no failures behind it; StrictMode still runs one poll.
- [ ] A hung poll read's request is cancelled at its deadline (its abort signal fires).
- [ ] Regression test passes: `src/tests/p1744-clarify-thread-poll-backoff.test.tsx`.
- [ ] Existing Clarify thread tests still pass (P1631, P1733 suites).
