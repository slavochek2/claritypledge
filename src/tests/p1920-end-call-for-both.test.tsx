/**
 * P1920: the red button ends a one-to-one call for both.
 * The REAL useDirectEnd (leaveDirect, hangUpDirect, useLeavesOnly) driven through the REAL useStartRoom (D3: starting a
 * group, event or meeting call ends the one-on-one you are in), with only the network (respondCall), the recording read
 * and the end tone mocked. Reason per caller: 'hang-up' and 'switch' send one hang_up while the other person is here,
 * 'decline' sends none.
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ respondCall: vi.fn(), getLiveRecording: vi.fn() }));
vi.mock('@/app/data/chat-calls', async (orig) => ({ ...(await orig<object>()), respondCall: (...a: unknown[]) => h.respondCall(...a) }));
vi.mock('@/app/data/call-recordings', async (orig) => ({ ...(await orig<object>()), getLiveRecording: (...a: unknown[]) => h.getLiveRecording(...a) }));
vi.mock('@/app/data/chat-live-transcription', () => ({ getChatLiveTranscription: vi.fn().mockResolvedValue(null) }));
vi.mock('@/lib/calls/call-sounds', async (orig) => ({ ...(await orig<object>()), playEndTone: vi.fn() }));

import { useDirectEnd } from '@/app/contexts/use-direct-leave';
import { useStartRoom } from '@/app/contexts/use-start-room';
import type { DirectFlowDeps } from '@/app/contexts/direct-call-shared';
import type { HeldMedia } from '@/app/contexts/use-held-media';
import { playEndTone } from '@/lib/calls/call-sounds';
import type { CallFailure, CallStatus } from '@/lib/calls/use-call';

const ref = <T,>(current: T) => ({ current });

function mount(o: { status?: CallStatus; failure?: CallFailure | null; others?: boolean } = {}) {
  const directRef = ref<string | null>('d1');
  const awaiting = ref<'no' | 'started' | 'joining'>('no');
  const rejoined = ref<string | null>(null);
  const closeOutgoing = vi.fn();
  const start = vi.fn().mockResolvedValue(undefined);
  const attempt = ref(0);
  const hook = renderHook(() => {
    const d = { engineStatus: o.status ?? 'in-call', othersHere: o.others ?? true, engineFailure: o.failure ?? null } as unknown as DirectFlowDeps;
    const media = { releaseHeld: vi.fn(), preMutedRef: ref(false), setPreMuted: vi.fn() } as unknown as HeldMedia;
    const end = useDirectEnd(d, directRef, awaiting, vi.fn(), media, new Map(), vi.fn(() => false), vi.fn(), vi.fn(), rejoined);
    const room = useStartRoom('u1', attempt, closeOutgoing, end.api.leaveDirect, start);
    return { end, room };
  });
  return { hook, directRef, start, closeOutgoing };
}

beforeEach(() => {
  h.respondCall.mockReset().mockResolvedValue({ ok: true, state: { id: 'd1' } });
  h.getLiveRecording.mockReset().mockResolvedValue(null);
  vi.mocked(playEndTone).mockClear();
});

describe('P1920 D3: starting another call ends the one-on-one for both', () => {
  it('a confirmed start with the other person here sends exactly one hang-up, then starts the call', async () => {
    const { hook, directRef, start } = mount();
    await act(async () => { await hook.result.current.room.startRoom('group-1'); });
    expect(h.respondCall).toHaveBeenCalledTimes(1);
    expect(h.respondCall).toHaveBeenCalledWith('d1', 'hang_up');
    expect(directRef.current).toBeNull();
    expect(start).toHaveBeenCalledTimes(1);
  });

  // New (P1920 D3, founder decision 2026-12-26, metered-services rule 3's sixth exception): the start is the person's own
  // press, so the one-on-one's hang-up goes out even with the tab hidden by the time it is sent.
  // Round 11 (Gemini 2): the tab is hidden while the recording question is up, as the exception describes, and a failed
  // first try is retried only once the tab is shown.
  it('a start answered with the tab hidden: one hang-up at once, a failed try retried only once shown', async () => {
    const was = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    let state = 'visible';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
    h.getLiveRecording.mockResolvedValue({ id: 'rec-1' });
    h.respondCall.mockReset()
      .mockResolvedValueOnce({ ok: false, reason: 'failed' })
      .mockResolvedValue({ ok: true, state: { id: 'd1' } });
    try {
      const { hook, start } = mount();
      let done: Promise<void> = Promise.resolve();
      act(() => { done = hook.result.current.room.startRoom('group-1'); });
      await waitFor(() => expect(hook.result.current.room.joinNotice.ask).not.toBeNull());
      state = 'hidden';
      act(() => hook.result.current.room.joinNotice.answer(true));
      await act(async () => { await done; });
      expect(start).toHaveBeenCalledTimes(1);
      expect(h.respondCall.mock.calls).toEqual([['d1', 'hang_up']]); // round 12 (Codex 1): at once, not after a wait
      await act(async () => { await new Promise((r) => setTimeout(r, 1800)); }); // past the longest retry wait
      expect(h.respondCall.mock.calls).toEqual([['d1', 'hang_up']]);
      state = 'visible';
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
      await waitFor(() => expect(h.respondCall).toHaveBeenCalledTimes(2));
      await act(async () => { await new Promise((r) => setTimeout(r, 1800)); });
      expect(h.respondCall.mock.calls).toEqual([['d1', 'hang_up'], ['d1', 'hang_up']]);
    } finally {
      if (was) Object.defineProperty(document, 'visibilityState', was);
      else delete (document as unknown as Record<string, unknown>).visibilityState;
    }
  });
  it('a recording notice answered Join: the hang-up goes only after the answer', async () => {
    h.getLiveRecording.mockResolvedValue({ id: 'rec-1' });
    const { hook, start } = mount();
    let done: Promise<void> = Promise.resolve();
    act(() => { done = hook.result.current.room.startRoom('group-1'); });
    await waitFor(() => expect(hook.result.current.room.joinNotice.ask).not.toBeNull());
    expect(h.respondCall).not.toHaveBeenCalled();
    act(() => hook.result.current.room.joinNotice.answer(true));
    await act(async () => { await done; });
    expect(h.respondCall).toHaveBeenCalledTimes(1);
    expect(h.respondCall).toHaveBeenCalledWith('d1', 'hang_up');
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("a declined confirm sends no hang-up: declining the other call's notice keeps the one-on-one", async () => {
    h.getLiveRecording.mockResolvedValue({ id: 'rec-1' });
    const { hook, directRef, start, closeOutgoing } = mount();
    let done: Promise<void> = Promise.resolve();
    act(() => { done = hook.result.current.room.startRoom('group-1'); });
    await waitFor(() => expect(hook.result.current.room.joinNotice.ask).not.toBeNull());
    act(() => hook.result.current.room.joinNotice.answer(false));
    await act(async () => { await done; });
    expect(h.respondCall).not.toHaveBeenCalled();
    expect(directRef.current).toBe('d1');
    expect(closeOutgoing).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
  });

  it('a lost connection (before the let-go effect) is not hung up by a switch', async () => {
    const { hook, directRef } = mount({ status: 'failed', failure: 'connection_lost', others: false });
    directRef.current = 'd1'; // the render before the let-go effect ran
    await act(async () => { await hook.result.current.room.startRoom('group-1'); });
    expect(h.respondCall).not.toHaveBeenCalled();
  });
});

describe('P1920 reason per caller, through the real useDirectEnd', () => {
  it("'hang-up' with the other person here: one hang-up, 'ended'", async () => {
    const { hook } = mount();
    let r: string | undefined;
    await act(async () => { r = hook.result.current.end.api.leaveDirect('hang-up'); });
    expect(r).toBe('ended');
    expect(h.respondCall).toHaveBeenCalledTimes(1);
    expect(h.respondCall).toHaveBeenCalledWith('d1', 'hang_up');
    expect(vi.mocked(playEndTone)).toHaveBeenCalledTimes(1); // AC 1: the end sound on the presser's side too
  });
  // New (P1920 founder decision, metered-services rule 3's sixth exception): End call pressed in the floating window,
  // with the main tab hidden, sends its one hang-up at once rather than waiting for the tab.
  it("'hang-up' while the tab is hidden: the hang-up is sent at once", async () => {
    const was = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    try {
      const { hook } = mount();
      await act(async () => { hook.result.current.end.api.leaveDirect('hang-up'); });
      expect(h.respondCall).toHaveBeenCalledTimes(1);
      expect(h.respondCall).toHaveBeenCalledWith('d1', 'hang_up');
    } finally {
      if (was) Object.defineProperty(document, 'visibilityState', was);
      else delete (document as unknown as Record<string, unknown>).visibilityState;
    }
  });
  // Review round 9 (Gemini 2): the exception covers one request per press. A failed first try while hidden is not tried
  // again until the tab is shown.
  it("'hang-up' while the tab is hidden: a failed try is retried only once the tab is shown", async () => {
    const was = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    let state = 'hidden';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
    h.respondCall.mockReset()
      .mockResolvedValueOnce({ ok: false, reason: 'failed' })
      .mockResolvedValue({ ok: true, state: { id: 'd1' } });
    try {
      const { hook } = mount();
      await act(async () => { hook.result.current.end.api.leaveDirect('hang-up'); });
      expect(h.respondCall.mock.calls).toEqual([['d1', 'hang_up']]); // round 12 (Codex 1): at once, not after a wait
      await act(async () => { await new Promise((r) => setTimeout(r, 1800)); }); // past the longest retry wait (1.5 s)
      expect(h.respondCall).toHaveBeenCalledTimes(1);
      state = 'visible';
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
      await waitFor(() => expect(h.respondCall).toHaveBeenCalledTimes(2));
      await act(async () => { await new Promise((r) => setTimeout(r, 1800)); }); // review round 10 (Codex 4): nothing more follows
      expect(h.respondCall.mock.calls).toEqual([['d1', 'hang_up'], ['d1', 'hang_up']]);
    } finally {
      if (was) Object.defineProperty(document, 'visibilityState', was);
      else delete (document as unknown as Record<string, unknown>).visibilityState;
    }
  });
  it("'decline' with the other person here: this tab only leaves, no hang-up", async () => {
    const { hook, directRef } = mount();
    let r: string | undefined;
    await act(async () => { r = hook.result.current.end.api.leaveDirect('decline'); });
    expect(r).toBe('left');
    expect(h.respondCall).not.toHaveBeenCalled();
    expect(directRef.current).toBeNull();
  });
  it("page close (leavesOnly with no argument) keeps P1793's rule: only leaves with the other person here (D2)", () => {
    const { hook } = mount();
    expect(hook.result.current.end.leavesOnly()).toBe(true);
    expect(hook.result.current.end.leavesOnly(true)).toBe(false);
  });
});
