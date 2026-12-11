/**
 * @file p1825-waiting-store.test.ts
 * @description P1825 §3-§5: the shared waiting list per meeting: one interval for many readers, the stale-read guard, refusal
 * notices on the meeting, Admit all's stopping rules, and "new" for the popup.
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ getWaiting: vi.fn(), letIn: vi.fn(), letInAll: vi.fn(), declineAsk: vi.fn() }));
vi.mock('@/app/data/meeting-service', () => h);

import {
  WAITING_POLL_MS, admitEveryone, admitPerson, clearMeetingWaiting, denyPerson, refreshWaiting, resetMeetingWaitingStore, takeUnannounced, useMeetingWaiting,
} from '@/app/pages/chat/meeting/meeting-waiting-store';

const p = (id: string, name: string | null = id) => ({ profileId: id, name, avatarUrl: null, avatarColor: null, hasPledged: false, requestedAt: '2026-12-11T10:00:00Z' });
const [dana, eli, fay] = [p('p1', 'Dana'), p('p2', 'Eli'), p('p3', 'Fay')];

const state = (id: string) => renderHook(() => useMeetingWaiting(id, false)).result;

beforeEach(() => {
  vi.clearAllMocks();
  h.getWaiting.mockResolvedValue([dana]);
});
afterEach(() => {
  resetMeetingWaitingStore();
  vi.useRealTimers();
});

describe('P1825 waiting store', () => {
  it('two readers that ask to poll share one interval', async () => {
    vi.useFakeTimers();
    renderHook(() => useMeetingWaiting('c1', true));
    renderHook(() => useMeetingWaiting('c1', true));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    const first = h.getWaiting.mock.calls.length;
    expect(first).toBe(1); // one immediate read, not two
    await act(async () => { await vi.advanceTimersByTimeAsync(WAITING_POLL_MS); });
    expect(h.getWaiting.mock.calls.length).toBe(first + 1); // one read per interval, not two
  });

  it('a read that started before an Admit finished never puts the person back', async () => {
    let finishRead: (v: unknown[]) => void = () => undefined;
    h.letIn.mockResolvedValue('ok');
    const result = state('c1');
    await act(async () => { await refreshWaiting('c1'); });
    expect(result.current.people).toHaveLength(1);
    h.getWaiting.mockReturnValueOnce(new Promise((r) => { finishRead = r; }));
    let slow: Promise<void> = Promise.resolve();
    act(() => { slow = refreshWaiting('c1'); });
    await act(async () => { await admitPerson('c1', dana); });
    expect(result.current.people).toHaveLength(0);
    await act(async () => { finishRead([dana]); await slow; });
    expect(result.current.people).toHaveLength(0);
  });

  it('blocked drops the person and leaves a notice on the meeting', async () => {
    h.letIn.mockResolvedValue('blocked');
    const result = state('c1');
    await act(async () => { await refreshWaiting('c1'); });
    await act(async () => { await admitPerson('c1', dana); });
    expect(result.current.people).toHaveLength(0);
    expect(result.current.notices).toEqual(["Dana can't join"]);
  });

  it('full keeps the person and says the meeting is full', async () => {
    h.letIn.mockResolvedValue('full');
    const result = state('c1');
    await act(async () => { await refreshWaiting('c1'); });
    await act(async () => { await admitPerson('c1', dana); });
    expect(result.current.people).toHaveLength(1);
    expect(result.current.notices).toEqual(['This meeting is full']);
  });

  it('a request that throws says the list could not be updated', async () => {
    h.letIn.mockRejectedValue(new Error('offline'));
    const result = state('c1');
    await act(async () => { await refreshWaiting('c1'); });
    const out = await act(async () => admitPerson('c1', dana));
    expect(out).toBe('failed');
    expect(result.current.notices).toEqual(["Couldn't update the list. Please try again."]);
  });

  it('gone drops the person silently and re-reads', async () => {
    h.letIn.mockResolvedValue('gone');
    const result = state('c1');
    await act(async () => { await refreshWaiting('c1'); });
    h.getWaiting.mockClear();
    h.getWaiting.mockResolvedValue([]);
    await act(async () => { await admitPerson('c1', dana); });
    expect(result.current.notices).toEqual([]);
    expect(h.getWaiting).toHaveBeenCalledWith('c1');
    expect(result.current.people).toHaveLength(0);
  });

  describe('Admit all', () => {
    beforeEach(() => h.getWaiting.mockResolvedValue([dana, eli, fay]));

    const res = (...r: Array<[typeof dana, string]>) => r.map(([x, result]) => ({ profile: x.profileId, result }));

    it('is one batch call with the list in order, never one call per person', async () => {
      h.letInAll.mockResolvedValue(res([dana, 'ok'], [eli, 'ok'], [fay, 'ok']));
      const onAdmitted = vi.fn();
      const result = state('c1');
      await act(async () => { await refreshWaiting('c1'); });
      h.getWaiting.mockResolvedValue([]);
      await act(async () => { await admitEveryone('c1', onAdmitted); });
      expect(h.letInAll).toHaveBeenCalledTimes(1);
      expect(h.letInAll).toHaveBeenCalledWith('c1', ['p1', 'p2', 'p3']);
      expect(h.letIn).not.toHaveBeenCalled();
      expect(onAdmitted).toHaveBeenCalledTimes(1);
      expect(result.current.people).toHaveLength(0);
    });

    it('stops at the first full and says so once', async () => {
      h.letInAll.mockResolvedValue(res([dana, 'ok'], [eli, 'full']));
      const result = state('c1');
      await act(async () => { await refreshWaiting('c1'); });
      h.getWaiting.mockResolvedValue([eli, fay]); // what the re-read after the batch sees
      await act(async () => { await admitEveryone('c1'); });
      expect(result.current.notices).toEqual(['This meeting is full']);
      expect(result.current.people.map((x) => x.profileId)).toEqual(['p2', 'p3']);
    });

    it('collects every other refusal, one line each', async () => {
      h.letInAll.mockResolvedValue(res([dana, 'blocked'], [eli, 'ok'], [fay, 'blocked']));
      const result = state('c1');
      await act(async () => { await refreshWaiting('c1'); });
      h.getWaiting.mockResolvedValue([]);
      await act(async () => { await admitEveryone('c1'); });
      expect(result.current.notices).toEqual(["Dana can't join", "Fay can't join"]);
    });

    it('gone drops the person silently', async () => {
      h.letInAll.mockResolvedValue(res([dana, 'gone'], [eli, 'ok'], [fay, 'ok']));
      const result = state('c1');
      await act(async () => { await refreshWaiting('c1'); });
      h.getWaiting.mockResolvedValue([]);
      await act(async () => { await admitEveryone('c1'); });
      expect(result.current.notices).toEqual([]);
      expect(result.current.people).toHaveLength(0);
    });

    it('a thrown batch (rolled back on the server) says the list could not be updated, once, and keeps everyone', async () => {
      h.letInAll.mockRejectedValue(new Error('offline'));
      const onAdmitted = vi.fn();
      const result = state('c1');
      await act(async () => { await refreshWaiting('c1'); });
      await act(async () => { await admitEveryone('c1', onAdmitted); });
      expect(result.current.notices).toEqual(["Couldn't update the list. Please try again."]);
      expect(result.current.people).toHaveLength(3);
      expect(onAdmitted).not.toHaveBeenCalled();
    });
  });

  it('overlapping reads: the newest read wins, whichever resolves first', async () => {
    const result = state('c1');
    const pending: Array<(v: unknown[]) => void> = [];
    h.getWaiting.mockImplementation(() => new Promise((r) => { pending.push(r); }));
    let older: Promise<void> = Promise.resolve();
    let newer: Promise<void> = Promise.resolve();
    act(() => { older = refreshWaiting('c1'); });
    act(() => { newer = refreshWaiting('c1'); });
    await act(async () => { pending[1]([dana]); await newer; }); // the newer read answers first with a knock
    expect(result.current.people).toHaveLength(1);
    await act(async () => { pending[0]([]); await older; }); // the older, slower read says empty: it must not roll back
    expect(result.current.people).toHaveLength(1);
    expect(takeUnannounced('c1')).toHaveLength(1);
  });

  it('overlapping reads, reverse order: the older answer arriving last or first never beats the newer', async () => {
    const result = state('c1');
    const pending: Array<(v: unknown[]) => void> = [];
    h.getWaiting.mockImplementation(() => new Promise((r) => { pending.push(r); }));
    let older: Promise<void> = Promise.resolve();
    let newer: Promise<void> = Promise.resolve();
    act(() => { older = refreshWaiting('c1'); });
    act(() => { newer = refreshWaiting('c1'); });
    await act(async () => { pending[0]([dana]); await older; }); // the older answers first: dropped, a newer read is in flight
    expect(result.current.people).toHaveLength(0);
    await act(async () => { pending[1]([]); await newer; });
    expect(result.current.people).toHaveLength(0);
  });

  it('a failed Deny keeps the person and says the list could not be updated', async () => {
    h.declineAsk.mockRejectedValue(new Error('offline'));
    const result = state('c1');
    await act(async () => { await refreshWaiting('c1'); });
    const out = await act(async () => denyPerson('c1', dana));
    expect(out).toBe('failed');
    expect(result.current.people).toHaveLength(1);
    expect(result.current.notices).toEqual(["Couldn't update the list. Please try again."]);
  });

  it('clearing a meeting that is still being read forgets its list and announced people, and drops a read in flight', async () => {
    const { result } = renderHook(() => useMeetingWaiting('c1', true)); // a live reader keeps the entry, as a hosted call does
    await act(async () => {});
    expect(result.current.people).toHaveLength(1);
    expect(takeUnannounced('c1')).toHaveLength(1);
    let finish: (v: unknown[]) => void = () => undefined;
    h.getWaiting.mockReturnValueOnce(new Promise((r) => { finish = r; }));
    let slow: Promise<void> = Promise.resolve();
    act(() => { slow = refreshWaiting('c1'); });
    act(() => clearMeetingWaiting('c1'));
    expect(result.current.people).toHaveLength(0);
    await act(async () => { finish([dana]); await slow; });
    expect(result.current.people).toHaveLength(0); // the stale read did not bring the knock back
    h.getWaiting.mockResolvedValue([dana]);
    await act(async () => { await refreshWaiting('c1'); });
    expect(takeUnannounced('c1')).toHaveLength(1); // announced was forgotten: the next call pops up once
  });

  it('takeUnannounced returns each person once, and again after they leave and come back', async () => {
    state('c1');
    await act(async () => { await refreshWaiting('c1'); });
    expect(takeUnannounced('c1').map((x) => x.profileId)).toEqual(['p1']);
    expect(takeUnannounced('c1')).toEqual([]);
    h.getWaiting.mockResolvedValue([]);
    await act(async () => { await refreshWaiting('c1'); });
    h.getWaiting.mockResolvedValue([dana]);
    await act(async () => { await refreshWaiting('c1'); });
    expect(takeUnannounced('c1').map((x) => x.profileId)).toEqual(['p1']);
  });
});
