/**
 * P1793: the red button leaves every call. remoteGoneOf, useLeavesOnly, useDirectLeave (leave, lost connection, rejoin)
 * and what page close hangs up.
 */
import { renderHook } from '@testing-library/react';
import { DisconnectReason } from 'livekit-client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ respondCallOnUnload: vi.fn() }));
vi.mock('@/app/data/chat-calls', async (orig) => ({ ...(await orig<object>()), respondCallOnUnload: (...a: unknown[]) => h.respondCallOnUnload(...a) }));

import { remoteGoneOf } from '@/lib/calls/call-join';
import { useDirectLeave, useLeavesOnly } from '@/app/contexts/use-direct-leave';
import { usePageCloseEnds } from '@/app/contexts/use-call-unload';
import type { CallFailure, CallStatus } from '@/lib/calls/use-call';

const ref = <T,>(current: T) => ({ current });

describe('P1793 remoteGoneOf', () => {
  it('the other pressed Leave or closed the page: not dropped, identity kept', () => {
    expect(remoteGoneOf('u2', DisconnectReason.CLIENT_INITIATED)).toEqual({ identity: 'u2', dropped: false });
  });
  it('any other reason reads as dropped', () => {
    expect(remoteGoneOf('u2', DisconnectReason.SERVER_SHUTDOWN)).toEqual({ identity: 'u2', dropped: true });
    expect(remoteGoneOf('u2', DisconnectReason.PARTICIPANT_REMOVED).dropped).toBe(true);
  });
  it('no reason reads as dropped', () => {
    expect(remoteGoneOf('u2', undefined)).toEqual({ identity: 'u2', dropped: true });
  });
});

describe('P1793 useLeavesOnly', () => {
  const answer = (o: { direct?: string | null; awaiting?: 'no' | 'started' | 'joining'; status?: CallStatus; others?: boolean } = {}) => {
    const { direct = 'd1', awaiting = 'no', status = 'in-call', others = true } = o;
    return renderHook(() => useLeavesOnly(ref(direct), ref(awaiting), status, others)).result.current();
  };
  it('true with the call, the join finished, in the call and others here', () => {
    expect(answer()).toBe(true);
  });
  // Test changed (review round 1, Opus 1): while reconnecting the engine has unwound everyone else, so the people seen
  // when this tab was last in the call decide, not the live tiles. The old assertion fed `others: true` while
  // reconnecting, a state the engine never produces.
  it('reconnecting: the others seen when last in the call decide', () => {
    const d = ref<string | null>('d1');
    const a = ref<'no' | 'started' | 'joining'>('no');
    const { result, rerender } = renderHook((p: { status: CallStatus; others: boolean }) => useLeavesOnly(d, a, p.status, p.others), { initialProps: { status: 'in-call' as CallStatus, others: true } });
    rerender({ status: 'reconnecting', others: false });
    expect(result.current()).toBe(true);
    const alone = renderHook((p: { status: CallStatus; others: boolean }) => useLeavesOnly(d, a, p.status, p.others), { initialProps: { status: 'in-call' as CallStatus, others: false } });
    alone.rerender({ status: 'reconnecting', others: false });
    expect(alone.result.current()).toBe(false);
  });
  it('the memory is cleared outside a call: a later reconnect before any in-call render reads none (review round 2, Gemini 4)', () => {
    const d = ref<string | null>('d1');
    const a = ref<'no' | 'started' | 'joining'>('no');
    const { result, rerender } = renderHook((p: { status: CallStatus; others: boolean }) => useLeavesOnly(d, a, p.status, p.others), { initialProps: { status: 'in-call' as CallStatus, others: true } });
    rerender({ status: 'idle', others: false });
    rerender({ status: 'reconnecting', others: false });
    expect(result.current()).toBe(false);
  });
  it('a lost or taken-over connection only leaves, before the let-go effect runs (review round 7)', () => {
    const d = ref<string | null>('d1');
    const a = ref<'no' | 'started' | 'joining'>('no');
    const at = (failure: CallFailure | null) => renderHook(() => useLeavesOnly(d, a, 'failed', false, failure)).result.current();
    expect(at('connection_lost')).toBe(true);
    expect(at('taken_over')).toBe(true);
    expect(at('removed')).toBe(false); // control: any other failure is not a let-go
  });
  it('false with no direct call', () => { expect(answer({ direct: null })).toBe(false); });
  it('false while the join is under way', () => {
    expect(answer({ awaiting: 'started' })).toBe(false);
    expect(answer({ awaiting: 'joining' })).toBe(false);
  });
  it('false when the status is not in the call', () => {
    expect(answer({ status: 'joining' })).toBe(false);
    expect(answer({ status: 'failed' })).toBe(false);
  });
  it('false with nobody else here', () => { expect(answer({ others: false })).toBe(false); });
  it('reads the live value at call time', () => {
    const d = ref<string | null>('d1');
    const a = ref<'no' | 'started' | 'joining'>('no');
    const { result, rerender } = renderHook((p: { others: boolean }) => useLeavesOnly(d, a, 'in-call', p.others), { initialProps: { others: false } });
    const check = result.current;
    expect(check()).toBe(false);
    rerender({ others: true });
    expect(check()).toBe(true);
  });
});

