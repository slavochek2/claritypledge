/**
 * P1847: a call the person just placed or accepted makes its join requests even while its window is hidden, all the way
 * through: the direct flow asks for the join, the pass request is sent, and the engine is joined. Everything else in a
 * hidden tab still waits (metered-services rule 3): a Rejoin, a group call, and any join not asked for this way.
 * Also: a join that fails is recorded with its reason and timing, and nothing else.
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatCall } from '@/app/data/chat-calls';
import { chatCallRow } from './helpers/p1711-call-fakes';

const h = vi.hoisted(() => ({
  listeners: new Set<(call: unknown) => void>(),
  ringCall: vi.fn(),
  respondCall: vi.fn(),
  getMyCalls: vi.fn(),
  acquireMic: vi.fn(),
  track: vi.fn(),
}));

vi.mock('@/app/data/chat-calls', () => ({
  ringCall: (...a: unknown[]) => h.ringCall(...a),
  respondCall: (...a: unknown[]) => h.respondCall(...a),
  respondCallOnUnload: vi.fn(),
  getCall: vi.fn().mockResolvedValue(null),
  getMyCalls: (...a: unknown[]) => h.getMyCalls(...a),
  onChatCall: (fn: (call: unknown) => void) => {
    h.listeners.add(fn);
    return () => { h.listeners.delete(fn); };
  },
  onChatCallGone: () => () => {},
  onChatResync: () => () => {},
}));
vi.mock('@/lib/audio/mic-owner', () => ({ onMicSwitch: () => () => undefined, acquireMic: () => h.acquireMic() }));
vi.mock('@/lib/calls/call-sounds', () => ({ playEndTone: vi.fn(), primeCallSound: vi.fn() }));
vi.mock('@/lib/device/is-ios', () => ({ isIOSDevice: () => false }));
vi.mock('@/lib/mixpanel', () => ({ analytics: { track: (...a: unknown[]) => h.track(...a) } }));

import { useDirectCallFlow } from '@/app/contexts/use-direct-call-flow';
import { EVEN_HIDDEN, requestCallPass, type InvokeOutcome } from '@/lib/calls/call-pass';
import type { CallFailure, CallStatus } from '@/lib/calls/use-call';
import { useReportJoinFailure } from '@/app/contexts/use-report-join-failure';

const T0 = Date.parse('2026-12-14T05:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();
const stream = () => ({ getTracks: () => [{ stop: vi.fn() }], getAudioTracks: () => [{ enabled: true }] }) as unknown as MediaStream;
const row = (over: Partial<ChatCall> = {}) => chatCallRow({ id: 'call1', startedBy: 'me', ringUntil: iso(T0 + 30_000), ...over });
const state = (call: ChatCall) => ({ call, clockOffsetMs: 0 });

function setVisibility(v: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
}
const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const emit = (call: ChatCall) => act(async () => { h.listeners.forEach((fn) => fn(call)); await vi.advanceTimersByTimeAsync(0); });

function mountFlow() {
  const d = {
    account: 'me', accessToken: 'token', busy: false, connect: vi.fn().mockResolvedValue(undefined),
    leaveEngine: vi.fn().mockResolvedValue(undefined), endedByServer: vi.fn().mockResolvedValue(undefined),
    engineStatus: 'idle' as const, engineFailure: null, othersHere: false, turnCameraOn: vi.fn().mockResolvedValue(undefined),
    cameraOn: false, muted: false, toggleMute: vi.fn(), quietEnd: vi.fn(),
  };
  const view = renderHook(() => useDirectCallFlow(d));
  return { d, flow: () => view.result.current };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  h.listeners.clear();
  h.track.mockReset();
  h.getMyCalls.mockReset().mockResolvedValue([]);
  h.ringCall.mockReset();
  h.respondCall.mockReset();
  h.acquireMic.mockReset().mockImplementation(() => Promise.resolve(stream()));
});
afterEach(() => {
  setVisibility('visible');
  vi.useRealTimers();
});

describe('P1847 the join of a call just placed or accepted does not wait for the window', () => {
  it('the caller switches away while it rings: the answer connects at once, with no read in the hidden tab', async () => {
    const s = mountFlow();
    h.ringCall.mockResolvedValue({ ok: true, status: 'ringing', state: state(row()) });
    act(() => s.flow().ring('c1', false));
    await flush();
    setVisibility('hidden');
    h.getMyCalls.mockClear();
    await emit(row({ rangAt: iso(T0 + 500), answeredAt: iso(T0 + 4000) }));
    expect(s.d.connect).toHaveBeenCalledTimes(1);
    expect(s.d.connect).toHaveBeenCalledWith('c1', { muted: false, callId: 'call1' });
    expect(h.getMyCalls).not.toHaveBeenCalled();
    setVisibility('visible');
    await flush();
    expect(s.d.connect).toHaveBeenCalledTimes(1); // showing the window joins nothing a second time
  });

  it('the person called switches away while the Accept is out: its answer connects at once', async () => {
    const s = mountFlow();
    const incoming = row({ startedBy: 'other', conversationId: 'c2' });
    h.respondCall.mockImplementation((_id: string, action: string) =>
      Promise.resolve({ ok: true, status: action === 'accept' ? 'answered' : 'ringing', state: state({ ...incoming, rangAt: iso(T0), answeredAt: action === 'accept' ? iso(T0 + 1000) : null }) }));
    await emit(incoming);
    act(() => s.flow().accept());
    setVisibility('hidden');
    await flush();
    expect(s.d.connect).toHaveBeenCalledWith('c2', { muted: false, callId: 'call1' });
  });

  it('Call pressed, then the window hidden, and the call turns out to be answered already: it connects at once', async () => {
    const s = mountFlow();
    h.ringCall.mockResolvedValue({ ok: true, status: 'answered', answeredHere: false, state: state(row({ startedBy: 'other', answeredAt: iso(T0) })) });
    act(() => s.flow().ring('c1', false));
    setVisibility('hidden');
    await flush();
    expect(s.d.connect).toHaveBeenCalledWith('c1', { muted: false, callId: 'call1' });
  });

  it('a last-moment answer, found when the ring runs out in a hidden tab, connects at once', async () => {
    const s = mountFlow();
    h.ringCall.mockResolvedValue({ ok: true, status: 'ringing', state: state(row()) });
    h.respondCall.mockResolvedValue({ ok: true, status: 'answered', state: state(row({ answeredAt: iso(T0 + 29_900) })) });
    act(() => s.flow().ring('c1', false));
    await flush();
    setVisibility('hidden');
    await act(async () => { await vi.advanceTimersByTimeAsync(30_500); });
    await flush();
    expect(s.d.connect).toHaveBeenCalledWith('c1', { muted: false, callId: 'call1' });
  });

  it('a call cancelled before the answer arrives in a hidden tab is not joined', async () => {
    const s = mountFlow();
    h.respondCall.mockResolvedValue({ ok: true, status: 'ended', state: state(row({ endedAt: iso(T0 + 1000), endReason: 'cancelled' })) });
    h.ringCall.mockResolvedValue({ ok: true, status: 'ringing', state: state(row()) });
    act(() => s.flow().ring('c1', false));
    await flush();
    act(() => s.flow().closeOutgoing());
    setVisibility('hidden');
    await emit(row({ answeredAt: iso(T0 + 4000) }));
    expect(s.d.connect).not.toHaveBeenCalled();
  });

  it('control: a Rejoin in a hidden tab still waits until the window is shown', async () => {
    const s = mountFlow();
    setVisibility('hidden');
    act(() => s.flow().rejoinDirect('call1', 'c1', false));
    await flush();
    expect(s.d.connect).not.toHaveBeenCalled();
    setVisibility('visible');
    await flush();
    expect(s.d.connect).toHaveBeenCalledWith('c1', { muted: false, callId: 'call1', rejoin: true });
  });
});

describe('P1847 the pass request', () => {
  const OK: InvokeOutcome = { data: { token: 't', url: 'wss://x' }, error: null };
  const base = () => ({
    getToken: vi.fn().mockResolvedValue('session'), invoke: vi.fn().mockResolvedValue(OK),
    sleep: vi.fn().mockResolvedValue(undefined), random: () => 0,
  });

  it('is sent from a hidden page for a call just placed or accepted, and not otherwise', async () => {
    setVisibility('hidden');
    const allowed = base();
    expect(await requestCallPass('c1', { ...allowed, ...EVEN_HIDDEN })).toEqual({ ok: true, pass: OK.data });
    const plain = base();
    expect(await requestCallPass('c1', plain)).toEqual({ ok: false, reason: 'unavailable' });
    expect(plain.invoke).not.toHaveBeenCalled();
  });

  it('survives the page going hidden while it is out; leaving still stops it, and its tries stay bounded', async () => {
    const leaving = new AbortController();
    const deps = { ...base(), ...EVEN_HIDDEN, signal: leaving.signal };
    deps.invoke.mockImplementation(async (_id: string, _t: string, signal: AbortSignal) => {
      setVisibility('hidden');
      expect(signal.aborted).toBe(false);
      return { data: null, error: { context: new Response('{}', { status: 503 }) } };
    });
    expect(await requestCallPass('c1', deps)).toEqual({ ok: false, reason: 'unavailable' });
    expect(deps.invoke).toHaveBeenCalledTimes(3);
    leaving.abort();
    deps.invoke.mockClear();
    expect(await requestCallPass('c1', deps)).toEqual({ ok: false, reason: 'unavailable' });
    expect(deps.invoke).not.toHaveBeenCalled();
  });
});

describe('P1847 a failed join is recorded', () => {
  const watch = () => renderHook(({ status, failure }: { status: CallStatus; failure: CallFailure | null }) => useReportJoinFailure({ status, failure }),
    { initialProps: { status: 'idle' as CallStatus, failure: null as CallFailure | null } });

  it('with its reason and how long it took, and nothing else', () => {
    const v = watch();
    v.rerender({ status: 'joining', failure: null });
    vi.advanceTimersByTime(1234);
    v.rerender({ status: 'leaving', failure: null });
    v.rerender({ status: 'failed', failure: 'unavailable' });
    v.rerender({ status: 'failed', failure: 'unavailable' });
    expect(h.track.mock.calls).toEqual([['call_join_failed', { reason: 'unavailable', after_ms: 1234 }]]);
  });

  it('an unavailable join says when its page was hidden', () => {
    const v = watch();
    v.rerender({ status: 'joining', failure: null });
    setVisibility('hidden');
    v.rerender({ status: 'failed', failure: 'unavailable' });
    expect(h.track).toHaveBeenCalledWith('call_join_failed', { reason: 'unavailable_while_hidden', after_ms: 0 });
  });

  it('not for a call that connected and dropped later, nor for one the person left while it connected', () => {
    const v = watch();
    v.rerender({ status: 'joining', failure: null });
    v.rerender({ status: 'in-call', failure: null });
    v.rerender({ status: 'failed', failure: 'connection_lost' });
    v.rerender({ status: 'joining', failure: null });
    v.rerender({ status: 'leaving', failure: null });
    v.rerender({ status: 'idle', failure: null });
    v.rerender({ status: 'failed', failure: 'failed' });
    expect(h.track).not.toHaveBeenCalled();
  });
});
