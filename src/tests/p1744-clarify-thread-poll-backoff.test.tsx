/**
 * @file p1744-clarify-thread-poll-backoff.test.tsx
 * @description P1744: while a Clarify draft is queued or running the thread is polled every 3 s. When those reads fail or hang the poll
 * backs off and stops, never has two poll reads open at once, and comes back after a read that works (metered-services rule 4).
 *
 * The numbers pinned here (Math.random fixed at 0, so no jitter):
 *   - a working poll reads every POLL_MS = 3 s
 *   - after the f-th failed poll read in a row the next one waits 3 s · 2^(f−1): 3, 6, 12, 24 s
 *   - the 5th failed poll read in a row stops the poll until a read works again (an event, the tab shown)
 *   - a poll read that has not answered in 10 s counts as failed, and its request is cancelled
 * The first retry keeps the 3 s rhythm (2^0); each later one doubles. The 30 s cap cannot bind with a stop at 5 (waits top out at 24 s): it is
 * a guard for the helper's other callers, pinned on the helper itself.
 */
import { StrictMode, createElement, type ReactNode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClarifyDraft } from '@/app/data/clarify-service';

const svc = vi.hoisted(() => ({ getClarifyThread: vi.fn(), invokeClarifyDraft: vi.fn() }));
const sb = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: sb }));
vi.mock('@/app/data/clarify-service', async () => ({ ...(await vi.importActual<object>('@/app/data/clarify-service')), ...svc }));

import { useClarifyThread } from '@/app/pages/chat/use-clarify-thread';
import { runClarifyDraft, touchClarifyThread } from '@/app/pages/chat/clarify-run';
import { backoffDelay, useBackoffPoll, type PollResult } from '@/app/pages/chat/use-backoff-poll';
import { getClarifyThread as realGetClarifyThread } from '@/app/data/clarify-thread-read';

const draft = (state: ClarifyDraft['state']): ClarifyDraft => ({
  id: 'd1', state, point: null, suggestions: [], errorCode: null, cited: [], createdAt: '2026-11-30T10:00:00Z',
  refineTargetId: null, sourceKind: 'dm', published: [],
} as unknown as ClarifyDraft);

let vis: DocumentVisibilityState = 'visible';
const setVisible = (v: DocumentVisibilityState) => {
  vis = v;
  document.dispatchEvent(new Event('visibilitychange'));
};
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const calls = () => svc.getClarifyThread.mock.calls.length;
const MIN = 60_000;
const POLL_OPTS = { intervalMs: 3_000, capMs: 30_000, maxFailures: 5 };
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  vi.spyOn(Math, 'random').mockReturnValue(0);
  vis = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => vis });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** The first read shows a queued draft (so the poll starts); every later read does what `later` says. */
async function mountQueued(later: () => Promise<ClarifyDraft[]>) {
  svc.getClarifyThread.mockResolvedValueOnce([draft('queued')]).mockImplementation(later);
  const hook = renderHook(({ root }: { root: string }) => useClarifyThread(root), { initialProps: { root: 'root-1' } });
  await advance(0);
  expect(calls()).toBe(1);
  expect(hook.result.current.drafts[0]?.state).toBe('queued');
  return hook;
}

describe('P1744: reads that keep failing', () => {
  it('back off (3, 6, 12, 24 s) and stop after 5 failed poll reads in a row: 6 reads in 10 minutes, none in the next 10', async () => {
    await mountQueued(() => Promise.reject(new Error('down')));
    const at: number[] = [];
    svc.getClarifyThread.mockImplementation(() => { at.push(Date.now()); return Promise.reject(new Error('down')); });
    const t0 = Date.now();
    await advance(10 * MIN);
    expect(at.map((t) => t - t0)).toEqual([3_000, 6_000, 12_000, 24_000, 48_000]);
    expect(calls()).toBe(6);
    await advance(10 * MIN);
    expect(calls()).toBe(6);
  });
});

describe('P1744: reads that never answer', () => {
  it('never start a poll read before the open one has run out its 10 s deadline, cancel each one at it, and stop after 5', async () => {
    await mountQueued(() => new Promise(() => undefined));
    const at: number[] = [];
    const signals: (AbortSignal | undefined)[] = [];
    svc.getClarifyThread.mockImplementation((_root: string, signal?: AbortSignal) => {
      at.push(Date.now());
      signals.push(signal);
      return new Promise(() => undefined);
    });
    const t0 = Date.now();
    await advance(10 * MIN);
    // 3 s, then each read's 10 s deadline plus the backoff wait: 3, 16, 32, 54, 88 s; the 5th times out at 98 s and the poll stops
    expect(at.map((t) => t - t0)).toEqual([3_000, 16_000, 32_000, 54_000, 88_000]);
    // every hung request was cancelled at its deadline, so none stays open beside the next
    expect(signals.map((s) => s?.aborted)).toEqual([true, true, true, true, true]);
  });

  it('a hung poll read that times out after a newer read worked is not counted as a failure', async () => {
    await mountQueued(() => new Promise(() => undefined));
    const at: number[] = [];
    const t0 = Date.now();
    svc.getClarifyThread.mockImplementationOnce(() => { at.push(Date.now()); return new Promise(() => undefined); }); // the 3 s poll read hangs
    await advance(4_000);
    svc.getClarifyThread.mockResolvedValueOnce([draft('queued')]); // an event read at 4 s answers
    await act(async () => { touchClarifyThread('root-1'); });
    await advance(0);
    svc.getClarifyThread.mockImplementation(() => { at.push(Date.now()); return Promise.reject(new Error('down')); });
    await advance(30_000);
    // the hung read times out at 13 s after the 4 s answer: not news, so the next poll read (16 s) is the FIRST failure and waits 3 s (19 s), not 6 s
    expect(at.map((t) => t - t0).slice(0, 3)).toEqual([3_000, 16_000, 19_000]);
  });
});

describe('P1744: jitter and the cap', () => {
  it('the backoff wait doubles per failure, is capped at 30 s, and jitter stretches it by up to half again', () => {
    const opts = { intervalMs: 3_000, capMs: 30_000 };
    expect([1, 2, 3, 4, 5, 6].map((f) => backoffDelay(f, opts))).toEqual([3_000, 6_000, 12_000, 24_000, 30_000, 30_000]);
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    expect([1, 4, 6].map((f) => backoffDelay(f, opts))).toEqual([3_750, 30_000, 37_500]);
  });

  it('the poll uses the jittered wait: with Math.random at 0.5 the failed reads come at 3, 6.75 and 14.25 s', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    await mountQueued(() => Promise.reject(new Error('down')));
    const at: number[] = [];
    svc.getClarifyThread.mockImplementation(() => { at.push(Date.now()); return Promise.reject(new Error('down')); });
    const t0 = Date.now();
    await advance(15_000);
    expect(at.map((t) => t - t0)).toEqual([3_000, 6_750, 14_250]);
  });
});

