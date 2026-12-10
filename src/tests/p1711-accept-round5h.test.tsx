/**
 * P1711 review round 5h: an Accept whose reply is late, lost or failed, a second Accept, a hidden tab, page close and
 * sign-out. Same harness as p1711-accept-round5g.test.tsx: the data layer, the microphone and the sounds are mocked, the
 * server is a map of rows, and timers are fake. The first four groups are the reviewers' probes of the round-5g code
 * (they failed on it); the rest pin each round-5h fix with a control.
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

const T0 = Date.parse('2026-11-25T10:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();
const stream = () => ({ getTracks: () => [{ stop: vi.fn() }], getAudioTracks: () => [{ enabled: true }] }) as unknown as MediaStream;

const deps = () => ({
  account: 'u1' as string | null,
  accessToken: 'token' as string | null,
  busy: false,
  connect: vi.fn().mockResolvedValue(undefined),
  leaveEngine: vi.fn().mockResolvedValue(undefined),
  endedByServer: vi.fn().mockResolvedValue(undefined),
  engineStatus: 'idle' as const,
  engineFailure: null, // P1793: deps gained the engine's failure and whether others are here (typecheck)
  othersHere: false,
  turnCameraOn: vi.fn().mockResolvedValue(undefined),
  cameraOn: false,
  muted: false,
  toggleMute: vi.fn(),
  quietEnd: vi.fn(),
});

const state = (call: ChatCall, clockOffsetMs = 0) => ({ call, clockOffsetMs });
const rowB = chatCallRow({ id: 'callB', conversationId: 'c2', startedBy: 'other', video: false, ringUntil: iso(T0 + 40_000) });
const rowC = chatCallRow({ id: 'callC', conversationId: 'c4', startedBy: 'other2', video: false, startedAt: iso(T0 + 200), ringUntil: iso(T0 + 60_000) });
const answeredB = { ...rowB, rangAt: iso(T0 + 500), answeredAt: iso(T0 + 1000) };

const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
async function emit(call: ChatCall, caller?: Partial<MineCall>) {
  if (call.endedAt) h.server.delete(call.id);
  else h.server.set(call.id, { ...state(call), callerName: 'Alex', callerAvatarUrl: null, ...caller });
  await act(async () => { h.listeners.forEach((fn) => fn(call)); await vi.advanceTimersByTimeAsync(0); });
}

const views: { unmount: () => void }[] = [];
function setup() {
  const d = deps();
  const view = renderHook(() => useDirectCallFlow(d));
  views.push(view);
  return { d, view, flow: () => view.result.current };
}
type S = ReturnType<typeof setup>;

const sent = (action: string, id?: string) => h.respondCall.mock.calls.filter(([cid, a]) => a === action && (!id || cid === id));
const unloads = (id: string) => h.respondCallOnUnload.mock.calls.filter(([cid]) => cid === id).map(([, a]) => a);
function pagehide() {
  const e = new Event('pagehide');
  Object.defineProperty(e, 'persisted', { value: false });
  window.dispatchEvent(e);
}
function switchTo(s: S, account: string | null, token: string | null) {
  s.d.account = account;
  s.d.accessToken = token;
  s.view.rerender();
}
let hidden = false;
Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
async function setHidden(v: boolean) {
  hidden = v;
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await vi.advanceTimersByTimeAsync(0); });
}

type Reply = { ok: true; status: string; state: unknown } | { ok: false; reason: string };
const taken = (): Reply => ({ ok: true, status: 'answered', state: state({ ...rowB, rangAt: iso(T0 + 500), answeredAt: iso(Date.now()) }) });
const failed = (): Reply => ({ ok: false, reason: 'failed' });

/** Call B rings in and is accepted, its reply held until the returned release hands it one. */
async function acceptHeld(s: S) {
  let release!: (reply: Reply) => void;
  const base = h.respondCall.getMockImplementation()!;
  h.respondCall.mockImplementation((id: string, action: string) => {
    if (id === 'callB' && action === 'ringing') return Promise.resolve({ ok: true, status: 'ringing', state: state({ ...rowB, rangAt: iso(Date.now()) }) });
    if (id === 'callB' && action === 'accept') return new Promise((r) => { release = r; });
    return base(id, action);
  });
  await emit(rowB);
  expect(s.flow().incoming?.callId).toBe('callB');
  act(() => s.flow().accept());
  await flush();
  expect(sent('accept', 'callB')).toHaveLength(1);
  return (reply: Reply) => act(async () => { release(reply); await vi.advanceTimersByTimeAsync(10); });
}

