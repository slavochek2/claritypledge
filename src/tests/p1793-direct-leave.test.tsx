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
    // Test changed (P1920): the departure carries when it was seen.
    expect(remoteGoneOf('u2', DisconnectReason.CLIENT_INITIATED, 7)).toEqual({ identity: 'u2', dropped: false, at: 7 });
  });
  it('any other reason reads as dropped', () => {
    expect(remoteGoneOf('u2', DisconnectReason.SERVER_SHUTDOWN, 7)).toEqual({ identity: 'u2', dropped: true, at: 7 });
    expect(remoteGoneOf('u2', DisconnectReason.PARTICIPANT_REMOVED).dropped).toBe(true);
  });
  it('no reason reads as dropped', () => {
    expect(remoteGoneOf('u2', undefined, 7)).toEqual({ identity: 'u2', dropped: true, at: 7 });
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
  // New (P1920 D2/Requirement 3): a red-button press or a switch passes endsForBoth: only the let-go of a lost or
  // taken-over connection keeps the call going; a plain call (page close, D2) keeps P1793's whole rule.
  it('P1920: endsForBoth is true only for a failed lost or taken-over connection; no argument is unchanged', () => {
    const d = ref<string | null>('d1');
    const a = ref<'no' | 'started' | 'joining'>('no');
    const inCallWithOthers = renderHook(() => useLeavesOnly(d, a, 'in-call', true)).result.current;
    expect(inCallWithOthers()).toBe(true); // page close: unchanged
    expect(inCallWithOthers(true)).toBe(false); // the red button ends it for both even with the other here
    const reconnecting = renderHook((p: { status: CallStatus }) => useLeavesOnly(d, a, p.status, true), { initialProps: { status: 'in-call' as CallStatus } });
    reconnecting.rerender({ status: 'reconnecting' });
    expect(reconnecting.result.current()).toBe(true);
    expect(reconnecting.result.current(true)).toBe(false);
    const failed = (failure: CallFailure | null) => renderHook(() => useLeavesOnly(d, a, 'failed', false, failure)).result.current;
    expect(failed('connection_lost')(true)).toBe(true);
    expect(failed('taken_over')(true)).toBe(true);
    expect(failed('removed')(true)).toBe(false); // control: any other failure is not a let-go
    expect(failed('connection_lost')()).toBe(true); // no argument: unchanged
    expect(failed('removed')()).toBe(false);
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
    expect(hook.result.current.leaveDirect('hang-up')).toBe('none');
    expect(deps.hangUpDirect).not.toHaveBeenCalled();
  });
  it('alone in the call: the call ends for both with one hang-up', () => {
    const { deps, hook } = mount({ leavesOnly: false });
    expect(hook.result.current.leaveDirect('hang-up')).toBe('ended');
    expect(deps.hangUpDirect).toHaveBeenCalledTimes(1);
  });
  // Test changed (P1920): the 'decline' departure keeps P1793's rule: only this tab goes while the other is here.
  it('decline with the other here: only this tab leaves, no hang-up, the call is let go of', () => {
    const { deps, hook } = mount({ leavesOnly: true });
    expect(hook.result.current.leaveDirect('decline')).toBe('left');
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

  // Test changed (P1920): `rejoined` set without rejoinDirect is a join into a call answered elsewhere (D8): the press
  // drops only the join. (A press during this tab's own Rejoin ends the call: see the P1920 cases below.)
  it('a press while a takeover join (D8) still connects drops that join and leaves, with no hang-up (review round 1, Opus 2)', () => {
    const { deps, hook } = mount({ rejoined: 'd1', awaiting: 'started' });
    expect(hook.result.current.leaveDirect('hang-up')).toBe('left');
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

// New (P1920): the departure rule with the REAL useLeavesOnly wired into useDirectLeave, as useDirectEnd wires them.
describe('P1920 leaveDirect by departure', () => {
  type P = { status: CallStatus; failure: CallFailure | null; others: boolean };
  function wired(o: { status?: CallStatus; failure?: CallFailure | null; others?: boolean; direct?: string | null; awaiting?: 'no' | 'started' | 'joining'; rejoined?: string | null } = {}) {
    const deps = {
      directRef: ref<string | null>(o.direct === undefined ? 'd1' : o.direct),
      awaiting: ref<'no' | 'started' | 'joining'>(o.awaiting ?? 'no'),
      rejoined: ref<string | null>(o.rejoined ?? null), dropJoin: vi.fn(() => true), releaseHeld: vi.fn(),
      setDirectCallId: vi.fn(), hangUpDirect: vi.fn(), connectTo: vi.fn(),
      preMutedRef: ref(false), setPreMuted: vi.fn(),
    };
    const hook = renderHook((p: P) => {
      const leavesOnly = useLeavesOnly(deps.directRef, deps.awaiting, p.status, p.others, p.failure);
      return useDirectLeave({ ...deps, leavesOnly, engineStatus: p.status, engineFailure: p.failure });
    }, { initialProps: { status: o.status ?? 'in-call', failure: o.failure ?? null, others: o.others ?? true } as P });
    return { deps, hook };
  }

  it('hang-up with the other person here ends the call for both: one hang-up', () => {
    const { deps, hook } = wired();
    expect(hook.result.current.leaveDirect('hang-up')).toBe('ended');
    expect(deps.hangUpDirect).toHaveBeenCalledTimes(1);
  });
  it('switch with the other person here ends the call for both: one hang-up', () => {
    const { deps, hook } = wired();
    expect(hook.result.current.leaveDirect('switch')).toBe('ended');
    expect(deps.hangUpDirect).toHaveBeenCalledTimes(1);
  });
  it('decline with the other person here only leaves, no hang-up (P1793, unchanged)', () => {
    const { deps, hook } = wired();
    expect(hook.result.current.leaveDirect('decline')).toBe('left');
    expect(deps.hangUpDirect).not.toHaveBeenCalled();
    expect(deps.directRef.current).toBeNull();
  });
  it('decline with nobody else here ends the call for both (P1793, unchanged)', () => {
    const { deps, hook } = wired({ others: false });
    expect(hook.result.current.leaveDirect('decline')).toBe('ended');
    expect(deps.hangUpDirect).toHaveBeenCalledTimes(1);
  });
  it('system (Android or a headset, P1963) follows the decline rule: only leaves while the other person is here', () => {
    const here = wired();
    expect(here.hook.result.current.leaveDirect('system')).toBe('left');
    expect(here.deps.hangUpDirect).not.toHaveBeenCalled();
    expect(here.deps.directRef.current).toBeNull();
    const alone = wired({ others: false });
    expect(alone.hook.result.current.leaveDirect('system')).toBe('ended');
    expect(alone.deps.hangUpDirect).toHaveBeenCalledTimes(1);
  });
  it.each(['hang-up', 'switch'] as const)('%s in the render before the let-go effect of a lost or taken-over connection sends no hang-up', (departure) => {
    for (const failure of ['connection_lost', 'taken_over'] as const) {
      const { deps, hook } = wired({ status: 'failed', failure, others: false });
      deps.directRef.current = 'd1'; // the render before the effect ran
      expect(hook.result.current.leaveDirect(departure), failure).toBe('left');
      expect(deps.hangUpDirect, failure).not.toHaveBeenCalled();
    }
  });
  it.each(['hang-up', 'switch'] as const)('control: %s after another failure (removed) hangs up', (departure) => {
    const { deps, hook } = wired({ status: 'failed', failure: 'removed', others: false });
    expect(hook.result.current.leaveDirect(departure)).toBe('ended');
    expect(deps.hangUpDirect).toHaveBeenCalledTimes(1);
  });

  describe('a join under way', () => {
    // Mimics the real connectTo: it marks the call joined and rejoined.
    const own = () => {
      const w = wired({ direct: null, status: 'joining', others: false });
      w.deps.connectTo.mockImplementation((id: string) => { w.deps.directRef.current = id; w.deps.rejoined.current = id; w.deps.awaiting.current = 'started'; });
      return w;
    };
    it('this tab\'s own Rejoin still connecting: hang-up ends the call for both', () => {
      const { deps, hook } = own();
      hook.result.current.rejoinDirect('d1', 'conv', false);
      expect(hook.result.current.leaveDirect('hang-up')).toBe('ended');
      expect(deps.hangUpDirect).toHaveBeenCalledTimes(1);
      expect(deps.rejoined.current).toBeNull();
    });
    it('a takeover join started elsewhere (D8) still connecting: hang-up drops only the join', () => {
      const { deps, hook } = wired({ rejoined: 'd1', awaiting: 'started', status: 'joining', others: false });
      expect(hook.result.current.leaveDirect('hang-up')).toBe('left');
      expect(deps.hangUpDirect).not.toHaveBeenCalled();
      expect(deps.dropJoin).toHaveBeenCalled();
    });
    // P1963: Call after a system hang-up joins the same call back, which is this person's own, not another device's.
    it.each(['hang-up', 'switch'] as const)('back into the call the phone took this person out of, still connecting: %s ends it for both', (departure) => {
      const { deps, hook } = wired();
      hook.result.current.leaveDirect('system');
      hook.rerender({ status: 'idle', failure: null, others: false });
      Object.assign(deps.directRef, { current: 'd1' });
      Object.assign(deps.rejoined, { current: 'd1' });
      deps.awaiting.current = 'started';
      hook.rerender({ status: 'joining', failure: null, others: false });
      expect(hook.result.current.leaveDirect(departure)).toBe('ended');
      expect(deps.hangUpDirect).toHaveBeenCalledTimes(1);
    });
    it('once back in that call it is forgotten: a later takeover join (D8) is only dropped', () => {
      const { deps, hook } = wired();
      hook.result.current.leaveDirect('system');
      Object.assign(deps.directRef, { current: 'd1' });
      hook.rerender({ status: 'joining', failure: null, others: false });
      hook.rerender({ status: 'in-call', failure: null, others: true });
      hook.rerender({ status: 'joining', failure: null, others: false });
      Object.assign(deps.rejoined, { current: 'd1' });
      expect(hook.result.current.leaveDirect('hang-up')).toBe('left');
      expect(deps.hangUpDirect).not.toHaveBeenCalled();
    });
    it.each([['another one-to-one', 'd2'], ['a group call', null]] as const)('%s in between does not make it forgotten: hang-up on the way back still ends it for both', (_name, between) => {
      const { deps, hook } = wired();
      hook.result.current.leaveDirect('system');
      Object.assign(deps.directRef, { current: between });
      hook.rerender({ status: 'joining', failure: null, others: false });
      hook.rerender({ status: 'in-call', failure: null, others: true });
      hook.rerender({ status: 'idle', failure: null, others: false });
      Object.assign(deps.directRef, { current: 'd1' });
      Object.assign(deps.rejoined, { current: 'd1' });
      hook.rerender({ status: 'joining', failure: null, others: false });
      expect(hook.result.current.leaveDirect('hang-up')).toBe('ended');
      expect(deps.hangUpDirect).toHaveBeenCalledTimes(1);
    });
    it.each(['decline', 'system'] as const)('own Rejoin then %s: only the join is dropped, no hang-up', (departure) => {
      const { deps, hook } = own();
      hook.result.current.rejoinDirect('d1', 'conv', false);
      expect(hook.result.current.leaveDirect(departure)).toBe('left');
      expect(deps.hangUpDirect).not.toHaveBeenCalled();
      expect(deps.dropJoin).toHaveBeenCalled();
    });
    it('an own Rejoin that reached in-call is forgotten: a later takeover join is not mistaken for it', () => {
      const { deps, hook } = own();
      hook.result.current.rejoinDirect('d1', 'conv', false);
      hook.rerender({ status: 'in-call', failure: null, others: false });
      deps.awaiting.current = 'no';
      deps.rejoined.current = null; // the join settled
      // a later takeover marks the call joined again, with no rejoinDirect
      deps.rejoined.current = 'd1';
      deps.awaiting.current = 'started';
      expect(hook.result.current.leaveDirect('hang-up')).toBe('left');
      expect(deps.hangUpDirect).not.toHaveBeenCalled();
    });
    // New (review round 1, Gemini 1, 2): a Rejoin whose join ends back at idle (never in the call, never failed) is
    // forgotten too.
    it('an own Rejoin that went back to idle is forgotten: a later takeover join is not mistaken for it', () => {
      const { deps, hook } = own();
      hook.result.current.rejoinDirect('d1', 'conv', false);
      hook.rerender({ status: 'joining', failure: null, others: false });
      hook.rerender({ status: 'idle', failure: null, others: false });
      deps.rejoined.current = 'd1'; // a later takeover into the same call, with no rejoinDirect
      deps.awaiting.current = 'started';
      expect(hook.result.current.leaveDirect('hang-up')).toBe('left');
      expect(deps.hangUpDirect).not.toHaveBeenCalled();
    });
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
