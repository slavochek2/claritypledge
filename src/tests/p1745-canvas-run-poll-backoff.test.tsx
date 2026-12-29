/**
 * @file p1745-canvas-run-poll-backoff.test.tsx
 * @description P1745: while a canvas draft's run is going its thread is read every 3 s. When those reads fail or hang the poll backs off and
 * stops, never has two poll reads open at once, and comes back after a read that works (metered-services rule 4). Same numbers as P1744.
 * Math.random is fixed at 0, so there is no jitter: 3, 6, 12, 24 s between failed reads, stop at the 5th, 10 s for a read that never answers.
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const svc = vi.hoisted(() => ({
  getCanvasDraftByThread: vi.fn(), getLatestCanvasRun: vi.fn(), getLastDoneCanvasDraftRunAt: vi.fn(), getCanvasDraftState: vi.fn(), startQueuedCanvasRun: vi.fn(),
}));
vi.mock('@/app/data/canvas-draft-service', async () => ({ ...(await vi.importActual<object>('@/app/data/canvas-draft-service')), ...svc }));

import { emitCanvasDraftEvent } from '@/app/data/canvas-draft-events';
import { useCanvasThread } from '@/app/pages/chat/use-canvas-thread';

const T0 = Date.parse('2026-12-30T10:00:00Z');
const MIN = 60_000;
const draft = { id: 'd1', canvasId: 'c1', threadRootId: 'root-1', runCount: 0, revision: 1 };
const run = (state: string) => ({ id: 'r1', kind: 'draft', state, errorCode: null, createdAt: new Date(T0).toISOString(), startedAt: new Date(T0).toISOString(), inputKind: 'text', readyAt: null });

let vis: DocumentVisibilityState = 'visible';
const setVisible = (v: DocumentVisibilityState) => act(async () => { vis = v; document.dispatchEvent(new Event('visibilitychange')); await vi.advanceTimersByTimeAsync(0); });
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
let at: number[] = [];
let signals: (AbortSignal | undefined)[] = [];
/** From here on every read of the draft does what `answer` says; the times are kept, counted from now. */
function from(answer: () => Promise<unknown>) {
  const t0 = Date.now();
  at = [];
  signals = [];
  svc.getCanvasDraftByThread.mockImplementation((_root: string, signal?: AbortSignal) => { at.push(Date.now() - t0); signals.push(signal); return answer(); });
}
const works = () => Promise.resolve(draft);
const fails = () => Promise.reject(new Error('down'));
const hangs = () => new Promise(() => undefined);

async function mountRunning() {
  svc.getCanvasDraftByThread.mockImplementation(works);
  svc.getLatestCanvasRun.mockResolvedValue(run('running'));
  const hook = renderHook(({ key }) => useCanvasThread('root-1', key), { initialProps: { key: 0 } });
  await advance(0);
  expect(hook.result.current.thread?.run?.state).toBe('running');
  return hook;
}

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  vi.clearAllMocks();
  svc.getLastDoneCanvasDraftRunAt.mockResolvedValue(null);
  svc.getCanvasDraftState.mockResolvedValue({});
  vi.spyOn(Math, 'random').mockReturnValue(0);
  vis = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => vis });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('P1745: the canvas thread poll', () => {
  it('reads every 3 s while the run is going and the reads work', async () => {
    await mountRunning();
    from(works);
    await advance(9_100);
    expect(at).toEqual([3_000, 6_000, 9_000]);
  });

  it('backs off and stops when reads keep failing: 5 reads in 10 minutes, none in the next 10, and the draft stays on screen', async () => {
    const hook = await mountRunning();
    from(fails);
    await advance(10 * MIN);
    expect(at).toEqual([3_000, 6_000, 12_000, 24_000, 48_000]);
    await advance(10 * MIN);
    expect(at).toHaveLength(5);
    expect(hook.result.current.thread?.draft.id).toBe('d1');
  });

  it('has one read open at a time when reads never answer, and cancels each at its 10 s deadline', async () => {
    await mountRunning();
    from(hangs);
    await advance(10 * MIN);
    expect(at).toEqual([3_000, 16_000, 32_000, 54_000, 88_000]);
    expect(signals.map((s) => s?.aborted)).toEqual([true, true, true, true, true]);
  });

  it('comes back to every 3 s after a message in the thread brings a read that works', async () => {
    const hook = await mountRunning();
    from(fails);
    await advance(10 * MIN);
    svc.getLatestCanvasRun.mockResolvedValue({ ...run('running'), startedAt: new Date(Date.now()).toISOString() });
    from(works);
    hook.rerender({ key: 1 });
    await advance(6_100);
    expect(at).toEqual([0, 3_000, 6_000]);
  });

  it('stays stopped when the read a message brings fails too', async () => {
    const hook = await mountRunning();
    from(fails);
    await advance(10 * MIN);
    from(fails);
    hook.rerender({ key: 1 });
    await advance(MIN);
    expect(at).toEqual([0]);
  });

  it('makes no read while the tab is hidden, one when it is shown, then goes on', async () => {
    await mountRunning();
    from(works);
    await setVisible('hidden');
    await advance(MIN);
    expect(at).toEqual([]);
    await setVisible('visible');
    expect(at).toEqual([MIN]);
    await advance(3_100);
    expect(at).toEqual([MIN, MIN + 3_000]);
  });

  it('a stopped poll is brought back by showing the tab, with one read', async () => {
    await mountRunning();
    from(fails);
    await advance(10 * MIN);
    svc.getLatestCanvasRun.mockResolvedValue({ ...run('running'), startedAt: new Date(Date.now()).toISOString() });
    await setVisible('hidden');
    from(works);
    await setVisible('visible');
    expect(at).toEqual([0]);
    await advance(3_100);
    expect(at).toEqual([0, 3_000]);
  });

  it('showing the tab during an outage reads once and the poll stays stopped', async () => {
    await mountRunning();
    from(fails);
    await advance(10 * MIN);
    await setVisible('hidden');
    from(fails);
    await setVisible('visible');
    await advance(10 * MIN);
    expect(at).toEqual([0]);
  });

  it('stops once the run is done', async () => {
    await mountRunning();
    svc.getLatestCanvasRun.mockResolvedValue(run('done'));
    from(works);
    await advance(3_100);
    const settled = at.length;
    await advance(MIN);
    expect(at).toHaveLength(settled);
  });
});

