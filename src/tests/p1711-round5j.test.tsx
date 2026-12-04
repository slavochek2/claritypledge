/**
 * P1711 review round 5j: a second ring no longer hides a cancelled first one, a call answered on another device of mine
 * is never ended from here while this tab only joins it, and a sign-out lets go of the Accept and the media it holds.
 * Same harness as p1711-round5i.test.tsx: the data layer, the microphone and the sounds are mocked, the server is a map
 * of rows, and timers are fake. Each fix has a control that holds with or without it.
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatCall, MineCall } from '@/app/data/chat-calls';
import { chatCallRow } from './helpers/p1711-call-fakes';

const h = vi.hoisted(() => ({
  server: new Map<string, unknown>(),
  listeners: new Set<(call: unknown) => void>(),
  ringCall: vi.fn(),
  respondCall: vi.fn(),
  respondCallOnUnload: vi.fn(),
  acquireMic: vi.fn(),
  getCall: vi.fn(),
}));

vi.mock('@/app/data/chat-calls', () => ({
  ringCall: (...a: unknown[]) => h.ringCall(...a),
  respondCall: (...a: unknown[]) => h.respondCall(...a),
  respondCallOnUnload: (...a: unknown[]) => h.respondCallOnUnload(...a),
  getCall: (...a: unknown[]) => h.getCall(...a),
  getMyCalls: () => Promise.resolve([...h.server.values()]),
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
vi.mock('@/lib/calls/use-call', () => ({ CALL_CAMERA_CONSTRAINTS: {} }));

import { useDirectCallFlow } from '@/app/contexts/use-direct-call-flow';
import { runBeforeSignOut } from '@/app/data/before-sign-out';

const T0 = Date.parse('2026-11-26T10:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();
const stream = (stop = vi.fn()) => ({ getTracks: () => [{ stop }], getAudioTracks: () => [{ enabled: true }] }) as unknown as MediaStream;

const deps = () => ({
  account: 'u1' as string | null,
  accessToken: 'token' as string | null,
  busy: false,
  connect: vi.fn().mockResolvedValue(undefined),
  leaveEngine: vi.fn().mockResolvedValue(undefined),
  endedByServer: vi.fn().mockResolvedValue(undefined),
  engineStatus: 'idle' as string,
  turnCameraOn: vi.fn().mockResolvedValue(undefined),
  cameraOn: false,
  muted: false,
  toggleMute: vi.fn(),
  quietEnd: vi.fn(),
});

const state = (call: ChatCall, clockOffsetMs = 0) => ({ call, clockOffsetMs });
const rowB = chatCallRow({ id: 'callB', conversationId: 'c2', startedBy: 'other', video: false, ringUntil: iso(T0 + 40_000) });
const mine = (id: string, conversationId: string) => chatCallRow({ id, conversationId, startedBy: 'u1', ringUntil: iso(T0 + 45_000) });
/** A call in c1 another device of mine answered a minute ago (D8): Call here joins it. */
const elsewhere = { ...chatCallRow({ id: 'callX', conversationId: 'c1', startedBy: 'other', ringUntil: iso(T0 - 15_000) }), rangAt: iso(T0 - 61_000), answeredAt: iso(T0 - 60_000) };

const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
async function emit(call: ChatCall, caller?: Partial<MineCall>) {
  if (call.endedAt) h.server.delete(call.id);
  else h.server.set(call.id, { ...state(call), callerName: 'Alex', callerAvatarUrl: null, ...caller });
  await act(async () => { h.listeners.forEach((fn) => fn(call)); await vi.advanceTimersByTimeAsync(0); });
}

const views: { unmount: () => void }[] = [];
function setup() {
  const d = deps();
  // The engine status is a plain string here so a test can walk it; the hook reads it as its own union.
  const view = renderHook(() => useDirectCallFlow(d as never));
  views.push(view);
  return { d, view, flow: () => view.result.current };
}
type S = ReturnType<typeof setup>;

const sent = (action: string, id?: string) => h.respondCall.mock.calls.filter(([cid, a]) => a === action && (!id || cid === id));
const unloads = (id: string) => h.respondCallOnUnload.mock.calls.filter(([cid]) => cid === id).map(([, a]) => a);
let hidden = false;
Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
async function setHidden(v: boolean) {
  hidden = v;
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await vi.advanceTimersByTimeAsync(0); });
}
async function engine(s: S, status: string) {
  s.d.engineStatus = status;
  s.view.rerender();
  await flush();
}
function pageClose() {
  const e = new Event('pagehide');
  Object.defineProperty(e, 'persisted', { value: false });
  act(() => { window.dispatchEvent(e); });
}
const signOut = () => act(async () => { await runBeforeSignOut(2_000); });