/** Holds every ordinary hang-up of `id` (never answered), so it stays owed. */
function holdHangUps(id: string) {
  const base = h.respondCall.getMockImplementation()!;
  h.respondCall.mockImplementation((cid: string, action: string) =>
    cid === id && action === 'hang_up' ? new Promise(() => {}) : base(cid, action));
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

// Codex 1 (round 5h): the Accept timer captured the deadline at the press; a later clock correction moved the card's
// deadline but not the Accept's, which hung up an Accept the server could still take.
describe('P1711 the Accept deadline follows the corrected clock (review round 5h, Codex 1)', () => {
  it('a ringing reply that moves the deadline 10 s later moves the Accept deadline with it', async () => {
    const s = setup();
    let ringingReply!: () => void;
    const base = h.respondCall.getMockImplementation()!;
    h.respondCall.mockImplementation((id: string, action: string) => {
      if (id === 'callB' && action === 'ringing') {
        return new Promise((r) => { ringingReply = () => r({ ok: true, status: 'ringing', state: state({ ...rowB, rangAt: iso(T0 + 500) }, -10_000) }); });
      }
      if (id === 'callB' && action === 'accept') return new Promise(() => {});
      return base(id, action);
    });
    await emit(rowB);
    act(() => s.flow().accept());
    await flush();
    await act(async () => { ringingReply(); await vi.advanceTimersByTimeAsync(0); });
    await advance(41_000);
    expect(sent('hang_up', 'callB')).toHaveLength(0);
    expect(s.flow().incoming?.callId).toBe('callB');
    await advance(10_000);
    expect(sent('hang_up', 'callB')).toHaveLength(1);
  });
  it('control: with no correction the Accept gives up at the deadline', async () => {
    const s = setup();
    await acceptHeld(s);
    await advance(40_500);
    expect(sent('hang_up', 'callB')).toHaveLength(1);
  });
});

// Probe P1 (round 5h): the server takes an Accept pressed near the deadline and the chat shows it answered; the reply
// lands just after the Accept's own timer. The person accepted and the server answered for this session: it connects.
describe('P1711 a late reply to an Accept the server took (review round 5h, Codex 1)', () => {
  it('a reply just after the deadline, the call shown answered: connects, no hang-up', async () => {
    const s = setup();
    await advance(39_000);
    const release = await acceptHeld(s);
    await emit({ ...rowB, rangAt: iso(T0 + 500), answeredAt: iso(T0 + 39_600) });
    await advance(1_300); // past the Accept's deadline timer at 40_250
    await release(taken());
    expect(sent('hang_up', 'callB')).toHaveLength(0);
    expect(s.d.connect).toHaveBeenCalledTimes(1);
  });
  it('control: a call still shown ringing gets no grace, and is hung up at the deadline', async () => {
    const s = setup();
    await advance(39_000);
    const release = await acceptHeld(s);
    await advance(1_300);
    expect(sent('hang_up', 'callB')).toHaveLength(1);
    await release(taken());
    expect(s.d.connect).not.toHaveBeenCalled();
  });
  it('the grace is one wait: still no reply 10 s after the deadline, the call is hung up', async () => {
    const s = setup();
    await acceptHeld(s);
    await emit(answeredB);
    await advance(40_500);
    expect(sent('hang_up', 'callB')).toHaveLength(0);
    await advance(10_000);
    expect(sent('hang_up', 'callB')).toHaveLength(1);
    await advance(60_000);
    expect(sent('hang_up', 'callB')).toHaveLength(1);
  });
});

// Probe P2 (round 5h, Gemini 4, Codex): Decline on another call dropped the Accept still out.
describe('P1711 declining another call leaves the Accept in flight alone (review round 5h)', () => {
  it('declining C does not hang up B, and B connects when its reply comes', async () => {
    const s = setup();
    const release = await acceptHeld(s);
    await emit(answeredB);
    await emit(rowC);
    expect(s.flow().incoming?.callId).toBe('callC');
    act(() => s.flow().decline());
    await flush();
    expect(sent('decline', 'callC')).toHaveLength(1);
    await release(taken());
    expect(sent('hang_up', 'callB')).toHaveLength(0);
    expect(s.d.connect).toHaveBeenCalledTimes(1);
  });
  it('control: declining the call being accepted drops that Accept and hangs it up once taken', async () => {
    const s = setup();
    const release = await acceptHeld(s);
    act(() => s.flow().decline());
    await flush();
    await release(taken());
    expect(sent('hang_up', 'callB').length).toBeGreaterThanOrEqual(1);
    expect(s.d.connect).not.toHaveBeenCalled();
  });
});

// Probe P3 (round 5h, Gemini 1, Opus F4): a second Accept replaced the first, whose reply might never come.
describe('P1711 a second Accept hangs up the first at once (review round 5h, Gemini 1, Opus F4)', () => {
  it('accepting C while B\'s Accept is out sends B\'s hang-up before any reply', async () => {
    const s = setup();
    await acceptHeld(s);
    await emit(answeredB);
    await emit(rowC);
    act(() => s.flow().accept());
    await flush();
    expect(sent('accept', 'callC')).toHaveLength(1);
    expect(sent('hang_up', 'callB')).toHaveLength(1);
  });
  it('control: an earlier Accept still asking for the microphone sent nothing, so nothing is hung up', async () => {
    const s = setup();
    h.acquireMic.mockImplementationOnce(() => new Promise(() => {}));
    await emit(rowB);
    act(() => s.flow().accept());
    await flush();
    expect(sent('accept', 'callB')).toHaveLength(0);
    await emit(answeredB);
    await emit(rowC);
    act(() => s.flow().accept());
    await flush();
    expect(sent('accept', 'callC')).toHaveLength(1);
    expect(sent('hang_up', 'callB')).toHaveLength(0);
  });
});

// Opus F4 (round 5h): a reply lost on the way may hide an accept the server took.
describe('P1711 an Accept whose reply fails is hung up blind (review round 5h, Opus F4)', () => {
  it('a failed reply: one hang-up, and the call does not connect', async () => {
    const s = setup();
    const release = await acceptHeld(s);
    await release(failed());
    expect(sent('hang_up', 'callB')).toHaveLength(1);
    expect(s.d.connect).not.toHaveBeenCalled();
  });
  it('control: a refusal from the server (answered elsewhere) sends no hang-up', async () => {
    const s = setup();
    const release = await acceptHeld(s);
    await release({ ok: false, reason: 'not_yours' });
    expect(sent('hang_up', 'callB')).toHaveLength(0);
  });
});

// Codex 2 (round 5h), metered rule 3: a reply arriving in a hidden tab started an ordinary hang-up there.
describe('P1711 a hang-up due while the tab is hidden waits for the tab (review round 5h, Codex 2)', () => {
  it('a late "taken" reply in a hidden tab sends its hang-up only once the tab is shown', async () => {
    const s = setup();
    const release = await acceptHeld(s);
    await advance(40_500);
    expect(sent('hang_up', 'callB')).toHaveLength(1);
    await setHidden(true);
    await release(taken());
    expect(sent('hang_up', 'callB')).toHaveLength(1);
    await setHidden(false);
    expect(sent('hang_up', 'callB')).toHaveLength(2);
  });
  it('the page closing meanwhile sends that hang-up with the page', async () => {
    const s = setup();
    const release = await acceptHeld(s);
    await advance(40_500);
    await setHidden(true);
    await release(taken());
    expect(unloads('callB')).toEqual([]);
    pagehide();
    expect(unloads('callB')).toEqual(['hang_up']);
  });
  it('control: in a visible tab the same reply sends its hang-up at once', async () => {
    const s = setup();
    const release = await acceptHeld(s);
    await advance(40_500);
    await release(taken());
    expect(sent('hang_up', 'callB')).toHaveLength(2);
  });
});

// Gemini 2, GLM 2, Opus F4 (round 5h): only the newest Accept was ended at page close; an earlier one whose hang-up was
// still out was forgotten.
describe('P1711 page close ends every call an Accept of mine may have answered (review round 5h, Owed)', () => {
  // B's own Accept reply is let back in both (refused, so it sends nothing): what is left owed is only B's hang-up.
  it('B\'s hang-up still out when the page closes: B is hung up with the page too', async () => {
    const s = setup();
    const release = await acceptHeld(s);
    await emit(answeredB);
    holdHangUps('callB');
    await emit(rowC);
    act(() => s.flow().accept());
    await flush();
    await release({ ok: false, reason: 'not_yours' });
    pagehide();
    expect(unloads('callB')).toEqual(['hang_up']);
  });
  it('control: B\'s hang-up already answered: the page close sends nothing more for B', async () => {
    const s = setup();
    const release = await acceptHeld(s);
    await emit(answeredB);
    await emit(rowC);
    act(() => s.flow().accept());
    await flush();
    await release({ ok: false, reason: 'not_yours' });
    expect(sent('hang_up', 'callB')).toHaveLength(1);
    pagehide();
    expect(unloads('callB')).toEqual([]);
  });
  it('B\'s Accept reply still out when the page closes: B is hung up with the page, its hang-up having been answered', async () => {
    const s = setup();
    await acceptHeld(s);
    await emit(answeredB);
    await emit(rowC);
    act(() => s.flow().accept());
    await flush();
    expect(sent('hang_up', 'callB')).toHaveLength(1);
    pagehide();
    expect(unloads('callB')).toEqual(['hang_up']);
  });
});

// Opus F3 (round 5h): the network sign-out deletes the login session first, and the calls server refuses a request from
// a session that has gone, so the account cleanup after the sign-out ended nothing.
describe('P1711 signing out ends my calls before the sign-out request (review round 5h, Opus F3)', () => {
  it('an Accept out: hung up with the old token, once, and its reply afterwards sends nothing', async () => {
    const s = setup();
    const release = await acceptHeld(s);
    await act(async () => { await runBeforeSignOut(2_000); });
    expect(h.respondCallOnUnload.mock.calls.filter(([cid]) => cid === 'callB')).toEqual([['callB', 'hang_up', 'token']]);
    switchTo(s, null, null);
    await flush();
    await release(taken());
    expect(sent('hang_up', 'callB')).toHaveLength(0);
    expect(unloads('callB')).toEqual(['hang_up']);
    expect(s.d.connect).not.toHaveBeenCalled();
  });
  it('a ring of mine still ringing is cancelled before the sign-out', async () => {
    const s = setup();
    const row = chatCallRow({ id: 'call1', startedBy: 'u1', ringUntil: iso(T0 + 30_000) });
    h.server.set(row.id, { ...state(row), callerName: null, callerAvatarUrl: null });
    h.ringCall.mockResolvedValue({ ok: true, status: 'ringing', state: state(row) });
    act(() => s.flow().ring('c1', false));
    await flush();
    await act(async () => { await runBeforeSignOut(2_000); });
    expect(unloads('call1')).toEqual(['cancel']);
    // The account change the sign-out brings sends nothing more for it, even after a render in between.
    s.view.rerender();
    switchTo(s, null, null);
    await flush();
    expect(s.flow().outgoing).toBeNull();
    expect(unloads('call1')).toEqual(['cancel']);
    expect(sent('cancel', 'call1')).toHaveLength(0);
  });
  it('an answered call is hung up before the sign-out, once, the account change sending nothing more', async () => {
    const s = setup();
    const release = await acceptHeld(s);
    await release(taken());
    expect(s.d.connect).toHaveBeenCalledTimes(1);
    await act(async () => { await runBeforeSignOut(2_000); });
    expect(unloads('callB')).toEqual(['hang_up']);
    s.view.rerender();
    switchTo(s, null, null);
    await flush();
    expect(unloads('callB')).toEqual(['hang_up']);
  });
  it('control: with no sign-out step the ring is ended only by the account change, after the sign-out request', async () => {
    const s = setup();
    const row = chatCallRow({ id: 'call1', startedBy: 'u1', ringUntil: iso(T0 + 30_000) });
    h.server.set(row.id, { ...state(row), callerName: null, callerAvatarUrl: null });
    h.ringCall.mockResolvedValue({ ok: true, status: 'ringing', state: state(row) });
    act(() => s.flow().ring('c1', false));
    await flush();
    expect(unloads('call1')).toEqual([]);
    switchTo(s, null, null);
    await flush();
    expect(unloads('call1')).toEqual(['cancel']);
  });
  it('control: nothing of mine going: the sign-out sends nothing', async () => {
    setup();
    await act(async () => { await runBeforeSignOut(2_000); });
    expect(h.respondCallOnUnload).not.toHaveBeenCalled();
  });
});

// Probe P4 (round 5h): the Accept timer outlives a successful Accept and must do nothing then.
describe('P1711 the Accept deadline after a successful Accept (review round 5h)', () => {
  it('no hang-up and no closed note after the deadline', async () => {
    const s = setup();
    const release = await acceptHeld(s);
    await release(taken());
    expect(s.d.connect).toHaveBeenCalledTimes(1);
    await advance(55_000);
    expect(sent('hang_up', 'callB')).toHaveLength(0);
    expect(s.flow().incomingClosed).toBe(null);
  });
});