describe('P1745: a read the poll gave up on', () => {
  it('sends every request of the read with the signal, so none outlives the deadline, and asks nothing more after it', async () => {
    await mountRunning();
    // the run has just finished; the draft is then read a second time, and that second request never answers
    svc.getLatestCanvasRun.mockResolvedValue(run('done'));
    let n = 0;
    from(() => (++n === 2 ? hangs() : works()));
    await advance(3_000);
    expect(at).toEqual([3_000, 3_000]);
    await advance(10_000);
    expect(signals.map((s) => s?.aborted)).toEqual([true, true]);
    const runSignals = svc.getLatestCanvasRun.mock.calls.slice(1).map(([, signal]) => (signal as AbortSignal | undefined)?.aborted);
    expect(runSignals).toEqual([true]);
  });

  it('a finished run is paired with the revision it made, also when two reads cross its end', async () => {
    const hook = await mountRunning();
    const old = { ...draft, revision: 1 }, made = { ...draft, revision: 2 };
    let runOfSecond: (r: unknown) => void = () => undefined;
    // the poll's read: the draft before the end, then the run done, then the draft again. The event's read starts before that end too.
    let draftOfFirst: (d: unknown) => void = () => undefined;
    svc.getCanvasDraftByThread.mockImplementationOnce(() => new Promise((resolve) => { draftOfFirst = resolve; })).mockResolvedValueOnce(old).mockResolvedValue(made);
    svc.getLatestCanvasRun.mockImplementationOnce(() => new Promise((resolve) => { runOfSecond = resolve; })).mockResolvedValue(run('done'));
    await advance(3_000);
    hook.rerender({ key: 1 });
    await advance(0);
    await act(async () => { draftOfFirst(old); await vi.advanceTimersByTimeAsync(0); });
    expect(hook.result.current.thread?.draft.revision).toBe(2);
    await act(async () => { runOfSecond(run('done')); await vi.advanceTimersByTimeAsync(0); });
    expect(hook.result.current.thread?.draft.revision).toBe(2);
  });

  it('a slow answer never replaces a newer one', async () => {
    const hook = await mountRunning();
    let answerOld: (d: unknown) => void = () => undefined;
    from(() => new Promise((resolve) => { answerOld = resolve; }));
    await advance(3_000); // the poll's read is open
    svc.getLatestCanvasRun.mockResolvedValue({ ...run('running'), id: 'r2' });
    svc.getCanvasDraftByThread.mockResolvedValue({ ...draft, revision: 2 });
    hook.rerender({ key: 1 }); // a message arrives and its read answers first
    await advance(0);
    expect(hook.result.current.thread?.draft.revision).toBe(2);
    await act(async () => { answerOld(draft); await vi.advanceTimersByTimeAsync(0); });
    expect(hook.result.current.thread?.draft.revision).toBe(2);
  });

  it('comes back when the draft was published or discarded elsewhere', async () => {
    await mountRunning();
    from(fails);
    await advance(10 * MIN);
    svc.getLatestCanvasRun.mockResolvedValue({ ...run('running'), startedAt: new Date(Date.now()).toISOString() });
    from(works);
    await act(async () => { emitCanvasDraftEvent({ kind: 'published', draftId: 'd1' } as never); await vi.advanceTimersByTimeAsync(3_100); });
    expect(at).toEqual([0, 3_000]);
  });
});
