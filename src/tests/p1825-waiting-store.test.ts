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

  it('a read slower than the tick is never starved: the list shows and no second read starts while one is out', async () => {
    vi.useFakeTimers();
    h.getWaiting.mockImplementation(() => new Promise((r) => setTimeout(() => r([dana]), 5000)));
    const result = renderHook(() => useMeetingWaiting('c1', true)).result;
    await act(async () => { await vi.advanceTimersByTimeAsync(WAITING_POLL_MS + 100); }); // a tick passes while read 1 is out
    expect(h.getWaiting).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); }); // read 1 lands at 5 s
    expect(result.current.people).toHaveLength(1);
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

  // P1892: groups have no size limit; only a server from before the change still answers 'full'.
  it("an old server's full keeps the person and says the list could not be updated", async () => {
    h.letIn.mockResolvedValue('full');
    const result = state('c1');
    await act(async () => { await refreshWaiting('c1'); });
    await act(async () => { await admitPerson('c1', dana); });
    expect(result.current.people).toHaveLength(1);
    expect(result.current.notices).toEqual(["Couldn't update the list. Please try again."]);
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

  describe('readers (/finish round 5)', () => {
    const setVisibility = (v: 'visible' | 'hidden') => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
    afterEach(() => setVisibility('visible'));

    it('a mounted reader whose poll turns false keeps its people and notices after the call ends', async () => {
      h.letIn.mockResolvedValue('blocked');
      h.getWaiting.mockResolvedValue([dana, eli]);
      const hook = renderHook(({ poll }) => useMeetingWaiting('c1', poll), { initialProps: { poll: true } });
      await act(async () => { await refreshWaiting('c1'); });
      await act(async () => { await admitPerson('c1', dana); });
      expect(hook.result.current.people).toHaveLength(1);
      expect(hook.result.current.notices).toHaveLength(1);
      act(() => clearMeetingWaiting('c1')); // the hosted call ended while this reader still polls
      hook.rerender({ poll: false }); // then a hidden tab pauses polling: the reader is still mounted
      expect(hook.result.current.people).toHaveLength(1);
      expect(hook.result.current.notices).toHaveLength(1);
    });

    it('a chat-only reader that unmounts leaves nothing for the next reader', async () => {
      h.letIn.mockResolvedValue('blocked');
      h.getWaiting.mockResolvedValue([dana, eli]);
      const first = renderHook(() => useMeetingWaiting('c1', true));
      await act(async () => { await refreshWaiting('c1'); });
      await act(async () => { await admitPerson('c1', dana); });
      expect(first.result.current.people).toHaveLength(1);
      first.unmount();
      const fresh = renderHook(() => useMeetingWaiting('c1', false));
      expect(fresh.result.current.people).toEqual([]);
      expect(fresh.result.current.notices).toEqual([]);
    });

    it('two overlapping refused Admits leave both "can\'t join" notices', async () => {
      h.getWaiting.mockResolvedValue([dana, eli]);
      h.letIn.mockResolvedValue('blocked');
      const result = state('c1');
      await act(async () => { await refreshWaiting('c1'); });
      await act(async () => { await Promise.all([admitPerson('c1', dana), admitPerson('c1', eli)]); });
      expect(result.current.notices).toEqual(["Dana can't join", "Eli can't join"]);
    });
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

    it("an old server's full answers say the list could not be updated, once, and keep those people", async () => {
      h.letInAll.mockResolvedValue(res([dana, 'ok'], [eli, 'full'], [fay, 'full']));
      const result = state('c1');
      await act(async () => { await refreshWaiting('c1'); });
      h.getWaiting.mockResolvedValue([eli, fay]); // what the re-read after the batch sees
      await act(async () => { await admitEveryone('c1'); });
      expect(result.current.notices).toEqual(["Couldn't update the list. Please try again."]);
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
    await act(async () => { pending[1]!([dana]); await newer; }); // the newer read answers first with a knock
    expect(result.current.people).toHaveLength(1);
    await act(async () => { pending[0]!([]); await older; }); // the older, slower read says empty: it must not roll back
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
    await act(async () => { pending[0]!([dana]); await older; }); // the older answers first: dropped, a newer read is in flight
    expect(result.current.people).toHaveLength(0);
    await act(async () => { pending[1]!([]); await newer; });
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

  it('clearing a meeting another reader still polls keeps its list and notices but forgets announced people', async () => {
    // The old rule wiped the list here; the chat's own bar reads the same list, so ending the call must not empty it.
    h.letIn.mockResolvedValue('full');
    const { result } = renderHook(() => useMeetingWaiting('c1', true)); // a live reader, as the chat's bar is
    await act(async () => {});
    expect(takeUnannounced('c1')).toHaveLength(1);
    expect(takeUnannounced('c1')).toHaveLength(0);
    await act(async () => { await admitPerson('c1', dana); });
    expect(result.current.notices).toHaveLength(1);
    act(() => clearMeetingWaiting('c1'));
    expect(result.current.people.map((x) => x.profileId)).toEqual(['p1']);
    expect(result.current.notices).toHaveLength(1);
    expect(takeUnannounced('c1')).toHaveLength(1); // announced was reset: the next call pops up once
  });

  it('a list cleared while two readers poll goes when the last one stops: a fresh reader sees nothing before its first read', async () => {
    h.letIn.mockResolvedValue('full');
    const first = renderHook(() => useMeetingWaiting('c1', true));
    const second = renderHook(() => useMeetingWaiting('c1', true));
    await act(async () => {});
    await act(async () => { await admitPerson('c1', dana); }); // leaves a "full" notice next to Dana
    expect(first.result.current.people).toHaveLength(1);
    expect(first.result.current.notices).toHaveLength(1);
    act(() => clearMeetingWaiting('c1')); // the hosted call ended; readers remain
    first.unmount();
    expect(second.result.current.people).toHaveLength(1); // one reader left: the list stays for it
    second.unmount(); // the last reader stops
    const fresh = state('c1'); // not polling, so no read can fill it in
    expect(fresh.current.people).toEqual([]);
    expect(fresh.current.notices).toEqual([]);
  });

  // /finish round 7: a mounted reader keeps the list (see the paused-bar test below), so "no other reader" here means the
  // last one unmounts with the call before the clear.
  it('clearing a meeting with no other reader forgets its list, and a read in flight is dropped', async () => {
    const view = renderHook(() => useMeetingWaiting('c1', false));
    await act(async () => { await refreshWaiting('c1'); });
    expect(takeUnannounced('c1')).toHaveLength(1);
    let finish: (v: unknown[]) => void = () => undefined;
    h.getWaiting.mockReturnValueOnce(new Promise((r) => { finish = r; }));
    let slow: Promise<void> = Promise.resolve();
    act(() => { slow = refreshWaiting('c1'); });
    view.unmount();
    act(() => clearMeetingWaiting('c1'));
    const result = state('c1');
    expect(result.current.people).toHaveLength(0);
    await act(async () => { finish([dana]); await slow; });
    expect(result.current.people).toHaveLength(0); // the stale read did not bring the knock back
    h.getWaiting.mockResolvedValue([dana]);
    await act(async () => { await refreshWaiting('c1'); });
    expect(takeUnannounced('c1')).toHaveLength(1); // announced was forgotten: the next call pops up once
  });

  it('a call that ends while the chat bar is paused in a hidden tab keeps the bar\'s people and notices (/finish round 7)', async () => {
    h.letIn.mockResolvedValue('full');
    const bar = renderHook((p: { poll: boolean }) => useMeetingWaiting('c1', p.poll), { initialProps: { poll: true } });
    await act(async () => {});
    await act(async () => { await admitPerson('c1', dana); });
    bar.rerender({ poll: false }); // the tab is hidden: the bar stops polling but stays mounted
    act(() => clearMeetingWaiting('c1')); // the hosted call ends meanwhile
    expect(bar.result.current.people).toHaveLength(1);
    expect(bar.result.current.notices).toHaveLength(1);
  });

  describe('press follow-up reads and a press outliving its entry', () => {
    const setVisibility = (v: 'visible' | 'hidden') => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
    afterEach(() => setVisibility('visible'));

    it('Admit all re-reads once when the tab is visible and not at all when it was hidden meanwhile', async () => {
      for (const [vis, calls] of [['visible', 1], ['hidden', 0]] as const) {
        vi.clearAllMocks();
        resetMeetingWaitingStore();
        setVisibility('visible');
        h.getWaiting.mockResolvedValue([dana]);
        h.letInAll.mockResolvedValue([{ profile: 'p1', result: 'ok' }]);
        state('c1');
        await act(async () => { await refreshWaiting('c1'); });
        h.getWaiting.mockClear();
        let finish: (v: unknown[]) => void = () => undefined;
        h.letInAll.mockReturnValueOnce(new Promise((r) => { finish = r; }));
        let press: Promise<void> = Promise.resolve();
        act(() => { press = admitEveryone('c1'); });
        setVisibility(vis);
        await act(async () => { finish([{ profile: 'p1', result: 'ok' }]); await press; });
        expect(h.getWaiting).toHaveBeenCalledTimes(calls);
      }
    });

    it('onAdmitted fires for a single Admit only while the tab is visible', async () => {
      for (const [vis, calls] of [['visible', 1], ['hidden', 0]] as const) {
        resetMeetingWaitingStore();
        setVisibility('visible');
        h.letIn.mockResolvedValue('ok');
        state('c1');
        await act(async () => { await refreshWaiting('c1'); });
        let finish: (v: string) => void = () => undefined;
        h.letIn.mockReturnValueOnce(new Promise((r) => { finish = r; }));
        const onAdmitted = vi.fn();
        let press: Promise<unknown> = Promise.resolve();
        act(() => { press = admitPerson('c1', dana, onAdmitted); });
        setVisibility(vis);
        await act(async () => { finish('ok'); await press; });
        expect(onAdmitted).toHaveBeenCalledTimes(calls);
      }
    });

    it('onAdmitted fires for Admit all only while the tab is visible', async () => {
      for (const [vis, calls] of [['visible', 1], ['hidden', 0]] as const) {
        resetMeetingWaitingStore();
        setVisibility('visible');
        state('c1');
        await act(async () => { await refreshWaiting('c1'); });
        let finish: (v: unknown[]) => void = () => undefined;
        h.letInAll.mockReturnValueOnce(new Promise((r) => { finish = r; }));
        const onAdmitted = vi.fn();
        let press: Promise<void> = Promise.resolve();
        act(() => { press = admitEveryone('c1', onAdmitted); });
        setVisibility(vis);
        await act(async () => { finish([{ profile: 'p1', result: 'ok' }]); await press; });
        expect(onAdmitted).toHaveBeenCalledTimes(calls);
      }
    });

    it('a hidden tab makes no read after an Admit that came back gone', async () => {
      h.letIn.mockResolvedValue('gone');
      state('c1');
      await act(async () => { await refreshWaiting('c1'); });
      h.getWaiting.mockClear();
      setVisibility('hidden');
      await act(async () => { await admitPerson('c1', dana); });
      expect(h.getWaiting).not.toHaveBeenCalled();
    });

    it('an Admit all that outlives its entry writes nothing into a newer entry', async () => {
      const view = renderHook(() => useMeetingWaiting('c1', false));
      await act(async () => { await refreshWaiting('c1'); });
      let finishOld: (v: unknown[]) => void = () => undefined;
      h.letInAll.mockReturnValueOnce(new Promise((r) => { finishOld = r; }));
      let old: Promise<void> = Promise.resolve();
      act(() => { old = admitEveryone('c1'); });
      view.unmount(); // the last reader goes with the call
      act(() => clearMeetingWaiting('c1')); // no other reader: the entry is deleted
      const result = state('c1');
      await act(async () => { await refreshWaiting('c1'); }); // a new entry for the next call
      h.letInAll.mockReturnValueOnce(new Promise(() => undefined));
      act(() => { void admitEveryone('c1'); });
      expect(result.current.allBusy).toBe(true);
      await act(async () => { finishOld([{ profile: 'p1', result: 'blocked' }]); await old; });
      expect(result.current.allBusy).toBe(true); // the old batch did not clear the newer one's busy flag
      expect(result.current.notices).toEqual([]);
    });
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
