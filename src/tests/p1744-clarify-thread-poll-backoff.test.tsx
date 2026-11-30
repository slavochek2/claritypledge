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

const svc = vi.hoisted(() => ({ getClarifyThread: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: {} }));
vi.mock('@/app/data/clarify-service', async () => ({ ...(await vi.importActual<object>('@/app/data/clarify-service')), ...svc }));

import { useClarifyThread } from '@/app/pages/chat/use-clarify-thread';
import { touchClarifyThread } from '@/app/pages/chat/clarify-run';
import { backoffDelay } from '@/app/pages/chat/use-backoff-poll';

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
