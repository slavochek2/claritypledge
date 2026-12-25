/**
 * P1918 D5: the connected sound plays once per call in a tab that rang or answered it, when the other person is first seen.
 * The real ringing flow (use-direct-call-flow.ts) runs with the sound's hook on top of it, as call-provider wires them; the
 * data layer, the microphone and the sounds are mocked. The engine is a pair of values a test moves (its status and
 * whether the other person is here), in the order the real one goes: joining first, then in the call.
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatCall } from '@/app/data/chat-calls';
import type { CallFailure, CallStatus } from '@/lib/calls/use-call';
import { chatCallRow } from './helpers/p1711-call-fakes';

const h = vi.hoisted(() => ({
  server: new Map<string, unknown>(),
  listeners: new Set<(call: unknown) => void>(),
  ringCall: vi.fn(),
  respondCall: vi.fn(),
  playConnectedTone: vi.fn(),
}));

vi.mock('@/app/data/chat-calls', () => ({
  ringCall: (...a: unknown[]) => h.ringCall(...a),
  respondCall: (...a: unknown[]) => h.respondCall(...a),
  respondCallOnUnload: vi.fn(),
  getCall: () => Promise.resolve(null),
  getMyCalls: () => Promise.resolve([...h.server.values()]),
  onChatCall: (fn: (call: unknown) => void) => {
    h.listeners.add(fn);
    return () => { h.listeners.delete(fn); };
  },
  onChatCallGone: () => () => {},
  onChatResync: () => () => {},
}));
const stream = () => ({ getTracks: () => [{ stop: vi.fn() }], getAudioTracks: () => [{ enabled: true }] }) as unknown as MediaStream;
vi.mock('@/lib/audio/mic-owner', () => ({ onMicSwitch: () => () => undefined, acquireMic: () => Promise.resolve(stream()) }));
vi.mock('@/lib/calls/call-sounds', () => ({ playEndTone: vi.fn(), primeCallSound: vi.fn(), playConnectedTone: h.playConnectedTone }));
vi.mock('@/lib/device/is-ios', () => ({ isIOSDevice: () => false }));
vi.mock('@/lib/calls/use-call', () => ({ CALL_CAMERA_CONSTRAINTS: {} }));

import { useDirectCallFlow } from '@/app/contexts/use-direct-call-flow';
import { noteOwnCall, resetConnectedSound, useConnectedSound } from '@/app/contexts/use-connected-sound';

const T0 = Date.parse('2026-12-25T10:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();
const state = (call: ChatCall) => ({ call, clockOffsetMs: 0 });
const row = (over: Partial<ChatCall> = {}) => chatCallRow({ id: 'call1', startedBy: 'u1', ringUntil: iso(T0 + 30_000), ...over });

interface Engine { status: CallStatus; others: boolean }

function setup(first: Engine = { status: 'idle', others: false }) {
  const d = {
    account: 'u1', accessToken: 'token', busy: false, connect: vi.fn().mockResolvedValue(undefined), leaveEngine: vi.fn().mockResolvedValue(undefined),
    endedByServer: vi.fn().mockResolvedValue(undefined), engineFailure: null as CallFailure | null, turnCameraOn: vi.fn().mockResolvedValue(undefined), cameraOn: false,
    muted: false, toggleMute: vi.fn(), quietEnd: vi.fn(),
  };
  const view = renderHook((e: Engine) => {
    const flow = useDirectCallFlow({ ...d, engineStatus: e.status, othersHere: e.others });
    useConnectedSound(flow.directCallId, e.status === 'in-call', e.others);
    return flow;
  }, { initialProps: first });
  return { d, flow: () => view.result.current, engine: (status: CallStatus, others = false) => view.rerender({ status, others }) };
}

const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
async function emit(call: ChatCall) {
  h.server.set(call.id, { ...state(call), callerName: 'Alex', callerAvatarUrl: null });
  await act(async () => { h.listeners.forEach((fn) => fn(call)); await vi.advanceTimersByTimeAsync(0); });
}
async function press(s: ReturnType<typeof setup>, reply: unknown) {
  h.ringCall.mockResolvedValue(reply);
  act(() => s.flow().ring('c1', false));
  await flush();
}
const played = () => h.playConnectedTone.mock.calls.length;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  h.server.clear();
  h.listeners.clear();
  h.ringCall.mockReset();
  h.respondCall.mockReset().mockImplementation((id: string, action: string) => Promise.resolve({
    ok: true, status: action === 'accept' ? 'answered' : 'ringing',
    state: state(row({ id, startedBy: 'other', rangAt: iso(T0), ...(action === 'accept' && { answeredAt: iso(T0 + 1000) }) })),
  }));
  h.playConnectedTone.mockReset();
  resetConnectedSound();
});
afterEach(() => vi.useRealTimers());

/** This tab rings, the other person answers, and both are in the call. */
async function connectedAsCaller() {
  const s = setup();
  await press(s, { ok: true, status: 'ringing', state: state(row()) });
  await emit(row({ rangAt: iso(T0), answeredAt: iso(T0 + 1000) }));
  expect(s.flow().directCallId).toBe('call1');
  s.engine('joining');
  s.engine('in-call');
  expect(played()).toBe(0); // connected, but nobody else is there yet
  s.engine('in-call', true);
  return s;
}

