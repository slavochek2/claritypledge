/**
 * P1733: useClarifyTopics: no read while the tab is hidden (one on return), and "Show 5 more" answers scoped to the set they were asked on.
 */
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ClarifyTopicSet, MoreTopicsResult } from '@/app/data/clarify-topics-service';
import type { ClarifyDraft } from '@/app/data/clarify-service';

const svc = vi.hoisted(() => ({ getClarifyTopics: vi.fn(), invokeClarifyTopicsMore: vi.fn(), pickClarifyTopic: vi.fn() }));
vi.mock('@/app/data/clarify-topics-service', () => svc);
const h = vi.hoisted(() => ({ retryClarify: vi.fn(), forgetClarifyRun: vi.fn(), runClarifyDraft: vi.fn(), touchClarifyThread: vi.fn(), toastError: vi.fn() }));
vi.mock('@/app/data/clarify-service', () => ({ retryClarify: h.retryClarify }));
vi.mock('@/app/pages/chat/clarify-run', () => ({ forgetClarifyRun: h.forgetClarifyRun, runClarifyDraft: h.runClarifyDraft, touchClarifyThread: h.touchClarifyThread }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: h.toastError }) }));

import { MORE_SETTLE_JITTER_MS, MORE_SETTLE_READS_MS, READ_RETRY_MAX_MS, READ_RETRY_MS, SHOW_MORE_DEADLINE_MS, TOPIC_ACTION_DEADLINE_MS, TOPICS_READ_DEADLINE_MS, useClarifyTopics } from '@/app/pages/chat/use-clarify-topics';

const mkSet = (id: string, createdAt: string): ClarifyTopicSet => ({
  id, pressDraftId: 'press', scope: 'chat', createdAt, partialMinutes: null, partialMessages: null, moreRuns: 0, moreState: 'idle', topics: [],
});
let visibility: 'visible' | 'hidden' = 'visible';
const drafts: never[] = [];

beforeEach(() => {
  visibility = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  svc.getClarifyTopics.mockReset();
  svc.invokeClarifyTopicsMore.mockReset();
  svc.pickClarifyTopic.mockReset();
  Object.values(h).forEach((f) => f.mockReset());
});
/** Promises a test settles itself. Each is registered, and any the test left open is rejected after it, once the hook is unmounted, followed by one
 * macrotask, so nothing it would do lands in a later test (decisions.md 2026-11-24, P1718; Codex r26 #6). */
const openPromises: Array<(reason?: unknown) => void> = [];
function testPromise<T>(executor: (ok: (value: T | PromiseLike<T>) => void, fail: (reason?: unknown) => void) => void): Promise<T> {
  return new Promise<T>((ok, fail) => { openPromises.push(fail); executor(ok, fail); });
}
afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  openPromises.splice(0).forEach((fail) => fail(new Error('test ended')));
  await new Promise((r) => setTimeout(r, 0));
});

describe('useClarifyTopics', () => {
  it('makes no read while the tab is hidden, and exactly one when it is shown again', async () => {
    svc.getClarifyTopics.mockResolvedValue([mkSet('A', '2026-11-10T10:00:00Z')]);
    visibility = 'hidden';
    renderHook(() => useClarifyTopics('root-1', drafts));
    await act(async () => { await Promise.resolve(); });
    expect(svc.getClarifyTopics).not.toHaveBeenCalled();
    visibility = 'visible';
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(svc.getClarifyTopics).toHaveBeenCalledTimes(1));
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(svc.getClarifyTopics).toHaveBeenCalledTimes(1);
  });

  it('a failed first read, whose retry fails too, is asked again when the tab is next shown, and a good read is not', async () => {
    // the first failure is now retried by a timer after READ_RETRY_MS; only a failed retry waits for the tab to be shown again
    vi.useFakeTimers();
    try {
      svc.getClarifyTopics.mockRejectedValueOnce(new Error('network')).mockRejectedValueOnce(new Error('network')).mockResolvedValue([mkSet('A', '2026-11-10T10:00:00Z')]);
      const { result } = renderHook(() => useClarifyTopics('root-1', drafts));
      await act(async () => { await vi.advanceTimersByTimeAsync(READ_RETRY_MAX_MS); });
      expect(svc.getClarifyTopics).toHaveBeenCalledTimes(2);
      expect(result.current.set).toBeNull();
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await vi.advanceTimersByTimeAsync(0); });
      expect(result.current.set?.id).toBe('A');
      expect(svc.getClarifyTopics).toHaveBeenCalledTimes(3);
      // control: after a good read, being shown again reads nothing
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
      expect(svc.getClarifyTopics).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a good first read is not read again when the tab is shown', async () => {
    svc.getClarifyTopics.mockResolvedValue([mkSet('A', '2026-11-10T10:00:00Z')]);
    const { result } = renderHook(() => useClarifyTopics('root-1', drafts));
    await waitFor(() => expect(result.current.set?.id).toBe('A'));
    expect(svc.getClarifyTopics).toHaveBeenCalledTimes(1);
    // control: after a good read, being shown again reads nothing
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(svc.getClarifyTopics).toHaveBeenCalledTimes(1);
  });

  it('a "Show 5 more" answer applies to the set it was asked on only', async () => {
    svc.getClarifyTopics.mockResolvedValue([mkSet('A', '2026-11-10T10:00:00Z')]);
    svc.invokeClarifyTopicsMore.mockResolvedValue('capped');
    const { result, rerender } = renderHook(({ d }) => useClarifyTopics('root-1', d), { initialProps: { d: drafts as ClarifyDraft[] } });
    await waitFor(() => expect(result.current.set?.id).toBe('A'));
    await act(async () => { result.current.showMore(); });
    await waitFor(() => expect(result.current.moreResult).toBe('capped'));
    // a new press: the drafts change, the next read finds a newer set, and the old answer does not follow it
    svc.getClarifyTopics.mockResolvedValue([mkSet('A', '2026-11-10T10:00:00Z'), mkSet('B', '2026-11-10T12:00:00Z')]);
    rerender({ d: [{ id: 'd2', state: 'done' } as ClarifyDraft] });
    await waitFor(() => expect(result.current.set?.id).toBe('B'));
    expect(result.current.moreResult).toBeNull();
  });
  const FAILED_TOAST = 'Could not start Clarify. Try again.';
  async function ready() {
    svc.getClarifyTopics.mockResolvedValue([mkSet('A', '2026-11-10T10:00:00Z')]);
    const hook = renderHook(() => useClarifyTopics('root-1', drafts));
    await waitFor(() => expect(hook.result.current.set?.id).toBe('A'));
    return hook;
  }

  describe('pick', () => {
    it('started runs the new draft and touches the thread', async () => {
      svc.pickClarifyTopic.mockResolvedValue({ status: 'started', draftId: 'd9' });
      const { result } = await ready();
      await act(async () => { result.current.pick('t1'); });
      expect(svc.pickClarifyTopic).toHaveBeenCalledWith('t1');
      await waitFor(() => expect(h.runClarifyDraft).toHaveBeenCalledWith('d9'));
      expect(h.touchClarifyThread).toHaveBeenCalledWith('root-1');
    });

    it('open scrolls to the existing draft card and runs nothing', async () => {
      svc.pickClarifyTopic.mockResolvedValue({ status: 'open', draftId: 'd7' });
      const card = document.createElement('div');
      card.setAttribute('data-testid', 'clarify-draft-d7');
      card.scrollIntoView = vi.fn();
      document.body.appendChild(card);
      try {
        const { result } = await ready();
        await act(async () => { result.current.pick('t1'); });
        await waitFor(() => expect(card.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' }));
        expect(h.runClarifyDraft).not.toHaveBeenCalled();
      } finally {
        card.remove();
      }
    });

    it('busy does nothing visible: no run, no scroll, no toast', async () => {
      svc.pickClarifyTopic.mockResolvedValue({ status: 'busy' });
      const { result } = await ready();
      await act(async () => { result.current.pick('t1'); });
      expect(svc.pickClarifyTopic).toHaveBeenCalledTimes(1);
      expect(h.runClarifyDraft).not.toHaveBeenCalled();
      expect(h.touchClarifyThread).not.toHaveBeenCalled();
      expect(h.toastError).not.toHaveBeenCalled();
    });

    it('a call that throws shows the failed toast', async () => {
      svc.pickClarifyTopic.mockRejectedValue(new Error('x'));
      const { result } = await ready();
      await act(async () => { result.current.pick('t1'); });
      expect(h.toastError).toHaveBeenCalledWith(FAILED_TOAST);
    });

    it('a second tap while the first is pending makes no second call', async () => {
      let release: (v: unknown) => void = () => undefined;
      svc.pickClarifyTopic.mockReturnValue(testPromise((r) => { release = r; }));
      const { result } = await ready();
      await act(async () => { result.current.pick('t1'); result.current.pick('t2'); });
      expect(svc.pickClarifyTopic).toHaveBeenCalledTimes(1);
      await act(async () => { release({ status: 'busy' }); });
      await act(async () => { result.current.pick('t3'); });
      expect(svc.pickClarifyTopic).toHaveBeenCalledTimes(2); // CONTROL: free again once the first settled
    });
  });

  describe('retry', () => {
    it('started forgets the old run, runs the draft again and touches the thread', async () => {
      h.retryClarify.mockResolvedValue({ status: 'started' });
      const { result } = await ready();
      await act(async () => { result.current.retry('d3'); });
      expect(h.retryClarify).toHaveBeenCalledWith('d3');
      await waitFor(() => expect(h.runClarifyDraft).toHaveBeenCalledWith('d3'));
      expect(h.forgetClarifyRun).toHaveBeenCalledWith('d3');
      expect(h.touchClarifyThread).toHaveBeenCalledWith('root-1');
      expect(h.toastError).not.toHaveBeenCalled();
    });

    it('refused shows the failed toast and runs nothing', async () => {
      h.retryClarify.mockResolvedValue({ status: 'refused', code: 'x' });
      const { result } = await ready();
      await act(async () => { result.current.retry('d3'); });
      expect(h.toastError).toHaveBeenCalledWith(FAILED_TOAST);
      expect(h.runClarifyDraft).not.toHaveBeenCalled();
    });

    it('busy does nothing visible', async () => {
      h.retryClarify.mockResolvedValue({ status: 'busy' });
      const { result } = await ready();
      await act(async () => { result.current.retry('d3'); });
      expect(h.runClarifyDraft).not.toHaveBeenCalled();
      expect(h.toastError).not.toHaveBeenCalled();
    });

    it('a call that throws shows the failed toast', async () => {
      h.retryClarify.mockRejectedValue(new Error('x'));
      const { result } = await ready();
      await act(async () => { result.current.retry('d3'); });
      expect(h.toastError).toHaveBeenCalledWith(FAILED_TOAST);
    });
  });

  it('a "Show 5 more" answer of failed toasts and keeps moreResult failed for that set', async () => {
    svc.invokeClarifyTopicsMore.mockResolvedValue('failed');
    const { result } = await ready();
    await act(async () => { result.current.showMore(); });
    await waitFor(() => expect(result.current.moreResult).toBe('failed'));
    expect(h.toastError).toHaveBeenCalledWith(FAILED_TOAST);
    expect(result.current.more).toBe('idle');
  });
});

