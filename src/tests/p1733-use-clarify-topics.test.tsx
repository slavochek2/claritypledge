/**
 * P1733: useClarifyTopics: no read while the tab is hidden (one on return), and "Show 5 more" answers scoped to the set they were asked on.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ClarifyTopicSet } from '@/app/data/clarify-topics-service';
import type { ClarifyDraft } from '@/app/data/clarify-service';

const svc = vi.hoisted(() => ({ getClarifyTopics: vi.fn(), invokeClarifyTopicsMore: vi.fn(), pickClarifyTopic: vi.fn() }));
vi.mock('@/app/data/clarify-topics-service', () => svc);
const h = vi.hoisted(() => ({ retryClarify: vi.fn(), forgetClarifyRun: vi.fn(), runClarifyDraft: vi.fn(), touchClarifyThread: vi.fn(), toastError: vi.fn() }));
vi.mock('@/app/data/clarify-service', () => ({ retryClarify: h.retryClarify }));
vi.mock('@/app/pages/chat/clarify-run', () => ({ forgetClarifyRun: h.forgetClarifyRun, runClarifyDraft: h.runClarifyDraft, touchClarifyThread: h.touchClarifyThread }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: h.toastError }) }));

import { useClarifyTopics } from '@/app/pages/chat/use-clarify-topics';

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
afterEach(cleanup);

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

  it('a failed first read is asked again when the tab is next shown, and a good read is not', async () => {
    svc.getClarifyTopics.mockRejectedValueOnce(new Error('network')).mockResolvedValue([mkSet('A', '2026-11-10T10:00:00Z')]);
    const { result } = renderHook(() => useClarifyTopics('root-1', drafts));
    await waitFor(() => expect(svc.getClarifyTopics).toHaveBeenCalledTimes(1));
    expect(result.current.set).toBeNull();
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(result.current.set?.id).toBe('A'));
    expect(svc.getClarifyTopics).toHaveBeenCalledTimes(2);
    // control: after a good read, being shown again reads nothing
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(svc.getClarifyTopics).toHaveBeenCalledTimes(2);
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
      svc.pickClarifyTopic.mockReturnValue(new Promise((r) => { release = r; }));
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