describe('P1918 the connected sound, in the real ringing flow', () => {
  it('the caller hears it once, when the other person is first seen', async () => {
    await connectedAsCaller();
    expect(played()).toBe(1);
  });

  it('the person called hears it once', async () => {
    const s = setup();
    await emit(row({ startedBy: 'other' }));
    expect(s.flow().incoming?.callId).toBe('call1');
    act(() => s.flow().accept());
    await flush();
    expect(s.flow().directCallId).toBe('call1');
    s.engine('joining');
    s.engine('in-call', true);
    expect(played()).toBe(1);
  });

  // Review round 1 (Codex 2): this tab's request answered the other person's ring, so their call was never on its card.
  it('both pressed Call: the one whose press answered the other\'s ring hears it too', async () => {
    const s = setup();
    await press(s, { ok: true, status: 'answered', answeredHere: true, state: state(row({ id: 'theirs', startedBy: 'other', answeredAt: iso(T0) })) });
    expect(s.flow().directCallId).toBe('theirs');
    s.engine('joining');
    s.engine('in-call', true);
    expect(played()).toBe(1);
  });

  it('not for a call answered on another device of mine that Call joins here', async () => {
    const s = setup();
    await press(s, { ok: true, status: 'answered', answeredHere: false, state: state(row({ id: 'theirs', startedBy: 'other', answeredAt: iso(T0 - 60_000) })) });
    expect(s.flow().directCallId).toBe('theirs');
    s.engine('joining');
    s.engine('in-call', true);
    expect(played()).toBe(0);
  });

  it('not again when the other person comes back or the connection does', async () => {
    const s = await connectedAsCaller();
    s.engine('in-call', false);
    s.engine('in-call', true);
    s.engine('reconnecting', true);
    s.engine('in-call', true);
    expect(played()).toBe(1);
  });

  // Changed (P1920, review round 7, Codex 2): End call now ends a one-on-one for both, so there is no Rejoin after it.
  // The leave that still offers Rejoin with the other person here is declining a recording notice ('decline').
  it('not on a Rejoin', async () => {
    const s = await connectedAsCaller();
    expect(played()).toBe(1); // review round 8 (Codex 2): the first join played it, so the Rejoin below must add none
    act(() => { s.flow().leaveDirect('decline'); });
    expect(h.respondCall).not.toHaveBeenCalledWith('call1', 'hang_up');
    s.engine('leaving', true);
    s.engine('idle');
    expect(s.flow().directCallId).toBeNull();
    act(() => { s.flow().rejoinDirect('call1', 'c1', false); });
    await flush();
    expect(s.flow().directCallId).toBe('call1');
    s.engine('joining');
    s.engine('in-call', true);
    expect(played()).toBe(1);
  });

  // Review round 2 (Codex 1): nobody was seen in the first join, so nothing had played; the Rejoin still stays silent.
  it('not on a Rejoin after a connection lost before the other person came', async () => {
    const s = setup();
    await press(s, { ok: true, status: 'ringing', state: state(row()) });
    await emit(row({ rangAt: iso(T0), answeredAt: iso(T0 + 1000) }));
    s.engine('joining');
    s.engine('in-call');
    s.d.engineFailure = 'connection_lost';
    s.engine('failed');
    expect(s.flow().directCallId).toBeNull();
    s.d.engineFailure = null;
    act(() => { s.flow().rejoinDirect('call1', 'c1', false); });
    await flush();
    expect(s.flow().directCallId).toBe('call1');
    s.engine('joining');
    s.engine('in-call');
    s.engine('in-call', true);
    expect(played()).toBe(0);
  });

  // Review round 2 (Opus 4): Call pressed again while my first ring's expiry is out; the reply is that first call, answered.
  it('my own ring, answered in its last moment and joined by a second press: once', async () => {
    let expired: (reply: unknown) => void = () => {};
    const s = setup();
    await press(s, { ok: true, status: 'ringing', state: state(row({ rangAt: iso(T0) })) });
    h.respondCall.mockImplementation(() => new Promise((resolve) => { expired = resolve; }));
    await act(async () => { await vi.advanceTimersByTimeAsync(30_300); });
    expect(h.respondCall).toHaveBeenCalledWith('call1', 'expire');
    const answered = state(row({ rangAt: iso(T0), answeredAt: iso(T0 + 30_000) }));
    await press(s, { ok: true, status: 'answered', answeredHere: false, state: answered });
    expect(s.flow().directCallId).toBe('call1');
    s.engine('joining');
    await act(async () => { expired({ ok: true, status: 'answered', state: answered }); await vi.advanceTimersByTimeAsync(0); });
    s.engine('in-call', true);
    expect(played()).toBe(1);
  });

  it('End and accept: silent while the old call\'s people are still on screen, once when the new call connects', async () => {
    const s = setup({ status: 'in-call', others: true });
    await emit(row({ startedBy: 'other' }));
    act(() => s.flow().accept());
    await flush();
    expect(s.flow().directCallId).toBe('call1');
    expect(played()).toBe(0);
    s.engine('leaving', true);
    s.engine('joining');
    s.engine('in-call', true);
    expect(played()).toBe(1);
  });
});