describe('useClarifyTopics: bounded follow-up reads (fake timers)', () => {
  const running = (): ClarifyTopicSet => ({ ...mkSet('A', '2026-11-10T10:00:00Z'), moreState: 'running' });
  const idle = (): ClarifyTopicSet => mkSet('A', '2026-11-10T10:00:00Z');
  const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const TEN_MIN = 10 * 60_000;

  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  /** Renders, lets the first read settle, presses "Show 5 more" and lets that call and the read after it settle; then clears the read count. */
  async function pressMore(answer: 'failed' | 'capped' | 'ok') {
    svc.invokeClarifyTopicsMore.mockResolvedValue(answer);
    const hook = renderHook(() => useClarifyTopics('root-1', drafts));
    await advance(0);
    expect(hook.result.current.set?.id).toBe('A');
    await act(async () => { hook.result.current.showMore(); });
    await advance(0);
    expect(svc.invokeClarifyTopicsMore).toHaveBeenCalledTimes(1);
    svc.getClarifyTopics.mockClear();
    return hook;
  }

  describe('failed read', () => {
    it('is asked exactly once more after READ_RETRY_MS', async () => {
      svc.getClarifyTopics.mockRejectedValueOnce(new Error('network')).mockResolvedValue([idle()]);
      const { result } = renderHook(() => useClarifyTopics('root-1', drafts));
      await advance(0);
      expect(svc.getClarifyTopics).toHaveBeenCalledTimes(1);
      await advance(READ_RETRY_MS - 1);
      expect(svc.getClarifyTopics).toHaveBeenCalledTimes(1);
      await advance(READ_RETRY_MAX_MS - READ_RETRY_MS + 1);
      expect(svc.getClarifyTopics).toHaveBeenCalledTimes(2);
      expect(result.current.set?.id).toBe('A');
      await advance(TEN_MIN);
      expect(svc.getClarifyTopics).toHaveBeenCalledTimes(2);
    });

    it('jitter: with Math.random at 0.99 no retry at READ_RETRY_MS, exactly one by READ_RETRY_MAX_MS', async () => {
      const rnd = vi.spyOn(Math, 'random').mockReturnValue(0.99);
      try {
        svc.getClarifyTopics.mockRejectedValueOnce(new Error('network')).mockResolvedValue([idle()]);
        renderHook(() => useClarifyTopics('root-1', drafts));
        await advance(0);
        await advance(READ_RETRY_MS);
        expect(svc.getClarifyTopics).toHaveBeenCalledTimes(1);
        await advance(READ_RETRY_MAX_MS - READ_RETRY_MS);
        expect(svc.getClarifyTopics).toHaveBeenCalledTimes(2);
        await advance(TEN_MIN);
        expect(svc.getClarifyTopics).toHaveBeenCalledTimes(2);
      } finally {
        rnd.mockRestore();
      }
    });

    it('jitter control: with Math.random at 0 the retry comes at READ_RETRY_MS', async () => {
      const rnd = vi.spyOn(Math, 'random').mockReturnValue(0);
      try {
        svc.getClarifyTopics.mockRejectedValueOnce(new Error('network')).mockResolvedValue([idle()]);
        renderHook(() => useClarifyTopics('root-1', drafts));
        await advance(0);
        await advance(READ_RETRY_MS - 1);
        expect(svc.getClarifyTopics).toHaveBeenCalledTimes(1);
        await advance(1);
        expect(svc.getClarifyTopics).toHaveBeenCalledTimes(2);
      } finally {
        rnd.mockRestore();
      }
    });

    it('a retry timer of root A reads nothing after the hook moved to root B', async () => {
      svc.getClarifyTopics.mockImplementation((root: string) => (root === 'root-A' && svc.getClarifyTopics.mock.calls.length === 1
        ? Promise.reject(new Error('network')) : Promise.resolve([idle()])));
      const { rerender } = renderHook(({ r }) => useClarifyTopics(r, drafts), { initialProps: { r: 'root-A' } });
      await advance(0);
      rerender({ r: 'root-B' });
      await advance(READ_RETRY_MAX_MS);
      await advance(TEN_MIN);
      const roots = svc.getClarifyTopics.mock.calls.map((c) => c[0]);
      expect(roots.filter((r) => r === 'root-A')).toHaveLength(1);
      expect(roots).toContain('root-B');
    });

    it('control: the same failed read with no change of root is retried for root A', async () => {
      svc.getClarifyTopics.mockImplementation((root: string) => (svc.getClarifyTopics.mock.calls.length === 1
        ? Promise.reject(new Error('network')) : Promise.resolve([idle()]).then((s) => (root ? s : s))));
      renderHook(({ r }) => useClarifyTopics(r, drafts), { initialProps: { r: 'root-A' } });
      await advance(0);
      await advance(READ_RETRY_MAX_MS);
      expect(svc.getClarifyTopics.mock.calls.filter((c) => c[0] === 'root-A')).toHaveLength(2);
    });

    it('a failed retry waits for the tab to be shown again, then reads exactly once', async () => {
      svc.getClarifyTopics.mockRejectedValueOnce(new Error('n1')).mockRejectedValueOnce(new Error('n2')).mockResolvedValue([idle()]);
      renderHook(() => useClarifyTopics('root-1', drafts));
      await advance(0);
      await advance(READ_RETRY_MAX_MS);
      expect(svc.getClarifyTopics).toHaveBeenCalledTimes(2);
      await advance(TEN_MIN);
      expect(svc.getClarifyTopics).toHaveBeenCalledTimes(2);
      visibility = 'visible';
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
      await advance(0);
      expect(svc.getClarifyTopics).toHaveBeenCalledTimes(3);
    });

    it('CONTROL: a successful first read schedules nothing', async () => {
      svc.getClarifyTopics.mockResolvedValue([idle()]);
      renderHook(() => useClarifyTopics('root-1', drafts));
      await advance(0);
      await advance(TEN_MIN);
      expect(svc.getClarifyTopics).toHaveBeenCalledTimes(1);
    });
  });

  describe('"Show 5 more" settle reads', () => {
    // the follow-ups are jittered; pinning the draw at 0 keeps the exact times below, and the jitter test sets the largest draw
    let random: ReturnType<typeof vi.spyOn>;
    beforeEach(() => { random = vi.spyOn(Math, 'random').mockReturnValue(0); });
    afterEach(() => { random.mockRestore(); });

    it('a call that failed with the set still running reads at +30 s and +305 s, never more', async () => {
      svc.getClarifyTopics.mockResolvedValue([running()]);
      await pressMore('failed');
      await advance(MORE_SETTLE_READS_MS[0] - 1);
      expect(svc.getClarifyTopics).toHaveBeenCalledTimes(0);
      await advance(1);
      expect(svc.getClarifyTopics).toHaveBeenCalledTimes(1);
      await advance(MORE_SETTLE_READS_MS[1] - MORE_SETTLE_READS_MS[0] - 1);
      expect(svc.getClarifyTopics).toHaveBeenCalledTimes(1);
      await advance(1);
      expect(svc.getClarifyTopics).toHaveBeenCalledTimes(2);
      await advance(20 * 60_000);
      expect(svc.getClarifyTopics).toHaveBeenCalledTimes(2);
    });

    it('the +30 s read finding the set idle ends it: no read at +305 s', async () => {
      svc.getClarifyTopics.mockResolvedValueOnce([idle()]).mockResolvedValueOnce([running()]).mockResolvedValueOnce([idle()]).mockResolvedValue([idle()]);
      await pressMore('failed');
      await advance(MORE_SETTLE_READS_MS[0]);
      expect(svc.getClarifyTopics).toHaveBeenCalledTimes(1); // the +30 s read (the count was cleared after the call)
      await advance(20 * 60_000);
      expect(svc.getClarifyTopics).toHaveBeenCalledTimes(1);
    });

    it('CONTROL: the read right after the call showing idle schedules no follow-up', async () => {
      svc.getClarifyTopics.mockResolvedValue([idle()]);
      await pressMore('failed');
      await advance(20 * 60_000);
      expect(svc.getClarifyTopics).not.toHaveBeenCalled(); // the count was cleared after the call's own read
    });

    it('(a) the +30 s read skipped because the tab is hidden: +305 s still reads once shown, never more than bounded', async () => {
      svc.getClarifyTopics.mockResolvedValue([running()]);
      await pressMore('failed');
      visibility = 'hidden';
      await advance(MORE_SETTLE_READS_MS[0]);
      expect(svc.getClarifyTopics, 'hidden: no read at +30 s').toHaveBeenCalledTimes(0);
      visibility = 'visible'; // shown before +305 s: the one read made on show
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
      await advance(0);
      expect(svc.getClarifyTopics).toHaveBeenCalledTimes(1);
      await advance(MORE_SETTLE_READS_MS[1] - MORE_SETTLE_READS_MS[0]);
      expect(svc.getClarifyTopics, '+305 s read still comes').toHaveBeenCalledTimes(2);
      await advance(20 * 60_000);
      expect(svc.getClarifyTopics).toHaveBeenCalledTimes(2);
    });

    it('(a) the +30 s read rejecting: the +305 s read still comes, exactly one read at each time and none between or after', async () => {
      svc.getClarifyTopics.mockResolvedValue([running()]);
      await pressMore('failed');
      svc.getClarifyTopics.mockRejectedValue(new Error('network'));
      const reads = () => svc.getClarifyTopics.mock.calls.length;
      await advance(MORE_SETTLE_READS_MS[0] - 1);
      const n = reads();
      expect(n, 'nothing before +30 s').toBe(0);
      await advance(1);
      expect(reads(), 'the +30 s read').toBe(n + 1);
      svc.getClarifyTopics.mockResolvedValue([running()]);
      await advance(MORE_SETTLE_READS_MS[1] - MORE_SETTLE_READS_MS[0] - 1);
      expect(reads(), 'no retry read between +30 s and +305 s').toBe(n + 1);
      await advance(1);
      expect(reads(), 'the +305 s read').toBe(n + 2);
      await advance(20 * 60_000);
      expect(reads(), 'nothing beyond the bounded reads').toBe(n + 2);
    });

    it('(b) the read right after the edge call rejecting: a guessed read at exactly +30 s, which shows the run running and hands over to its own pair (+30 s, +305 s from there); that read schedules no retry of its own', async () => {
      svc.getClarifyTopics.mockResolvedValue([idle()]);
      svc.invokeClarifyTopicsMore.mockResolvedValue('ok');
      const hook = renderHook(() => useClarifyTopics('root-1', drafts));
      await advance(0);
      svc.getClarifyTopics.mockReset();
      svc.getClarifyTopics.mockRejectedValueOnce(new Error('network')).mockResolvedValue([running()]);
      await act(async () => { hook.result.current.showMore(); });
      await advance(0);
      expect(svc.getClarifyTopics).toHaveBeenCalledTimes(1); // the rejected read
      svc.getClarifyTopics.mockClear();
      const reads = () => svc.getClarifyTopics.mock.calls.length;
      await advance(READ_RETRY_MAX_MS + 1_000); // past any 3-6 s retry: there is none
      expect(reads(), 'no retry of the read after the call').toBe(0);
      await advance(MORE_SETTLE_READS_MS[0] - READ_RETRY_MAX_MS - 1_000 - 1);
      const n = reads();
      expect(n).toBe(0);
      await advance(1);
      expect(reads(), '+30 s read').toBe(n + 1);
      await advance(MORE_SETTLE_READS_MS[0] - 1);
      expect(reads(), 'nothing between').toBe(n + 1);
      await advance(1);
      expect(reads(), 'the run\'s own +30 s read').toBe(n + 2);
      await advance(MORE_SETTLE_READS_MS[1] - MORE_SETTLE_READS_MS[0] - 1);
      expect(reads(), 'nothing between').toBe(n + 2);
      await advance(1);
      expect(reads(), 'the run\'s own +305 s read').toBe(n + 3);
      await advance(20 * 60_000);
      expect(reads(), 'nothing after').toBe(n + 3);
    });

    describe('a change of root', () => {
      const rootsRead = () => svc.getClarifyTopics.mock.calls.map((c) => c[0]);
      /** Presses "Show 5 more" on root A with the edge call as given and the read showing the set running, then clears the read count. */
      async function pressOnA(invoke: Promise<'failed'> | 'failed') {
        svc.getClarifyTopics.mockResolvedValue([running()]);
        svc.invokeClarifyTopicsMore.mockReturnValue(invoke instanceof Promise ? invoke : Promise.resolve(invoke));
        const hook = renderHook(({ r }) => useClarifyTopics(r, drafts), { initialProps: { r: 'root-A' } });
        await advance(0);
        await act(async () => { hook.result.current.showMore(); });
        await advance(0);
        return hook;
      }

      it('(a) clears every pending timer of the old thread: no read of root A afterwards', async () => {
        const { rerender } = await pressOnA('failed');
        svc.getClarifyTopics.mockClear();
        rerender({ r: 'root-B' });
        await advance(MORE_SETTLE_READS_MS[1] + READ_RETRY_MAX_MS);
        await advance(20 * 60_000);
        expect(rootsRead().filter((r) => r === 'root-A')).toEqual([]);
      });

      it('(a) control: without the change of root, root A is read at +30 s', async () => {
        await pressOnA('failed');
        svc.getClarifyTopics.mockClear();
        await advance(MORE_SETTLE_READS_MS[0]);
        expect(rootsRead().filter((r) => r === 'root-A')).toEqual(['root-A']);
      });

      it('(b) showMore returning after the root changed: no toast, no moreResult, no follow-up read of root A', async () => {
        let release: (v: 'failed') => void = () => undefined;
        const { result, rerender } = await pressOnA(testPromise<'failed'>((r) => { release = r; }));
        rerender({ r: 'root-B' });
        await advance(0);
        svc.getClarifyTopics.mockClear();
        await act(async () => { release('failed'); });
        await advance(MORE_SETTLE_READS_MS[1] + READ_RETRY_MAX_MS);
        expect(h.toastError).not.toHaveBeenCalled();
        expect(result.current.moreResult).toBeNull(); // root B reads the same set id, so a stale answer would show here
        expect(rootsRead().filter((r) => r === 'root-A')).toEqual([]);
      });

      it('(b) control: the same call returning with the root unchanged toasts, answers failed and follows up on root A', async () => {
        let release: (v: 'failed') => void = () => undefined;
        const { result } = await pressOnA(testPromise<'failed'>((r) => { release = r; }));
        svc.getClarifyTopics.mockClear();
        await act(async () => { release('failed'); });
        await advance(MORE_SETTLE_READS_MS[0]);
        expect(h.toastError).toHaveBeenCalledWith('Could not start Clarify. Try again.');
        expect(result.current.moreResult).toBe('failed');
        expect(rootsRead().filter((r) => r === 'root-A').length).toBeGreaterThanOrEqual(1);
      });

      it('(c) the +30 s read of A answering while B is shown: going back to A reads A once (its mount read), no late +305 s read (Codex r16 #4)', async () => {
        const { rerender } = await pressOnA('failed');
        let releaseA: (v: ClarifyTopicSet[]) => void = () => undefined;
        svc.getClarifyTopics.mockReset();
        svc.getClarifyTopics.mockImplementation((r: string) => (r === 'root-A' ? testPromise<ClarifyTopicSet[]>((ok) => { releaseA = ok; }) : Promise.resolve([idle()])));
        await advance(MORE_SETTLE_READS_MS[0] + MORE_SETTLE_JITTER_MS); // the +30 s read of A is out and held
        expect(rootsRead()).toEqual(['root-A']);
        rerender({ r: 'root-B' });
        await advance(0);
        await act(async () => { releaseA([running()]); }); // answers while B is shown: the set still reads as running
        await advance(0);
        svc.getClarifyTopics.mockReset();
        svc.getClarifyTopics.mockResolvedValue([running()]);
        rerender({ r: 'root-A' }); // back to A before +305 s, at t0 = 35 s after the press
        await advance(0);
        expect(rootsRead(), 'the mount read of A').toEqual(['root-A']);
        // the mount read shows the set running, so this visit has its own pair, timed from that read (Codex r18 #1): t0 + 30 s and t0 + 305 s
        await advance(MORE_SETTLE_READS_MS[0]);
        expect(rootsRead(), 'this visit\'s own +30 s read').toEqual(['root-A', 'root-A']);
        // the earlier visit's +305 s read was due at press + 305 s = t0 + 270 s: it never comes
        await advance(MORE_SETTLE_READS_MS[1] - MORE_SETTLE_READS_MS[0] - 1);
        expect(rootsRead(), 'no late follow-up of the earlier visit').toEqual(['root-A', 'root-A']);
        await advance(1);
        expect(rootsRead(), 'this visit\'s own +305 s read').toEqual(['root-A', 'root-A', 'root-A']);
        await advance(20 * 60_000);
        expect(rootsRead(), 'and nothing after it').toEqual(['root-A', 'root-A', 'root-A']);
      });

      it('(e) a set already running when the thread opens (another tab\'s or an earlier visit\'s run) is followed up: +30 s, +305 s, then nothing (Codex r18 #1)', async () => {
        svc.getClarifyTopics.mockResolvedValue([running()]);
        const { result } = renderHook(() => useClarifyTopics('root-A', drafts));
        await advance(0);
        expect(result.current.set?.moreState).toBe('running');
        svc.getClarifyTopics.mockClear();
        svc.getClarifyTopics.mockResolvedValue([running()]);
        await advance(MORE_SETTLE_READS_MS[0] - 1);
        expect(rootsRead()).toEqual([]);
        await advance(1);
        expect(rootsRead(), 'the +30 s read').toEqual(['root-A']);
        svc.getClarifyTopics.mockResolvedValue([idle()]); // the run ends: the +305 s read shows it
        await advance(MORE_SETTLE_READS_MS[1] - MORE_SETTLE_READS_MS[0]);
        expect(rootsRead(), 'the +305 s read').toEqual(['root-A', 'root-A']);
        expect(result.current.set?.moreState, 'the footer leaves "working"').toBe('idle');
        await advance(20 * 60_000);
        expect(rootsRead(), 'bounded').toEqual(['root-A', 'root-A']);
      });

      it('(e) control: a set idle when the thread opens has no follow-up read', async () => {
        svc.getClarifyTopics.mockResolvedValue([idle()]);
        renderHook(() => useClarifyTopics('root-A', drafts));
        await advance(0);
        svc.getClarifyTopics.mockClear();
        await advance(20 * 60_000);
        expect(rootsRead()).toEqual([]);
      });

      it('(f) many reads showing the same run running start one pair only: at most 2 follow-up reads per run per visit', async () => {
        svc.getClarifyTopics.mockResolvedValue([running()]);
        const mk = (id: string, state: ClarifyDraft['state']) => ({ id, state }) as ClarifyDraft;
        const { rerender } = renderHook(({ d }) => useClarifyTopics('root-A', d), { initialProps: { d: [mk('d1', 'queued')] } });
        await advance(0);
        rerender({ d: [mk('d1', 'running')] });
        await advance(0);
        rerender({ d: [mk('d1', 'done')] });
        await advance(0);
        expect(rootsRead(), 'three reads on draft changes, each showing the run').toEqual(['root-A', 'root-A', 'root-A']);
        svc.getClarifyTopics.mockClear();
        await advance(MORE_SETTLE_READS_MS[1] + MORE_SETTLE_JITTER_MS);
        await advance(20 * 60_000);
        expect(rootsRead(), 'one pair, not three').toEqual(['root-A', 'root-A']);
      });

      it('(h) a later run of the same set, after the first ended, gets its own pair', async () => {
        svc.getClarifyTopics.mockResolvedValue([running()]);
        const mk = (id: string, state: ClarifyDraft['state']) => ({ id, state }) as ClarifyDraft;
        const { rerender } = renderHook(({ d }) => useClarifyTopics('root-A', d), { initialProps: { d: [mk('d1', 'done')] } });
        await advance(0);
        svc.getClarifyTopics.mockResolvedValue([idle()]);
        await advance(MORE_SETTLE_READS_MS[0]); // the first run's +30 s read shows it ended
        svc.getClarifyTopics.mockResolvedValue([running()]);
        rerender({ d: [mk('d1', 'done'), mk('d2', 'queued')] }); // a draft change: the read shows a second run
        await advance(0);
        svc.getClarifyTopics.mockClear();
        await advance(MORE_SETTLE_READS_MS[0]);
        expect(rootsRead(), 'the second run\'s +30 s read').toEqual(['root-A']);
      });

      /** A read of A's first visit is out (a draft change), then A -> B -> A with B's read and the new mount read of A both held: only the visit check can drop the old answer. */
      async function oldReadAcrossVisits() {
        const held = () => testPromise<ClarifyTopicSet[]>(() => undefined);
        let settleOld: { ok: (v: ClarifyTopicSet[]) => void; fail: (e: Error) => void } = { ok: () => undefined, fail: () => undefined };
        let releaseNew: (v: ClarifyTopicSet[]) => void = () => undefined;
        svc.getClarifyTopics.mockResolvedValue([idle()]);
        const mk = (id: string, state: ClarifyDraft['state']) => ({ id, state }) as ClarifyDraft;
        const hook = renderHook(({ r, d }) => useClarifyTopics(r, d), { initialProps: { r: 'root-A', d: [] as ClarifyDraft[] } });
        await advance(0);
        svc.getClarifyTopics.mockReset();
        svc.getClarifyTopics
          .mockImplementationOnce(() => testPromise<ClarifyTopicSet[]>((ok, fail) => { settleOld = { ok, fail }; }))
          .mockImplementationOnce(held) // root B
          .mockImplementationOnce(() => testPromise<ClarifyTopicSet[]>((ok) => { releaseNew = ok; }))
          .mockResolvedValue([idle()]);
        hook.rerender({ r: 'root-A', d: [mk('d1', 'queued')] });
        await advance(0);
        hook.rerender({ r: 'root-B', d: [mk('d1', 'queued')] });
        await advance(0);
        hook.rerender({ r: 'root-A', d: [mk('d1', 'queued')] });
        await advance(0);
        expect(rootsRead(), 'the old read, B, the new mount read of A').toEqual(['root-A', 'root-B', 'root-A']);
        svc.getClarifyTopics.mockClear();
        return { hook, settleOld: () => settleOld, releaseNew: () => releaseNew };
      }

      it('(i) a read of the first visit answering after A -> B -> A applies nothing and starts nothing (Opus r18 F3)', async () => {
        const { hook, settleOld, releaseNew } = await oldReadAcrossVisits();
        await act(async () => { settleOld().ok([running()]); });
        await advance(0);
        expect(hook.result.current.set, 'the old answer is not shown').toBeNull();
        // the new visit's read answers before its deadline, with another set: it cannot release a pair the old answer might have started for A
        await act(async () => { releaseNew()([{ ...idle(), id: 'B' }]); });
        await advance(0);
        expect(hook.result.current.set?.id, 'the new visit\'s own read applies').toBe('B');
        await advance(MORE_SETTLE_READS_MS[1] + MORE_SETTLE_JITTER_MS);
        expect(rootsRead(), 'and the old answer starts no follow-up').toEqual([]);
      });

      it('(i) a read of the first visit failing after A -> B -> A arms no retry (Opus r18 F3)', async () => {
        const { settleOld } = await oldReadAcrossVisits();
        await act(async () => { settleOld().fail(new Error('network')); });
        await advance(READ_RETRY_MAX_MS + 1);
        expect(rootsRead(), 'no retry of the old visit\'s read').toEqual([]);
      });

      it('(l) a read outside the pair that shows the run ended releases it: its pending +30 s read is not made (Opus r19 F2)', async () => {
        const mk = (id: string, state: ClarifyDraft['state']) => ({ id, state }) as ClarifyDraft;
        svc.getClarifyTopics.mockResolvedValue([running()]);
        const { rerender } = renderHook(({ d }) => useClarifyTopics('root-A', d), { initialProps: { d: [] as ClarifyDraft[] } });
        await advance(0); // a pair starts
        svc.getClarifyTopics.mockResolvedValue([idle()]);
        rerender({ d: [mk('d1', 'done')] }); // a draft change: its read shows the run ended
        await advance(0);
        svc.getClarifyTopics.mockClear();
        await advance(20 * 60_000);
        expect(rootsRead(), 'no follow-up read after the run was seen ended').toEqual([]);
      });

      it('(l) a run seen ended by an outside read, then a newer run with the same count seen running, gets its own pair (Codex r20 #1)', async () => {
        const rnd = vi.spyOn(Math, 'random').mockReturnValue(0); // no jitter: the two pairs' reads fall at known times
        try {
          const mk = (id: string, state: ClarifyDraft['state']) => ({ id, state }) as ClarifyDraft;
          svc.getClarifyTopics.mockResolvedValue([running()]);
          const { result, rerender } = renderHook(({ d }) => useClarifyTopics('root-A', d), { initialProps: { d: [] as ClarifyDraft[] } });
          await advance(0); // run A: a pair from t0 (reads at +30 s and +305 s)
          const t0 = Date.now();
          svc.getClarifyTopics.mockResolvedValue([idle()]);
          rerender({ d: [mk('d1', 'queued')] }); // run A ended uncharged (more_runs unchanged)
          await advance(10_000);
          // run B, same more_runs, runs until t0 + 310 s: after A's pair would have ended, before B's own last read at t0 + 315 s
          svc.getClarifyTopics.mockImplementation(async () => [Date.now() - t0 < 310_000 ? running() : idle()]);
          rerender({ d: [mk('d1', 'done')] });
          await advance(0);
          svc.getClarifyTopics.mockClear();
          await advance(20 * 60_000);
          expect(rootsRead(), 'B\'s own pair: +30 s and +305 s from the read that showed it').toEqual(['root-A', 'root-A']);
          expect(result.current.set?.moreState, 'the list leaves "working"').toBe('idle');
        } finally { rnd.mockRestore(); }
      });

      it('(n) a set hidden for a while by a newer press and shown again keeps its one pair: no second pair for the same run (Codex r21 #1)', async () => {
        const rnd = vi.spyOn(Math, 'random').mockReturnValue(0);
        try {
          const mk = (id: string, state: ClarifyDraft['state']) => ({ id, state }) as ClarifyDraft;
          svc.getClarifyTopics.mockResolvedValue([running()]);
          const { rerender } = renderHook(({ d }) => useClarifyTopics('root-A', d), { initialProps: { d: [] as ClarifyDraft[] } });
          await advance(0); // a pair from t0
          await advance(MORE_SETTLE_READS_MS[0]); // its +30 s read: still running
          svc.getClarifyTopics.mockClear();
          svc.getClarifyTopics.mockResolvedValue([]);
          rerender({ d: [mk('p2', 'queued')] }); // a newer press with no set yet: the list is hidden
          await advance(0);
          svc.getClarifyTopics.mockResolvedValue([running()]);
          rerender({ d: [] }); // that press card is deleted: the same run shows again
          await advance(0);
          await advance(60 * 60_000);
          expect(rootsRead(), 'the two draft-change reads and the pair\'s +305 s read, nothing more').toHaveLength(3);
        } finally { rnd.mockRestore(); }
      });

      it('(n) the pair\'s own read finding the set hidden keeps the pair: the set shown again gets no second pair (Codex r21 #1)', async () => {
        const rnd = vi.spyOn(Math, 'random').mockReturnValue(0);
        try {
          const mk = (id: string, state: ClarifyDraft['state']) => ({ id, state }) as ClarifyDraft;
          svc.getClarifyTopics.mockResolvedValue([running()]);
          const { rerender } = renderHook(({ d }) => useClarifyTopics('root-A', d), { initialProps: { d: [] as ClarifyDraft[] } });
          await advance(0); // a pair from t0
          svc.getClarifyTopics.mockClear();
          svc.getClarifyTopics.mockResolvedValue([]); // a newer press hides the set
          await advance(MORE_SETTLE_READS_MS[0]); // the pair's +30 s read lists no set
          svc.getClarifyTopics.mockResolvedValue([running()]);
          rerender({ d: [mk('p2', 'done')] }); // the set shows again, same run
          await advance(0);
          await advance(60 * 60_000);
          expect(rootsRead(), '+30 s, the draft-change read and +305 s, nothing more').toHaveLength(3);
        } finally { rnd.mockRestore(); }
      });

      it.each(['capped', 'cap_reached', 'exhausted'] as const)('(o) a tap answered %s, whose read fails: that read is retried once, no follow-up pair (Codex r21 #2, r22 #4, r23 #3)', async (answer) => {
        svc.getClarifyTopics.mockResolvedValue([idle()]);
        svc.invokeClarifyTopicsMore.mockResolvedValue(answer);
        const { result } = renderHook(() => useClarifyTopics('root-A', drafts));
        await advance(0);
        svc.getClarifyTopics.mockReset();
        svc.getClarifyTopics.mockRejectedValue(new Error('network'));
        await act(async () => { result.current.showMore(); });
        await advance(READ_RETRY_MAX_MS);
        expect(rootsRead(), 'the tap\'s read and its one retry').toEqual(['root-A', 'root-A']);
        await advance(60 * 60_000);
        expect(svc.invokeClarifyTopicsMore).toHaveBeenCalledTimes(1);
        expect(rootsRead(), 'nothing more').toEqual(['root-A', 'root-A']);
      });

      it('(o) an exhausted answer whose read fails shows the set\'s end state once the retry answers (Codex r23 #3)', async () => {
        svc.getClarifyTopics.mockResolvedValue([idle()]);
        svc.invokeClarifyTopicsMore.mockResolvedValue('exhausted');
        const { result } = renderHook(() => useClarifyTopics('root-A', drafts));
        await advance(0);
        svc.getClarifyTopics.mockReset();
        svc.getClarifyTopics.mockRejectedValueOnce(new Error('network')).mockResolvedValue([{ ...idle(), moreState: 'exhausted' }]);
        await act(async () => { result.current.showMore(); });
        await advance(READ_RETRY_MAX_MS);
        expect(result.current.set?.moreState, 'the list shows the end state').toBe('exhausted');
      });

      it('(r) a read still out when a pair ended, answering late with a NEWER run running (a higher count), gives that run its pair (Codex r23 #1)', async () => {
        const rnd = vi.spyOn(Math, 'random').mockReturnValue(0);
        try {
          const mk = (id: string, state: ClarifyDraft['state']) => ({ id, state }) as ClarifyDraft;
          svc.getClarifyTopics.mockResolvedValue([running()]);
          const { rerender } = renderHook(({ d }) => useClarifyTopics('root-A', d), { initialProps: { d: [] as ClarifyDraft[] } });
          await advance(0);
          let releaseHeld: (v: ClarifyTopicSet[]) => void = () => undefined;
          svc.getClarifyTopics.mockReset();
          svc.getClarifyTopics.mockResolvedValueOnce([running()])
            .mockImplementationOnce(() => testPromise<ClarifyTopicSet[]>((ok) => { releaseHeld = ok; }))
            .mockRejectedValueOnce(new Error('network'))
            .mockResolvedValue([{ ...running(), moreRuns: 1 }]);
          await advance(MORE_SETTLE_READS_MS[0]);
          await advance(MORE_SETTLE_READS_MS[1] - MORE_SETTLE_READS_MS[0] - 5_000);
          rerender({ d: [mk('d1', 'done')] });
          await advance(5_000); // the pair's last read fails: it ends
          svc.getClarifyTopics.mockClear();
          await act(async () => { releaseHeld([{ ...running(), moreRuns: 1 }]); }); // run A ended charged, run B runs
          await advance(60 * 60_000);
          expect(rootsRead(), 'B\'s own pair').toEqual(['root-A', 'root-A']);
        } finally { rnd.mockRestore(); }
      });

      it('(s) a tap whose read shows a run this visit already followed starts no second pair for it (Codex r23 #2)', async () => {
        svc.getClarifyTopics.mockResolvedValue([running()]);
        svc.invokeClarifyTopicsMore.mockResolvedValue('running');
        const { result } = renderHook(() => useClarifyTopics('root-A', drafts));
        await advance(0); // a pair for run 0
        svc.getClarifyTopics.mockReset();
        svc.getClarifyTopics.mockResolvedValueOnce([running()]).mockRejectedValueOnce(new Error('network')).mockResolvedValue([running()]);
        await advance(MORE_SETTLE_READS_MS[1] + MORE_SETTLE_JITTER_MS * 2); // +30 s, then +305 s fails: the pair ends
        svc.getClarifyTopics.mockClear();
        await act(async () => { result.current.showMore(); });
        await advance(60 * 60_000);
        expect(rootsRead(), 'the tap\'s read only').toEqual(['root-A']);
      });

      it('(t) a second tap whose read fails, while a pair already follows the set, starts no guessed pair of its own', async () => {
        const rnd = vi.spyOn(Math, 'random').mockReturnValue(0);
        try {
          svc.getClarifyTopics.mockResolvedValue([idle()]);
          svc.invokeClarifyTopicsMore.mockResolvedValue('failed');
          const { result } = renderHook(() => useClarifyTopics('root-A', drafts));
          await advance(0);
          svc.getClarifyTopics.mockReset();
          svc.getClarifyTopics.mockRejectedValue(new Error('network'));
          await act(async () => { result.current.showMore(); });
          await advance(10_000);
          await act(async () => { result.current.showMore(); });
          svc.getClarifyTopics.mockClear();
          await advance(MORE_SETTLE_READS_MS[0] - 10_000);
          expect(rootsRead(), 'the first tap\'s pair reads at its +30 s').toEqual(['root-A']);
          await advance(60 * 60_000);
          expect(rootsRead(), 'and its +305 s, nothing more').toEqual(['root-A', 'root-A']);
        } finally { rnd.mockRestore(); }
      });

      /** a read that answers only when the test says so; every test settles it before it ends (decisions.md 2026-11-24, P1718) */
      const held = <T = ClarifyTopicSet[]>() => {
        let ok: (v: T) => void = () => undefined;
        let fail: (e: Error) => void = () => undefined;
        const promise = testPromise<T>((res, rej) => { ok = res; fail = rej; });
        return { promise, ok: (v: T) => ok(v), fail: (e: Error) => fail(e) };
      };
      const B = (): ClarifyTopicSet => mkSet('B', '2026-11-10T11:00:00Z');

      it('(u) a +30 s read slower than the deadline does not hold back the +305 s read, which ends the pair; its late answer then changes nothing (Codex r24 #2, r25 #3)', async () => {
        const rnd = vi.spyOn(Math, 'random').mockReturnValue(0);
        try {
          svc.getClarifyTopics.mockResolvedValue([running()]);
          const { result } = renderHook(() => useClarifyTopics('root-A', drafts));
          await advance(0); // a pair from t0
          const slow = held();
          svc.getClarifyTopics.mockReset();
          svc.getClarifyTopics.mockImplementationOnce(() => slow.promise).mockResolvedValue([idle()]);
          await advance(MORE_SETTLE_READS_MS[1]);
          expect(rootsRead(), '+30 s (slow) and +305 s').toEqual(['root-A', 'root-A']);
          expect(result.current.set?.moreState, 'the last read shows the run ended').toBe('idle');
          await act(async () => { slow.ok([running()]); });
          await advance(0);
          expect(result.current.set?.moreState, 'the +30 s answer is older than the applied +305 s one').toBe('idle');
          await advance(60 * 60_000);
          expect(rootsRead(), 'nothing more').toHaveLength(2);
        } finally { rnd.mockRestore(); }
      });

      it('(v) a tap whose read is slower than the deadline frees the action guard at it; the late answer is applied and ends the guessed pair (Codex r24 #2, r25 #1 #3)', async () => {
        svc.getClarifyTopics.mockResolvedValue([idle()]);
        svc.invokeClarifyTopicsMore.mockResolvedValue('done');
        const { result } = renderHook(() => useClarifyTopics('root-A', drafts));
        await advance(0);
        const slow = held();
        svc.getClarifyTopics.mockReset();
        svc.getClarifyTopics.mockImplementationOnce(() => slow.promise).mockResolvedValue([idle()]);
        await act(async () => { result.current.showMore(); });
        await advance(TOPICS_READ_DEADLINE_MS - 1);
        expect(result.current.more, 'still waiting just before the deadline').toBe('loading');
        await advance(1);
        expect(result.current.more, 'the read counts as failed at the deadline').toBe('idle');
        await act(async () => { slow.ok([{ ...idle(), moreRuns: 1 }]); });
        await advance(0);
        expect(result.current.set?.moreRuns, 'slow is not offline: the late answer is applied').toBe(1);
        await advance(MORE_SETTLE_READS_MS[1] + MORE_SETTLE_JITTER_MS);
        expect(rootsRead(), 'it lists the set not running, which ends the guessed pair: no follow-up read').toHaveLength(1);
        await act(async () => { result.current.showMore(); });
        expect(svc.invokeClarifyTopicsMore, 'the next tap is made').toHaveBeenCalledTimes(2);
      });

      it('(w) the pair\'s last read slower than the deadline: its late answer is applied, so the list leaves "working" (Codex r25 #1)', async () => {
        const rnd = vi.spyOn(Math, 'random').mockReturnValue(0);
        try {
          svc.getClarifyTopics.mockResolvedValue([running()]);
          const { result } = renderHook(() => useClarifyTopics('root-A', drafts));
          await advance(0);
          const slow = held();
          svc.getClarifyTopics.mockReset();
          svc.getClarifyTopics.mockResolvedValueOnce([running()]).mockImplementationOnce(() => slow.promise).mockResolvedValue([idle()]);
          await advance(MORE_SETTLE_READS_MS[1] + TOPICS_READ_DEADLINE_MS + 1);
          expect(rootsRead(), '+30 s and the slow +305 s').toHaveLength(2);
          expect(result.current.set?.moreState, 'past the deadline nothing has answered yet').toBe('running');
          await act(async () => { slow.ok([idle()]); });
          await advance(0);
          expect(result.current.set?.moreState, 'the late answer shows the run ended').toBe('idle');
          await advance(60 * 60_000);
          expect(rootsRead(), 'nothing more').toHaveLength(2);
        } finally { rnd.mockRestore(); }
      });

      it.each([['answers', 0], ['fails', 1]] as const)('(w2) the pair\'s last read past the deadline whose late read %s: the tab shown again reads %i more (Gemini r26 #1, GLM r26 #4)', async (outcome, more) => {
        const rnd = vi.spyOn(Math, 'random').mockReturnValue(0);
        try {
          svc.getClarifyTopics.mockResolvedValue([running()]);
          renderHook(() => useClarifyTopics('root-A', drafts));
          await advance(0);
          const slow = held();
          svc.getClarifyTopics.mockReset();
          svc.getClarifyTopics.mockResolvedValueOnce([running()]).mockImplementationOnce(() => slow.promise).mockResolvedValue([idle()]);
          await advance(MORE_SETTLE_READS_MS[1] + TOPICS_READ_DEADLINE_MS + 1);
          await act(async () => { if (outcome === 'answers') slow.ok([idle()]); else slow.fail(new Error('network')); });
          await advance(0);
          expect(rootsRead()).toHaveLength(2);
          visibility = 'hidden';
          await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
          visibility = 'visible';
          await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
          await advance(0);
          expect(rootsRead(), 'reads when shown again').toHaveLength(2 + more);
        } finally { rnd.mockRestore(); visibility = 'visible'; }
      });

      it('(ac) a thread-open read past its deadline whose late answer comes after a change of thread shows nothing and starts nothing (Gemini r26 #3)', async () => {
        const slow = held();
        svc.getClarifyTopics.mockImplementation((r: string) => (r === 'root-A' ? slow.promise : Promise.resolve([B()])));
        const { result, rerender } = renderHook(({ r }) => useClarifyTopics(r, drafts), { initialProps: { r: 'root-A' } });
        await advance(TOPICS_READ_DEADLINE_MS);
        rerender({ r: 'root-B' });
        await advance(0);
        expect(result.current.set?.id).toBe('B');
        svc.getClarifyTopics.mockClear();
        await act(async () => { slow.ok([running()]); });
        await advance(TEN_MIN);
        expect(result.current.set?.id, 'A\'s late answer is not shown on B').toBe('B');
        expect(rootsRead(), 'and starts no read, retry or follow-up').toEqual([]);
      });

      it('(x) a thread-open read past its deadline whose late answer comes before the retry makes the retry moot (Codex r25 #1 #3)', async () => {
        const slow = held();
        svc.getClarifyTopics.mockImplementationOnce(() => slow.promise).mockResolvedValue([idle()]);
        const { result } = renderHook(() => useClarifyTopics('root-A', drafts));
        await advance(TOPICS_READ_DEADLINE_MS);
        await act(async () => { slow.ok([B()]); });
        await advance(READ_RETRY_MAX_MS + 1);
        expect(result.current.set?.id, 'the late answer is shown').toBe('B');
        expect(rootsRead(), 'no retry').toHaveLength(1);
      });

      it('(x2) a thread-open read past its deadline is retried once, and its later answer does not replace the retry\'s (Codex r25 #3)', async () => {
        const slow = held();
        svc.getClarifyTopics.mockImplementationOnce(() => slow.promise).mockResolvedValue([B()]);
        const { result } = renderHook(() => useClarifyTopics('root-A', drafts));
        await advance(TOPICS_READ_DEADLINE_MS + READ_RETRY_MAX_MS + 1);
        expect(rootsRead(), 'the read and one retry').toHaveLength(2);
        expect(result.current.set?.id).toBe('B');
        await act(async () => { slow.ok([idle()]); });
        await advance(TEN_MIN);
        expect(result.current.set?.id, 'the older answer is dropped').toBe('B');
        expect(rootsRead(), 'and nothing more').toHaveLength(2);
      });

      it('(y) a "capped" tap whose read is slower than the deadline gets its one retry and no follow-up (GLM r25 #3)', async () => {
        svc.getClarifyTopics.mockResolvedValue([idle()]);
        svc.invokeClarifyTopicsMore.mockResolvedValue('capped');
        const { result } = renderHook(() => useClarifyTopics('root-A', drafts));
        await advance(0);
        const slow = held();
        svc.getClarifyTopics.mockReset();
        svc.getClarifyTopics.mockImplementationOnce(() => slow.promise).mockResolvedValue([idle()]);
        await act(async () => { result.current.showMore(); });
        await advance(TOPICS_READ_DEADLINE_MS + READ_RETRY_MAX_MS + 1);
        expect(rootsRead(), 'the tap\'s read and one retry').toHaveLength(2);
        await advance(TEN_MIN);
        expect(rootsRead(), 'no follow-up').toHaveLength(2);
        await act(async () => { slow.fail(new Error('network')); });
        await advance(TEN_MIN);
        expect(rootsRead(), 'its late failure arms nothing').toHaveLength(2);
      });

      /** a thread with one draft-change read issued before the tap and held; the tap is answered "done" */
      const olderReadThenTap = async () => {
        const mk = (id: string, state: ClarifyDraft['state']) => ({ id, state }) as ClarifyDraft;
        svc.getClarifyTopics.mockResolvedValue([idle()]);
        svc.invokeClarifyTopicsMore.mockResolvedValue('done');
        const hook = renderHook(({ d }) => useClarifyTopics('root-A', d), { initialProps: { d: [] as ClarifyDraft[] } });
        await advance(0);
        const older = held();
        svc.getClarifyTopics.mockImplementationOnce(() => older.promise);
        hook.rerender({ d: [mk('d1', 'done')] }); // a draft change: its read is issued before the tap
        await advance(0);
        return { hook, older, readsSoFar: svc.getClarifyTopics.mock.calls.length };
      };

      it('(aa) a read issued before the tap that answers after the guessed pair started does not end it (Codex r26 #1)', async () => {
        const rnd = vi.spyOn(Math, 'random').mockReturnValue(0);
        try {
          const { hook, older, readsSoFar } = await olderReadThenTap();
          svc.getClarifyTopics.mockRejectedValueOnce(new Error('network')); // the tap's own read fails: a guessed pair
          await act(async () => { hook.result.current.showMore(); });
          await advance(0);
          await act(async () => { older.ok([idle()]); }); // the pre-tap snapshot: the set idle
          await advance(0);
          expect(svc.getClarifyTopics.mock.calls.length - readsSoFar, 'the tap\'s read').toBe(1);
          await advance(MORE_SETTLE_READS_MS[0]);
          expect(svc.getClarifyTopics.mock.calls.length - readsSoFar, 'the guessed pair still reads at +30 s').toBe(2);
        } finally { rnd.mockRestore(); }
      });

      it('(ab) a read issued before the tap that answers while the tap\'s read is in flight is no answer to the tap: a failed tap read still gets its guessed pair (Codex r26 #1, Opus r24 F3)', async () => {
        const rnd = vi.spyOn(Math, 'random').mockReturnValue(0);
        try {
          const { hook, older, readsSoFar } = await olderReadThenTap();
          const tapRead = held();
          svc.getClarifyTopics.mockImplementationOnce(() => tapRead.promise);
          await act(async () => { hook.result.current.showMore(); });
          await advance(0);
          await act(async () => { older.ok([idle()]); }); // applies first: it is the newest read answered so far
          await advance(0);
          await act(async () => { tapRead.fail(new Error('network')); });
          await advance(MORE_SETTLE_READS_MS[0]);
          expect(svc.getClarifyTopics.mock.calls.length - readsSoFar, 'the tap\'s read, then the guessed pair\'s +30 s read').toBe(2);
        } finally { rnd.mockRestore(); }
      });

      it('(ad) two reads issued before the call returned, "running" then idle, answering after the guessed pair started neither replace nor end it (Codex r27 #1)', async () => {
        const rnd = vi.spyOn(Math, 'random').mockReturnValue(0);
        try {
          const mk = (id: string, state: ClarifyDraft['state']) => ({ id, state }) as ClarifyDraft;
          svc.getClarifyTopics.mockResolvedValue([idle()]);
          const call = held<'done'>();
          svc.invokeClarifyTopicsMore.mockImplementationOnce(() => call.promise);
          const hook = renderHook(({ d }) => useClarifyTopics('root-A', d), { initialProps: { d: [] as ClarifyDraft[] } });
          await advance(0);
          await act(async () => { hook.result.current.showMore(); });
          await advance(0);
          const r1 = held(); const r2 = held();
          svc.getClarifyTopics.mockImplementationOnce(() => r1.promise).mockImplementationOnce(() => r2.promise)
            .mockRejectedValueOnce(new Error('network')); // the tap's own read fails: a guessed pair
          hook.rerender({ d: [mk('d1', 'queued')] });
          await advance(0);
          hook.rerender({ d: [mk('d1', 'done')] });
          await advance(0);
          const before = svc.getClarifyTopics.mock.calls.length;
          await act(async () => { call.ok('done'); });
          await advance(0);
          expect(svc.getClarifyTopics.mock.calls.length - before, 'the tap\'s read').toBe(1);
          await act(async () => { r1.ok([running()]); }); // a snapshot of the tap's run going
          await advance(0);
          await act(async () => { r2.ok([idle()]); }); // a snapshot from before the call returned
          await advance(0);
          expect(svc.getClarifyTopics.mock.calls.length - before, 'nothing more yet').toBe(1);
          await advance(MORE_SETTLE_READS_MS[0]);
          expect(svc.getClarifyTopics.mock.calls.length - before, 'the guessed pair still reads at +30 s').toBe(2);
        } finally { rnd.mockRestore(); }
      });

      it('(ae) a tap read past its deadline while a hidden-tab miss is marked at its number: its late answer does not clear that miss (Codex r27 #2)', async () => {
        const rnd = vi.spyOn(Math, 'random').mockReturnValue(0);
        try {
          const mk = (id: string, state: ClarifyDraft['state']) => ({ id, state }) as ClarifyDraft;
          svc.getClarifyTopics.mockResolvedValue([idle()]);
          svc.invokeClarifyTopicsMore.mockResolvedValue('done');
          const hook = renderHook(({ d }) => useClarifyTopics('root-A', d), { initialProps: { d: [] as ClarifyDraft[] } });
          await advance(0);
          const tapRead = held();
          svc.getClarifyTopics.mockImplementationOnce(() => tapRead.promise);
          await act(async () => { hook.result.current.showMore(); });
          await advance(0);
          visibility = 'hidden';
          await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
          hook.rerender({ d: [mk('d1', 'done')] }); // a draft change while hidden: a miss marked while the tap's read is out
          await advance(TOPICS_READ_DEADLINE_MS + 1);
          await act(async () => { tapRead.ok([idle()]); }); // the tap's read, late: issued before the draft change
          await advance(0);
          const before = svc.getClarifyTopics.mock.calls.length;
          visibility = 'visible';
          await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
          await advance(0);
          expect(svc.getClarifyTopics.mock.calls.length - before, 'the draft change is read when the tab is shown').toBe(1);
        } finally { rnd.mockRestore(); visibility = 'visible'; }
      });

      it('(z) a tap whose read times out after the hook unmounted arms no timer (Codex r25 #2)', async () => {
        svc.getClarifyTopics.mockResolvedValue([idle()]);
        svc.invokeClarifyTopicsMore.mockResolvedValue('done');
        const { result, unmount } = renderHook(() => useClarifyTopics('root-A', drafts));
        await advance(0);
        const slow = held();
        svc.getClarifyTopics.mockReset();
        svc.getClarifyTopics.mockImplementationOnce(() => slow.promise);
        await act(async () => { result.current.showMore(); });
        unmount();
        await advance(TOPICS_READ_DEADLINE_MS);
        expect(vi.getTimerCount(), 'no pair timer outlives the hook').toBe(0);
        await act(async () => { slow.fail(new Error('network')); });
      });

      it('(o) control: a tap answered "failed" whose read fails is followed up at +30 s and +305 s', async () => {
        svc.getClarifyTopics.mockResolvedValue([idle()]);
        svc.invokeClarifyTopicsMore.mockResolvedValue('failed');
        const { result } = renderHook(() => useClarifyTopics('root-A', drafts));
        await advance(0);
        svc.getClarifyTopics.mockReset();
        svc.getClarifyTopics.mockRejectedValue(new Error('network'));
        await act(async () => { result.current.showMore(); });
        await advance(60 * 60_000);
        expect(rootsRead(), 'the tap\'s read and two follow-ups').toEqual(['root-A', 'root-A', 'root-A']);
      });

      it('(m) "Show 5 more" whose reads fail until the last one, which shows a newer charged run, follows that run (Codex r20 #2)', async () => {
        svc.getClarifyTopics.mockResolvedValue([idle()]);
        svc.invokeClarifyTopicsMore.mockResolvedValue('failed');
        const { result } = renderHook(() => useClarifyTopics('root-A', drafts));
        await advance(0); // the set is known at more_runs 0
        svc.getClarifyTopics.mockReset();
        svc.getClarifyTopics.mockRejectedValueOnce(new Error('network')).mockRejectedValueOnce(new Error('network'))
          .mockResolvedValueOnce([{ ...running(), moreRuns: 1 }]).mockResolvedValue([{ ...running(), moreRuns: 1 }]);
        await act(async () => { result.current.showMore(); });
        await advance(0); // the tap's read fails
        await advance(MORE_SETTLE_READS_MS[0] + MORE_SETTLE_JITTER_MS); // +30 s fails
        await advance(MORE_SETTLE_READS_MS[1] - MORE_SETTLE_READS_MS[0] + MORE_SETTLE_JITTER_MS); // +305 s shows run 1 running: a newer run than the tap's
        expect(svc.getClarifyTopics, 'tap read, +30 s, +305 s').toHaveBeenCalledTimes(3);
        await advance(MORE_SETTLE_READS_MS[0] + MORE_SETTLE_JITTER_MS);
        expect(svc.getClarifyTopics, 'the newer run gets its own +30 s read').toHaveBeenCalledTimes(4);
        await advance(60 * 60_000);
        expect(svc.getClarifyTopics, 'and its +305 s read, then nothing').toHaveBeenCalledTimes(5);
      });

      it('(j) the followed run ends and a newer one starts before the last read: the newer run gets its own pair, then the reads end (Codex r19 #1)', async () => {
        const at = (runs: number): ClarifyTopicSet => ({ ...running(), moreRuns: runs });
        svc.getClarifyTopics.mockResolvedValue([at(0)]);
        renderHook(() => useClarifyTopics('root-A', drafts));
        await advance(0);
        svc.getClarifyTopics.mockClear();
        svc.getClarifyTopics.mockResolvedValue([at(1)]); // run A ended (charged, more_runs 1) and run B is running
        await advance(MORE_SETTLE_READS_MS[0] + MORE_SETTLE_JITTER_MS);
        expect(rootsRead(), 'A\'s +30 s read, which shows B running: B\'s pair replaces A\'s').toEqual(['root-A']);
        await advance(MORE_SETTLE_READS_MS[0] + MORE_SETTLE_JITTER_MS);
        expect(rootsRead(), 'B\'s own +30 s read').toEqual(['root-A', 'root-A']);
        await advance(MORE_SETTLE_READS_MS[1] - MORE_SETTLE_READS_MS[0] + MORE_SETTLE_JITTER_MS);
        expect(rootsRead(), 'B\'s own +305 s read').toHaveLength(3);
        await advance(20 * 60_000);
        expect(rootsRead(), 'the same count at B\'s last read: no third pair').toHaveLength(3);
      });

      it('(j) control: one run reported running at every read gets two reads only, never a read every 5 minutes', async () => {
        svc.getClarifyTopics.mockResolvedValue([running()]);
        renderHook(() => useClarifyTopics('root-A', drafts));
        await advance(0);
        svc.getClarifyTopics.mockClear();
        await advance(60 * 60_000);
        expect(rootsRead()).toEqual(['root-A', 'root-A']);
      });

      it('(k) the read after "Show 5 more" dropped because a newer read already showed the set idle starts no follow-up (Codex r19 #2)', async () => {
        svc.getClarifyTopics.mockResolvedValue([idle()]);
        svc.invokeClarifyTopicsMore.mockResolvedValue('ok');
        const mk = (id: string, state: ClarifyDraft['state']) => ({ id, state }) as ClarifyDraft;
        const { result, rerender } = renderHook(({ d }) => useClarifyTopics('root-A', d), { initialProps: { d: [] as ClarifyDraft[] } });
        await advance(0);
        let releaseTap: (v: ClarifyTopicSet[]) => void = () => undefined;
        svc.getClarifyTopics.mockReset();
        svc.getClarifyTopics.mockImplementationOnce(() => testPromise<ClarifyTopicSet[]>((ok) => { releaseTap = ok; })).mockResolvedValue([idle()]);
        await act(async () => { result.current.showMore(); });
        await advance(0); // the edge call answered; its read is out and held
        rerender({ d: [mk('d1', 'done')] }); // a draft change: a newer read answers idle first
        await advance(0);
        await act(async () => { releaseTap([running()]); }); // the older read answers late and is dropped
        await advance(0);
        svc.getClarifyTopics.mockClear();
        await advance(20 * 60_000);
        expect(rootsRead(), 'no follow-up: the newer read already answered').toEqual([]);
      });

      it('(k) a failed read whose retry a newer good read made moot sends no retry (Codex r19 #2)', async () => {
        const mk = (id: string, state: ClarifyDraft['state']) => ({ id, state }) as ClarifyDraft;
        svc.getClarifyTopics.mockRejectedValueOnce(new Error('network')).mockResolvedValue([idle()]);
        const { rerender } = renderHook(({ d }) => useClarifyTopics('root-A', d), { initialProps: { d: [] as ClarifyDraft[] } });
        await advance(0); // the mount read failed: a retry is armed for 3 to 6 s
        rerender({ d: [mk('d1', 'done')] }); // a newer read answers first
        await advance(0);
        svc.getClarifyTopics.mockClear();
        await advance(READ_RETRY_MAX_MS + 1);
        expect(rootsRead(), 'no retry').toEqual([]);
      });

      it('(k) a follow-up read dropped because a newer read already showed the run ended makes no further follow-up (Codex r19 #2)', async () => {
        const mk = (id: string, state: ClarifyDraft['state']) => ({ id, state }) as ClarifyDraft;
        svc.getClarifyTopics.mockResolvedValue([running()]);
        const { rerender } = renderHook(({ d }) => useClarifyTopics('root-A', d), { initialProps: { d: [] as ClarifyDraft[] } });
        await advance(0); // the mount read shows the run: a pair starts
        let releaseFollow: (v: ClarifyTopicSet[]) => void = () => undefined;
        svc.getClarifyTopics.mockReset();
        svc.getClarifyTopics.mockImplementationOnce(() => testPromise<ClarifyTopicSet[]>((ok) => { releaseFollow = ok; })).mockResolvedValue([idle()]);
        await advance(MORE_SETTLE_READS_MS[0]); // the +30 s read is out and held
        rerender({ d: [mk('d1', 'done')] }); // a newer read answers: the run ended
        await advance(0);
        await act(async () => { releaseFollow([running()]); }); // the +30 s read answers late and is dropped
        await advance(0);
        svc.getClarifyTopics.mockClear();
        await advance(20 * 60_000);
        expect(rootsRead(), 'no +305 s read').toEqual([]);
      });

      it('(g) A -> B -> A while the "Show 5 more" call of the first visit is out: its late answer reads nothing and starts nothing (Codex r18 #3)', async () => {
        let releaseMore: (v: 'failed') => void = () => undefined;
        const { rerender, result } = await pressOnA(testPromise<'failed'>((ok) => { releaseMore = ok; }));
        svc.getClarifyTopics.mockReset();
        svc.getClarifyTopics.mockResolvedValue([idle()]);
        rerender({ r: 'root-B' });
        await advance(0);
        rerender({ r: 'root-A' }); // the second visit: its mount read shows the set idle
        await advance(0);
        svc.getClarifyTopics.mockClear();
        h.toastError.mockClear();
        await act(async () => { releaseMore('failed'); });
        await advance(0);
        expect(rootsRead(), 'no read for the old call').toEqual([]);
        expect(h.toastError, 'no toast for the old call').not.toHaveBeenCalled();
        expect(result.current.moreResult, 'no answer for the old call').toBeNull();
        await advance(20 * 60_000);
        expect(rootsRead(), 'and no follow-up').toEqual([]);
      });

      it('(d) A -> B -> A before the +30 s read of the first visit answers: its late answer schedules nothing in the new visit (Codex r17 #5)', async () => {
        const { rerender } = await pressOnA('failed');
        let releaseOld: (v: ClarifyTopicSet[]) => void = () => undefined;
        svc.getClarifyTopics.mockReset();
        svc.getClarifyTopics.mockImplementationOnce(() => testPromise<ClarifyTopicSet[]>((ok) => { releaseOld = ok; }));
        svc.getClarifyTopics.mockResolvedValue([idle()]);
        await advance(MORE_SETTLE_READS_MS[0] + MORE_SETTLE_JITTER_MS); // the +30 s read of the first visit is out and held
        expect(rootsRead()).toEqual(['root-A']);
        rerender({ r: 'root-B' });
        await advance(0);
        rerender({ r: 'root-A' }); // back to A: its mount read answers idle first
        await advance(0);
        svc.getClarifyTopics.mockClear();
        svc.getClarifyTopics.mockResolvedValue([running()]);
        await act(async () => { releaseOld([running()]); }); // the old visit's read answers late: stale, so reload gives null
        await advance(0);
        await advance(MORE_SETTLE_READS_MS[1] + 2 * MORE_SETTLE_JITTER_MS + READ_RETRY_MAX_MS);
        await advance(20 * 60_000);
        expect(rootsRead(), 'no follow-up of the first visit in the second').toEqual([]);
      });
    });

    it('jitter: at the largest draw each follow-up comes up to MORE_SETTLE_JITTER_MS later, never earlier, and still only two (metered-services rule 4)', async () => {
      random.mockReturnValue(0.999999);
      svc.getClarifyTopics.mockResolvedValue([running()]);
      await pressMore('failed');
      const J = Math.ceil(0.999999 * MORE_SETTLE_JITTER_MS);
      await advance(MORE_SETTLE_READS_MS[0]);
      expect(svc.getClarifyTopics, 'not at +30 s exactly').toHaveBeenCalledTimes(0);
      await advance(J);
      expect(svc.getClarifyTopics).toHaveBeenCalledTimes(1);
      await advance(MORE_SETTLE_READS_MS[1] - MORE_SETTLE_READS_MS[0] - 10);
      expect(svc.getClarifyTopics, 'not before +305 s plus its own draw (both reads are timed from the pair\'s start)').toHaveBeenCalledTimes(1);
      await advance(10);
      expect(svc.getClarifyTopics).toHaveBeenCalledTimes(2);
      await advance(20 * 60_000);
      expect(svc.getClarifyTopics).toHaveBeenCalledTimes(2);
    });

    describe('a read missed while hidden', () => {
      it('(d) is answered by a later successful read: being shown afterwards reads nothing more', async () => {
        svc.getClarifyTopics.mockResolvedValue([idle()]);
        visibility = 'hidden';
        const { rerender } = renderHook(({ d }) => useClarifyTopics('root-1', d), { initialProps: { d: drafts as ClarifyDraft[] } });
        await advance(0);
        expect(svc.getClarifyTopics, 'hidden: the read was skipped').toHaveBeenCalledTimes(0);
        visibility = 'visible'; // shown, with no event seen yet
        rerender({ d: [{ id: 'd2', state: 'done' } as ClarifyDraft] }); // a change of drafts: a successful read
        await advance(0);
        expect(svc.getClarifyTopics).toHaveBeenCalledTimes(1);
        await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
        await advance(0);
        expect(svc.getClarifyTopics, 'the show adds no read').toHaveBeenCalledTimes(1);
      });

      it('(d) control: with no read in between, being shown makes exactly one', async () => {
        svc.getClarifyTopics.mockResolvedValue([idle()]);
        visibility = 'hidden';
        renderHook(() => useClarifyTopics('root-1', drafts));
        await advance(0);
        expect(svc.getClarifyTopics).toHaveBeenCalledTimes(0);
        visibility = 'visible';
        await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
        await advance(0);
        expect(svc.getClarifyTopics).toHaveBeenCalledTimes(1);
      });
    });

    it('control (b): the call ok and the read showing idle makes no follow-up', async () => {
      svc.getClarifyTopics.mockResolvedValue([idle()]);
      await pressMore('ok');
      await advance(20 * 60_000);
      expect(svc.getClarifyTopics).not.toHaveBeenCalled();
    });

    it('unmounting before +30 s cancels the follow-ups', async () => {
      svc.getClarifyTopics.mockResolvedValue([running()]);
      const { unmount } = await pressMore('failed');
      svc.getClarifyTopics.mockClear();
      await advance(29_000);
      unmount();
      await advance(20 * 60_000);
      expect(svc.getClarifyTopics).not.toHaveBeenCalled();
    });
  });
});