describe('P1744: coming back after failures', () => {
  it('a thread event after the poll stopped reads again, a working read brings back the 3 s poll, and a finished draft shows done', async () => {
    const hook = await mountQueued(() => Promise.reject(new Error('down')));
    await advance(10 * MIN);
    expect(calls()).toBe(6);

    svc.getClarifyThread.mockResolvedValue([draft('running')]);
    await act(async () => { touchClarifyThread('root-1'); });
    await advance(0);
    expect(calls()).toBe(7);
    await advance(3_000);
    expect(calls()).toBe(8);
    svc.getClarifyThread.mockResolvedValue([draft('done')]);
    await advance(3_000);
    expect(calls()).toBe(9);
    expect(hook.result.current.drafts[0]?.state).toBe('done');
    expect(hook.result.current.failed).toBe(false);
    await advance(MIN);
    expect(calls()).toBe(9);
  });

  it('Try again (markQueued) after the poll stopped brings back the 3 s poll', async () => {
    const hook = await mountQueued(() => Promise.reject(new Error('down')));
    await advance(10 * MIN);
    expect(calls()).toBe(6);
    svc.getClarifyThread.mockResolvedValue([draft('queued')]);
    act(() => hook.result.current.markQueued('d1'));
    await advance(3_000);
    expect(calls()).toBe(7);
    await advance(3_000);
    expect(calls()).toBe(8);
  });

  it('another thread starts with no failures behind it, and the old thread is not read again', async () => {
    const hook = await mountQueued(() => Promise.reject(new Error('down')));
    await advance(12_000); // root-1 failed at 3, 6 and 12 s: its next read would wait 12 s
    expect(calls()).toBe(4);
    svc.getClarifyThread.mockReset().mockResolvedValue([draft('queued')]);
    hook.rerender({ root: 'root-2' });
    await advance(0);
    await advance(3_000);
    expect(svc.getClarifyThread.mock.calls.map((c) => c[0])).toEqual(['root-2', 'root-2']);
  });

  it('a tab hidden mid-backoff skips the due read, keeps the failure count, and reads once when shown', async () => {
    await mountQueued(() => Promise.reject(new Error('down')));
    const at: number[] = [];
    svc.getClarifyThread.mockImplementation(() => { at.push(Date.now()); return Promise.reject(new Error('down')); });
    const t0 = Date.now();
    await advance(8_000); // failed at 3 and 6 s; the next read is due at 12 s
    await act(async () => { setVisible('hidden'); });
    await advance(MIN);
    expect(at.length).toBe(2);
    await act(async () => { setVisible('visible'); });
    await advance(0);
    expect(at.length).toBe(3); // read on show: the 3rd failure in a row
    await advance(11_999);
    expect(at.length).toBe(3);
    await advance(1);
    expect(at.length).toBe(4); // and it waits 12 s, the count was kept
    expect(at[2] - t0).toBe(68_000);
  });

  it('the tab shown again after the poll stopped reads once and, while the draft is still queued, polls again', async () => {
    await mountQueued(() => Promise.reject(new Error('down')));
    await advance(10 * MIN);
    expect(calls()).toBe(6);
    svc.getClarifyThread.mockResolvedValue([draft('queued')]);
    await act(async () => { setVisible('hidden'); });
    await advance(MIN);
    expect(calls()).toBe(6);
    await act(async () => { setVisible('visible'); });
    await advance(0);
    expect(calls()).toBe(7);
    await advance(3_000);
    expect(calls()).toBe(8);
  });
});

describe('P1744 controls: what already worked keeps working', () => {
  it('reads that work keep the 3 s poll: 10 poll reads in 30 s', async () => {
    await mountQueued(() => Promise.resolve([draft('queued')]));
    await advance(30_000);
    expect(calls()).toBe(11);
  });

  it('a hidden tab makes no poll read, and showing it reads once at once, then every 3 s', async () => {
    await mountQueued(() => Promise.resolve([draft('queued')]));
    await act(async () => { setVisible('hidden'); });
    await advance(MIN);
    expect(calls()).toBe(1);
    await act(async () => { setVisible('visible'); });
    await advance(0);
    expect(calls()).toBe(2);
    await advance(3_000);
    expect(calls()).toBe(3);
  });

  it('under StrictMode (effects run twice) there is still one poll: 10 working reads in 30 s, 5 failing reads in 10 minutes', async () => {
    const wrapper = ({ children }: { children: ReactNode }) => createElement(StrictMode, null, children);
    svc.getClarifyThread.mockResolvedValue([draft('queued')]);
    const ok = renderHook(() => useClarifyThread('root-1'), { wrapper });
    await advance(0);
    const c0 = calls();
    await advance(30_000);
    expect(calls() - c0).toBe(10);
    ok.unmount();

    vi.clearAllMocks();
    svc.getClarifyThread.mockResolvedValue([draft('queued')]);
    renderHook(() => useClarifyThread('root-1'), { wrapper });
    await advance(0);
    svc.getClarifyThread.mockImplementation(() => Promise.reject(new Error('down')));
    const c1 = calls();
    await advance(10 * MIN);
    expect(calls() - c1).toBe(5);
  });
});

describe('P1744 review round 2: a poll read never overlaps, and a dropped answer counts neither way', () => {
  it('an event read that works while a backed-off poll read hangs leaves that request to its deadline; its late failure counts neither way and the poll reads 3 s after it', async () => {
    await mountQueued(() => Promise.reject(new Error('down')));
    await advance(6_000); // failed at 3 and 6 s: 2 in a row, the next poll read is due at 12 s
    let hung: AbortSignal | undefined;
    svc.getClarifyThread.mockImplementationOnce((_r: string, signal?: AbortSignal) => { hung = signal; return new Promise(() => undefined); });
    await advance(6_000); // the 12 s poll read is open
    expect(hung?.aborted).toBe(false);
    const at: number[] = [];
    svc.getClarifyThread.mockResolvedValueOnce([draft('queued')]); // an event read at 12 s answers
    await act(async () => { touchClarifyThread('root-1'); });
    await advance(0);
    // never cancelled by the recovery: a poll read in flight may be newer than the read that worked (a show's catch-up), so it is left to finish
    expect(hung?.aborted).toBe(false);
    svc.getClarifyThread.mockImplementation(() => { at.push(Date.now()); return Promise.resolve([draft('queued')]); });
    const t0 = Date.now();
    await advance(10_000); // the hung read's deadline: cancelled, and its failure is older than the event read, so it counts neither way
    expect(hung?.aborted).toBe(true);
    expect(at).toEqual([]);
    await advance(3_000);
    expect(at.map((t) => t - t0)).toEqual([13_000]); // one poll read, 3 s after (no backoff: no failure was counted)
  });

  it('unmounting while a poll read is open cancels its request', async () => {
    const hook = await mountQueued(() => new Promise(() => undefined));
    let open: AbortSignal | undefined;
    svc.getClarifyThread.mockImplementationOnce((_r: string, signal?: AbortSignal) => { open = signal; return new Promise(() => undefined); });
    await advance(4_000);
    expect(open?.aborted).toBe(false);
    hook.unmount();
    expect(open?.aborted).toBe(true);
  });

  it("a late answer for the thread the pane has left does not reset the new thread's backoff", async () => {
    const hook = await mountQueued(() => Promise.reject(new Error('down')));
    const old = deferred<ClarifyDraft[]>();
    svc.getClarifyThread.mockImplementationOnce(() => old.promise); // an event read on root-1 that hangs (event reads have no deadline)
    await act(async () => { touchClarifyThread('root-1'); });
    await advance(0);
    svc.getClarifyThread.mockResolvedValueOnce([draft('queued')]); // root-2's first read
    hook.rerender({ root: 'root-2' });
    await advance(0);
    const at: number[] = [];
    svc.getClarifyThread.mockImplementation(() => { at.push(Date.now()); return Promise.reject(new Error('down')); });
    const t0 = Date.now();
    await advance(7_000); // root-2 failed at 3 and 6 s; its next read is due at 12 s
    await act(async () => { old.resolve([draft('done')]); });
    await advance(0);
    await advance(6_000);
    expect(at.map((t) => t - t0)).toEqual([3_000, 6_000, 12_000]); // not reset to 3 s after the old answer (a read at 10 s)
    expect(hook.result.current.drafts[0]?.state).toBe('queued');
  });

  it('a late answer to a poll read that ran out its deadline is dropped', async () => {
    const hook = await mountQueued(() => new Promise(() => undefined));
    const late = deferred<ClarifyDraft[]>();
    svc.getClarifyThread.mockImplementationOnce(() => late.promise);
    await advance(13_000); // the 3 s poll read times out at 13 s
    expect(hook.result.current.failed).toBe(true);
    await act(async () => { late.resolve([draft('done')]); });
    await advance(0);
    expect(hook.result.current.drafts[0]?.state).toBe('queued');
  });

  it('Retry (reload) after the poll stopped brings back the 3 s poll', async () => {
    const hook = await mountQueued(() => Promise.reject(new Error('down')));
    await advance(10 * MIN);
    expect(calls()).toBe(6);
    svc.getClarifyThread.mockResolvedValue([draft('queued')]);
    await act(async () => { await hook.result.current.reload(); });
    expect(calls()).toBe(7);
    await advance(3_000);
    expect(calls()).toBe(8);
  });
});

