/**
 * @file p1711-direct-calls-hidden.test.tsx
 * @description P1711 D7, review round 1 (Codex 10): a hidden tab reads the person's calls only for an incoming call. The
 * first read and every resync wait until the tab is shown, and several resyncs while hidden make one read. An unknown
 * ringing call still reads at once, hidden or not (the incoming-call exception). The control: a visible tab reads on
 * mount and on each resync.
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatCall } from '@/app/data/chat-calls';

const h = vi.hoisted(() => ({
  read: vi.fn(),
  getCall: vi.fn(),
  resync: [] as Array<() => void>,
  call: [] as Array<(c: unknown) => void>,
}));
vi.mock('@/app/data/chat-calls', () => ({
  // Test changed, review round 57 (Codex 3): the read's cancel signal is passed through, so a test can see it cancelled.
  getMyCalls: (signal?: AbortSignal) => h.read(signal),
  // New (review round 66, Codex 1): a call a read no longer returns has its own row read for the end reason.
  getCall: (id: string, signal?: AbortSignal) => h.getCall(id, signal),
  onChatCall: (fn: (c: unknown) => void) => { h.call.push(fn); return () => {}; },
  onChatCallGone: () => () => {},
  onChatResync: (fn: () => void) => { h.resync.push(fn); return () => {}; },
}));

import { useDirectCalls } from '@/app/contexts/use-direct-calls';

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
}
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const resync = () => act(() => { h.resync.forEach((fn) => fn()); });
// Test changed, P1711 review round 2 (Codex 7): the ringing call now carries its ring deadline and no answer, which is
// what makes it an incoming ring; before, any unknown call read at once while hidden.
const ringing = { id: 'call-9', conversationId: 'c1', startedBy: 'u2', endedAt: null, ringUntil: '2026-11-25T10:00:30Z', answeredAt: null } as unknown as ChatCall;
const deliver = (c: ChatCall) => act(() => { h.call.forEach((fn) => fn(c)); });
// Test changed (review round 67, Codex 3): the hook now asks which calls this tab shows the end reason of. These tests
// keep the round 66 behaviour by answering "every call"; the reason tests below also answer "none".
const everyCall = () => true;

beforeEach(() => {
  h.read.mockReset().mockResolvedValue([]);
  h.getCall.mockReset().mockResolvedValue(null);
  h.resync.length = 0;
  h.call.length = 0;
});
afterEach(() => setVisibility('visible'));

describe('P1711 useDirectCalls in a hidden tab', () => {
  it('no read on mount or resync while hidden; one read when shown', async () => {
    setVisibility('hidden');
    renderHook(() => useDirectCalls('u1', () => {}, everyCall));
    await flush();
    resync();
    resync();
    await flush();
    expect(h.read).not.toHaveBeenCalled();
    act(() => setVisibility('visible'));
    await flush();
    expect(h.read).toHaveBeenCalledTimes(1);
  });

  it('an unknown ringing call reads at once even while hidden (the incoming-call exception)', async () => {
    setVisibility('hidden');
    renderHook(() => useDirectCalls('u1', () => {}, everyCall));
    await flush();
    act(() => { h.call.forEach((fn) => fn(ringing)); });
    await flush();
    expect(h.read).toHaveBeenCalledTimes(1);
  });

  it('control: a visible tab reads on mount and on each resync', async () => {
    setVisibility('visible');
    renderHook(() => useDirectCalls('u1', () => {}, everyCall));
    await flush();
    expect(h.read).toHaveBeenCalledTimes(1);
    resync();
    await flush();
    resync();
    await flush();
    expect(h.read).toHaveBeenCalledTimes(3);
  });

  // Review round 2 (Codex 7): while hidden, only a live, unanswered direct ring from someone else reads at once.
  describe('review round 2: what reads while hidden', () => {
    const hiddenMount = async () => {
      setVisibility('hidden');
      renderHook(() => useDirectCalls('u1', () => {}, everyCall));
      await flush();
    };
    it('a group call starting (no ring deadline) waits until the tab is shown', async () => {
      await hiddenMount();
      deliver({ ...ringing, ringUntil: null } as ChatCall);
      await flush();
      expect(h.read).not.toHaveBeenCalled();
      act(() => setVisibility('visible'));
      await flush();
      expect(h.read).toHaveBeenCalledTimes(1);
    });
    it('an already-answered direct call waits until the tab is shown', async () => {
      await hiddenMount();
      deliver({ ...ringing, answeredAt: '2026-11-25T10:00:05Z' } as ChatCall);
      await flush();
      expect(h.read).not.toHaveBeenCalled();
    });
    it('my own ring from another tab waits until the tab is shown', async () => {
      await hiddenMount();
      deliver({ ...ringing, startedBy: 'u1' } as ChatCall);
      await flush();
      expect(h.read).not.toHaveBeenCalled();
    });
    // Test changed, review round 3 (Gemini 8): two separate deliveries let the list re-render in between, so the second
    // was already a known call and the test passed without the dedupe. Both now arrive before the list updates (an INSERT
    // and the ringing report's UPDATE in one channel batch), which only the dedupe stops.
    it('the same incoming ring delivered twice reads once', async () => {
      await hiddenMount();
      act(() => { h.call.forEach((fn) => { fn(ringing); fn(ringing); }); });
      await flush();
      expect(h.read).toHaveBeenCalledTimes(1);
    });
  });

  // New (review round 53, Codex 1): a read asked for while one is out runs when it returns, and a hidden tab defers it
  // until shown, unless an incoming ring asked for it.
  describe('review round 53: the read queued behind one in flight', () => {
    // Test changed, review round 57 (Codex 2): a queued ring now stops counting once its answer deadline has passed, and
    // `ringing`'s deadline is a fixed date already behind today's clock. The clock is set inside its ring window, so these
    // tests still describe a live ring.
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-11-25T10:00:00Z'));
    });
    afterEach(() => vi.useRealTimers());
    const held = () => {
      let answer: (list: unknown[]) => void = () => undefined;
      h.read.mockImplementationOnce(() => new Promise((r) => { answer = r; }));
      return (list: unknown[] = []) => act(async () => { answer(list); await Promise.resolve(); await Promise.resolve(); });
    };
    it('a resync queued while a read is out, then the tab hidden: no read until the tab is shown', async () => {
      const finish = held();
      setVisibility('visible');
      renderHook(() => useDirectCalls('u1', () => {}, everyCall));
      await flush();
      resync(); // queued behind the mount read
      act(() => setVisibility('hidden'));
      await finish();
      expect(h.read, 'nothing more while hidden').toHaveBeenCalledTimes(1);
      act(() => setVisibility('visible'));
      await flush();
      expect(h.read).toHaveBeenCalledTimes(2);
    });
    it('control: an incoming ring queued while hidden reads as soon as the read before it returns', async () => {
      setVisibility('hidden');
      renderHook(() => useDirectCalls('u1', () => {}, everyCall));
      await flush();
      const finish = held();
      deliver(ringing); // the incoming-call exception: read #1, still out
      deliver({ ...ringing, id: 'call-10' } as ChatCall); // a second ring while it is out: queued
      await finish();
      expect(h.read).toHaveBeenCalledTimes(2);
    });
    // New (review round 54, Codex 2): a ring that arrives while the tab is shown and queues behind a read keeps its right to
    // read at once when the tab is hidden before that read returns.
    it('an incoming ring queued while shown, then the tab hidden: it still reads as soon as the read before it returns', async () => {
      const finish = held();
      setVisibility('visible');
      renderHook(() => useDirectCalls('u1', () => {}, everyCall));
      await flush();
      deliver(ringing); // queued behind the mount read
      act(() => setVisibility('hidden'));
      await finish();
      expect(h.read).toHaveBeenCalledTimes(2);
    });
    // New (review round 55, Codex 3): the queued read is for that ring; once the ring has ended, a hidden tab waits for it
    // like any other read.
    it('an incoming ring queued while shown that ends before the read before it returns: no read while hidden', async () => {
      const finish = held();
      setVisibility('visible');
      renderHook(() => useDirectCalls('u1', () => {}, everyCall));
      await flush();
      deliver(ringing); // queued behind the mount read
      act(() => setVisibility('hidden'));
      deliver({ ...ringing, endedAt: '2026-11-25T10:00:10Z' } as ChatCall); // the caller gave up
      await finish();
      expect(h.read, 'nothing while hidden').toHaveBeenCalledTimes(1);
      act(() => setVisibility('visible'));
      await flush();
      expect(h.read).toHaveBeenCalledTimes(2);
    });
    // New (review round 56, Codex 1): answered on another device, the call goes on but the ring is over.
    it('an incoming ring queued while shown that is answered elsewhere before the read returns: no read while hidden', async () => {
      const finish = held();
      setVisibility('visible');
      renderHook(() => useDirectCalls('u1', () => {}, everyCall));
      await flush();
      deliver(ringing);
      act(() => setVisibility('hidden'));
      deliver({ ...ringing, answeredAt: '2026-11-25T10:00:05Z' } as ChatCall);
      await finish();
      expect(h.read, 'nothing while hidden').toHaveBeenCalledTimes(1);
    });
    // New (review round 56, Gemini 4): of two rings queued behind one read, one still ringing keeps the read at once.
    it('two incoming rings queued, one ends: the other still reads as soon as the read before it returns', async () => {
      const finish = held();
      setVisibility('visible');
      renderHook(() => useDirectCalls('u1', () => {}, everyCall));
      await flush();
      deliver(ringing);
      deliver({ ...ringing, id: 'call-10' } as ChatCall);
      act(() => setVisibility('hidden'));
      deliver({ ...ringing, endedAt: '2026-11-25T10:00:10Z' } as ChatCall);
      await finish();
      expect(h.read).toHaveBeenCalledTimes(2);
    });
    // New (review round 56, Codex 2): an earlier account's read that answers late does not free the next account's guard.
    it('a read from the previous account that answers late does not let a second read overlap the current one', async () => {
      const finishA = held();
      setVisibility('visible');
      const view = renderHook(({ account }) => useDirectCalls(account, () => {}, everyCall), { initialProps: { account: 'u1' } });
      await flush();
      // Test changed, review round 58 (Codex 4): the new account's read is kept and settled at the end, so no pending read
      // outlives the test; the old account's read is checked cancelled (Gemini 3).
      const finishB = held(); // the new account's read, still out
      view.rerender({ account: 'u3' });
      await flush();
      expect(h.read).toHaveBeenCalledTimes(2);
      expect((h.read.mock.calls[0][0] as AbortSignal).aborted, 'the old account read is cancelled').toBe(true);
      await finishA();
      deliver(ringing); // would start a third read if the guard were freed
      await flush();
      expect(h.read).toHaveBeenCalledTimes(2);
      await finishB();
    });
    // New (review round 57, Codex 1): the answer arrives in the read the ring queued behind, not as its own event.
    it('an incoming ring the read before it returns as answered: no read while hidden', async () => {
      const finish = held();
      setVisibility('visible');
      renderHook(() => useDirectCalls('u1', () => {}, everyCall));
      await flush();
      deliver(ringing);
      act(() => setVisibility('hidden'));
      await finish([{ call: { ...ringing, answeredAt: '2026-11-25T10:00:05Z' }, clockOffsetMs: 0, callerName: null, callerAvatarUrl: null }]);
      expect(h.read, 'nothing while hidden').toHaveBeenCalledTimes(1);
    });
    // New (review round 57, Codex 2): the ring's answer deadline passed while the read before it was out.
    // Test changed, review round 58 (Codex 1): the read before it now returns the ring, so its deadline is judged on the
    // server's clock; a deadline seen only on this device's clock no longer counts (the test below).
    it('an incoming ring past its answer deadline when the read before it returns: no read while hidden', async () => {
      const finish = held();
      setVisibility('visible');
      renderHook(() => useDirectCalls('u1', () => {}, everyCall));
      await flush();
      deliver(ringing);
      act(() => setVisibility('hidden'));
      vi.setSystemTime(new Date('2026-11-25T10:00:31Z'));
      await finish([{ call: ringing, clockOffsetMs: 0, callerName: null, callerAvatarUrl: null }]);
      expect(h.read, 'nothing while hidden').toHaveBeenCalledTimes(1);
    });
    // New (review round 58, Codex 1): a ring known only from the live channel has no server clock yet. Past its deadline
    // on this device's clock (which may run fast), it still reads at once.
    it('an incoming ring past its deadline only on this device clock still reads as soon as the read before it returns', async () => {
      const finish = held();
      setVisibility('visible');
      renderHook(() => useDirectCalls('u1', () => {}, everyCall));
      await flush();
      deliver(ringing);
      act(() => setVisibility('hidden'));
      vi.setSystemTime(new Date('2026-11-25T10:00:31Z'));
      await finish(); // its snapshot predates the ring
      expect(h.read).toHaveBeenCalledTimes(2);
    });
    // New (review round 58, Codex 2, Gemini 1): unmounted with a read out and a ring queued behind it.
    // Test changed, review round 59 (Codex 3): the cancelled read answers with the ring ended, so a late answer that still
    // applied would report the end to `onEnd`.
    it('unmounted with a read out: the read is cancelled and the ring queued behind it reads nothing', async () => {
      const finish = held();
      const onEnd = vi.fn();
      setVisibility('visible');
      const view = renderHook(() => useDirectCalls('u1', onEnd, everyCall));
      await flush();
      deliver(ringing);
      view.unmount();
      expect((h.read.mock.calls[0][0] as AbortSignal).aborted, 'the open read is cancelled').toBe(true);
      await finish([{ call: { ...ringing, endedAt: '2026-11-25T10:00:05Z' }, clockOffsetMs: 0, callerName: null, callerAvatarUrl: null }]);
      expect(h.read).toHaveBeenCalledTimes(1);
      expect(onEnd, 'nothing of the cancelled read applies').not.toHaveBeenCalled();
    });
  });

  // New (review round 57, Codex 3, Gemini 3): a read that never answers is cancelled at its deadline, and a ring after it
  // reads at once.
  it('a read with no answer is cancelled at its deadline, and the next ring still reads', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    try {
      vi.setSystemTime(new Date('2026-11-25T10:00:00Z'));
      h.read.mockImplementationOnce(() => new Promise(() => {})); // never answers
      setVisibility('visible');
      renderHook(() => useDirectCalls('u1', () => {}, everyCall));
      await flush();
      const signal = h.read.mock.calls[0][0] as AbortSignal;
      expect(signal.aborted).toBe(false);
      await act(async () => { vi.advanceTimersByTime(10_000); });
      await flush();
      expect(signal.aborted, 'the stalled read is cancelled').toBe(true);
      deliver(ringing);
      await flush();
      expect(h.read).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

// New (P1711 review round 66, Codex 1): a read that no longer returns a call cannot say why it ended. The call's own row is
// read first, so an end at the hour still reaches onEnd with its reason (D8's message with OK), and the row event that
// arrives after it changes nothing.
describe('P1711 useDirectCalls: the reason of a call a read no longer returns', () => {
  const inCall = { id: 'call-5', conversationId: 'c1', startedBy: 'u1', endedAt: null, endReason: null, ringUntil: null, answeredAt: '2026-11-25T09:00:00Z' } as unknown as ChatCall;
  const mine = { call: inCall, clockOffsetMs: 0, callerName: null, callerAvatarUrl: null };
  const endedAtHour = { ...inCall, endedAt: '2026-11-25T10:00:00Z', endReason: 'hour' } as unknown as ChatCall;
  const settle = async () => { for (let i = 0; i < 4; i += 1) await flush(); };

  // Test changed (review round 67): returns the hook, so a test can unmount it or switch the account, and takes which
  // calls need a reason.
  async function knowTheCall(onEnd: (c: ChatCall) => void, needsReason: (id: string) => boolean = everyCall) {
    h.read.mockResolvedValueOnce([mine]).mockResolvedValue([]);
    setVisibility('visible');
    const view = renderHook(({ account }) => useDirectCalls(account, onEnd, needsReason), { initialProps: { account: 'u1' } });
    await settle();
    return view;
  }
  /** A row read that answers only when the test says so. */
  function heldRow() {
    let answer: (row: ChatCall | null) => void = () => {};
    h.getCall.mockImplementationOnce(() => new Promise<ChatCall | null>((r) => { answer = r; }));
    return async (row: ChatCall | null) => { answer(row); await settle(); };
  }
  const rowSignal = () => h.getCall.mock.calls[0][1] as AbortSignal;

  it('the read comes first: the row is read and the end carries its reason', async () => {
    const onEnd = vi.fn();
    h.getCall.mockResolvedValue(endedAtHour);
    await knowTheCall(onEnd);
    resync();
    await settle();
    expect(h.getCall).toHaveBeenCalledTimes(1);
    expect(h.getCall.mock.calls[0][0]).toBe('call-5');
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onEnd.mock.calls[0][0].endReason).toBe('hour');
    deliver(endedAtHour);
    await settle();
    expect(onEnd, 'the late row event changes nothing').toHaveBeenCalledTimes(1);
  });

  it('a row that cannot be read still ends the call, with no reason', async () => {
    const onEnd = vi.fn();
    h.getCall.mockResolvedValue(null);
    await knowTheCall(onEnd);
    resync();
    await settle();
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onEnd.mock.calls[0][0].endedAt).toBeTruthy();
    expect(onEnd.mock.calls[0][0].endReason).toBeNull();
  });

  it('a hidden tab (an incoming ring read) ends it at once and reads nothing more', async () => {
    const onEnd = vi.fn();
    await knowTheCall(onEnd);
    setVisibility('hidden');
    deliver(ringing);
    await settle();
    expect(h.getCall).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onEnd.mock.calls[0][0].endReason).toBeNull();
  });

  // New (review round 67, Codex 3): a call whose reason this tab does not show (a group call in another chat) ends at once,
  // so one read cannot send a row read for every call that ended in the person's chats.
  it('a call this tab shows no reason for ends at once, with no row read', async () => {
    const onEnd = vi.fn();
    await knowTheCall(onEnd, () => false);
    resync();
    await settle();
    expect(h.getCall).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  // New (review round 67, Codex 1): the tab is hidden while the row read is out, and an incoming ring's read again finds
  // the call gone. The read already out still gives the reason.
  it('a row read already out keeps the reason when a hidden-tab read finds the call gone again', async () => {
    const onEnd = vi.fn();
    const answer = heldRow();
    await knowTheCall(onEnd);
    resync();
    await settle();
    setVisibility('hidden');
    deliver(ringing);
    await settle();
    expect(onEnd, 'not ended without its reason').not.toHaveBeenCalled();
    await answer(endedAtHour);
    expect(h.getCall).toHaveBeenCalledTimes(1);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onEnd.mock.calls[0][0].endReason).toBe('hour');
  });

  // New (review round 67, Gemini 2, Codex 4): the row event arrives before the row read answers.
  it('the row event first: the end carries its reason, the row read is cancelled and its answer ignored', async () => {
    const onEnd = vi.fn();
    const answer = heldRow();
    await knowTheCall(onEnd);
    resync();
    await settle();
    deliver(endedAtHour);
    await settle();
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onEnd.mock.calls[0][0].endReason).toBe('hour');
    expect(rowSignal().aborted, 'the row read is cancelled').toBe(true);
    await answer(null);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  // New (review round 67, Gemini 3, Codex 4): unmounted, or another account, with the row read out.
  it('unmounted with the row read out: it is cancelled and nothing applies', async () => {
    const onEnd = vi.fn();
    const answer = heldRow();
    const view = await knowTheCall(onEnd);
    resync();
    await settle();
    view.unmount();
    expect(rowSignal().aborted).toBe(true);
    await answer(endedAtHour);
    expect(onEnd).not.toHaveBeenCalled();
  });

  it('another account with the row read out: it is cancelled and nothing applies', async () => {
    const onEnd = vi.fn();
    const answer = heldRow();
    const view = await knowTheCall(onEnd);
    resync();
    await settle();
    view.rerender({ account: 'u3' });
    await settle();
    expect(rowSignal().aborted).toBe(true);
    await answer(endedAtHour);
    expect(onEnd).not.toHaveBeenCalled();
  });

  it('a row read with no answer is cancelled at its deadline, and the call ends with no reason', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const onEnd = vi.fn();
      h.getCall.mockImplementationOnce(() => new Promise(() => {})); // never answers
      await knowTheCall(onEnd);
      resync();
      await settle();
      expect(onEnd).not.toHaveBeenCalled();
      await act(async () => { vi.advanceTimersByTime(10_000); });
      await settle();
      expect(rowSignal().aborted).toBe(true);
      expect(onEnd).toHaveBeenCalledTimes(1);
      expect(onEnd.mock.calls[0][0].endReason).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