type Reply = { ok: true; status: string; state: unknown; answeredHere?: boolean } | { ok: false; reason: string };

/** Every ring request is held; `replies[n]` answers the n-th. */
function holdRings() {
  const replies: ((r: Reply) => void)[] = [];
  h.ringCall.mockImplementation(() => new Promise((r) => { replies.push(r); }));
  return async (n: number, r: Reply) => act(async () => {
    const reply = replies[n];
    if (!reply) throw new Error(`ring request ${n} was never sent`);
    reply(r);
    await vi.advanceTimersByTimeAsync(10);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  hidden = false;
  h.server.clear();
  h.listeners.clear();
  h.ringCall.mockReset();
  h.respondCall.mockReset().mockImplementation((id: string, action: string) => {
    if (action === 'ringing') return Promise.resolve({ ok: true, status: 'ringing', state: state(chatCallRow({ id, startedBy: 'other', rangAt: iso(Date.now()) })) });
    const endReason = action === 'cancel' ? 'cancelled' : action === 'expire' ? 'missed' : 'hung_up';
    return Promise.resolve({ ok: true, status: 'ended', state: state(chatCallRow({ id, endedAt: iso(Date.now()), endReason })) });
  });
  h.respondCallOnUnload.mockReset().mockResolvedValue(undefined);
  h.getCall.mockReset().mockResolvedValue(null);
  h.acquireMic.mockReset().mockImplementation(() => Promise.resolve(stream()));
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: () => Promise.resolve(stream()) } });
});
afterEach(() => {
  // The sign-out steps live in a module-level registry; an unmounted hook removes its own.
  views.splice(0).forEach((v) => v.unmount());
  hidden = false;
  vi.useRealTimers();
});

// Opus N1, Codex 1 (round 5j): the ring's request was kept in one slot, which a second ring overwrote; the first ring's
// reply then read as "taken by a sign-out", so a ring I had cancelled was never taken back and the other phone rang on.
describe('P1711 a second ring does not hide a cancelled first one (review round 5j, Opus N1, Codex 1)', () => {
  it('Cancel, Call in another chat, then the first reply: the first call is cancelled once', async () => {
    const s = setup();
    const answer = holdRings();
    act(() => s.flow().ring('c1', false));
    await flush();
    act(() => s.flow().closeOutgoing());
    act(() => s.flow().ring('c2', false));
    await flush();
    expect(h.ringCall).toHaveBeenCalledTimes(2);
    await answer(0, { ok: true, status: 'ringing', state: state(mine('call1', 'c1')) });
    expect(sent('cancel', 'call1')).toHaveLength(1);
  });
  it('control: the second ring goes on ringing, and is not taken back', async () => {
    const s = setup();
    const answer = holdRings();
    act(() => s.flow().ring('c1', false));
    await flush();
    act(() => s.flow().closeOutgoing());
    act(() => s.flow().ring('c2', false));
    await flush();
    await answer(0, { ok: true, status: 'ringing', state: state(mine('call1', 'c1')) });
    await answer(1, { ok: true, status: 'ringing', state: state(mine('call2', 'c2')) });
    expect(s.flow().outgoing).toMatchObject({ callId: 'call2', conversationId: 'c2' });
    expect(sent('cancel', 'call2')).toHaveLength(0);
  });
  it('a sign-out with both requests out ends both calls with the page, and nothing ordinary follows', async () => {
    const s = setup();
    const answer = holdRings();
    act(() => s.flow().ring('c1', false));
    await flush();
    act(() => s.flow().closeOutgoing());
    act(() => s.flow().ring('c2', false));
    await flush();
    let out!: Promise<unknown>;
    act(() => { out = runBeforeSignOut(2_000); });
    await answer(0, { ok: true, status: 'ringing', state: state(mine('call1', 'c1')) });
    await answer(1, { ok: true, status: 'ringing', state: state(mine('call2', 'c2')) });
    await act(async () => { await out; });
    expect(unloads('call1')).toEqual(['cancel']);
    expect(unloads('call2')).toEqual(['cancel']);
    expect(sent('cancel')).toHaveLength(0);
  });
});