describe('P1793 useDirectLeave', () => {
  function mount(o: { direct?: string | null; leavesOnly?: boolean; awaiting?: 'no' | 'started' | 'joining'; status?: CallStatus; failure?: CallFailure | null; rejoined?: string | null } = {}) {
    const deps = {
      directRef: ref<string | null>(o.direct === undefined ? 'd1' : o.direct),
      awaiting: ref<'no' | 'started' | 'joining'>(o.awaiting ?? 'no'),
      rejoined: ref<string | null>(o.rejoined ?? null), dropJoin: vi.fn(() => true), releaseHeld: vi.fn(),
      setDirectCallId: vi.fn(), leavesOnly: vi.fn(() => o.leavesOnly ?? false), hangUpDirect: vi.fn(), connectTo: vi.fn(),
      preMutedRef: ref(false), setPreMuted: vi.fn(),
      engineStatus: o.status ?? ('in-call' as CallStatus), engineFailure: o.failure ?? null,
    };
    const hook = renderHook((d: typeof deps) => useDirectLeave(d), { initialProps: deps });
    return { deps, hook };
  }

  it('no direct call: none, and nothing is hung up', () => {
    const { deps, hook } = mount({ direct: null });
    expect(hook.result.current.leaveDirect()).toBe('none');
    expect(deps.hangUpDirect).not.toHaveBeenCalled();
  });
  it('alone in the call: the call ends for both with one hang-up', () => {
    const { deps, hook } = mount({ leavesOnly: false });
    expect(hook.result.current.leaveDirect()).toBe('ended');
    expect(deps.hangUpDirect).toHaveBeenCalledTimes(1);
  });
  it('the other is here: only this tab leaves, no hang-up, the call is let go of', () => {
    const { deps, hook } = mount({ leavesOnly: true });
    expect(hook.result.current.leaveDirect()).toBe('left');
    expect(deps.hangUpDirect).not.toHaveBeenCalled();
    expect(deps.directRef.current).toBeNull();
    expect(deps.setDirectCallId).toHaveBeenCalledWith(null);
  });

  it('a lost connection lets go of the call', () => {
    const { deps } = mount({ status: 'failed', failure: 'connection_lost' });
    expect(deps.directRef.current).toBeNull();
    expect(deps.setDirectCallId).toHaveBeenCalledWith(null);
  });
  it('another failure keeps the call', () => {
    const { deps } = mount({ status: 'failed', failure: 'ended' });
    expect(deps.directRef.current).toBe('d1');
    expect(deps.setDirectCallId).not.toHaveBeenCalled();
  });
  it('a lost connection during the join is the join\'s to settle', () => {
    const { deps } = mount({ status: 'failed', failure: 'connection_lost', awaiting: 'joining' });
    expect(deps.directRef.current).toBe('d1');
    expect(deps.setDirectCallId).not.toHaveBeenCalled();
  });

  it('Leave while a rejoin still connects drops that join and leaves, with no hang-up (review round 1, Opus 2)', () => {
    const { deps, hook } = mount({ rejoined: 'd1', awaiting: 'started' });
    expect(hook.result.current.leaveDirect()).toBe('left');
    expect(deps.hangUpDirect).not.toHaveBeenCalled();
    expect(deps.dropJoin).toHaveBeenCalled();
    expect(deps.releaseHeld).toHaveBeenCalled();
    expect(deps.directRef.current).toBeNull();
    expect(deps.rejoined.current).toBeNull();
  });
  it('a takeover by another tab lets go of the call with no hang-up (review round 1, Opus 5)', () => {
    const { deps } = mount({ status: 'failed', failure: 'taken_over' });
    expect(deps.directRef.current).toBeNull();
    expect(deps.setDirectCallId).toHaveBeenCalledWith(null);
    expect(deps.hangUpDirect).not.toHaveBeenCalled();
  });
  it('rejoinDirect joins that call as a takeover, muted as before', () => {
    const { deps, hook } = mount();
    deps.directRef.current = null; // Leave let go of the call (test changed, review round 1: a rejoin follows a Leave)
    hook.result.current.rejoinDirect('d1', 'c1', true);
    expect(deps.preMutedRef.current).toBe(true);
    expect(deps.setPreMuted).toHaveBeenCalledWith(true);
    expect(deps.connectTo).toHaveBeenCalledWith('d1', 'c1', false, true);
  });
  it('a second Rejoin press while that call is joining starts no second join (review round 1, GLM 2)', () => {
    const { deps, hook } = mount();
    deps.directRef.current = null;
    deps.connectTo.mockImplementation((id: string) => { deps.directRef.current = id; });
    hook.result.current.rejoinDirect('d1', 'c1', false);
    hook.result.current.rejoinDirect('d1', 'c1', false);
    expect(deps.connectTo).toHaveBeenCalledTimes(1);
  });
});

describe('P1793 page close', () => {
  beforeEach(() => h.respondCallOnUnload.mockReset().mockResolvedValue(undefined));
  function closePage(leavesOnly: boolean) {
    const m = {
      tokenRef: ref<string | null>('token'), outRef: ref(null), directRef: ref<string | null>('d1'), rejoined: ref<string | null>(null),
      leavesOnly: () => leavesOnly, leftRef: ref(null), owed: new Map(), ending: new Map(),
    };
    const { unmount } = renderHook(() => usePageCloseEnds(m));
    window.dispatchEvent(new Event('pagehide'));
    unmount();
  }
  it('in the call with the other person: closing the page hangs nothing up', () => {
    closePage(true);
    expect(h.respondCallOnUnload).not.toHaveBeenCalled();
  });
  it('control: otherwise closing the page hangs up the direct call', () => {
    closePage(false);
    expect(h.respondCallOnUnload).toHaveBeenCalledWith('d1', 'hang_up', 'token');
  });
});
