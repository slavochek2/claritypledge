---
status: week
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
delivery_stage: create-bug
pipeline_ran: [create-bug]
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

**Reproduction rate:** 100% (deterministic timer behaviour; read from the code. `/reproduce` writes the failing canary.)

## Expected Behavior

- After a failed poll read, the next poll read waits longer. The wait grows with each consecutive failure and is spread by jitter, so tabs do not ask in the same second.
- After a bounded number of consecutive failed poll reads, the poll stops. It starts again on the next event-driven read, a tab shown, or a draft change. The exact numbers are an engineering choice made in `/fix` and written into this spec.
- No new poll read starts while the previous one is unanswered. A read that never answers is given up after a deadline and counts as a failure.
- A request-volume assertion in the test pins the number of reads made in a fixed window while reads keep failing (rule 4).

## Actual Behavior

The visible tab makes one `get_clarify_thread` call every 3 s for as long as reads fail, about 1,200 calls an hour per open tab. Each hung call stays open alongside the next ones.

## Affected Files

- `src/app/pages/chat/use-clarify-thread.ts:83-90`: the poll interval. Lines 37-52 hold `reload`, with no deadline and no failure count.
- `src/app/data/clarify-service.ts:185`: `getClarifyThread`, with no timeout of its own.
- Suspected sibling, UNVERIFIED for this bug class: `src/app/pages/chat/use-run-poll.ts` (`setInterval` with no backoff), used by `use-canvas-thread.ts` with `RUN_POLL_MS = 3_000`. `/reproduce` Phase 2b decides whether it fails the same way and whether it is in scope or filed separately.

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