describe('useClarifyTopics: round 14 races', () => {
  const idle = (): ClarifyTopicSet => mkSet('A', '2026-11-10T10:00:00Z');
  const flush = () => act(async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); });
  const showTab = () => { visibility = 'visible'; return act(async () => { document.dispatchEvent(new Event('visibilitychange')); }); };
  const hideTab = () => { visibility = 'hidden'; return act(async () => { document.dispatchEvent(new Event('visibilitychange')); }); };
  const d2 = [{ id: 'd2', state: 'done' } as ClarifyDraft];

  /** Read 1 is issued visible and left pending; the tab is hidden and the drafts change (a read is asked and missed); then read 1 answers. */
  async function olderAnswersAfterMiss() {
    let resolveRead1: (v: ClarifyTopicSet[]) => void = () => undefined;
    svc.getClarifyTopics.mockImplementationOnce(() => testPromise<ClarifyTopicSet[]>((r) => { resolveRead1 = r; })).mockResolvedValue([idle()]);
    const hook = renderHook(({ d }) => useClarifyTopics('root-1', d), { initialProps: { d: drafts as ClarifyDraft[] } });
    await flush();
    expect(svc.getClarifyTopics, 'read 1 issued while visible').toHaveBeenCalledTimes(1);
    await hideTab();
    hook.rerender({ d: d2 });
    await flush();
    expect(svc.getClarifyTopics, 'hidden: the read for the changed drafts is not sent').toHaveBeenCalledTimes(1);
    await act(async () => { resolveRead1([idle()]); });
    await flush();
    return hook;
  }

  it('B1. an older read answering after a missed read does not clear the miss: showing the tab sends exactly one read', async () => {
    await olderAnswersAfterMiss();
    expect(svc.getClarifyTopics, 'the older answer sends nothing').toHaveBeenCalledTimes(1);
    await showTab();
    await flush();
    expect(svc.getClarifyTopics, 'the show makes the missed read').toHaveBeenCalledTimes(2);
  });

  it('B2. control: a read issued after the miss (the show-triggered one) clears it: a second show sends nothing more', async () => {
    await olderAnswersAfterMiss();
    await showTab();
    await flush();
    expect(svc.getClarifyTopics).toHaveBeenCalledTimes(2);
    await showTab();
    await flush();
    expect(svc.getClarifyTopics, 'the miss was answered').toHaveBeenCalledTimes(2);
  });

  describe('fake timers', () => {
    const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });
    const callsFor = (root: string) => svc.getClarifyTopics.mock.calls.filter((c) => c[0] === root).length;

    it('B3. A to B to A inside the retry window: the old thread\'s retry timer is cancelled', async () => {
      const rnd = vi.spyOn(Math, 'random').mockReturnValue(0); // the retry would fire at READ_RETRY_MS
      try {
        let aCalls = 0;
        svc.getClarifyTopics.mockImplementation((root: string) => {
          if (root === 'root-A') { aCalls += 1; if (aCalls === 1) return Promise.reject(new Error('network')); }
          return Promise.resolve([idle()]);
        });
        const { rerender } = renderHook(({ r }) => useClarifyTopics(r, drafts), { initialProps: { r: 'root-A' } });
        await advance(0);
        expect(callsFor('root-A'), 'the first read of A failed and scheduled a retry').toBe(1);
        rerender({ r: 'root-B' });
        await advance(500);
        rerender({ r: 'root-A' }); // back on A before the timer would fire
        await advance(0);
        expect(callsFor('root-A'), 'the read caused by coming back to A').toBe(2);
        await advance(READ_RETRY_MAX_MS * 2);
        expect(callsFor('root-A'), 'the old timer did not fire an extra retry').toBe(2);
      } finally {
        rnd.mockRestore();
      }
    });

    it('B3 control: with no change of root the same failed read is retried once', async () => {
      const rnd = vi.spyOn(Math, 'random').mockReturnValue(0);
      try {
        let aCalls = 0;
        svc.getClarifyTopics.mockImplementation(() => { aCalls += 1; return aCalls === 1 ? Promise.reject(new Error('network')) : Promise.resolve([idle()]); });
        renderHook(({ r }) => useClarifyTopics(r, drafts), { initialProps: { r: 'root-A' } });
        await advance(0);
        await advance(READ_RETRY_MAX_MS * 2);
        expect(aCalls).toBe(2);
      } finally {
        rnd.mockRestore();
      }
    });

    it('B5. a read of thread A that fails after the switch to B schedules no retry and leaves no miss', async () => {
      let failA: (e: Error) => void = () => undefined;
      svc.getClarifyTopics.mockImplementation((root: string) => (root === 'root-A'
        ? testPromise<ClarifyTopicSet[]>((_, rej) => { failA = rej; }) : Promise.resolve([idle()])));
      const { rerender } = renderHook(({ r }) => useClarifyTopics(r, drafts), { initialProps: { r: 'root-A' } });
      await advance(0);
      rerender({ r: 'root-B' });
      await advance(0);
      expect(callsFor('root-B'), 'B reads once on its own').toBe(1);
      await act(async () => { failA(new Error('network')); });
      await advance(READ_RETRY_MAX_MS * 3);
      expect(callsFor('root-A'), 'no retry of A').toBe(1);
      await hideTab();
      await showTab();
      await advance(0);
      expect(callsFor('root-A'), 'no read caused by A\'s failure on show').toBe(1);
      expect(callsFor('root-B'), 'no miss: the show adds nothing').toBe(1);
    });

    it('B5b. a settle follow-up read (retried=true) of thread A that fails after the switch to B leaves no miss: hide+show adds no read', async () => {
      const running = (): ClarifyTopicSet => ({ ...idle(), moreState: 'running' });
      let failFollowUp: (e: Error) => void = () => undefined;
      let aReads = 0;
      svc.getClarifyTopics.mockImplementation((root: string) => {
        if (root !== 'root-A') return Promise.resolve([idle()]);
        aReads += 1;
        // read 1 (mount) and read 2 (after the call) show the set running; read 3 is the +30 s follow-up, answered by hand
        return aReads <= 2 ? Promise.resolve([running()]) : testPromise<ClarifyTopicSet[]>((_, rej) => { failFollowUp = rej; });
      });
      svc.invokeClarifyTopicsMore.mockResolvedValue('ok');
      const { result, rerender } = renderHook(({ r }) => useClarifyTopics(r, drafts), { initialProps: { r: 'root-A' } });
      await advance(0);
      await act(async () => { result.current.showMore(); });
      await advance(0);
      expect(callsFor('root-A'), 'mount read and the read after the call').toBe(2);
      await advance(MORE_SETTLE_READS_MS[0] + MORE_SETTLE_JITTER_MS); // past the follow-up at any jitter draw;
      expect(callsFor('root-A'), 'the follow-up read of A is out').toBe(3);
      rerender({ r: 'root-B' });
      await advance(0);
      expect(callsFor('root-B'), 'B reads once on its own').toBe(1);
      await act(async () => { failFollowUp(new Error('network')); });
      await advance(0);
      await hideTab();
      await showTab();
      await advance(0);
      expect(callsFor('root-A'), 'no further read of A').toBe(3);
      expect(callsFor('root-B'), 'A\'s failure left no miss for B: the show adds nothing').toBe(1);
    });

    it('B6. same thread, out of order: an older read failing after a newer read succeeded schedules nothing', async () => {
      const held: Array<{ ok: (s: ClarifyTopicSet[]) => void; fail: (e: Error) => void }> = [];
      svc.getClarifyTopics.mockImplementation(() => testPromise<ClarifyTopicSet[]>((ok, fail) => { held.push({ ok, fail }); }));
      const { result, rerender } = renderHook(({ d }) => useClarifyTopics('root-1', d), { initialProps: { d: drafts as ClarifyDraft[] } });
      await advance(0);
      rerender({ d: d2 }); // a second read while the first is out
      await advance(0);
      expect(held).toHaveLength(2);
      await act(async () => { held[1]!.ok([idle()]); });
      await advance(0);
      expect(result.current.set?.id, 'read 2 was applied').toBe('A');
      await act(async () => { held[0]!.fail(new Error('network')); });
      await advance(READ_RETRY_MAX_MS * 2);
      expect(held, 'the older failure schedules no retry').toHaveLength(2);
      // control: a failure of the newest read, with no newer answer applied, is retried
      rerender({ d: [{ id: 'd3', state: 'done' } as ClarifyDraft] });
      await advance(0);
      expect(held).toHaveLength(3);
      await act(async () => { held[2]!.fail(new Error('network')); });
      await advance(READ_RETRY_MAX_MS);
      expect(held, 'control: the newest read\'s failure is retried once').toHaveLength(4);
    });

    it('B7. a retried read failing while a newer read is out: the newer read\'s answer clears the miss', async () => {
      const held: Array<{ ok: (s: ClarifyTopicSet[]) => void; fail: (e: Error) => void }> = [];
      let n = 0;
      svc.getClarifyTopics.mockImplementation(() => {
        n += 1;
        if (n === 1) return Promise.resolve([idle()]);
        return testPromise<ClarifyTopicSet[]>((ok, fail) => { held.push({ ok, fail }); });
      });
      svc.invokeClarifyTopicsMore.mockResolvedValue('ok');
      const { result, rerender } = renderHook(({ d }) => useClarifyTopics('root-1', d), { initialProps: { d: drafts as ClarifyDraft[] } });
      await advance(0);
      await act(async () => { result.current.showMore(); }); // after the call: reload(true), held
      await advance(0);
      expect(held, 'the read after the call is out').toHaveLength(1);
      rerender({ d: d2 }); // a newer read is out while the retried one is
      await advance(0);
      expect(held).toHaveLength(2);
      await act(async () => { held[0]!.fail(new Error('network')); }); // retried=true: marks a miss at its own number
      await advance(0);
      await act(async () => { held[1]!.ok([idle()]); }); // the newer read answers it
      await advance(0);
      const before = svc.getClarifyTopics.mock.calls.length;
      await hideTab();
      await showTab();
      await advance(0);
      expect(svc.getClarifyTopics.mock.calls.length, 'no extra read on show').toBe(before);
      // control: with no newer answer the miss stands and the show reads once
      rerender({ d: [{ id: 'd3', state: 'done' } as ClarifyDraft] });
      await advance(0);
      await act(async () => { held[2]!.fail(new Error('network')); });
      await advance(READ_RETRY_MAX_MS); // its one retry
      const afterRetry = svc.getClarifyTopics.mock.calls.length;
      await act(async () => { held[3]!.fail(new Error('network')); }); // the retry fails too: a miss
      await advance(0);
      await hideTab();
      await showTab();
      await advance(0);
      expect(svc.getClarifyTopics.mock.calls.length, 'control: the standing miss is read once on show').toBe(afterRetry + 1);
    });

    it('B8. an older retried read failing after a newer miss keeps the newer mark: a read issued before the miss does not clear it (Codex r15 #2)', async () => {
      const held: Array<{ ok: (s: ClarifyTopicSet[]) => void; fail: (e: Error) => void }> = [];
      let n = 0;
      svc.getClarifyTopics.mockImplementation(() => {
        n += 1;
        if (n === 1) return Promise.resolve([idle()]);
        return testPromise<ClarifyTopicSet[]>((ok, fail) => { held.push({ ok, fail }); });
      });
      svc.invokeClarifyTopicsMore.mockResolvedValue('ok');
      const { result, rerender } = renderHook(({ d }) => useClarifyTopics('root-1', d), { initialProps: { d: drafts as ClarifyDraft[] } });
      await advance(0);
      await act(async () => { result.current.showMore(); }); // read 2: retried=true, held
      await advance(0);
      rerender({ d: d2 }); // read 3: ordinary, held
      await advance(0);
      expect(held).toHaveLength(2);
      await hideTab();
      rerender({ d: [{ id: 'd3', state: 'done' } as ClarifyDraft] }); // hidden: a miss after read 3 was issued
      await advance(0);
      expect(held, 'no read from the hidden tab').toHaveLength(2);
      await act(async () => { held[0]!.fail(new Error('network')); }); // the older retried read fails
      await advance(0);
      await act(async () => { held[1]!.ok([idle()]); }); // read 3 answers, but it was issued before the miss
      await advance(0);
      const before = svc.getClarifyTopics.mock.calls.length;
      await showTab();
      await advance(0);
      expect(svc.getClarifyTopics.mock.calls.length, 'the miss stands: the show reads once').toBe(before + 1);
    });

    it('B4. "Show 5 more" pending on thread A does not block thread B, and its late answer does not clobber B\'s guard', async () => {
      let releaseMore: (v: 'failed') => void = () => undefined;
      svc.getClarifyTopics.mockResolvedValue([idle()]);
      svc.invokeClarifyTopicsMore.mockReturnValue(testPromise<'failed'>((r) => { releaseMore = r; }));
      let releasePick: (v: unknown) => void = () => undefined;
      svc.pickClarifyTopic.mockReturnValue(testPromise((r) => { releasePick = r; }));
      const { result, rerender } = renderHook(({ r }) => useClarifyTopics(r, drafts), { initialProps: { r: 'root-A' } });
      await advance(0);
      expect(result.current.set?.id).toBe('A');
      await act(async () => { result.current.showMore(); });
      expect(result.current.more).toBe('loading');
      rerender({ r: 'root-B' });
      await advance(0);
      expect(result.current.more, 'B is not loading').toBe('idle');
      await act(async () => { result.current.pick('t1'); });
      expect(svc.pickClarifyTopic, 'B\'s pick is not blocked by A\'s pending action').toHaveBeenCalledTimes(1);
      await act(async () => { releaseMore('failed'); });
      await advance(0);
      expect(h.toastError, 'A\'s late answer toasts nothing').not.toHaveBeenCalled();
      expect(result.current.more).toBe('idle');
      expect(result.current.moreResult).toBeNull();
      await act(async () => { result.current.pick('t2'); });
      expect(svc.pickClarifyTopic, 'A\'s finally did not free B\'s guard: a second pick while B\'s is pending is ignored').toHaveBeenCalledTimes(1);
      await act(async () => { releasePick({ status: 'busy' }); });
      svc.pickClarifyTopic.mockResolvedValue({ status: 'busy' });
      await act(async () => { result.current.pick('t3'); });
      expect(svc.pickClarifyTopic, 'control: free again once B\'s pick settled').toHaveBeenCalledTimes(2);
    });
  });
});