// Opus N2, Codex 3, Gemini F4 (round 5j): a ring reply "answered" names either the call this ring answered (both pressed
// Call) or a call already answered on another device of mine (D8). Only the first is mine to end from here.
describe('P1711 a call answered on another device of mine is never ended from a ring here (review round 5j, Opus N2, Codex 3)', () => {
  it('a sign-out while the ring is out: the call on the other device is not hung up', async () => {
    const s = setup();
    const answer = holdRings();
    act(() => s.flow().ring('c1', false));
    await flush();
    let out!: Promise<unknown>;
    act(() => { out = runBeforeSignOut(2_000); });
    await answer(0, { ok: true, status: 'answered', answeredHere: false, state: state(elsewhere) });
    await act(async () => { await out; });
    expect(unloads('callX')).toEqual([]);
    expect(sent('hang_up', 'callX')).toHaveLength(0);
    expect(s.d.connect).not.toHaveBeenCalled();
  });
  it('a ring cancelled before its reply: the call on the other device is not taken back', async () => {
    const s = setup();
    const answer = holdRings();
    act(() => s.flow().ring('c1', false));
    await flush();
    act(() => s.flow().closeOutgoing());
    await answer(0, { ok: true, status: 'answered', answeredHere: false, state: state(elsewhere) });
    expect(sent('cancel', 'callX')).toHaveLength(0);
    expect(sent('hang_up', 'callX')).toHaveLength(0);
  });
  // The controls with answeredHere true are p1711-round5i.test.tsx (sign-out) and Opus 7 in
  // p1711-direct-call-flow.test.tsx (a cancelled ring): both still end the call.
});

// Opus F1 (page close variant), Gemini F1-B (round 5j): while this tab only joins a call already answered on another
// device of mine, a page close or a sign-out here hung it up, ending the call on the device still in it.
describe('P1711 a takeover still connecting is left alone by a page close or a sign-out (review round 5j, Opus F1)', () => {
  async function rejoining(s: S, answeredHere: boolean) {
    h.ringCall.mockResolvedValue({ ok: true, status: 'answered', answeredHere, state: state(elsewhere) });
    act(() => s.flow().ring('c1', false));
    await flush();
    expect(s.d.connect).toHaveBeenCalledTimes(1);
    await engine(s, 'joining');
  }
  it('page close while connecting: no hang-up of that call', async () => {
    const s = setup();
    await rejoining(s, false);
    pageClose();
    expect(unloads('callX')).toEqual([]);
  });
  it('sign-out while connecting: no hang-up of that call', async () => {
    const s = setup();
    await rejoining(s, false);
    await signOut();
    expect(unloads('callX')).toEqual([]);
  });
  it('control: once in the call, it is this tab\'s call, and a page close hangs it up', async () => {
    const s = setup();
    await rejoining(s, false);
    await engine(s, 'in-call');
    pageClose();
    expect(unloads('callX')).toEqual(['hang_up']);
  });
  it('control: a call this ring answered (both pressed Call) is hung up by a page close while connecting', async () => {
    const s = setup();
    await rejoining(s, true);
    pageClose();
    expect(unloads('callX')).toEqual(['hang_up']);
  });
});

