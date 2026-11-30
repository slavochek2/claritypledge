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
delivery_stage: reproduce
pipeline_ran: [create-bug, reproduce]
reproduce_artifact:
  test_file: src/tests/p1744-clarify-thread-poll-backoff.test.tsx
  root_cause: "setInterval poll at use-clarify-thread.ts:84-90 keyed on `working` from the last applied answer; failed reads never change it, and nothing counts failures, guards an open read, or bounds a hung one"
  confidence: high
  surfaces_in_scope: [use-clarify-thread]
  surfaces_deferred: [P1745]
  reproduced_at: 2026-11-30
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

`getClarifyThread` (`src/app/data/clarify-service.ts:185`) is a plain `supabase.rpc` with no timeout of its own. `src/lib/with-deadline.ts` exists, and P1733's topic reads already use it.

## Invariants

- A hidden tab makes no poll request (metered-services rule 3). The current code already does this, and the fix must keep it.
- Event-driven reads still happen: a run this tab started ending (`onClarifyRunEnded`), the thread being touched (`onClarifyThreadTouched`), and the catch-up read when the tab is shown again. The fix is not allowed to make the drafts go stale after a successful action.
- A successful read resets the backoff, and the 3 s cadence comes back while a draft is still queued or running. A draft running on another device must still show up as done within about one poll interval once reads work again.
- An answer older than one already applied is never applied (the existing `issued`/`applied` numbering).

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

- After a failed poll read, the next poll read waits longer. The wait grows with each consecutive failure and is spread by jitter, so tabs do not ask in the same second.
- After a bounded number of consecutive failed poll reads, the poll stops. It starts again on the next event-driven read, a tab shown, or a draft change.
- Numbers pinned by the canary (an engineering choice, not a founder one):
  - a working poll reads every 3 s;
  - after the f-th failed poll read in a row, the next one waits 3 s · 2^(f−1) · (1 + jitter·0.5), capped at 30 s before jitter;
  - the 5th failed poll read in a row stops the poll;
  - a poll read with no answer after 10 s counts as failed.
- That comes to 5 failed reads in 10 minutes, then none, against about 200 today.
- No new poll read starts while the previous one is unanswered. A read that never answers is given up after a deadline and counts as a failure.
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

Replace the `setInterval` with a chain of `setTimeout` calls, where each one starts only after the previous poll read has settled:
- On success, the next read comes after `POLL_MS`.
- On failure, the wait is `POLL_MS × 2^(failures−1)`, capped, then stretched by jitter.
- After N consecutive failures the poll stops until an event-driven read, a tab shown, or a `working` change re-arms it.
- Wrap the poll read in `withDeadline`, so a read that hangs counts as a failure.
- Follow the jitter style of `use-canvas-thread.ts:151-159`.
- Add a unit test with fake timers that asserts the read count over a fixed window when reads keep failing, and when they hang.

## Acceptance Criteria

- [ ] With reads failing, a visible tab makes at most the bounded number of poll reads, then stops; a request-volume test pins the exact count over a 10-minute fake-timer window.
- [ ] With reads hanging, at most one poll read is in flight at a time, and a hung read is given up after its deadline.
- [ ] After failures, the next successful read (event-driven or re-armed) restores the 3 s poll while a draft is queued or running, and a finished draft shows as done.
- [ ] A hidden tab still makes no poll read, and the catch-up read on show still happens.
- [ ] Regression test passes: `src/tests/p1744-clarify-thread-poll-backoff.test.tsx`.
- [ ] Existing Clarify thread tests still pass (P1631, P1733 suites).