describe('useClarifyTopics: readState and pending (fake timers)', () => {
  const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const mount = async () => {
    const hook = renderHook(() => useClarifyTopics('root-1', drafts));
    await advance(0);
    return hook;
  };
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('readState goes loading to ready on a successful first read', async () => {
    const read = testPromise<ClarifyTopicSet[]>(() => undefined);
    svc.getClarifyTopics.mockReturnValueOnce(read);
    const { result } = renderHook(() => useClarifyTopics('root-1', drafts));
    expect(result.current.readState).toBe('loading');
    svc.getClarifyTopics.mockResolvedValue([mkSet('A', '2026-11-10T10:00:00Z')]);
    await advance(TOPICS_READ_DEADLINE_MS);
    // the unanswered read counts as failed at its deadline, but its automatic retry is due: not reported as failed while the app retries (r64 GLM #1)
    expect(svc.getClarifyTopics).toHaveBeenCalledTimes(1);
    expect(result.current.readState).toBe('loading');
    await advance(READ_RETRY_MAX_MS);
    expect(result.current.readState).toBe('ready');
  });

  it('readState is ready right after a first read that answers', async () => {
    svc.getClarifyTopics.mockResolvedValue([mkSet('A', '2026-11-10T10:00:00Z')]);
    const { result } = await mount();
    expect(result.current.readState).toBe('ready');
  });

  it('loading to failed when the read and its retry fail; failed to ready when readNow succeeds', async () => {
    svc.getClarifyTopics.mockRejectedValue(new Error('network'));
    const { result } = await mount();
    expect(result.current.readState, 'the first failure: its retry is due (r64 GLM #1)').toBe('loading');
    await advance(READ_RETRY_MAX_MS);
    expect(svc.getClarifyTopics).toHaveBeenCalledTimes(2);
    expect(result.current.readState).toBe('failed');
    // readNow whose read fails again: loading, then failed once more
    await act(async () => { result.current.readNow(); });
    expect(result.current.readState).toBe('failed');
    expect(svc.getClarifyTopics).toHaveBeenCalledTimes(3);
    svc.getClarifyTopics.mockResolvedValue([mkSet('A', '2026-11-10T10:00:00Z')]);
    await act(async () => { result.current.readNow(); });
    await advance(0);
    expect(result.current.readState).toBe('ready');
    expect(result.current.set?.id).toBe('A');
  });

  it('pending names the pick while its call runs, and clears on the answer', async () => {
    svc.getClarifyTopics.mockResolvedValue([mkSet('A', '2026-11-10T10:00:00Z')]);
    const call = testPromise<{ status: 'busy' }>(() => undefined);
    svc.pickClarifyTopic.mockReturnValue(call);
    const { result } = await mount();
    expect(result.current.pending).toBeNull();
    await act(async () => { result.current.pick('t1'); });
    expect(result.current.pending).toEqual({ topicId: 't1' });
    svc.pickClarifyTopic.mockResolvedValue({ status: 'busy' });
    await act(async () => { result.current.pick('t2'); }); // refused by the guard: pending still names t1
    expect(result.current.pending).toEqual({ topicId: 't1' });
  });

  it('pending clears when a pick answers', async () => {
    svc.getClarifyTopics.mockResolvedValue([mkSet('A', '2026-11-10T10:00:00Z')]);
    svc.pickClarifyTopic.mockResolvedValue({ status: 'busy' });
    const { result } = await mount();
    await act(async () => { result.current.pick('t1'); });
    await advance(0);
    expect(result.current.pending).toBeNull();
  });

  it('pending clears at the 15 s deadline of a pick that never answers', async () => {
    svc.getClarifyTopics.mockResolvedValue([mkSet('A', '2026-11-10T10:00:00Z')]);
    svc.pickClarifyTopic.mockReturnValue(testPromise(() => undefined));
    const { result } = await mount();
    await act(async () => { result.current.pick('t1'); });
    await advance(TOPIC_ACTION_DEADLINE_MS - 1);
    expect(result.current.pending).toEqual({ topicId: 't1' });
    await advance(1);
    expect(result.current.pending).toBeNull();
  });

  it('retry: pending names the draft, clears on the answer and on the deadline', async () => {
    svc.getClarifyTopics.mockResolvedValue([mkSet('A', '2026-11-10T10:00:00Z')]);
    let answer: (v: { status: 'busy' }) => void = () => undefined;
    h.retryClarify.mockReturnValueOnce(testPromise<{ status: 'busy' }>((ok) => { answer = ok; }));
    const { result } = await mount();
    await act(async () => { result.current.retry('d1'); });
    expect(result.current.pending, 'set while the call is open').toEqual({ draftId: 'd1' });
    await act(async () => { answer({ status: 'busy' }); });
    await advance(0);
    expect(result.current.pending).toBeNull();
    h.retryClarify.mockReturnValue(testPromise(() => undefined));
    await act(async () => { result.current.retry('d2'); });
    expect(result.current.pending).toEqual({ draftId: 'd2' });
    await advance(TOPIC_ACTION_DEADLINE_MS);
    expect(result.current.pending).toBeNull();
  });

  it('pending clears when a pick or a retry rejects (the third way the guard is released) (r62 GLM #6)', async () => {
    svc.getClarifyTopics.mockResolvedValue([mkSet('A', '2026-11-10T10:00:00Z')]);
    svc.pickClarifyTopic.mockRejectedValue(new Error('network'));
    h.retryClarify.mockRejectedValue(new Error('network'));
    const { result } = await mount();
    await act(async () => { result.current.pick('t1'); });
    await advance(0);
    expect(result.current.pending).toBeNull();
    await act(async () => { result.current.retry('d1'); });
    await advance(0);
    expect(result.current.pending).toBeNull();
    expect(h.toastError).toHaveBeenCalledTimes(2);
  });

  it('readNow shows loading while its read is out, and a failed readNow read schedules no retry of its own (r62: Codex #3, Gemini #3, GLM #5)', async () => {
    svc.getClarifyTopics.mockRejectedValue(new Error('network'));
    const { result } = await mount();
    await advance(READ_RETRY_MAX_MS); // the first failure's one retry
    expect(svc.getClarifyTopics).toHaveBeenCalledTimes(2);
    let fail: (e: Error) => void = () => undefined;
    svc.getClarifyTopics.mockReturnValueOnce(testPromise<ClarifyTopicSet[]>((_ok, no) => { fail = no; }));
    let made = false;
    await act(async () => { made = result.current.readNow(); });
    expect(made).toBe(true);
    expect(result.current.readState).toBe('loading');
    expect(svc.getClarifyTopics).toHaveBeenCalledTimes(3);
    await act(async () => { fail(new Error('network')); });
    expect(result.current.readState).toBe('failed');
    await advance(READ_RETRY_MAX_MS * 2);
    expect(svc.getClarifyTopics, 'one read per tap: no automatic retry after a failed readNow read').toHaveBeenCalledTimes(3);
  });

  it('an earlier automatic retry that fails while the tap\'s read is out does not report the tap failed (r62: Codex #2, Gemini #2, GLM #2)', async () => {
    svc.getClarifyTopics.mockRejectedValueOnce(new Error('network'));
    let failRetry: (e: Error) => void = () => undefined;
    svc.getClarifyTopics.mockReturnValueOnce(testPromise<ClarifyTopicSet[]>((_ok, no) => { failRetry = no; }));
    const { result } = await mount();
    expect(result.current.readState, 'its retry is due (r64 GLM #1)').toBe('loading');
    await advance(READ_RETRY_MAX_MS); // the automatic retry is now out, unanswered
    expect(svc.getClarifyTopics).toHaveBeenCalledTimes(2);
    let answer: (v: ClarifyTopicSet[]) => void = () => undefined;
    svc.getClarifyTopics.mockReturnValueOnce(testPromise<ClarifyTopicSet[]>((ok) => { answer = ok; }));
    await act(async () => { result.current.readNow(); });
    expect(result.current.readState).toBe('loading');
    await act(async () => { failRetry(new Error('network')); });
    expect(result.current.readState, 'the older read\'s failure is not the tap\'s').toBe('loading');
    await act(async () => { answer([mkSet('A', '2026-11-10T10:00:00Z')]); });
    expect(result.current.readState).toBe('ready');
  });

  it('control: without a tap, the automatic retry\'s failure is reported as failed', async () => {
    svc.getClarifyTopics.mockRejectedValueOnce(new Error('network'));
    let failRetry: (e: Error) => void = () => undefined;
    svc.getClarifyTopics.mockReturnValueOnce(testPromise<ClarifyTopicSet[]>((_ok, no) => { failRetry = no; }));
    const { result } = await mount();
    await advance(READ_RETRY_MAX_MS);
    await act(async () => { failRetry(new Error('network')); });
    expect(result.current.readState).toBe('failed');
  });

  it('a newer read failing while the tap\'s own read is out does not report the tap failed; the tap\'s answer does (r63 Gemini #4)', async () => {
    svc.getClarifyTopics.mockRejectedValue(new Error('network'));
    const changed = [{ id: 'x', state: 'done' }] as unknown as ClarifyDraft[];
    const { result, rerender } = renderHook(({ d }) => useClarifyTopics('root-1', d), { initialProps: { d: drafts as ClarifyDraft[] } });
    await advance(0);
    await advance(READ_RETRY_MAX_MS);
    expect(result.current.readState).toBe('failed');
    let answer: (v: ClarifyTopicSet[]) => void = () => undefined;
    svc.getClarifyTopics.mockReturnValueOnce(testPromise<ClarifyTopicSet[]>((ok) => { answer = ok; }));
    await act(async () => { result.current.readNow(); });
    const calls = svc.getClarifyTopics.mock.calls.length;
    rerender({ d: changed }); // the drafts change: a newer read, which fails at once
    await advance(0);
    expect(svc.getClarifyTopics.mock.calls.length, 'control: the newer read was made').toBe(calls + 1);
    expect(result.current.readState).toBe('loading');
    await act(async () => { answer([mkSet('A', '2026-11-10T10:00:00Z')]); });
    // rule since r68: the tap's read was issued before the drafts changed, so its answer is shown but is not current; the newer read's retry decides
    expect(result.current.set?.id).toBe('A');
    expect(result.current.readState).toBe('loading');
    svc.getClarifyTopics.mockResolvedValueOnce([mkSet('B', '2026-11-10T11:00:00Z')]);
    await advance(READ_RETRY_MAX_MS);
    expect(result.current.readState).toBe('ready');
  });

  it('during the first load, a newer read failing while the first read is out leaves readState loading; the first read\'s answer makes it ready (r64 Gemini #2)', async () => {
    let answer: (v: ClarifyTopicSet[]) => void = () => undefined;
    svc.getClarifyTopics.mockReturnValueOnce(testPromise<ClarifyTopicSet[]>((ok) => { answer = ok; }));
    svc.getClarifyTopics.mockRejectedValueOnce(new Error('network'));
    const changed = [{ id: 'x', state: 'done' }] as unknown as ClarifyDraft[];
    const { result, rerender } = renderHook(({ d }) => useClarifyTopics('root-1', d), { initialProps: { d: drafts as ClarifyDraft[] } });
    await advance(0);
    rerender({ d: changed });
    await advance(0);
    expect(svc.getClarifyTopics, 'control: the newer read was made and failed').toHaveBeenCalledTimes(2);
    expect(result.current.readState).toBe('loading');
    await act(async () => { answer([mkSet('A', '2026-11-10T10:00:00Z')]); });
    // rule since r68: the first read was issued before the drafts changed, so its answer is shown but is not current; the newer read's retry decides
    expect(result.current.set?.id).toBe('A');
    expect(result.current.readState).toBe('loading');
    svc.getClarifyTopics.mockResolvedValueOnce([mkSet('B', '2026-11-10T11:00:00Z')]);
    await advance(READ_RETRY_MAX_MS);
    expect(result.current.readState).toBe('ready');
  });

  it('control: once every read of the visit has failed, readState is failed', async () => {
    let fail: (e: Error) => void = () => undefined;
    svc.getClarifyTopics.mockReturnValueOnce(testPromise<ClarifyTopicSet[]>((_ok, no) => { fail = no; }));
    svc.getClarifyTopics.mockRejectedValueOnce(new Error('network'));
    const changed = [{ id: 'x', state: 'done' }] as unknown as ClarifyDraft[];
    const { result, rerender } = renderHook(({ d }) => useClarifyTopics('root-1', d), { initialProps: { d: drafts as ClarifyDraft[] } });
    await advance(0);
    rerender({ d: changed });
    await advance(0);
    expect(result.current.readState).toBe('loading');
    svc.getClarifyTopics.mockRejectedValue(new Error('network'));
    await act(async () => { fail(new Error('network')); });
    expect(result.current.readState, 'both reads failed, and each one\'s retry is due').toBe('loading');
    await advance(READ_RETRY_MAX_MS);
    expect(result.current.readState).toBe('failed');
  });

  it('a read for a change of the drafts made while failed shows loading, so a tap waits for it instead of asking for another (r65 Gemini #2)', async () => {
    svc.getClarifyTopics.mockRejectedValue(new Error('network'));
    const changed = [{ id: 'x', state: 'done' }] as unknown as ClarifyDraft[];
    const { result, rerender } = renderHook(({ d }) => useClarifyTopics('root-1', d), { initialProps: { d: drafts as ClarifyDraft[] } });
    await advance(0);
    await advance(READ_RETRY_MAX_MS);
    expect(result.current.readState).toBe('failed');
    let answer: (v: ClarifyTopicSet[]) => void = () => undefined;
    svc.getClarifyTopics.mockReturnValueOnce(testPromise<ClarifyTopicSet[]>((ok) => { answer = ok; }));
    rerender({ d: changed });
    expect(result.current.readState).toBe('loading');
    await act(async () => { answer([mkSet('A', '2026-11-10T10:00:00Z')]); });
    expect(result.current.readState).toBe('ready');
  });

  it('a retry due when the tab is hidden is made when the tab is shown, and settles the state (r65 Gemini #1)', async () => {
    svc.getClarifyTopics.mockRejectedValue(new Error('network'));
    const { result } = await mount();
    expect(result.current.readState).toBe('loading');
    visibility = 'hidden';
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await advance(READ_RETRY_MAX_MS); // the retry's timer fires while hidden: no read
    expect(svc.getClarifyTopics).toHaveBeenCalledTimes(1);
    expect(result.current.readState).toBe('loading');
    visibility = 'visible';
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await advance(0);
    expect(svc.getClarifyTopics, 'the read when shown').toHaveBeenCalledTimes(2);
    await advance(READ_RETRY_MAX_MS);
    expect(svc.getClarifyTopics, 'and its one retry').toHaveBeenCalledTimes(3);
    expect(result.current.readState).toBe('failed');
  });

  it('an empty answer is not the last word while a later read is out: the state is loading until that read answers (r66 Codex #1)', async () => {
    svc.getClarifyTopics.mockResolvedValueOnce([]); // read while the first draft is still running
    const changed = [{ id: 'x', state: 'done' }] as unknown as ClarifyDraft[];
    const { result, rerender } = renderHook(({ d }) => useClarifyTopics('root-1', d), { initialProps: { d: drafts as ClarifyDraft[] } });
    await advance(0);
    expect(result.current.readState).toBe('ready');
    expect(result.current.set).toBeNull();
    let answer: (v: ClarifyTopicSet[]) => void = () => undefined;
    svc.getClarifyTopics.mockReturnValueOnce(testPromise<ClarifyTopicSet[]>((ok) => { answer = ok; }));
    rerender({ d: changed }); // the draft finished: its refresh is out
    expect(result.current.readState, 'a tap now waits').toBe('loading');
    await act(async () => { answer([mkSet('A', '2026-11-10T10:00:00Z')]); });
    expect(result.current.readState).toBe('ready');
    expect(result.current.set?.id).toBe('A');
  });

  it('an older read answering while a newer one is out keeps the state loading; the newer answer then makes it ready (r67 Codex #1)', async () => {
    let first: (v: ClarifyTopicSet[]) => void = () => undefined;
    let second: (v: ClarifyTopicSet[]) => void = () => undefined;
    svc.getClarifyTopics.mockReturnValueOnce(testPromise<ClarifyTopicSet[]>((ok) => { first = ok; }));
    const changed = [{ id: 'x', state: 'done' }] as unknown as ClarifyDraft[];
    const { result, rerender } = renderHook(({ d }) => useClarifyTopics('root-1', d), { initialProps: { d: drafts as ClarifyDraft[] } });
    await advance(0);
    svc.getClarifyTopics.mockReturnValueOnce(testPromise<ClarifyTopicSet[]>((ok) => { second = ok; }));
    rerender({ d: changed });
    await act(async () => { first([]); }); // the older read: empty, from before the press finished
    expect(result.current.readState, 'a waiting tap is not released by the older answer').toBe('loading');
    await act(async () => { second([mkSet('A', '2026-11-10T10:00:00Z')]); });
    expect(result.current.readState).toBe('ready');
    expect(result.current.set?.id).toBe('A');
  });

  it('a newer read answering empty, then an older one settling after it, is ready, not failed (r67 Codex #1, control)', async () => {
    let first: (v: ClarifyTopicSet[]) => void = () => undefined;
    let second: (v: ClarifyTopicSet[]) => void = () => undefined;
    svc.getClarifyTopics.mockReturnValueOnce(testPromise<ClarifyTopicSet[]>((ok) => { first = ok; }));
    const changed = [{ id: 'x', state: 'done' }] as unknown as ClarifyDraft[];
    const { result, rerender } = renderHook(({ d }) => useClarifyTopics('root-1', d), { initialProps: { d: drafts as ClarifyDraft[] } });
    await advance(0);
    svc.getClarifyTopics.mockReturnValueOnce(testPromise<ClarifyTopicSet[]>((ok) => { second = ok; }));
    rerender({ d: changed });
    await act(async () => { second([]); });
    expect(result.current.readState, 'the newest read answered: current, whatever older read is still out (rule since r68)').toBe('ready');
    await act(async () => { first([mkSet('OLD', '2026-11-10T09:00:00Z')]); });
    expect(result.current.readState).toBe('ready');
    expect(result.current.set).toBeNull();
  });

  it('a retry dropped because a newer read answered leaves the state ready, never stuck loading (r68 Codex #1)', async () => {
    svc.getClarifyTopics.mockRejectedValueOnce(new Error('network')); // read A: fails, its retry is due
    let answerB: (v: ClarifyTopicSet[]) => void = () => undefined;
    const d1 = [{ id: 'x', state: 'running' }] as unknown as ClarifyDraft[];
    const d2 = [{ id: 'x', state: 'done' }] as unknown as ClarifyDraft[];
    const { result, rerender } = renderHook(({ d }) => useClarifyTopics('root-1', d), { initialProps: { d: drafts as ClarifyDraft[] } });
    await advance(0);
    svc.getClarifyTopics.mockReturnValueOnce(testPromise<ClarifyTopicSet[]>((ok) => { answerB = ok; }));
    rerender({ d: d1 }); // read B: out
    svc.getClarifyTopics.mockResolvedValueOnce([mkSet('C', '2026-11-10T11:00:00Z')]);
    rerender({ d: d2 }); // read C: answers
    await advance(0);
    expect(result.current.readState).toBe('ready');
    await act(async () => { answerB([]); }); // B settles after C: refused as older
    await advance(READ_RETRY_MAX_MS); // A's retry comes due and is dropped
    expect(svc.getClarifyTopics, 'control: A\'s retry was not made').toHaveBeenCalledTimes(3);
    expect(result.current.readState).toBe('ready');
    expect(result.current.set?.id).toBe('C');
  });

  it('a read issued before the latest change does not hold the state loading once every newer read has failed (r69 Codex #2)', async () => {
    svc.getClarifyTopics.mockReturnValueOnce(testPromise<ClarifyTopicSet[]>(() => undefined)); // read A: never answers
    const changed = [{ id: 'x', state: 'done' }] as unknown as ClarifyDraft[];
    const { result, rerender } = renderHook(({ d }) => useClarifyTopics('root-1', d), { initialProps: { d: drafts as ClarifyDraft[] } });
    await advance(0);
    svc.getClarifyTopics.mockRejectedValue(new Error('network'));
    rerender({ d: changed }); // read B: fails, and its retry fails
    await advance(0);
    await advance(READ_RETRY_MAX_MS);
    expect(svc.getClarifyTopics, 'control: B and its retry were made; A is still out').toHaveBeenCalledTimes(3);
    expect(result.current.readState).toBe('failed');
  });

  it('a failed read\'s retry, once the drafts changed, is not made and does not hold the state loading: one retry per change (r70 Gemini #1)', async () => {
    const rnd = vi.spyOn(Math, 'random').mockReturnValueOnce(0.99).mockReturnValueOnce(0); // read A's retry late, read B's early
    svc.getClarifyTopics.mockRejectedValue(new Error('network'));
    const changed = [{ id: 'x', state: 'done' }] as unknown as ClarifyDraft[];
    const { result, rerender } = renderHook(({ d }) => useClarifyTopics('root-1', d), { initialProps: { d: drafts as ClarifyDraft[] } });
    await advance(0); // read A fails: its retry is due
    rerender({ d: changed });
    await advance(0); // read B fails: its retry is due
    await advance(READ_RETRY_MS + 100); // B's retry is made and fails; A's is still due
    expect(svc.getClarifyTopics, 'control: A, B and B\'s retry were made').toHaveBeenCalledTimes(3);
    expect(result.current.readState, 'A\'s retry cannot make the answer current').toBe('failed');
    await advance(READ_RETRY_MAX_MS);
    expect(svc.getClarifyTopics, 'A\'s retry was dropped').toHaveBeenCalledTimes(3);
    rnd.mockRestore();
  });

  it('a "Show 5 more" that added topics makes the shown answer out of date: its read failing is failed, not ready (r70 Codex #1)', async () => {
    svc.getClarifyTopics.mockResolvedValueOnce([mkSet('A', '2026-11-10T10:00:00Z')]);
    const { result } = renderHook(() => useClarifyTopics('root-1', drafts));
    await advance(0);
    expect(result.current.readState).toBe('ready');
    svc.invokeClarifyTopicsMore.mockResolvedValueOnce('done');
    svc.getClarifyTopics.mockRejectedValue(new Error('network'));
    await act(async () => { result.current.showMore(); });
    await advance(0);
    expect(svc.invokeClarifyTopicsMore, 'control: the call was made').toHaveBeenCalledTimes(1);
    expect(result.current.readState).toBe('failed');
    expect(result.current.set?.id).toBe('A');
  });

  it('a change owed while hidden is not undone when a pending "Show 5 more" read answers with a newer set (r73 owe clears the Show 5 more record)', async () => {
    svc.getClarifyTopics.mockResolvedValueOnce([mkSet('A', '2026-11-10T10:00:00Z')]);
    const { result, rerender } = renderHook(({ d }) => useClarifyTopics('root-1', d), { initialProps: { d: drafts as ClarifyDraft[] } });
    await advance(0);
    let answerMore: (v: ClarifyTopicSet[]) => void = () => undefined;
    svc.getClarifyTopics.mockReturnValueOnce(testPromise<ClarifyTopicSet[]>((ok) => { answerMore = ok; }));
    svc.invokeClarifyTopicsMore.mockResolvedValueOnce('done');
    await act(async () => { result.current.showMore(); });
    await advance(0); // the read after the answer is out, for set A
    visibility = 'hidden';
    rerender({ d: [{ id: 'd2', state: 'done' }] as unknown as ClarifyDraft[] }); // a change while hidden: owed
    await act(async () => { answerMore([mkSet('A', '2026-11-10T10:00:00Z'), mkSet('B', '2026-11-10T12:00:00Z')]); });
    await advance(0);
    expect(result.current.set?.id, 'control: the newer set is shown').toBe('B');
    expect(result.current.readState, 'that read predates the change owed while hidden').toBe('loading');
  });

  it('a render with newer drafts says loading before the effect issues their read, so a waiting tap never acts on the older answer (r70 Codex #2)', async () => {
    svc.getClarifyTopics.mockResolvedValueOnce([]);
    const seen: string[] = [];
    const changed = [{ id: 'x', state: 'done' }] as unknown as ClarifyDraft[];
    const { result, rerender } = renderHook(({ d }) => { const r = useClarifyTopics('root-1', d); seen.push(r.readState); return r; }, { initialProps: { d: drafts as ClarifyDraft[] } });
    await advance(0);
    expect(result.current.readState).toBe('ready');
    svc.getClarifyTopics.mockReturnValueOnce(testPromise<ClarifyTopicSet[]>(() => undefined));
    seen.length = 0;
    rerender({ d: changed });
    expect(seen[0], 'the first render with the newer drafts').toBe('loading');
  });

  it('a drafts change while the tab is hidden keeps the state loading, even when an older read answers meanwhile; the read made when shown decides (r71 Codex #2, Gemini #2)', async () => {
    let older: (v: ClarifyTopicSet[]) => void = () => undefined;
    svc.getClarifyTopics.mockReturnValueOnce(testPromise<ClarifyTopicSet[]>((ok) => { older = ok; }));
    const changed = [{ id: 'x', state: 'done' }] as unknown as ClarifyDraft[];
    const { result, rerender } = renderHook(({ d }) => useClarifyTopics('root-1', d), { initialProps: { d: drafts as ClarifyDraft[] } });
    await advance(0);
    visibility = 'hidden';
    rerender({ d: changed });
    await act(async () => { older([mkSet('OLD', '2026-11-10T09:00:00Z')]); });
    expect(svc.getClarifyTopics, 'control: no read while hidden').toHaveBeenCalledTimes(1);
    expect(result.current.set?.id).toBe('OLD');
    expect(result.current.readState, 'the older answer predates the change missed while hidden').toBe('loading');
    svc.getClarifyTopics.mockResolvedValueOnce([mkSet('NEW', '2026-11-10T11:00:00Z')]);
    visibility = 'visible';
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await advance(0);
    expect(svc.getClarifyTopics).toHaveBeenCalledTimes(2);
    expect(result.current.readState).toBe('ready');
    expect(result.current.set?.id).toBe('NEW');
  });

  it('a later read that fails after an EMPTY answer is failed, so a tap gets the toast and starts no Mirror run (r67 Gemini #1)', async () => {
    svc.getClarifyTopics.mockResolvedValueOnce([]); // read while the first draft is still running
    const changed = [{ id: 'x', state: 'done' }] as unknown as ClarifyDraft[];
    const { result, rerender } = renderHook(({ d }) => useClarifyTopics('root-1', d), { initialProps: { d: drafts as ClarifyDraft[] } });
    await advance(0);
    expect(result.current.readState).toBe('ready');
    svc.getClarifyTopics.mockRejectedValue(new Error('network'));
    rerender({ d: changed });
    expect(result.current.readState).toBe('loading');
    await advance(0);
    await advance(READ_RETRY_MAX_MS);
    expect(result.current.readState).toBe('failed');
  });

  it('a later read that fails after a non-empty answer is failed too, with that answer still shown (r66 Codex #1; rule changed in r68)', async () => {
    svc.getClarifyTopics.mockResolvedValueOnce([mkSet('A', '2026-11-10T10:00:00Z')]);
    const changed = [{ id: 'x', state: 'done' }] as unknown as ClarifyDraft[];
    const { result, rerender } = renderHook(({ d }) => useClarifyTopics('root-1', d), { initialProps: { d: drafts as ClarifyDraft[] } });
    await advance(0);
    svc.getClarifyTopics.mockRejectedValue(new Error('network'));
    rerender({ d: changed });
    expect(result.current.readState).toBe('loading');
    await advance(0);
    await advance(READ_RETRY_MAX_MS);
    expect(result.current.readState).toBe('failed');
    expect(result.current.set?.id).toBe('A');
  });

  it('a later read for a change that fails after an answer is failed: the answer stays shown but is not acted on (r64 GLM #4; rule changed in r68)', async () => {
    svc.getClarifyTopics.mockResolvedValueOnce([mkSet('A', '2026-11-10T10:00:00Z')]);
    svc.getClarifyTopics.mockRejectedValue(new Error('network'));
    const changed = [{ id: 'x', state: 'done' }] as unknown as ClarifyDraft[];
    const { result, rerender } = renderHook(({ d }) => useClarifyTopics('root-1', d), { initialProps: { d: drafts as ClarifyDraft[] } });
    await advance(0);
    expect(result.current.readState).toBe('ready');
    rerender({ d: changed });
    await advance(READ_RETRY_MAX_MS);
    expect(svc.getClarifyTopics, 'control: the later read and its retry were made').toHaveBeenCalledTimes(3);
    expect(result.current.readState).toBe('failed');
    expect(result.current.set?.id).toBe('A');
  });

  it('a tap\'s read that fails after another read answered while it was out asks for no read when the tab is next shown (r64 Codex #1)', async () => {
    svc.getClarifyTopics.mockRejectedValueOnce(new Error('network'));
    let answerRetry: (v: ClarifyTopicSet[]) => void = () => undefined;
    svc.getClarifyTopics.mockReturnValueOnce(testPromise<ClarifyTopicSet[]>((ok) => { answerRetry = ok; }));
    const { result } = await mount();
    await advance(READ_RETRY_MAX_MS); // the automatic retry is out
    let failTap: (e: Error) => void = () => undefined;
    svc.getClarifyTopics.mockReturnValueOnce(testPromise<ClarifyTopicSet[]>((_ok, no) => { failTap = no; }));
    await act(async () => { result.current.readNow(); });
    await act(async () => { answerRetry([mkSet('A', '2026-11-10T10:00:00Z')]); });
    await act(async () => { failTap(new Error('network')); });
    expect(result.current.readState).toBe('ready');
    const calls = svc.getClarifyTopics.mock.calls.length;
    visibility = 'hidden';
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    visibility = 'visible';
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await advance(READ_RETRY_MAX_MS * 2);
    expect(svc.getClarifyTopics, 'no read for the tab being shown').toHaveBeenCalledTimes(calls);
  });

  it('control: a tap\'s read that fails with nothing answered meanwhile still asks for one read when the tab is next shown', async () => {
    svc.getClarifyTopics.mockRejectedValue(new Error('network'));
    const { result } = await mount();
    await advance(READ_RETRY_MAX_MS);
    await act(async () => { result.current.readNow(); });
    await advance(0);
    const calls = svc.getClarifyTopics.mock.calls.length;
    visibility = 'hidden';
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    visibility = 'visible';
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(svc.getClarifyTopics).toHaveBeenCalledTimes(calls + 1);
  });

  it('a thread switch resets readState to loading and clears pending (r63 Gemini #3)', async () => {
    svc.getClarifyTopics.mockResolvedValue([mkSet('A', '2026-11-10T10:00:00Z')]);
    svc.pickClarifyTopic.mockReturnValue(testPromise(() => undefined));
    const { result, rerender } = renderHook(({ r }) => useClarifyTopics(r, drafts), { initialProps: { r: 'root-1' } });
    await advance(0);
    await act(async () => { result.current.pick('t1'); });
    expect(result.current.pending).toEqual({ topicId: 't1' });
    svc.getClarifyTopics.mockReturnValue(testPromise(() => undefined));
    rerender({ r: 'root-2' });
    expect(result.current.readState).toBe('loading');
    expect(result.current.pending).toBeNull();
  });

  it('readNow in a hidden tab makes no read and returns false, and readState stays failed', async () => {
    svc.getClarifyTopics.mockRejectedValue(new Error('network'));
    const { result } = await mount();
    await advance(READ_RETRY_MAX_MS);
    visibility = 'hidden';
    let made = true;
    await act(async () => { made = result.current.readNow(); });
    expect(made).toBe(false);
    expect(result.current.readState).toBe('failed');
    expect(svc.getClarifyTopics).toHaveBeenCalledTimes(2);
  });
});