// Codex 4, Gemini F3 (round 5j): the sign-out step cleared the Accept's watchdog but kept its record, which blocks Call,
// and the media my calls held stayed on until the account changed: a failed sign-out left both.
describe('P1711 the sign-out step lets go of the Accept and the held media (review round 5j, Codex 4, Gemini F3)', () => {
  // The Accept's microphone request is held, so its record (inMedia) stands; a Call afterwards gets a microphone at once,
  // so the only thing that can stop its ring is that record. The probe and the control differ only by the sign-out step.
  async function acceptWaitingOnMic(s: S) {
    const base = h.respondCall.getMockImplementation()!;
    h.respondCall.mockImplementation((id: string, action: string) => id === 'callB' && action === 'ringing'
      ? Promise.resolve({ ok: true, status: 'ringing', state: state({ ...rowB, rangAt: iso(Date.now()) }) })
      : base(id, action));
    h.acquireMic.mockImplementation(() => new Promise(() => {}));
    await emit(rowB);
    expect(s.flow().incoming?.callId).toBe('callB');
    act(() => s.flow().accept());
    await flush();
    expect(h.acquireMic).toHaveBeenCalledTimes(1);
    h.acquireMic.mockImplementation(() => Promise.resolve(stream()));
    h.ringCall.mockResolvedValue({ ok: true, status: 'ringing', state: state(mine('call1', 'c1')) });
  }
  it('an Accept waiting on the microphone, then the sign-out step (the sign-out itself fails): Call rings again', async () => {
    const s = setup();
    await acceptWaitingOnMic(s);
    await signOut();
    act(() => s.flow().ring('c1', false));
    await flush();
    expect(h.ringCall).toHaveBeenCalledTimes(1);
  });
  it('control: with no sign-out, Call does nothing while the Accept waits', async () => {
    const s = setup();
    await acceptWaitingOnMic(s);
    act(() => s.flow().ring('c1', false));
    await flush();
    expect(h.ringCall).not.toHaveBeenCalled();
  });
  it('a ring whose request is out: the sign-out step stops its microphone', async () => {
    const s = setup();
    const stop = vi.fn();
    h.acquireMic.mockImplementation(() => Promise.resolve(stream(stop)));
    holdRings();
    act(() => s.flow().ring('c1', false));
    await flush();
    expect(h.ringCall).toHaveBeenCalledTimes(1);
    expect(stop).not.toHaveBeenCalled();
    let out!: Promise<unknown>;
    act(() => { out = runBeforeSignOut(2_000); });
    expect(stop).toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(2_100); await out; });
  });
  // Review round 5w (Gemini 2): in a direct call, the sign-out step leaves it, so a sign-out that then fails (the
  // account stays, nothing else leaves) does not keep the microphone and the camera live with no call on screen.
  async function inDirectCall(s: S) {
    h.ringCall.mockResolvedValue({ ok: true, status: 'answered', answeredHere: true, state: state({ ...mine('call1', 'c1'), rangAt: iso(T0 + 1_000), answeredAt: iso(T0 + 2_000) }) });
    act(() => s.flow().ring('c1', false));
    await flush();
    expect(s.d.connect).toHaveBeenCalledTimes(1);
    await engine(s, 'in-call');
  }
  it('in a direct call, the sign-out step leaves the call', async () => {
    const s = setup();
    await inDirectCall(s);
    await signOut();
    expect(s.d.leaveEngine).toHaveBeenCalledTimes(1);
  });
  it('control: with no sign-out, the call is not left', async () => {
    const s = setup();
    await inDirectCall(s);
    expect(s.d.leaveEngine).not.toHaveBeenCalled();
  });
});

// Gemini F2 (round 5j): an Accept reply after the sign-out step recorded its call as owed again, in a hidden tab until
// the tab was shown, so a page close meanwhile hung it up a second time.
describe('P1711 a late Accept reply after the sign-out step owes nothing (review round 5j, Gemini F2)', () => {
  async function acceptHeld(s: S) {
    let release!: (reply: Reply) => void;
    const base = h.respondCall.getMockImplementation()!;
    h.respondCall.mockImplementation((id: string, action: string) => {
      if (id === 'callB' && action === 'ringing') return Promise.resolve({ ok: true, status: 'ringing', state: state({ ...rowB, rangAt: iso(Date.now()) }) });
      if (id === 'callB' && action === 'accept') return new Promise((r) => { release = r; });
      return base(id, action);
    });
    await emit(rowB);
    act(() => s.flow().accept());
    await flush();
    expect(sent('accept', 'callB')).toHaveLength(1);
    return (reply: Reply) => act(async () => { release(reply); await vi.advanceTimersByTimeAsync(10); });
  }
  const taken = (): Reply => ({ ok: true, status: 'answered', state: state({ ...rowB, rangAt: iso(T0 + 500), answeredAt: iso(Date.now()) }) });
  it('hidden tab: the sign-out hangs it up once, the late reply records nothing, and a page close sends nothing more', async () => {
    const s = setup();
    const release = await acceptHeld(s);
    await setHidden(true);
    await signOut();
    expect(unloads('callB')).toEqual(['hang_up']);
    await release(taken());
    pageClose();
    expect(unloads('callB')).toEqual(['hang_up']);
    expect(sent('hang_up', 'callB')).toHaveLength(0);
  });
  it('control: with no sign-out, a page close while the Accept is out hangs it up', async () => {
    const s = setup();
    await acceptHeld(s);
    await setHidden(true);
    pageClose();
    expect(unloads('callB')).toEqual(['hang_up']);
  });
});