describe('P1918 the connected sound, the hook alone', () => {
  const run = (id: string | null, inCall: boolean, others: boolean) => {
    const view = renderHook((a: { id: string | null; inCall: boolean; others: boolean }) => useConnectedSound(a.id, a.inCall, a.others), { initialProps: { id, inCall, others } });
    return (nextId: string | null, nextIn: boolean, nextOthers: boolean) => view.rerender({ id: nextId, inCall: nextIn, others: nextOthers });
  };

  // Review round 1 (Gemini 2, OpenRouter 1, Codex 3): the old test took this order for "plays once": silent at first, then
  // the sound on the return.
  it('a call first seen already connected never plays late, on the other person\'s return', () => {
    noteOwnCall('call1');
    const at = run('call1', true, true);
    at('call1', true, false);
    at('call1', true, true);
    expect(played()).toBe(0);
  });

  it('control: the same call seen joining first plays once', () => {
    noteOwnCall('call1');
    const at = run('call1', false, false);
    at('call1', true, true);
    expect(played()).toBe(1);
  });

  it('not for a call this tab neither rang nor answered (a reload), nor without a direct call (a group, a meeting)', () => {
    const at = run('call1', false, false);
    at('call1', true, true);
    at(null, false, false);
    at(null, true, true);
    expect(played()).toBe(0);
  });
});