describe('useClarifyTopics: no action hangs (fake timers)', () => {
  const idle = (): ClarifyTopicSet => mkSet('A', '2026-11-10T10:00:00Z');
  const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const hookFor = async () => {
    svc.getClarifyTopics.mockResolvedValue([idle()]);
    const hook = renderHook(({ r }) => useClarifyTopics(r, drafts), { initialProps: { r: 'root-1' } });
    await advance(0);
    expect(hook.result.current.set?.id).toBe('A');
    return hook;
  };
  /** a registered promise with its resolver at hand */
  function deferred<T>(): Promise<T> & { resolve: (v: T) => void; reject: (e: unknown) => void } {
    let resolve: (v: T) => void = () => undefined;
    let reject: (e: unknown) => void = () => undefined;
    const p = testPromise<T>((ok, fail) => { resolve = ok; reject = fail; });
    return Object.assign(p, { resolve, reject });
  }
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('a "Show 5 more" that never answers: after SHOW_MORE_DEADLINE_MS it is idle again, a pick is accepted, no toast, and a read is issued', async () => {
    svc.invokeClarifyTopicsMore.mockReturnValue(testPromise(() => undefined));
    svc.pickClarifyTopic.mockResolvedValue({ status: 'busy' });
    const { result } = await hookFor();
    await act(async () => { result.current.showMore(); });
    expect(result.current.more).toBe('loading');
    await act(async () => { result.current.pick('t1'); });
    expect(svc.pickClarifyTopic, 'the guard holds while it is pending').not.toHaveBeenCalled();
    svc.getClarifyTopics.mockClear();
    await advance(SHOW_MORE_DEADLINE_MS - 1);
    expect(result.current.more).toBe('loading');
    expect(svc.getClarifyTopics).not.toHaveBeenCalled();
    await advance(1);
    expect(result.current.more).toBe('idle');
    expect(svc.getClarifyTopics, 'a read was issued after the deadline').toHaveBeenCalled();
    expect(h.toastError).not.toHaveBeenCalled();
    expect(result.current.moreResult).toBeNull();
    await act(async () => { result.current.pick('t1'); });
    expect(svc.pickClarifyTopic, 'the guard is released').toHaveBeenCalledTimes(1);
  });

  it.each([
    ['answers failed (a network error, as the service reports it)', (c: { resolve: (v: never) => void }) => c.resolve('failed' as never), () => svc.invokeClarifyTopicsMore.mockResolvedValueOnce('failed')],
    ['throws', (c: { reject: (e: unknown) => void }) => c.reject(new Error('network')), () => svc.invokeClarifyTopicsMore.mockRejectedValueOnce(new Error('network'))],
  ] as const)('a "Show 5 more" that %s after the owner switched thread toasts nothing; in the same visit it toasts (Codex r35 #3)', async (_name, settle, again) => {
    const call = deferred<never>();
    svc.invokeClarifyTopicsMore.mockReturnValueOnce(call);
    const hook = await hookFor();
    await act(async () => { hook.result.current.showMore(); });
    hook.rerender({ r: 'root-2' });
    await act(async () => { (settle as (c: typeof call) => void)(call); });
    await advance(0);
    expect(h.toastError, 'a failure after the switch toasts nothing').not.toHaveBeenCalled();
    hook.rerender({ r: 'root-1' });
    await advance(0);
    again();
    await act(async () => { hook.result.current.showMore(); });
    await advance(0);
    expect(h.toastError, 'control: the same failure in the same visit toasts').toHaveBeenCalledTimes(1);
  });

  it('a late "Show 5 more" answer makes the shown answer out of date: its read failing is failed, not ready (r71 Codex #1, Gemini #3)', async () => {
    const more = deferred<MoreTopicsResult>();
    svc.invokeClarifyTopicsMore.mockReturnValue(more);
    const { result } = await hookFor();
    await act(async () => { result.current.showMore(); });
    await advance(SHOW_MORE_DEADLINE_MS); // the call times out; the tap's own read answers the old set
    expect(result.current.readState, 'control: the old set is current until the late answer').toBe('ready');
    const before = svc.getClarifyTopics.mock.calls.length;
    svc.getClarifyTopics.mockRejectedValue(new Error('offline'));
    await act(async () => { more.resolve('done'); });
    await advance(0);
    expect(svc.getClarifyTopics, 'control: the late answer read once').toHaveBeenCalledTimes(before + 1);
    expect(result.current.readState).toBe('failed');
  });

  it('a late "Show 5 more" answer for an older set leaves a newer press\'s set current when its read fails (r72 Codex #1)', async () => {
    const more = deferred<MoreTopicsResult>();
    svc.invokeClarifyTopicsMore.mockReturnValue(more);
    svc.getClarifyTopics.mockResolvedValue([idle()]);
    const { result, rerender } = renderHook(({ d }) => useClarifyTopics('root-1', d), { initialProps: { d: drafts as ClarifyDraft[] } });
    await advance(0);
    await act(async () => { result.current.showMore(); });
    await advance(SHOW_MORE_DEADLINE_MS); // the call on set A times out
    svc.getClarifyTopics.mockResolvedValue([idle(), mkSet('B', '2026-11-10T12:00:00Z')]);
    rerender({ d: [{ id: 'd2', state: 'done' }] as unknown as ClarifyDraft[] }); // a newer press: set B
    await advance(0);
    expect(result.current.set?.id).toBe('B');
    expect(result.current.readState).toBe('ready');
    const before = svc.getClarifyTopics.mock.calls.length;
    svc.getClarifyTopics.mockRejectedValue(new Error('offline'));
    await act(async () => { more.resolve('done'); }); // A's late answer cannot change B
    await advance(0);
    expect(svc.getClarifyTopics, 'control: the late answer read once').toHaveBeenCalledTimes(before + 1);
    expect(result.current.readState).toBe('ready');
  });

  it('a late "Show 5 more" answer for an older set, read while a newer press\'s read is still out, does not leave that newer set stale (r73 Codex #1)', async () => {
    const more = deferred<MoreTopicsResult>();
    svc.invokeClarifyTopicsMore.mockReturnValue(more);
    svc.getClarifyTopics.mockResolvedValue([idle()]);
    const { result, rerender } = renderHook(({ d }) => useClarifyTopics('root-1', d), { initialProps: { d: drafts as ClarifyDraft[] } });
    await advance(0);
    await act(async () => { result.current.showMore(); });
    await advance(SHOW_MORE_DEADLINE_MS); // the call on set A times out
    const pressRead = deferred<ClarifyTopicSet[]>();
    svc.getClarifyTopics.mockReturnValueOnce(pressRead);
    rerender({ d: [{ id: 'd2', state: 'done' }] as unknown as ClarifyDraft[] }); // a newer press: its read is out
    await advance(0);
    const lateRead = deferred<ClarifyTopicSet[]>();
    svc.getClarifyTopics.mockReturnValueOnce(lateRead);
    await act(async () => { more.resolve('done'); }); // A's late answer reads while A is still shown
    await advance(0);
    expect(result.current.readState, 'control: waiting for a read').toBe('loading');
    await act(async () => { pressRead.resolve([idle(), mkSet('B', '2026-11-10T12:00:00Z')]); });
    await advance(0);
    expect(result.current.set?.id).toBe('B');
    svc.getClarifyTopics.mockRejectedValue(new Error('offline'));
    await act(async () => { lateRead.reject(new Error('offline')); });
    await advance(READ_RETRY_MAX_MS + TOPICS_READ_DEADLINE_MS);
    expect(result.current.readState).toBe('ready');
  });

  const pressed = [{ id: 'd2', state: 'done' }] as unknown as ClarifyDraft[];
  const setB = () => mkSet('B', '2026-11-10T12:00:00Z');
  const withDrafts = async () => {
    svc.getClarifyTopics.mockResolvedValue([idle()]);
    const hook = renderHook(({ d }) => useClarifyTopics('root-1', d), { initialProps: { d: drafts as ClarifyDraft[] } });
    await advance(0);
    return hook;
  };
  const timeOutMore = async (r: { current: ReturnType<typeof useClarifyTopics> }) => {
    const more = deferred<MoreTopicsResult>();
    svc.invokeClarifyTopicsMore.mockReturnValueOnce(more);
    await act(async () => { r.current.showMore(); });
    await advance(SHOW_MORE_DEADLINE_MS);
    return { more }; // wrapped: an async function returning a promise would wait for it
  };

  it('a late "Show 5 more" answer for an older set, missed while hidden, does not leave a newer press\'s set stale (r74 Codex #1, Gemini #2)', async () => {
    const { result, rerender } = await withDrafts();
    const { more } = await timeOutMore(result);
    const pressRead = deferred<ClarifyTopicSet[]>();
    svc.getClarifyTopics.mockReturnValueOnce(pressRead);
    rerender({ d: pressed });
    await advance(0);
    visibility = 'hidden';
    const before = svc.getClarifyTopics.mock.calls.length;
    await act(async () => { more.resolve('done'); }); // missed while hidden
    await advance(0);
    expect(svc.getClarifyTopics, 'control: no read while hidden').toHaveBeenCalledTimes(before);
    await act(async () => { pressRead.resolve([idle(), setB()]); });
    await advance(0);
    expect(result.current.set?.id).toBe('B');
    expect(result.current.readState).toBe('ready');
  });

  it('the read made when the tab is shown keeps a hidden "Show 5 more" miss scoped to its set: a newer press\'s set answering after it is current (r74)', async () => {
    const { result, rerender } = await withDrafts();
    const { more } = await timeOutMore(result);
    const pressRead = deferred<ClarifyTopicSet[]>();
    svc.getClarifyTopics.mockReturnValueOnce(pressRead);
    rerender({ d: pressed });
    await advance(0);
    visibility = 'hidden';
    await act(async () => { more.resolve('done'); }); // missed while hidden
    await advance(0);
    const shownRead = deferred<ClarifyTopicSet[]>();
    svc.getClarifyTopics.mockReturnValueOnce(shownRead);
    visibility = 'visible';
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await advance(0);
    await act(async () => { pressRead.resolve([idle(), setB()]); });
    await advance(0);
    expect(result.current.set?.id).toBe('B');
    svc.getClarifyTopics.mockRejectedValue(new Error('offline'));
    await act(async () => { shownRead.reject(new Error('offline')); });
    await advance(READ_RETRY_MAX_MS + TOPICS_READ_DEADLINE_MS);
    expect(result.current.readState).toBe('ready');
  });

  it('two "Show 5 more" changes for the same set keep the change they first replaced, so a newer press\'s set is current once shown (r74 Gemini #1)', async () => {
    const { result, rerender } = await withDrafts();
    const { more: first } = await timeOutMore(result);
    const second = deferred<MoreTopicsResult>();
    svc.invokeClarifyTopicsMore.mockReturnValueOnce(second);
    await act(async () => { result.current.showMore(); });
    await advance(0);
    const pressRead = deferred<ClarifyTopicSet[]>();
    svc.getClarifyTopics.mockReturnValueOnce(pressRead);
    rerender({ d: pressed });
    await advance(0);
    const r3 = deferred<ClarifyTopicSet[]>();
    svc.getClarifyTopics.mockReturnValueOnce(r3);
    await act(async () => { second.resolve('done'); });
    await advance(0);
    const r4 = deferred<ClarifyTopicSet[]>();
    svc.getClarifyTopics.mockReturnValueOnce(r4);
    await act(async () => { first.resolve('done'); }); // late
    await advance(0);
    await act(async () => { pressRead.resolve([idle(), setB()]); });
    await advance(0);
    expect(result.current.set?.id).toBe('B');
    svc.getClarifyTopics.mockRejectedValue(new Error('offline'));
    await act(async () => { r3.reject(new Error('offline')); r4.reject(new Error('offline')); });
    await advance(READ_RETRY_MAX_MS + TOPICS_READ_DEADLINE_MS);
    expect(result.current.readState).toBe('ready');
  });

  it('a retry due while the tab is hidden is still to come: an older empty answer arriving meanwhile leaves the state loading (r74 Codex #2)', async () => {
    const older = deferred<ClarifyTopicSet[]>();
    svc.getClarifyTopics.mockReturnValueOnce(older);
    const { result, rerender } = renderHook(({ d }) => useClarifyTopics('root-1', d), { initialProps: { d: drafts as ClarifyDraft[] } });
    await advance(0);
    svc.getClarifyTopics.mockRejectedValueOnce(new Error('offline')); // the change's read fails: its retry is scheduled
    rerender({ d: pressed });
    await advance(0);
    visibility = 'hidden';
    await advance(READ_RETRY_MAX_MS); // the retry comes due while hidden and is not made
    const before = svc.getClarifyTopics.mock.calls.length;
    await act(async () => { older.resolve([]); });
    await advance(0);
    expect(svc.getClarifyTopics, 'control: no read while hidden').toHaveBeenCalledTimes(before);
    expect(result.current.readState, 'the read made when the tab is shown is still to come').toBe('loading');
  });

  it('a missed retry of a read that changed nothing is read when the tab is shown without making the shown set stale (r73 Gemini #2, Codex #2)', async () => {
    const more = deferred<MoreTopicsResult>();
    svc.invokeClarifyTopicsMore.mockReturnValue(more);
    svc.getClarifyTopics.mockResolvedValue([idle()]);
    const { result, rerender } = renderHook(({ d }) => useClarifyTopics('root-1', d), { initialProps: { d: drafts as ClarifyDraft[] } });
    await advance(0);
    await act(async () => { result.current.showMore(); });
    await advance(SHOW_MORE_DEADLINE_MS);
    svc.getClarifyTopics.mockResolvedValue([idle(), mkSet('B', '2026-11-10T12:00:00Z')]);
    rerender({ d: [{ id: 'd2', state: 'done' }] as unknown as ClarifyDraft[] });
    await advance(0);
    expect(result.current.readState).toBe('ready');
    visibility = 'hidden';
    await act(async () => { more.resolve('done'); }); // A's late answer: its read is missed while hidden
    await advance(0);
    const before = svc.getClarifyTopics.mock.calls.length;
    svc.getClarifyTopics.mockRejectedValue(new Error('offline'));
    visibility = 'visible';
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await advance(READ_RETRY_MAX_MS + TOPICS_READ_DEADLINE_MS);
    expect(svc.getClarifyTopics, 'control: the missed read is made when shown').toHaveBeenCalledTimes(before + 2);
    expect(result.current.readState).toBe('ready');
  });

  it('a change of thread says loading in its first render, before the reset effect runs, even with the same drafts (r72 Gemini #3)', async () => {
    svc.getClarifyTopics.mockResolvedValue([idle()]);
    const seen: string[] = [];
    const { result, rerender } = renderHook(({ r }) => { const c = useClarifyTopics(r, drafts); seen.push(c.readState); return c; }, { initialProps: { r: 'root-1' } });
    await advance(0);
    expect(result.current.readState).toBe('ready');
    seen.length = 0;
    rerender({ r: 'root-2' });
    expect(seen[0], 'the first render of the new thread').toBe('loading');
  });

  it('a timed-out "Show 5 more" whose read fails runs the guessed pair: exactly 2 more reads, then none', async () => {
    svc.invokeClarifyTopicsMore.mockReturnValue(testPromise(() => undefined));
    const { result } = await hookFor();
    await act(async () => { result.current.showMore(); });
    svc.getClarifyTopics.mockReset();
    svc.getClarifyTopics.mockRejectedValue(new Error('offline'));
    await advance(SHOW_MORE_DEADLINE_MS);
    const afterTap = svc.getClarifyTopics.mock.calls.length; // the tap's own read
    expect(afterTap).toBeGreaterThanOrEqual(1);
    await advance(MORE_SETTLE_READS_MS[1] + MORE_SETTLE_JITTER_MS + 1_000);
    expect(svc.getClarifyTopics, 'the guessed pair reads exactly twice more').toHaveBeenCalledTimes(afterTap + 2);
    await advance(10 * 60_000);
    expect(svc.getClarifyTopics, 'no further reads').toHaveBeenCalledTimes(afterTap + 2);
  });

  it('a timed-out "Show 5 more" whose tap read succeeds showing the set idle still gets the guessed pair (the request may not have reached the server yet)', async () => {
    svc.invokeClarifyTopicsMore.mockReturnValue(testPromise(() => undefined));
    const { result } = await hookFor();
    await act(async () => { result.current.showMore(); });
    await advance(SHOW_MORE_DEADLINE_MS);
    const afterTap = svc.getClarifyTopics.mock.calls.length; // the tap's own read, which succeeded and showed the set idle
    expect(result.current.more).toBe('idle');
    await advance(MORE_SETTLE_READS_MS[0] - 1);
    expect(svc.getClarifyTopics, 'nothing before the first settle read').toHaveBeenCalledTimes(afterTap);
    await advance(MORE_SETTLE_READS_MS[1] + MORE_SETTLE_JITTER_MS + 1_000);
    expect(svc.getClarifyTopics, 'the guessed pair read at +30 s, which showed the set idle and ended the pair').toHaveBeenCalledTimes(afterTap + 1);
    await advance(10 * 60_000);
    expect(svc.getClarifyTopics, 'no further reads').toHaveBeenCalledTimes(afterTap + 1);
  });

  it('a timed-out "Show 5 more" whose tap read times out and then answers idle late: the late answer does not end the guessed pair (2 more reads)', async () => {
    svc.invokeClarifyTopicsMore.mockReturnValue(testPromise(() => undefined));
    const { result } = await hookFor();
    await act(async () => { result.current.showMore(); });
    const tapRead = deferred<ClarifyTopicSet[]>();
    svc.getClarifyTopics.mockReset();
    svc.getClarifyTopics.mockReturnValueOnce(tapRead).mockResolvedValue([idle()]);
    await advance(SHOW_MORE_DEADLINE_MS + TOPICS_READ_DEADLINE_MS);
    expect(result.current.more).toBe('idle');
    expect(svc.getClarifyTopics, 'only the tap read so far').toHaveBeenCalledTimes(1);
    await act(async () => { tapRead.resolve([idle()]); });
    await advance(MORE_SETTLE_READS_MS[0] + MORE_SETTLE_JITTER_MS + 1);
    expect(svc.getClarifyTopics, 'the pair\'s first read still came after the late idle answer').toHaveBeenCalledTimes(2);
    await advance(10 * 60_000);
    expect(svc.getClarifyTopics, 'that read showed the set idle and ended the pair: no further reads').toHaveBeenCalledTimes(2);
  });

  it.each([
    ['exhausted', { moreState: 'exhausted' as const, moreRuns: 1 }],
    ['at 3 runs', { moreRuns: 3 }],
  ])('a timed-out "Show 5 more" whose tap read shows the set %s gets no guessed pair (the control, an idle set with runs left, is the "tap read succeeds showing the set idle" test above)', async (_name, ended) => {
    svc.invokeClarifyTopicsMore.mockReturnValue(testPromise(() => undefined));
    const { result } = await hookFor();
    svc.getClarifyTopics.mockResolvedValue([{ ...idle(), ...ended }]);
    await act(async () => { result.current.showMore(); });
    svc.getClarifyTopics.mockClear();
    await advance(SHOW_MORE_DEADLINE_MS);
    expect(svc.getClarifyTopics, 'the tap read').toHaveBeenCalledTimes(1);
    await advance(10 * 60_000);
    expect(svc.getClarifyTopics, 'no guessed reads for a set that can run no more').toHaveBeenCalledTimes(1);
  });

  it('a timed-out "Show 5 more" whose tap read shows the run running keeps that run\'s own pair, which a read already in flight can end (Codex r34 #2)', async () => {
    svc.getClarifyTopics.mockResolvedValue([idle()]);
    const { result, rerender } = renderHook(({ d }) => useClarifyTopics('root-1', d), { initialProps: { d: drafts as ClarifyDraft[] } });
    await advance(0);
    expect(result.current.set?.id).toBe('A');
    svc.invokeClarifyTopicsMore.mockReturnValue(testPromise(() => undefined));
    await act(async () => { result.current.showMore(); });
    const tapRead = deferred<ClarifyTopicSet[]>();
    const inFlight = deferred<ClarifyTopicSet[]>();
    svc.getClarifyTopics.mockReset();
    svc.getClarifyTopics.mockReturnValueOnce(tapRead).mockReturnValueOnce(inFlight).mockResolvedValue([{ ...idle(), moreState: 'exhausted' }]);
    await advance(SHOW_MORE_DEADLINE_MS); // the tap read is out
    rerender({ d: [{ id: 'd9', state: 'done' } as ClarifyDraft] }); // a draft change issues a second read while the tap read is out
    await advance(0);
    expect(svc.getClarifyTopics, 'tap read and the in-flight read').toHaveBeenCalledTimes(2);
    await act(async () => { tapRead.resolve([{ ...idle(), moreState: 'running' }]); });
    await advance(0);
    await act(async () => { inFlight.resolve([{ ...idle(), moreState: 'exhausted' }]); }); // the run settled: this read ends its pair
    await advance(10 * 60_000);
    expect(svc.getClarifyTopics, 'no follow-up read after the in-flight read showed the run ended').toHaveBeenCalledTimes(2);
  });

  it('a timed-out "Show 5 more" whose tap read is overtaken by a read showing the run running keeps that run\'s own pair (Gemini r35 #1, Codex r35 #1)', async () => {
    svc.getClarifyTopics.mockResolvedValue([idle()]);
    const { result, rerender } = renderHook(({ d }) => useClarifyTopics('root-1', d), { initialProps: { d: drafts as ClarifyDraft[] } });
    await advance(0);
    expect(result.current.set?.id).toBe('A');
    svc.invokeClarifyTopicsMore.mockReturnValue(testPromise(() => undefined));
    await act(async () => { result.current.showMore(); });
    const tapRead = deferred<ClarifyTopicSet[]>();
    const overtaking = deferred<ClarifyTopicSet[]>();
    const issuedBefore = deferred<ClarifyTopicSet[]>();
    svc.getClarifyTopics.mockReset();
    svc.getClarifyTopics.mockReturnValueOnce(tapRead).mockReturnValueOnce(overtaking).mockReturnValueOnce(issuedBefore).mockResolvedValue([{ ...idle(), moreState: 'exhausted' }]);
    await advance(SHOW_MORE_DEADLINE_MS); // the tap read is out
    rerender({ d: [{ id: 'd8', state: 'done' } as ClarifyDraft] });
    await advance(0);
    rerender({ d: [{ id: 'd9', state: 'done' } as ClarifyDraft] });
    await advance(0);
    expect(svc.getClarifyTopics, 'tap read and two draft-change reads').toHaveBeenCalledTimes(3);
    await act(async () => { overtaking.resolve([{ ...idle(), moreState: 'running' }]); }); // answers first: the run's own pair starts
    await advance(0);
    await act(async () => { tapRead.resolve([{ ...idle(), moreState: 'running' }]); }); // older, so discarded; the timeout check runs now
    await advance(0);
    await act(async () => { issuedBefore.resolve([{ ...idle(), moreState: 'exhausted' }]); }); // issued before the check, it ends the run's own pair
    await advance(10 * 60_000);
    expect(svc.getClarifyTopics, 'no follow-up read after the run was seen ended').toHaveBeenCalledTimes(3);
  });

  it.each([
    ['exhausted', { moreState: 'exhausted' as const }],
    ['at 3 runs', { moreRuns: 3 }],
  ])('a timed-out "Show 5 more" whose tap read fails after a newer read showed the set %s gets no guessed pair (Gemini r36 #4)', async (_name, ended) => {
    svc.getClarifyTopics.mockResolvedValue([idle()]);
    const { result, rerender } = renderHook(({ d }) => useClarifyTopics('root-1', d), { initialProps: { d: drafts as ClarifyDraft[] } });
    await advance(0);
    svc.invokeClarifyTopicsMore.mockReturnValue(testPromise(() => undefined));
    await act(async () => { result.current.showMore(); });
    const tapRead = deferred<ClarifyTopicSet[]>();
    const overtaking = deferred<ClarifyTopicSet[]>();
    svc.getClarifyTopics.mockReset();
    svc.getClarifyTopics.mockReturnValueOnce(tapRead).mockReturnValueOnce(overtaking).mockResolvedValue([{ ...idle(), ...ended }]);
    await advance(SHOW_MORE_DEADLINE_MS);
    rerender({ d: [{ id: 'd8', state: 'done' } as ClarifyDraft] });
    await advance(0);
    await act(async () => { overtaking.resolve([{ ...idle(), ...ended }]); });
    await advance(0);
    await act(async () => { tapRead.reject(new Error('offline')); });
    await advance(10 * 60_000);
    expect(svc.getClarifyTopics, 'the tap read and the draft-change read only').toHaveBeenCalledTimes(2);
  });

  it('a timed-out "Show 5 more" whose read fails while an older pair for the set is under way gets a fresh pair timed from the timeout', async () => {
    const random = vi.spyOn(Math, 'random').mockReturnValue(0);
    onTestFinished(() => random.mockRestore());
    const running = (): ClarifyTopicSet => ({ ...idle(), moreState: 'running' });
    svc.invokeClarifyTopicsMore.mockResolvedValueOnce('done' as never);
    svc.getClarifyTopics.mockResolvedValue([running()]); // the first tap's read shows its run running: that run's own pair starts
    const { result } = await hookFor();
    svc.getClarifyTopics.mockResolvedValue([running()]);
    await act(async () => { result.current.showMore(); });
    await advance(0);
    // the run's pair reads at +30 s (still running) and is due again at +305 s
    await advance(MORE_SETTLE_READS_MS[0]);
    svc.getClarifyTopics.mockResolvedValue([idle()]);
    // a second tap whose call hangs, timed out just before the old pair's last read
    svc.invokeClarifyTopicsMore.mockReturnValue(testPromise(() => undefined));
    await advance(MORE_SETTLE_READS_MS[1] - MORE_SETTLE_READS_MS[0] - SHOW_MORE_DEADLINE_MS - 5_000);
    await act(async () => { result.current.showMore(); });
    svc.getClarifyTopics.mockClear();
    svc.getClarifyTopics.mockRejectedValueOnce(new Error('network')); // the tap read fails, so it ends nothing
    await advance(SHOW_MORE_DEADLINE_MS); // tap read at the timeout
    expect(svc.getClarifyTopics, 'the tap read').toHaveBeenCalledTimes(1);
    await advance(10_000);
    expect(svc.getClarifyTopics, 'the old pair\'s pending read (5 s after the timeout) was replaced: not made').toHaveBeenCalledTimes(1);
    await advance(MORE_SETTLE_READS_MS[0] - 10_000);
    expect(svc.getClarifyTopics, 'the fresh pair\'s first read, 30 s after the timeout').toHaveBeenCalledTimes(2);
  });

  it('worst case: a "Show 5 more" whose call and tap read both hang is idle again at SHOW_MORE_DEADLINE_MS + TOPICS_READ_DEADLINE_MS, not before', async () => {
    svc.invokeClarifyTopicsMore.mockReturnValue(testPromise(() => undefined));
    const { result } = await hookFor();
    await act(async () => { result.current.showMore(); });
    svc.getClarifyTopics.mockReset();
    svc.getClarifyTopics.mockReturnValue(testPromise<ClarifyTopicSet[]>(() => undefined));
    await advance(SHOW_MORE_DEADLINE_MS + TOPICS_READ_DEADLINE_MS - 1);
    expect(result.current.more).toBe('loading');
    await act(async () => { result.current.showMore(); });
    expect(svc.invokeClarifyTopicsMore, 'the guard refuses a second tap').toHaveBeenCalledTimes(1);
    await advance(1);
    expect(result.current.more).toBe('idle');
    await act(async () => { result.current.showMore(); });
    expect(svc.invokeClarifyTopicsMore, 'a new tap is accepted').toHaveBeenCalledTimes(2);
  });

  it('a timed-out "Show 5 more" whose call then rejects late (the service resolves its own errors as failed; this guards a raw rejection): no cap line, no toast, no extra read (Gemini r49 #3, r50 #1)', async () => {
    const held = deferred<'done'>();
    svc.invokeClarifyTopicsMore.mockReturnValue(held);
    const { result } = await hookFor();
    await act(async () => { result.current.showMore(); });
    await advance(SHOW_MORE_DEADLINE_MS);
    const reads = svc.getClarifyTopics.mock.calls.length;
    await act(async () => { held.reject(new Error('network')); });
    await advance(0);
    expect(result.current.moreResult).toBeNull();
    expect(h.toastError).not.toHaveBeenCalled();
    expect(svc.getClarifyTopics, 'the late failure causes no read').toHaveBeenCalledTimes(reads);
  });

  it.each(['done', 'exhausted', 'running', 'cap_reached', 'failed', 'capped'] as const)('a timed-out "Show 5 more" whose own late answer is %s reads once more, with no toast or cap line (Codex r41 #2, r44 #2, r46 #1, r48 #3, r53 #2)', async (late) => {
    const held = deferred<typeof late>();
    svc.invokeClarifyTopicsMore.mockReturnValue(held);
    const { result } = await hookFor();
    await act(async () => { result.current.showMore(); });
    await advance(SHOW_MORE_DEADLINE_MS);
    const reads = svc.getClarifyTopics.mock.calls.length;
    await act(async () => { held.resolve(late); });
    await advance(0);
    expect(svc.getClarifyTopics, 'the late answer changed the set: one read shows it').toHaveBeenCalledTimes(reads + 1);
    expect(result.current.moreResult).toBeNull();
    expect(h.toastError).not.toHaveBeenCalled();
  });

  it.each([
    ['another thread', ['root-2']],
    ['another visit of the same thread (A -> B -> A)', ['root-2', 'root-1']],
  ] as const)('a timed-out "Show 5 more" whose late done comes after the owner moved to %s reads nothing (Codex r41 #2)', async (_name, path) => {
    const held = deferred<'done'>();
    svc.invokeClarifyTopicsMore.mockReturnValue(held);
    const { result, rerender } = await hookFor();
    await act(async () => { result.current.showMore(); });
    await advance(SHOW_MORE_DEADLINE_MS);
    for (const r of path) { rerender({ r }); await advance(0); }
    const reads = svc.getClarifyTopics.mock.calls.length;
    await act(async () => { held.resolve('done'); });
    await advance(0);
    expect(svc.getClarifyTopics, 'the old thread\'s late answer reads nothing').toHaveBeenCalledTimes(reads);
  });

  it('a "Show 5 more" that answers at 119 s takes the normal path: one read, no timeout handling', async () => {
    let release: (v: 'exhausted') => void = () => undefined;
    svc.invokeClarifyTopicsMore.mockReturnValue(testPromise<'exhausted'>((r) => { release = r; }));
    const { result } = await hookFor();
    await act(async () => { result.current.showMore(); });
    svc.getClarifyTopics.mockClear();
    await advance(119_000);
    await act(async () => { release('exhausted'); });
    await advance(0);
    expect(result.current.more).toBe('idle');
    expect(svc.getClarifyTopics).toHaveBeenCalledTimes(1);
    await advance(2_000);
    expect(svc.getClarifyTopics, 'the deadline never fired').toHaveBeenCalledTimes(1);
    expect(h.toastError).not.toHaveBeenCalled();
  });

  describe('a pick or retry whose answer is lost asks the thread for one read (Codex r38 #1)', () => {
    it('pick rejecting on time touches the thread once and toasts once', async () => {
      svc.pickClarifyTopic.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      const { result } = await hookFor();
      await act(async () => { result.current.pick('t1'); });
      await advance(0);
      expect(h.touchClarifyThread).toHaveBeenCalledTimes(1);
      expect(h.touchClarifyThread).toHaveBeenCalledWith('root-1');
      expect(h.toastError).toHaveBeenCalledTimes(1);
    });

    it('pick never answering touches once, at the deadline, with no toast', async () => {
      svc.pickClarifyTopic.mockReturnValueOnce(deferred<{ status: 'started'; draftId: string }>());
      const { result } = await hookFor();
      await act(async () => { result.current.pick('t1'); });
      await advance(TOPIC_ACTION_DEADLINE_MS - 1);
      expect(h.touchClarifyThread).not.toHaveBeenCalled();
      await advance(1);
      expect(h.touchClarifyThread).toHaveBeenCalledTimes(1);
      expect(h.touchClarifyThread).toHaveBeenCalledWith('root-1');
      expect(h.toastError).not.toHaveBeenCalled();
    });

    it('retry never answering touches once at the deadline', async () => {
      h.retryClarify.mockReturnValueOnce(deferred<{ status: 'started' }>());
      const { result } = await hookFor();
      await act(async () => { result.current.retry('d3'); });
      await advance(TOPIC_ACTION_DEADLINE_MS);
      expect(h.touchClarifyThread).toHaveBeenCalledTimes(1);
      expect(h.touchClarifyThread).toHaveBeenCalledWith('root-1');
    });

    it('pick timed out then a late started touches twice in total and runs the draft once', async () => {
      const held = deferred<{ status: 'started'; draftId: string }>();
      svc.pickClarifyTopic.mockReturnValueOnce(held);
      const { result } = await hookFor();
      await act(async () => { result.current.pick('t1'); });
      await advance(TOPIC_ACTION_DEADLINE_MS);
      await act(async () => { held.resolve({ status: 'started', draftId: 'dLate' }); });
      await advance(0);
      expect(h.touchClarifyThread).toHaveBeenCalledTimes(2);
      expect(h.runClarifyDraft).toHaveBeenCalledTimes(1);
    });

    it('pick timed out then failing late reads once more, with no toast and no run (Gemini r39 #1, Codex r39 #1)', async () => {
      const held = deferred<{ status: 'started'; draftId: string }>();
      svc.pickClarifyTopic.mockReturnValueOnce(held);
      const { result } = await hookFor();
      await act(async () => { result.current.pick('t1'); });
      await advance(TOPIC_ACTION_DEADLINE_MS);
      expect(h.touchClarifyThread).toHaveBeenCalledTimes(1);
      await act(async () => { held.reject(new TypeError('Failed to fetch')); });
      await advance(0);
      expect(h.touchClarifyThread, 'the write may have committed after the deadline read').toHaveBeenCalledTimes(2);
      expect(h.touchClarifyThread).toHaveBeenLastCalledWith('root-1');
      expect(h.toastError).not.toHaveBeenCalled();
      expect(h.runClarifyDraft).not.toHaveBeenCalled();
    });
  });

  describe('a pick or retry that never answers', () => {
    it('pick: after 15 s the guard is released with no toast; a late started runs the draft', async () => {
      const held = deferred<{ status: 'started'; draftId: string }>();
      svc.pickClarifyTopic.mockReturnValueOnce(held).mockResolvedValue({ status: 'busy' });
      const { result } = await hookFor();
      await act(async () => { result.current.pick('t1'); });
      await advance(TOPIC_ACTION_DEADLINE_MS - 1);
      await act(async () => { result.current.pick('t2'); });
      expect(svc.pickClarifyTopic).toHaveBeenCalledTimes(1);
      await advance(1);
      expect(h.toastError).not.toHaveBeenCalled();
      await act(async () => { result.current.pick('t2'); });
      expect(svc.pickClarifyTopic, 'a second action runs').toHaveBeenCalledTimes(2);
      await act(async () => { held.resolve({ status: 'started', draftId: 'dLate' }); });
      await advance(0);
      expect(h.runClarifyDraft).toHaveBeenCalledWith('dLate');
      expect(h.touchClarifyThread).toHaveBeenCalledWith('root-1');
    });

    it('pick: a late started after the thread changed still runs the draft (a queued draft is never stranded)', async () => {
      const held = deferred<{ status: 'started'; draftId: string }>();
      svc.pickClarifyTopic.mockReturnValueOnce(held);
      const { result, rerender } = await hookFor();
      await act(async () => { result.current.pick('t1'); });
      await advance(TOPIC_ACTION_DEADLINE_MS);
      rerender({ r: 'root-2' });
      await advance(0);
      await act(async () => { held.resolve({ status: 'started', draftId: 'dLate' }); });
      await advance(0);
      expect(h.runClarifyDraft).toHaveBeenCalledWith('dLate');
      expect(h.touchClarifyThread, 'the thread the pick was made in').toHaveBeenCalledWith('root-1');
    });

    it('pick: a late started after the hook unmounted still runs the draft', async () => {
      const held = deferred<{ status: 'started'; draftId: string }>();
      svc.pickClarifyTopic.mockReturnValueOnce(held);
      const { result, unmount } = await hookFor();
      await act(async () => { result.current.pick('t1'); });
      await advance(TOPIC_ACTION_DEADLINE_MS);
      unmount();
      await act(async () => { held.resolve({ status: 'started', draftId: 'dLate' }); });
      await advance(0);
      expect(h.runClarifyDraft).toHaveBeenCalledWith('dLate');
    });

    it('pick: an on-time started after the thread changed still runs the draft', async () => {
      const held = deferred<{ status: 'started'; draftId: string }>();
      svc.pickClarifyTopic.mockReturnValueOnce(held);
      const { result, rerender } = await hookFor();
      await act(async () => { result.current.pick('t1'); });
      rerender({ r: 'root-2' });
      await advance(0);
      await act(async () => { held.resolve({ status: 'started', draftId: 'dNow' }); });
      await advance(0);
      expect(h.runClarifyDraft).toHaveBeenCalledWith('dNow');
    });

    it('pick: an on-time open after the thread changed does not scroll', async () => {
      const held = deferred<{ status: 'open'; draftId: string }>();
      svc.pickClarifyTopic.mockReturnValueOnce(held);
      const card = document.createElement('div');
      card.setAttribute('data-testid', 'clarify-draft-d8');
      card.scrollIntoView = vi.fn();
      document.body.appendChild(card);
      try {
        const { result, rerender } = await hookFor();
        await act(async () => { result.current.pick('t1'); });
        rerender({ r: 'root-2' });
        await advance(0);
        await act(async () => { held.resolve({ status: 'open', draftId: 'd8' }); });
        await advance(0);
        expect(card.scrollIntoView).not.toHaveBeenCalled();
      } finally {
        card.remove();
      }
    });

    it('retry: an on-time refused after the thread changed does not toast', async () => {
      const held = deferred<{ status: 'refused'; code: string }>();
      h.retryClarify.mockReturnValueOnce(held);
      const { result, rerender } = await hookFor();
      await act(async () => { result.current.retry('d3'); });
      rerender({ r: 'root-2' });
      await advance(0);
      await act(async () => { held.resolve({ status: 'refused', code: 'x' }); });
      await advance(0);
      expect(h.toastError).not.toHaveBeenCalled();
    });

    it('pick: an on-time rejection after the thread changed toasts nothing', async () => {
      const held = deferred<{ status: 'busy' }>();
      svc.pickClarifyTopic.mockReturnValueOnce(held);
      const { result, rerender } = await hookFor();
      await act(async () => { result.current.pick('t1'); });
      rerender({ r: 'root-2' });
      await advance(0);
      await act(async () => { held.reject(new Error('boom')); });
      await advance(0);
      expect(h.toastError).not.toHaveBeenCalled();
    });

    it('retry: an on-time rejection after the hook unmounted toasts nothing', async () => {
      const held = deferred<{ status: 'busy' }>();
      h.retryClarify.mockReturnValueOnce(held);
      const { result, unmount } = await hookFor();
      await act(async () => { result.current.retry('d3'); });
      unmount();
      await act(async () => { held.reject(new Error('boom')); });
      await advance(0);
      expect(h.toastError).not.toHaveBeenCalled();
    });

    it('retry: an on-time rejection in the same visit toasts once', async () => {
      h.retryClarify.mockRejectedValueOnce(new Error('boom'));
      const { result } = await hookFor();
      await act(async () => { result.current.retry('d3'); });
      await advance(0);
      expect(h.toastError).toHaveBeenCalledTimes(1);
      expect(h.toastError).toHaveBeenCalledWith('Could not start Clarify. Try again.');
    });

    it('pick: a late open scrolls nowhere', async () => {
      const held = deferred<{ status: 'open'; draftId: string }>();
      svc.pickClarifyTopic.mockReturnValueOnce(held);
      const card = document.createElement('div');
      card.setAttribute('data-testid', 'clarify-draft-d7');
      card.scrollIntoView = vi.fn();
      document.body.appendChild(card);
      try {
        const { result } = await hookFor();
        await act(async () => { result.current.pick('t1'); });
        await advance(TOPIC_ACTION_DEADLINE_MS);
        await act(async () => { held.resolve({ status: 'open', draftId: 'd7' }); });
        await advance(0);
        expect(card.scrollIntoView).not.toHaveBeenCalled();
        expect(h.runClarifyDraft).not.toHaveBeenCalled();
      } finally {
        card.remove();
      }
    });

    it('retry: after 15 s the guard is released with no toast; a late started forgets the run and runs the draft', async () => {
      const held = deferred<{ status: 'started' }>();
      h.retryClarify.mockReturnValueOnce(held).mockResolvedValue({ status: 'busy' });
      const { result } = await hookFor();
      await act(async () => { result.current.retry('d3'); });
      await advance(TOPIC_ACTION_DEADLINE_MS);
      expect(h.toastError).not.toHaveBeenCalled();
      await act(async () => { result.current.retry('d3'); });
      expect(h.retryClarify, 'a second action runs').toHaveBeenCalledTimes(2);
      await act(async () => { held.resolve({ status: 'started' }); });
      await advance(0);
      expect(h.forgetClarifyRun).toHaveBeenCalledWith('d3');
      expect(h.runClarifyDraft).toHaveBeenCalledWith('d3');
      expect(h.touchClarifyThread).toHaveBeenCalledWith('root-1');
    });

    it('retry: a late started after the thread changed still forgets and runs the draft, and a late refused toasts nothing', async () => {
      const held = deferred<{ status: 'started' }>();
      h.retryClarify.mockReturnValueOnce(held);
      const { result, rerender } = await hookFor();
      await act(async () => { result.current.retry('d3'); });
      await advance(TOPIC_ACTION_DEADLINE_MS);
      rerender({ r: 'root-2' });
      await advance(0);
      await act(async () => { held.resolve({ status: 'started' }); });
      await advance(0);
      expect(h.forgetClarifyRun).toHaveBeenCalledWith('d3');
      expect(h.runClarifyDraft).toHaveBeenCalledWith('d3');
      const refused = deferred<{ status: 'refused'; code: string }>();
      h.retryClarify.mockReturnValueOnce(refused);
      await act(async () => { result.current.retry('d4'); });
      await advance(TOPIC_ACTION_DEADLINE_MS);
      await act(async () => { refused.resolve({ status: 'refused', code: 'x' }); });
      await advance(0);
      expect(h.toastError).not.toHaveBeenCalled();
    });
  });
});