describe('P1744 review round 2: one read per tab show', () => {
  it('an event missed while hidden and a poll tick that fell hidden make ONE read on show, not two', async () => {
    await mountQueued(() => Promise.resolve([draft('queued')]));
    await act(async () => { setVisible('hidden'); });
    await advance(5_000); // the 3 s tick found the tab hidden
    await act(async () => { touchClarifyThread('root-1'); }); // an event while hidden is held for the show
    await advance(0);
    expect(calls()).toBe(1);
    await act(async () => { setVisible('visible'); });
    await advance(0);
    expect(calls()).toBe(2);
    await advance(2_999);
    expect(calls()).toBe(2);
  });

  it('control: an event missed while hidden with no poll read owed still catches up once on show', async () => {
    await mountQueued(() => Promise.resolve([draft('queued')]));
    await act(async () => { setVisible('hidden'); });
    await advance(1_000); // hidden for less than one tick: the poll owes no read
    await act(async () => { touchClarifyThread('root-1'); });
    await act(async () => { setVisible('visible'); });
    await advance(0);
    expect(calls()).toBe(2);
  });
});

describe('P1744 review round 2: the poll helper starts fresh each time it is turned on', () => {
  it('turned off after 2 failures and on again, its next read comes after 3 s, not the 6 s backoff', async () => {
    const read = vi.fn(async (): Promise<PollResult> => 'failed');
    const { rerender } = renderHook(({ on }: { on: boolean }) => useBackoffPoll(on, read, POLL_OPTS), { initialProps: { on: true } });
    await advance(6_000);
    expect(read).toHaveBeenCalledTimes(2);
    rerender({ on: false });
    rerender({ on: true });
    await advance(2_999);
    expect(read).toHaveBeenCalledTimes(2);
    await advance(1);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('a read owed to a tab show is forgotten when the poll is turned off before it, so turning it on later waits 3 s', async () => {
    const read = vi.fn(async (): Promise<PollResult> => 'ok');
    const { rerender } = renderHook(({ on }: { on: boolean }) => useBackoffPoll(on, read, POLL_OPTS), { initialProps: { on: true } });
    await act(async () => { setVisible('hidden'); });
    await advance(3_000); // the tick found the tab hidden: a read is owed to the show
    rerender({ on: false });
    await act(async () => { setVisible('visible'); });
    rerender({ on: true });
    await advance(0);
    expect(read).not.toHaveBeenCalled();
    await advance(3_000);
    expect(read).toHaveBeenCalledTimes(1);
  });
});

describe('P1744 review round 3: cancelled and stale answers, one read per show, hidden threads', () => {
  it('a second show before the read armed by the first has started makes ONE read, not a catch-up beside it', async () => {
    await mountQueued(() => Promise.reject(new Error('down')));
    await advance(10 * MIN);
    expect(calls()).toBe(6); // stopped after 5 failed poll reads
    await act(async () => { setVisible('hidden'); });
    await act(async () => { setVisible('visible'); }); // arms the poll's read at once (its timer has not fired yet)
    await act(async () => {
      setVisible('hidden');
      touchClarifyThread('root-1'); // an event while hidden is held for the show
      setVisible('visible');
    });
    await advance(0);
    expect(calls()).toBe(7);
  });

  it("a poll read cancelled by a thread change is never applied, even when the pane is back on its thread and the request answered anyway", async () => {
    const hook = await mountQueued(() => new Promise(() => undefined));
    const old = deferred<ClarifyDraft[]>();
    svc.getClarifyThread.mockImplementationOnce(() => old.promise); // root-1's 3 s poll read; this double ignores the signal
    await advance(3_000);
    expect(calls()).toBe(2);
    hook.rerender({ root: 'root-2' });
    await advance(0);
    hook.rerender({ root: 'root-1' }); // back before root-1's new first read has answered
    await advance(0);
    expect(calls()).toBe(4);
    expect((svc.getClarifyThread.mock.calls[1][1] as AbortSignal).aborted).toBe(true);
    await act(async () => { old.resolve([draft('done')]); });
    await advance(0);
    expect(hook.result.current.drafts).toEqual([]);
    expect(hook.result.current.loaded).toBe(false);
  });

  it('a late failure of a read older than one that worked does not reset the backoff of the poll reads that failed since', async () => {
    const hook = await mountQueued(() => Promise.reject(new Error('down')));
    let failOld!: (e: Error) => void;
    svc.getClarifyThread.mockImplementationOnce(() => new Promise((_, reject) => { failOld = reject; })); // an older Retry that hangs
    await act(async () => { void hook.result.current.reload(); });
    svc.getClarifyThread.mockResolvedValueOnce([draft('queued')]); // a newer read that works
    await act(async () => { await hook.result.current.reload(); });
    const at: number[] = [];
    svc.getClarifyThread.mockImplementation(() => { at.push(Date.now()); return Promise.reject(new Error('down')); });
    const t0 = Date.now();
    await advance(7_000); // poll reads failed at 3 and 6 s; the next is due at 12 s
    await act(async () => { failOld(new Error('late')); });
    await advance(6_000);
    expect(at.map((t) => t - t0)).toEqual([3_000, 6_000, 12_000]); // not brought back to 3 s (a read at 10 s)
  });

  it('a thread opened in a hidden tab makes no request until the tab is shown, then reads once', async () => {
    svc.getClarifyThread.mockResolvedValue([]);
    vis = 'hidden';
    const hook = renderHook(() => useClarifyThread('root-1'));
    await advance(10_000);
    expect(calls()).toBe(0);
    expect(hook.result.current.loaded).toBe(false);
    await act(async () => { setVisible('visible'); });
    await advance(0);
    expect(calls()).toBe(1);
    expect(hook.result.current.loaded).toBe(true);
  });

  it('an event missed for the old thread does not add a read when the pane changes thread while hidden: one read on show, for the new one', async () => {
    svc.getClarifyThread.mockResolvedValue([]);
    const hook = renderHook(({ root }: { root: string }) => useClarifyThread(root), { initialProps: { root: 'root-1' } });
    await advance(0);
    expect(calls()).toBe(1);
    await act(async () => { setVisible('hidden'); });
    await act(async () => { touchClarifyThread('root-1'); });
    hook.rerender({ root: 'root-2' });
    await advance(0);
    expect(calls()).toBe(1);
    await act(async () => { setVisible('visible'); });
    await advance(0);
    expect(svc.getClarifyThread.mock.calls.map((c) => c[0])).toEqual(['root-1', 'root-2']);
  });

  it('a read that works after a show armed the poll\'s read, before that read starts, does not cancel it: the poll still reads at once', async () => {
    const hook = await mountQueued(() => Promise.reject(new Error('down')));
    await advance(10 * MIN);
    expect(calls()).toBe(6); // stopped
    await act(async () => { setVisible('hidden'); });
    await act(async () => { setVisible('visible'); }); // arms the poll's read at once
    svc.getClarifyThread.mockResolvedValue([draft('queued')]);
    await act(async () => { await hook.result.current.reload(); }); // Retry answers before the armed read has started
    expect(calls()).toBe(7);
    await advance(0);
    expect(calls()).toBe(8); // the armed read still runs: the read that worked may have been sent before the show
    await advance(3_000);
    expect(calls()).toBe(9);
  });

  it('a reload asked for while the tab is hidden (a publish that answered after the hide) makes no request until the show, then one', async () => {
    svc.getClarifyThread.mockResolvedValue([]);
    const hook = renderHook(() => useClarifyThread('root-1'));
    await advance(0);
    expect(calls()).toBe(1);
    await act(async () => { setVisible('hidden'); });
    await act(async () => { await hook.result.current.reload(); });
    expect(calls()).toBe(1);
    await act(async () => { setVisible('visible'); });
    await advance(0);
    expect(calls()).toBe(2);
  });

  it('a hide before the read a show armed has started does not lose it: the next show reads once', async () => {
    await mountQueued(() => Promise.reject(new Error('down')));
    await advance(10 * MIN);
    expect(calls()).toBe(6); // stopped
    await act(async () => { setVisible('hidden'); });
    await act(async () => { setVisible('visible'); }); // arms the poll's read at once
    await act(async () => { setVisible('hidden'); }); // hidden again before it starts
    await advance(0); // the armed read finds the tab hidden and waits
    expect(calls()).toBe(6);
    await act(async () => { setVisible('visible'); });
    await advance(0);
    expect(calls()).toBe(7);
    await advance(0);
    expect(calls()).toBe(7);
  });

  it('Try again after a show armed the poll\'s read, before that read starts, keeps it: the poll still reads at once', async () => {
    const hook = await mountQueued(() => Promise.reject(new Error('down')));
    await advance(10 * MIN);
    expect(calls()).toBe(6); // stopped
    await act(async () => { setVisible('hidden'); });
    await act(async () => { setVisible('visible'); }); // arms the poll's read at once
    svc.getClarifyThread.mockResolvedValue([draft('queued')]);
    await act(async () => { hook.result.current.markQueued('d1'); }); // queues a draft; reads nothing
    await advance(0);
    expect(calls()).toBe(7); // the show's read was not lost
    await advance(3_000);
    expect(calls()).toBe(8);
  });

  it('a read sent before a hide that answers after the show does not cancel the show\'s catch-up (a thread touched while hidden is read)', async () => {
    const hook = await mountQueued(() => Promise.resolve([draft('queued')]));
    const stale = deferred<ClarifyDraft[]>();
    svc.getClarifyThread.mockImplementationOnce(() => stale.promise);
    let pending!: Promise<void>;
    await act(async () => { pending = hook.result.current.reload(); }); // a visible reload, still unanswered
    await act(async () => { setVisible('hidden'); });
    await advance(3_000); // the poll's tick falls hidden: no request, a read is owed to the show
    expect(calls()).toBe(2);
    await act(async () => { touchClarifyThread('root-1'); }); // the thread changes while hidden: no request
    expect(calls()).toBe(2);
    svc.getClarifyThread.mockResolvedValue([draft('queued')]);
    await act(async () => { setVisible('visible'); }); // the catch-up read
    await act(async () => { stale.resolve([draft('queued')]); await pending; }); // the old snapshot answers now, and works
    await advance(0);
    expect(calls()).toBe(3); // the catch-up still reads, so the touch is seen
    await advance(0);
    expect(calls()).toBe(3);
  });

  it('Try again answered while hidden on a stopped poll: no request while hidden, and the show reads at once', async () => {
    const hook = await mountQueued(() => Promise.reject(new Error('down')));
    await advance(10 * MIN);
    expect(calls()).toBe(6); // stopped
    await act(async () => { setVisible('hidden'); });
    svc.getClarifyThread.mockResolvedValue([draft('queued')]);
    await act(async () => { hook.result.current.markQueued('d1'); });
    await advance(1_000); // shown before a 3 s timer would have fired
    expect(calls()).toBe(6);
    await act(async () => { setVisible('visible'); });
    await advance(0);
    expect(calls()).toBe(7); // at once, not 3 s after the show
    await advance(2_999);
    expect(calls()).toBe(7);
    await advance(1);
    expect(calls()).toBe(8);
  });

  it('Try again answered while hidden on a thread whose drafts had all failed (no poll): the show reads at once', async () => {
    svc.getClarifyThread.mockResolvedValueOnce([draft('failed')]);
    const hook = renderHook(({ root }: { root: string }) => useClarifyThread(root), { initialProps: { root: 'root-1' } });
    await advance(0);
    expect(calls()).toBe(1);
    await advance(MIN);
    expect(calls()).toBe(1); // nothing working: no poll
    await act(async () => { setVisible('hidden'); });
    svc.getClarifyThread.mockResolvedValue([draft('queued')]);
    await act(async () => { hook.result.current.markQueued('d1'); }); // the draft is queued again: the poll turns on while hidden
    await advance(1_000); // shown before a 3 s timer would have fired
    expect(calls()).toBe(1); // no request while hidden
    await act(async () => { setVisible('visible'); });
    await advance(0);
    expect(calls()).toBe(2); // at once
    await advance(3_000);
    expect(calls()).toBe(3);
  });

  it('Try again while hidden, after a poll tick fell hidden mid-backoff, still owes the show a read', async () => {
    const hook = await mountQueued(() => Promise.reject(new Error('down')));
    await advance(3_000); // failure 1; the next read is due 3 s later
    expect(calls()).toBe(2);
    await act(async () => { setVisible('hidden'); });
    await advance(3_000); // that tick falls hidden: no request
    expect(calls()).toBe(2);
    svc.getClarifyThread.mockResolvedValue([draft('queued')]);
    await act(async () => { hook.result.current.markQueued('d1'); }); // an answer from a Try again sent before the hide
    await advance(0);
    expect(calls()).toBe(2); // still hidden: no request
    await act(async () => { setVisible('visible'); });
    await advance(0);
    expect(calls()).toBe(3); // the show reads at once, not 3 s later
    await advance(0);
    expect(calls()).toBe(3);
  });

  it('the poll helper: a read owed to a show is dropped when the source changes in the same moment; the new source waits its interval', async () => {
    const readA = vi.fn(async (): Promise<PollResult> => 'ok');
    const readB = vi.fn(async (): Promise<PollResult> => 'ok');
    const hook = renderHook(({ read }: { read: (s: AbortSignal) => Promise<PollResult> }) => useBackoffPoll(true, read, POLL_OPTS), { initialProps: { read: readA } });
    await act(async () => { setVisible('hidden'); });
    await advance(3_000); // the tick found the tab hidden: a read is owed to the show
    expect(readA).not.toHaveBeenCalled();
    await act(async () => {
      setVisible('visible');
      hook.rerender({ read: readB });
    });
    await advance(0);
    expect(readB).not.toHaveBeenCalled();
    await advance(3_000);
    expect(readB).toHaveBeenCalledTimes(1);
  });
});

describe('P1744: getClarifyThread sends the cancel signal with the request', () => {
  const builder = (result: { data: unknown; error: { message: string } | null }) => {
    const settled = Promise.resolve(result);
    return { abortSignal: vi.fn(() => settled), then: settled.then.bind(settled) };
  };

  it('with a signal the request carries it; without one the query is sent as before', async () => {
    const withSignal = builder({ data: [], error: null });
    sb.rpc.mockReturnValueOnce(withSignal);
    const signal = new AbortController().signal;
    await expect(realGetClarifyThread('r1', signal)).resolves.toEqual([]);
    expect(withSignal.abortSignal).toHaveBeenCalledWith(signal);

    const plain = builder({ data: [], error: null });
    sb.rpc.mockReturnValueOnce(plain);
    await expect(realGetClarifyThread('r1')).resolves.toEqual([]);
    expect(plain.abortSignal).not.toHaveBeenCalled();
    expect(sb.rpc).toHaveBeenCalledWith('get_clarify_thread', { p_thread_root: 'r1' });
  });

  it('a cancelled request (the client answers with an error, it does not throw) rejects, so the read counts it', async () => {
    sb.rpc.mockReturnValueOnce(builder({ data: null, error: { message: 'AbortError: signal is aborted' } }));
    await expect(realGetClarifyThread('r1', new AbortController().signal)).rejects.toThrow('get_clarify_thread failed');
  });
});

describe('P1744 review round 7: the catch-up for a touch made while hidden is the thread\'s own read, and a stop is kept', () => {
  it('a read sent before a hide that answers after the show with every draft finished does not lose the catch-up for a touch made while hidden', async () => {
    const hook = await mountQueued(() => Promise.resolve([draft('queued')]));
    const stale = deferred<ClarifyDraft[]>();
    svc.getClarifyThread.mockImplementationOnce(() => stale.promise);
    let pending!: Promise<void>;
    await act(async () => { pending = hook.result.current.reload(); }); // a visible reload, still unanswered
    await act(async () => { setVisible('hidden'); });
    await advance(3_000); // the poll's tick falls hidden: a read is owed to the show
    await act(async () => { touchClarifyThread('root-1'); }); // the thread changes while hidden: no request
    expect(calls()).toBe(2);
    svc.getClarifyThread.mockResolvedValue([draft('queued')]); // the touch: a new run is queued
    await act(async () => { setVisible('visible'); });
    await act(async () => { stale.resolve([draft('done')]); await pending; }); // the old snapshot: every draft finished, which ends the poll
    await advance(0);
    expect(calls()).toBe(3); // the catch-up was still read
    expect(hook.result.current.drafts[0]?.state).toBe('queued');
    await advance(3_000);
    expect(calls()).toBe(4); // and the poll runs for the new run
  });

  it('a poll stopped by failed reads stays stopped when its options change', async () => {
    const read = vi.fn(async (): Promise<PollResult> => 'failed');
    const { rerender } = renderHook(({ ms }: { ms: number }) => useBackoffPoll(true, read, { ...POLL_OPTS, intervalMs: ms }), { initialProps: { ms: 3_000 } });
    await advance(10 * MIN);
    expect(read).toHaveBeenCalledTimes(5); // stopped
    rerender({ ms: 4_000 });
    await advance(10 * MIN);
    expect(read).toHaveBeenCalledTimes(5);
  });

  it('after a stop, each tab show reads once and no more: 10 shows, 10 reads', async () => {
    await mountQueued(() => Promise.reject(new Error('down')));
    await advance(10 * MIN);
    expect(calls()).toBe(6); // stopped
    for (let i = 0; i < 10; i += 1) {
      await act(async () => { setVisible('hidden'); });
      await advance(1_000);
      await act(async () => { setVisible('visible'); });
      await advance(MIN);
    }
    expect(calls()).toBe(16);
  });
});

describe('P1744 review round 8: the catch-up keeps a deadline, a stop survives a second show or a restart, older snapshots are dropped', () => {
  it('a catch-up read on a stopped poll carries the poll read\'s deadline: a hung one is cancelled at 10 s', async () => {
    await mountQueued(() => Promise.reject(new Error('down')));
    await advance(10 * MIN);
    expect(calls()).toBe(6); // stopped
    await act(async () => { setVisible('hidden'); });
    await act(async () => { touchClarifyThread('root-1'); });
    let signal: AbortSignal | undefined;
    svc.getClarifyThread.mockImplementation((_root: string, s?: AbortSignal) => { signal = s; return new Promise(() => undefined); });
    await act(async () => { setVisible('visible'); });
    expect(calls()).toBe(7); // the catch-up
    expect(signal?.aborted).toBe(false);
    await advance(10_000);
    expect(signal?.aborted).toBe(true); // failed at its deadline, request cancelled
  });

  it('a stopped poll stays stopped when a second show, before the first show\'s read starts, makes the catch-up instead', async () => {
    await mountQueued(() => Promise.reject(new Error('down')));
    await advance(10 * MIN);
    expect(calls()).toBe(6); // stopped
    await act(async () => { setVisible('hidden'); setVisible('visible'); }); // arms the stopped poll's show read
    await act(async () => { setVisible('hidden'); touchClarifyThread('root-1'); setVisible('visible'); }); // the catch-up replaces it
    expect(calls()).toBe(7);
    await advance(2 * MIN);
    expect(calls()).toBe(7); // the failed catch-up leaves it stopped: no timed read
  });

  it('a stopped poll stays stopped when its failure threshold is raised', async () => {
    const read = vi.fn(async (): Promise<PollResult> => 'failed');
    const { rerender } = renderHook(({ max }: { max: number }) => useBackoffPoll(true, read, { ...POLL_OPTS, maxFailures: max }), { initialProps: { max: 5 } });
    await advance(10 * MIN);
    expect(read).toHaveBeenCalledTimes(5);
    rerender({ max: 6 });
    await advance(10 * MIN);
    expect(read).toHaveBeenCalledTimes(5);
  });

  it('an older snapshot saying every draft finished, landing after a failed catch-up, is dropped: the error stays and the run stays', async () => {
    const hook = await mountQueued(() => Promise.resolve([draft('queued')]));
    const stale = deferred<ClarifyDraft[]>();
    svc.getClarifyThread.mockImplementationOnce(() => stale.promise);
    let pending!: Promise<void>;
    await act(async () => { pending = hook.result.current.reload(); }); // a visible reload, still unanswered
    await act(async () => { setVisible('hidden'); });
    await advance(3_000);
    await act(async () => { touchClarifyThread('root-1'); });
    svc.getClarifyThread.mockRejectedValue(new Error('down'));
    await act(async () => { setVisible('visible'); }); // the catch-up fails
    expect(calls()).toBe(3);
    await act(async () => { stale.resolve([draft('done')]); await pending; });
    expect(hook.result.current.failed).toBe(true);
    expect(hook.result.current.drafts[0]?.state).toBe('queued');
  });

  it('a second show with a missed event replaces the read the first show armed: one read, then the poll 3 s later', async () => {
    await mountQueued(() => Promise.resolve([draft('queued')]));
    await act(async () => { setVisible('hidden'); });
    await advance(4_000); // the tick falls hidden: a read is owed
    expect(calls()).toBe(1);
    await act(async () => { setVisible('visible'); setVisible('hidden'); touchClarifyThread('root-1'); setVisible('visible'); });
    await advance(0);
    expect(calls()).toBe(2);
    await advance(2_999);
    expect(calls()).toBe(2);
    await advance(1);
    expect(calls()).toBe(3);
  });

  it('a show with a missed event while a poll read is open adds the catch-up only; the open read schedules the next 3 s after it settles', async () => {
    await mountQueued(() => Promise.resolve([draft('queued')]));
    const open = deferred<ClarifyDraft[]>();
    svc.getClarifyThread.mockImplementationOnce(() => open.promise);
    await advance(3_000);
    expect(calls()).toBe(2); // the poll read, open
    await act(async () => { setVisible('hidden'); touchClarifyThread('root-1'); });
    svc.getClarifyThread.mockResolvedValue([draft('queued')]);
    await act(async () => { setVisible('visible'); });
    await advance(0);
    expect(calls()).toBe(3); // the catch-up, beside the open read, and nothing more
    await act(async () => { open.resolve([draft('queued')]); });
    await advance(2_999);
    expect(calls()).toBe(3);
    await advance(1);
    expect(calls()).toBe(4);
  });

  it('with no poll running (every draft finished), a touch made while hidden is read once on show', async () => {
    svc.getClarifyThread.mockResolvedValue([draft('done')]);
    renderHook(() => useClarifyThread('root-1'));
    await advance(0);
    expect(calls()).toBe(1);
    await act(async () => { setVisible('hidden'); touchClarifyThread('root-1'); });
    await act(async () => { setVisible('visible'); });
    await advance(MIN);
    expect(calls()).toBe(2);
  });

  it('a working poll shown 10 times reads once per show, then keeps its 3 s rhythm', async () => {
    await mountQueued(() => Promise.resolve([draft('queued')]));
    for (let i = 0; i < 10; i += 1) {
      const before = calls();
      await act(async () => { setVisible('hidden'); });
      await advance(4_000); // a tick falls hidden
      expect(calls()).toBe(before);
      await act(async () => { setVisible('visible'); });
      await advance(0);
      expect(calls()).toBe(before + 1);
      await advance(2_999);
      expect(calls()).toBe(before + 1);
      await advance(1);
      expect(calls()).toBe(before + 2);
    }
  });

  it('a failed catch-up with no poll running stays owed: the next show reads once more and finds the queued run', async () => {
    svc.getClarifyThread.mockResolvedValue([draft('done')]);
    const hook = renderHook(() => useClarifyThread('root-1'));
    await advance(0);
    expect(calls()).toBe(1);
    await act(async () => { setVisible('hidden'); touchClarifyThread('root-1'); });
    svc.getClarifyThread.mockRejectedValueOnce(new Error('down'));
    await act(async () => { setVisible('visible'); }); // the catch-up fails
    await advance(0);
    expect(calls()).toBe(2);
    expect(hook.result.current.failed).toBe(true);
    await advance(MIN);
    expect(calls()).toBe(2); // no retry loop
    svc.getClarifyThread.mockResolvedValue([draft('queued')]);
    await act(async () => { setVisible('hidden'); setVisible('visible'); });
    await advance(0);
    expect(calls()).toBe(3);
    expect(hook.result.current.drafts[0]?.state).toBe('queued');
  });

  it('a failed catch-up on a backed-off poll keeps its backoff: the next poll read waits the backed-off delay after the show', async () => {
    await mountQueued(() => Promise.reject(new Error('down')));
    await advance(3_000); // failure 1
    await advance(3_000); // failure 2, at 6 s: the next is due 6 s later
    expect(calls()).toBe(3);
    await act(async () => { setVisible('hidden'); });
    await advance(7_000); // its tick falls hidden
    expect(calls()).toBe(3);
    await act(async () => { touchClarifyThread('root-1'); setVisible('visible'); });
    await advance(0);
    expect(calls()).toBe(4); // the catch-up, which fails
    await advance(5_999);
    expect(calls()).toBe(4);
    await advance(1);
    expect(calls()).toBe(5);
  });
});

describe('P1744 review round 9: a stop holds through its owed show read; one catch-up request at a time; a read that works settles the catch-up', () => {
  it('a stopped poll with a raised threshold stays stopped when a second show\'s catch-up replaces the first show\'s armed read', async () => {
    const read = vi.fn(async (): Promise<PollResult> => 'failed');
    let owes = false;
    const onShown = () => { const o = owes; owes = false; return o; };
    const { rerender } = renderHook(({ max }: { max: number }) => useBackoffPoll(true, read, { ...POLL_OPTS, maxFailures: max }, onShown), { initialProps: { max: 5 } });
    await advance(10 * MIN);
    expect(read).toHaveBeenCalledTimes(5);
    rerender({ max: 6 });
    await act(async () => { setVisible('hidden'); setVisible('visible'); }); // arms the stopped poll's show read
    await act(async () => { setVisible('hidden'); owes = true; setVisible('visible'); }); // the caller's catch-up replaces it
    await advance(10 * MIN);
    expect(read).toHaveBeenCalledTimes(5);
  });

  it('a catch-up overtaken by a newer missed event is cancelled: three hide-touch-show cycles leave one request open', async () => {
    svc.getClarifyThread.mockResolvedValue([draft('done')]);
    renderHook(() => useClarifyThread('root-1'));
    await advance(0);
    const signals: (AbortSignal | undefined)[] = [];
    svc.getClarifyThread.mockImplementation((_root: string, s?: AbortSignal) => { signals.push(s); return new Promise(() => undefined); });
    for (let i = 0; i < 3; i += 1) {
      await act(async () => { setVisible('hidden'); touchClarifyThread('root-1'); setVisible('visible'); });
      await advance(1_000);
    }
    expect(signals).toHaveLength(3);
    expect(signals.map((x) => x?.aborted)).toEqual([true, true, false]);
  });

  it('a hung catch-up is cancelled at once when the thread changes or the hook unmounts', async () => {
    svc.getClarifyThread.mockResolvedValue([draft('done')]);
    const hook = renderHook(({ root }: { root: string }) => useClarifyThread(root), { initialProps: { root: 'root-1' } });
    await advance(0);
    let signal: AbortSignal | undefined;
    svc.getClarifyThread.mockImplementationOnce((_root: string, s?: AbortSignal) => { signal = s; return new Promise(() => undefined); });
    await act(async () => { setVisible('hidden'); touchClarifyThread('root-1'); setVisible('visible'); });
    expect(signal?.aborted).toBe(false);
    hook.rerender({ root: 'root-2' });
    expect(signal?.aborted).toBe(true);
    svc.getClarifyThread.mockImplementationOnce((_root: string, s?: AbortSignal) => { signal = s; return new Promise(() => undefined); });
    await act(async () => { setVisible('hidden'); touchClarifyThread('root-2'); setVisible('visible'); });
    expect(signal?.aborted).toBe(false);
    hook.unmount();
    expect(signal?.aborted).toBe(true);
  });

  it('a Retry that works after a failed catch-up settles it: the next show makes no read', async () => {
    svc.getClarifyThread.mockResolvedValue([draft('done')]);
    const hook = renderHook(() => useClarifyThread('root-1'));
    await advance(0);
    await act(async () => { setVisible('hidden'); touchClarifyThread('root-1'); });
    svc.getClarifyThread.mockRejectedValueOnce(new Error('down'));
    await act(async () => { setVisible('visible'); });
    await advance(0);
    expect(hook.result.current.failed).toBe(true);
    await act(async () => { await hook.result.current.reload(); }); // Retry, which works
    expect(calls()).toBe(3);
    expect(hook.result.current.failed).toBe(false);
    await act(async () => { setVisible('hidden'); setVisible('visible'); });
    await advance(MIN);
    expect(calls()).toBe(3);
  });

  it('a hung catch-up fails at 10 s with the thread\'s error, even if the tab was hidden again, and the next show reads once more', async () => {
    svc.getClarifyThread.mockResolvedValue([draft('done')]);
    const hook = renderHook(() => useClarifyThread('root-1'));
    await advance(0);
    svc.getClarifyThread.mockImplementationOnce(() => new Promise(() => undefined));
    await act(async () => { setVisible('hidden'); touchClarifyThread('root-1'); setVisible('visible'); });
    expect(calls()).toBe(2);
    await act(async () => { setVisible('hidden'); });
    await advance(10_000);
    expect(hook.result.current.failed).toBe(true);
    expect(calls()).toBe(2); // hidden: no request
    await act(async () => { setVisible('visible'); });
    await advance(0);
    expect(calls()).toBe(3);
    await advance(MIN);
    expect(calls()).toBe(3);
  });

  it('a show with no missed event while a poll read is open adds no read; the open read schedules the next 3 s after it settles', async () => {
    await mountQueued(() => Promise.resolve([draft('queued')]));
    const open = deferred<ClarifyDraft[]>();
    svc.getClarifyThread.mockImplementationOnce(() => open.promise);
    await advance(3_000);
    expect(calls()).toBe(2);
    await act(async () => { setVisible('hidden'); setVisible('visible'); setVisible('hidden'); setVisible('visible'); });
    await advance(0);
    expect(calls()).toBe(2);
    await act(async () => { open.resolve([draft('queued')]); });
    await advance(2_999);
    expect(calls()).toBe(2);
    await advance(1);
    expect(calls()).toBe(3);
  });
});

describe('P1744 review rounds 10 to 15: an invalidated catch-up is cancelled and owes what it read for until a read lands; a stop with its show read re-owed while hidden holds across a raised threshold', () => {
  it('an event missed while hidden cancels a catch-up still open, and Try again (markQueued) does too', async () => {
    svc.getClarifyThread.mockResolvedValue([draft('done')]);
    const hook = renderHook(() => useClarifyThread('root-1'));
    await advance(0);
    let signal: AbortSignal | undefined;
    svc.getClarifyThread.mockImplementation((_root: string, s?: AbortSignal) => { signal = s; return new Promise(() => undefined); });
    await act(async () => { setVisible('hidden'); touchClarifyThread('root-1'); setVisible('visible'); });
    const first = signal;
    await act(async () => { setVisible('hidden'); touchClarifyThread('root-1'); });
    expect(first?.aborted).toBe(true);
    await act(async () => { setVisible('visible'); });
    const second = signal;
    expect(second).not.toBe(first);
    expect(second?.aborted).toBe(false);
    act(() => { hook.result.current.markQueued('d1'); });
    expect(second?.aborted).toBe(true);
  });

  it('a stopped poll whose show read fell hidden, restarted with a raised threshold, reads once on the next show and stops again', async () => {
    const read = vi.fn(async (): Promise<PollResult> => 'failed');
    const { rerender } = renderHook(({ max }: { max: number }) => useBackoffPoll(true, read, { ...POLL_OPTS, maxFailures: max }), { initialProps: { max: 5 } });
    await advance(10 * MIN);
    expect(read).toHaveBeenCalledTimes(5);
    await act(async () => { setVisible('hidden'); setVisible('visible'); setVisible('hidden'); }); // the armed show read falls hidden
    await advance(0);
    expect(read).toHaveBeenCalledTimes(5);
    rerender({ max: 6 });
    await advance(10 * MIN);
    expect(read).toHaveBeenCalledTimes(5); // hidden: nothing
    await act(async () => { setVisible('visible'); });
    await advance(10 * MIN);
    expect(read).toHaveBeenCalledTimes(6); // its one owed read, which fails: 6 of 6, stopped
  });

  it('a stopped poll whose show read fell hidden is stopped again when a catch-up replaces that read', async () => {
    const read = vi.fn(async (): Promise<PollResult> => 'failed');
    let owes = false;
    const onShown = () => { const o = owes; owes = false; return o; };
    renderHook(() => useBackoffPoll(true, read, POLL_OPTS, onShown));
    await advance(10 * MIN);
    expect(read).toHaveBeenCalledTimes(5);
    await act(async () => { setVisible('hidden'); setVisible('visible'); setVisible('hidden'); });
    await advance(0); // the armed read's tick finds the tab hidden: owed again
    await act(async () => { owes = true; setVisible('visible'); });
    await advance(10 * MIN);
    expect(read).toHaveBeenCalledTimes(5);
  });

  it('a read that works elsewhere while a stopped poll\'s show read is owed lets the poll run again when a catch-up replaces it', async () => {
    const read = vi.fn(async (): Promise<PollResult> => 'failed');
    let owes = false;
    const onShown = () => { const o = owes; owes = false; return o; };
    const hook = renderHook(() => useBackoffPoll(true, read, POLL_OPTS, onShown));
    await advance(10 * MIN);
    expect(read).toHaveBeenCalledTimes(5);
    await act(async () => { setVisible('hidden'); setVisible('visible'); setVisible('hidden'); });
    await advance(0);
    act(() => { hook.result.current.recovered(); }); // an event read worked while hidden
    read.mockImplementation(async () => 'ok');
    await act(async () => { owes = true; setVisible('visible'); });
    await advance(3_000);
    expect(read).toHaveBeenCalledTimes(6);
  });

  it('a catch-up overtaken by a newer missed event is cancelled, so its late failure changes nothing: no error, nothing owed', async () => {
    svc.getClarifyThread.mockResolvedValue([draft('done')]);
    const hook = renderHook(() => useClarifyThread('root-1'));
    await advance(0);
    let rejectOld!: (e: Error) => void;
    const old = new Promise<ClarifyDraft[]>((_, reject) => { rejectOld = reject; });
    svc.getClarifyThread.mockImplementationOnce(() => old);
    await act(async () => { setVisible('hidden'); touchClarifyThread('root-1'); setVisible('visible'); });
    svc.getClarifyThread.mockResolvedValueOnce([draft('done')]);
    await act(async () => { setVisible('hidden'); touchClarifyThread('root-1'); setVisible('visible'); });
    await advance(0);
    expect(calls()).toBe(3);
    await act(async () => { rejectOld(new Error('down')); });
    expect(hook.result.current.failed).toBe(false);
    await act(async () => { setVisible('hidden'); setVisible('visible'); });
    await advance(MIN);
    expect(calls()).toBe(3);
  });

  it('a catch-up overtaken by a poll read that works is dropped, not cancelled: its late failure shows no error and owes nothing', async () => {
    let rejectOld!: (e: Error) => void;
    let n = 0;
    const hook = await mountQueued(() => {
      n += 1;
      if (n === 1) return new Promise<ClarifyDraft[]>((_, reject) => { rejectOld = reject; }); // the show's catch-up: open
      return Promise.resolve([draft('queued')]); // the poll's next read works
    });
    await act(async () => { setVisible('hidden'); touchClarifyThread('root-1'); setVisible('visible'); });
    expect(calls()).toBe(2);
    await advance(3_000); // the poll read works while the catch-up is still open: it is newer, so it is applied
    expect(calls()).toBe(3);
    await act(async () => { rejectOld(new Error('down')); }); // only the older-than-applied check stands between this and the error state
    expect(hook.result.current.failed).toBe(false);
    const before = calls();
    await act(async () => { setVisible('hidden'); setVisible('visible'); }); // nothing owed and nothing missed: the show adds no read
    await advance(0);
    expect(calls()).toBe(before);
    await advance(3_000); // the poll keeps its working 3 s pace
    expect(calls()).toBe(before + 1);
  });

  it('Try again that cancels a catch-up keeps the missed refresh owed: when the retry\'s own read fails, the next show reads once', async () => {
    svc.getClarifyThread.mockResolvedValue([draft('failed')]);
    const hook = renderHook(() => useClarifyThread('root-1'));
    await advance(0);
    expect(calls()).toBe(1);
    svc.getClarifyThread.mockImplementationOnce(() => new Promise<ClarifyDraft[]>(() => undefined)); // the show's catch-up: open
    await act(async () => { setVisible('hidden'); touchClarifyThread('root-1'); setVisible('visible'); });
    expect(calls()).toBe(2);
    svc.getClarifyThread.mockRejectedValueOnce(new Error('down')); // the read the retry's touch makes fails
    await act(async () => { hook.result.current.markQueued('d1'); touchClarifyThread('root-1'); }); // production order: markQueued, then the touch
    expect(calls()).toBe(3);
    svc.getClarifyThread.mockResolvedValue([draft('queued')]);
    await act(async () => { setVisible('hidden'); setVisible('visible'); }); // before the poll's next timed read
    await advance(0);
    expect(calls()).toBe(4);
    await act(async () => { setVisible('hidden'); setVisible('visible'); }); // that read worked: nothing is owed any more
    await advance(0);
    expect(calls()).toBe(4);
  });

  it('a catch-up that fails in the same turn a newer poll read is applied leaves nothing owed', async () => {
    let rejectOld!: (e: Error) => void;
    let resolveNew!: (v: ClarifyDraft[]) => void;
    let n = 0;
    const hook = await mountQueued(() => {
      n += 1;
      if (n === 1) return new Promise<ClarifyDraft[]>((_, reject) => { rejectOld = reject; }); // the show's catch-up
      if (n === 2) return new Promise<ClarifyDraft[]>((resolve) => { resolveNew = resolve; }); // the poll's next read, newer
      return Promise.resolve([draft('queued')]);
    });
    await act(async () => { setVisible('hidden'); touchClarifyThread('root-1'); setVisible('visible'); });
    await advance(3_000);
    expect(calls()).toBe(3);
    await act(async () => { rejectOld(new Error('down')); resolveNew([draft('queued')]); });
    expect(hook.result.current.drafts[0]?.state).toBe('queued');
    const before = calls();
    await act(async () => { setVisible('hidden'); setVisible('visible'); }); // nothing owed: no read before the poll's next timed one
    await advance(0);
    expect(calls()).toBe(before);
  });

  it('a run that ends while the tab is hidden cancels an open catch-up, like a hidden touch (the run-ended entry)', async () => {
    svc.getClarifyThread.mockResolvedValue([draft('done')]);
    renderHook(() => useClarifyThread('root-1'));
    await advance(0);
    let signal: AbortSignal | undefined;
    svc.getClarifyThread.mockImplementation((_root: string, s?: AbortSignal) => { signal = s; return new Promise(() => undefined); });
    await act(async () => { setVisible('hidden'); touchClarifyThread('root-1'); setVisible('visible'); });
    const open = signal;
    expect(open?.aborted).toBe(false);
    let finish!: (v: { ok: true }) => void;
    svc.invokeClarifyDraft.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    let run!: Promise<unknown>;
    await act(async () => { run = runClarifyDraft('p1744-run-ended'); }); // visible: the call goes out
    await act(async () => { setVisible('hidden'); finish({ ok: true }); await run; }); // and ends while hidden
    expect(open?.aborted).toBe(true);
    const before = calls();
    await act(async () => { setVisible('visible'); }); // the run end is owed: the show reads once
    await advance(0);
    expect(calls()).toBe(before + 1);
    await advance(30_000); // every draft is done, so no poll runs: that one read was the catch-up
    expect(calls()).toBe(before + 1);
  });

  it('Try again after a newer poll read already settled an open catch-up owes nothing: a failing retry read adds no show read', async () => {
    let n = 0;
    const hook = await mountQueued(() => {
      n += 1;
      if (n === 1) return new Promise<ClarifyDraft[]>(() => undefined); // the show's catch-up: open
      if (n === 3) return Promise.reject(new Error('down')); // the read the retry's touch makes
      return Promise.resolve([draft('queued')]); // the poll's reads work
    });
    await act(async () => { setVisible('hidden'); touchClarifyThread('root-1'); setVisible('visible'); });
    await advance(3_000); // a newer poll read works while the catch-up is still open
    expect(calls()).toBe(3);
    await act(async () => { hook.result.current.markQueued('d1'); touchClarifyThread('root-1'); });
    expect(calls()).toBe(4);
    await act(async () => { setVisible('hidden'); setVisible('visible'); }); // before the poll's next timed read
    await advance(0);
    expect(calls()).toBe(4);
  });

  // the catch-up's answer lands two microtasks after it resolves, and its callback (which aborts its request and clears the ref) one later.
  // Each test asserts where its Try again actually landed, so a change in that depth fails loudly instead of testing nothing.
  async function tryAgainWhileCatchUpSettles(thens: number) {
    let finish: (v: ClarifyDraft[]) => void = () => undefined;
    let catchUpSignal: AbortSignal | undefined;
    const hook = await mountQueued(() => Promise.reject(new Error('down'))); // the retry's touch read, and any after it, fail
    svc.getClarifyThread.mockImplementationOnce((_root: string, signal?: AbortSignal) => {
      catchUpSignal = signal;
      return new Promise<ClarifyDraft[]>((resolve) => { finish = resolve; });
    });
    await act(async () => { setVisible('hidden'); touchClarifyThread('root-1'); setVisible('visible'); });
    expect(calls()).toBe(2);
    expect(catchUpSignal).toBeDefined(); // the show's read is the catch-up, so its signal tells whether its callback has run
    let callbackHadRun = true;
    await act(async () => {
      finish([draft('queued'), { ...draft('done'), id: 'd2' }]);
      let chain: Promise<void> = Promise.resolve();
      for (let i = 0; i < thens; i += 1) chain = chain.then(() => undefined);
      await chain.then(() => {
        callbackHadRun = catchUpSignal?.aborted ?? true;
        hook.result.current.markQueued('d1');
        touchClarifyThread('root-1');
      });
    });
    expect(callbackHadRun).toBe(false); // Try again landed while the catch-up was still open
    expect(calls()).toBe(3);
    const answerLanded = hook.result.current.drafts.some((d) => d.id === 'd2');
    await act(async () => { setVisible('hidden'); setVisible('visible'); });
    await advance(0);
    return { answerLanded, total: calls() };
  }

  it('Try again in the moment after a catch-up applied its own answer, before its callback ran, owes nothing', async () => {
    const { answerLanded, total } = await tryAgainWhileCatchUpSettles(2);
    expect(answerLanded).toBe(true);
    expect(total).toBe(3);
  });

  it('Try again a moment before a catch-up\'s answer lands drops that answer, so the refresh stays owed and the next show reads once', async () => {
    const { answerLanded, total } = await tryAgainWhileCatchUpSettles(1);
    expect(answerLanded).toBe(false);
    expect(total).toBe(4);
    // that show's read was the catch-up, and it failed with nothing newer landed, so the refresh is owed once more
    await act(async () => {
      setVisible('hidden');
      setVisible('visible');
      expect(calls()).toBe(5); // counted before any microtask or timer runs: the show issues the catch-up synchronously
    });
    await advance(0);
    expect(calls()).toBe(5); // and no further read is scheduled once microtasks and the 0 ms timers run
  });
});

