/**
 * P1711 review round 5d (Opus N4-N8): what an Accept may change in the media held for another call, and a last-moment answer
 * at sign-out. Same harness as p1711-direct-call-flow.test.tsx (split out because that file is already long): the data
 * layer, the microphone and the sounds are mocked, the server is a map of rows, and timers are fake. The scenarios are the
 * reviewer's probes, each asserting the behaviour the spec requires (D21, D22, D24).
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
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

const T0 = Date.parse('2026-11-25T10:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();
const stream = () => ({ getTracks: () => [{ stop: vi.fn() }], getAudioTracks: () => [{ enabled: true }] }) as unknown as MediaStream;

const deps = () => ({
  account: 'u1',
  accessToken: 'token',
  busy: false,
  connect: vi.fn().mockResolvedValue(undefined),
  leaveEngine: vi.fn().mockResolvedValue(undefined),
  // Added in review round 2 (Codex 5): the flow leaves as ended by the server for an hour or budget end.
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

const state = (call: ChatCall) => ({ call, clockOffsetMs: 0 });
const ringingRow = (over: Partial<ChatCall> = {}) => chatCallRow({ id: 'call1', startedBy: 'u1', ringUntil: iso(T0 + 30_000), ...over });

const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
/** A row changes on the server and the chat channel delivers it. */
async function emit(call: ChatCall, caller?: Partial<MineCall>) {
  if (call.endedAt) h.server.delete(call.id);
  else h.server.set(call.id, { ...state(call), callerName: 'Alex', callerAvatarUrl: null, ...caller });
  await act(async () => { h.listeners.forEach((fn) => fn(call)); await vi.advanceTimersByTimeAsync(0); });
}

function setup() {
  const d = deps();
  const view = renderHook(() => useDirectCallFlow(d));
  return { d, view, flow: () => view.result.current };
}

/** The caller presses Call: the ring answers `ringing`, and the row is on the server. */
async function ringOut(s: ReturnType<typeof setup>, row: ChatCall = ringingRow()) {
  h.server.set(row.id, { ...state(row), callerName: null, callerAvatarUrl: null });
  h.ringCall.mockResolvedValue({ ok: true, status: 'ringing', state: state(row) });
  act(() => s.flow().ring('c1', false));
  await flush();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  h.server.clear();
  h.listeners.clear();
  h.ringCall.mockReset();
  // The server's answer by action: a ringing report leaves the call ringing; cancel and expire end it with their reason.
  h.respondCall.mockReset().mockImplementation((id: string, action: string) => {
    if (action === 'ringing') return Promise.resolve({ ok: true, status: 'ringing', state: state(ringingRow({ id, startedBy: 'other', rangAt: iso(Date.now()) })) });
    const endReason = action === 'cancel' ? 'cancelled' : action === 'expire' ? 'missed' : 'hung_up';
    return Promise.resolve({ ok: true, status: 'ended', state: state(ringingRow({ id, endedAt: iso(Date.now()), endReason })) });
  });
  h.respondCallOnUnload.mockReset();
  // Null = the read failed; the flow then falls back to its own list of calls.
  h.getCall.mockReset().mockResolvedValue(null);
  h.acquireMic.mockReset().mockImplementation(() => Promise.resolve(stream()));
});
afterEach(() => {
  vi.useRealTimers();
  setVisibility('visible');
});

function setVisibility(v: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
}

const fixedStream = () => { const t = { stop: vi.fn(), enabled: true }; return { getTracks: () => [t], getAudioTracks: () => [t], track: t } as unknown as MediaStream & { track: { stop: ReturnType<typeof vi.fn> } }; };
const sent = (action: string, id?: string) => h.respondCall.mock.calls.filter(([cid, a]) => a === action && (!id || cid === id));
const engine = (s: ReturnType<typeof setup>, st: 'joining' | 'in-call' | 'idle' | 'failed' | 'leaving') => {
  (s.d as { engineStatus: string }).engineStatus = st;
  s.view.rerender();
};
// Typed as a callable mock so the typecheck accepts the call below (type only; vitest never typechecked it).
let gum: Mock<(...a: unknown[]) => Promise<MediaStream>>;
beforeEach(() => {
  gum = vi.fn().mockResolvedValue(stream());
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: (...a: unknown[]) => gum(...a) } });
});
const rowB = chatCallRow({ id: 'callB', conversationId: 'c2', startedBy: 'other', video: true, ringUntil: iso(T0 + 40_000) });

/** Call A (mine, audio) is connecting; video call B rings in; Accept with its reply held. `refuse`: the server refuses it. */
async function acceptWhileJoining(s: ReturnType<typeof setup>, refuse = false) {
  await ringOut(s);
  await emit(ringingRow({ rangAt: iso(T0 + 500), answeredAt: iso(T0 + 1000) }));
  engine(s, 'joining');
  let release!: () => void;
  const base = h.respondCall.getMockImplementation()!;
  h.respondCall.mockImplementation((id: string, action: string) => {
    if (id === 'callB' && action === 'ringing') return Promise.resolve({ ok: true, status: 'ringing', state: state({ ...rowB, rangAt: iso(Date.now()) }) });
    if (id === 'callB' && action === 'accept') {
      return new Promise((r) => {
        release = () => r(refuse ? { ok: false, reason: 'failed' } : { ok: true, status: 'answered', state: state({ ...rowB, rangAt: iso(T0 + 1500), answeredAt: iso(Date.now()) }) });
      });
    }
    return base(id, action);
  });
  await emit(rowB);
  expect(s.flow().incoming?.callId).toBe('callB');
  act(() => s.flow().accept());
  await flush();
  return () => act(async () => { release(); await vi.advanceTimersByTimeAsync(0); });
}

describe('P1711 an Accept takes over the media of a call still connecting (review round 5d, Opus N5)', () => {
  it('control: video call B accepted with its camera refused while A connects shows the camera note', async () => {
    const s = setup();
    gum.mockRejectedValue(new Error('denied'));
    const finish = await acceptWhileJoining(s);
    await finish();
    engine(s, 'leaving'); engine(s, 'idle'); engine(s, 'joining'); engine(s, 'in-call');
    expect(s.flow().cameraRefused).toBe(true);
  });
  it('A failing before the Accept reply leaves B its camera note', async () => {
    const s = setup();
    gum.mockRejectedValue(new Error('denied'));
    const finish = await acceptWhileJoining(s);
    engine(s, 'failed');
    await flush();
    await finish();
    engine(s, 'joining'); engine(s, 'in-call');
    expect(s.flow().cameraRefused).toBe(true);
  });
  it('A failing before the Accept reply does not stop the microphone and camera B joins with', async () => {
    const s = setup();
    const cam = fixedStream();
    gum.mockResolvedValue(cam);
    const mic = fixedStream();
    h.acquireMic.mockResolvedValue(mic);
    const finish = await acceptWhileJoining(s);
    engine(s, 'failed');
    await flush();
    const camStopped = cam.track.stop.mock.calls.length;
    expect(mic.track.stop).not.toHaveBeenCalled();
    await finish();
    expect(camStopped).toBe(0);
    expect(s.d.connect).toHaveBeenLastCalledWith('c2', expect.objectContaining({ callId: 'callB' }));
  });

  it('a refused Accept gives A its media back: kept while A connects, let go once A has its own', async () => {
    const s = setup();
    const mic = fixedStream();
    h.acquireMic.mockResolvedValue(mic);
    const cam = fixedStream();
    gum.mockResolvedValue(cam);
    const finish = await acceptWhileJoining(s, true);
    await finish();
    // The camera the Accept opened goes at once; A's microphone stays held until A's engine has its own copy.
    expect(cam.track.stop).toHaveBeenCalled();
    expect(mic.track.stop).not.toHaveBeenCalled();
    engine(s, 'in-call');
    expect(s.flow().directCallId).toBe('call1');
    expect(mic.track.stop).toHaveBeenCalled();
  });
});

describe('P1711 a failed Accept leaves my ring its own camera answer (review round 5d, Opus N4, N7)', () => {
  /** My VIDEO ring with its camera prompt still open; audio call B rings; Accept, reply held. */
  async function setupRingCamPending() {
    const s = setup();
    let camAnswer!: { ok: (m: MediaStream) => void; no: () => void };
    gum.mockImplementation(() => new Promise((res, rej) => { camAnswer = { ok: res, no: () => rej(new Error('denied')) }; }));
    const row = ringingRow({ video: true });
    h.server.set(row.id, { ...state(row), callerName: null, callerAvatarUrl: null });
    h.ringCall.mockResolvedValue({ ok: true, status: 'ringing', state: state(row) });
    act(() => s.flow().ring('c1', true));
    await flush();
    expect(s.flow().outgoing?.phase).toBe('starting');
    const rowBa = { ...rowB, video: false };
    let release!: () => void;
    const base = h.respondCall.getMockImplementation()!;
    h.respondCall.mockImplementation((id: string, action: string) => {
      if (id === 'callB' && action === 'ringing') return Promise.resolve({ ok: true, status: 'ringing', state: state({ ...rowBa, rangAt: iso(Date.now()) }) });
      if (id === 'callB' && action === 'accept') return new Promise((r) => { release = () => r({ ok: false, reason: 'failed' }); });
      return base(id, action);
    });
    await emit(rowBa);
    expect(s.flow().incoming?.callId).toBe('callB');
    act(() => s.flow().accept());
    await flush();
    return { s, camAnswer: () => camAnswer, release: () => act(async () => { release(); await vi.advanceTimersByTimeAsync(0); }) };
  }
  it('my ring keeps its camera note when its camera is refused while the Accept is out', async () => {
    const { s, camAnswer, release } = await setupRingCamPending();
    await act(async () => { camAnswer().no(); await vi.advanceTimersByTimeAsync(0); });
    expect(s.flow().cameraRefused).toBe(true);
    await release();
    await advance(10);
    expect(s.flow().outgoing?.phase).toBe('calling');
    expect(s.flow().cameraRefused).toBe(true);
  });
  it('my ring keeps its camera, and connects with video, when it is granted while the Accept is out', async () => {
    const { s, camAnswer, release } = await setupRingCamPending();
    const cam = fixedStream();
    await act(async () => { camAnswer().ok(cam); await vi.advanceTimersByTimeAsync(0); });
    await release();
    await advance(10);
    const stopped = cam.track.stop.mock.calls.length > 0;
    await emit(ringingRow({ video: true, rangAt: iso(T0 + 500), answeredAt: iso(T0 + 2000) }));
    engine(s, 'joining'); engine(s, 'in-call');
    expect(stopped).toBe(false);
    expect(s.d.turnCameraOn).toHaveBeenCalledTimes(1);
  });
});

describe('P1711 sign-out while the No answer reply is out (review round 5d, Opus N8)', () => {
  it('the call is ended at sign-out by the account it belongs to', async () => {
    const s = setup();
    await ringOut(s);
    let release!: () => void;
    const base = h.respondCall.getMockImplementation()!;
    h.respondCall.mockImplementation((id: string, action: string) => action === 'expire'
      ? new Promise((r) => { release = () => r({ ok: true, status: 'answered', state: state(ringingRow({ answeredAt: iso(T0 + 29_900) })) }); })
      : base(id, action));
    await advance(30_500);
    expect(sent('expire', 'call1')).toHaveLength(1);
    (s.d as { account: string | null; accessToken: string | null }).account = null;
    (s.d as { account: string | null; accessToken: string | null }).accessToken = null;
    s.view.rerender();
    const unloadBefore = h.respondCallOnUnload.mock.calls.filter(([id]) => id === 'call1').length;
    await act(async () => { release(); await vi.advanceTimersByTimeAsync(3000); });
    expect(unloadBefore).toBeGreaterThan(0);
  });
});

describe('P1711 a failed End and accept keeps the connected call as it was (review round 5d, Opus N6)', () => {
  it('the connected call keeps its camera note', async () => {
    const s = setup();
    gum.mockRejectedValue(new Error('denied'));
    const rowA = chatCallRow({ id: 'callA', conversationId: 'c3', startedBy: 'other', video: true, ringUntil: iso(T0 + 40_000) });
    const rowB2 = chatCallRow({ id: 'callB', conversationId: 'c2', startedBy: 'other2', video: false, startedAt: iso(T0 + 100), ringUntil: iso(T0 + 50_000) });
    const base = h.respondCall.getMockImplementation()!;
    h.respondCall.mockImplementation((id: string, action: string) => {
      if (action === 'ringing') return Promise.resolve({ ok: true, status: 'ringing', state: state({ ...(id === 'callA' ? rowA : rowB2), rangAt: iso(Date.now()) }) });
      if (id === 'callA' && action === 'accept') return Promise.resolve({ ok: true, status: 'answered', state: state({ ...rowA, rangAt: iso(T0 + 10), answeredAt: iso(Date.now()) }) });
      if (id === 'callB' && action === 'accept') return Promise.resolve({ ok: false, reason: 'failed' });
      return base(id, action);
    });
    await emit(rowA);
    act(() => s.flow().accept());
    await flush();
    engine(s, 'joining'); engine(s, 'in-call');
    expect(s.flow().cameraRefused).toBe(true);
    await emit(rowB2);
    expect(s.flow().incoming?.callId).toBe('callB');
    act(() => s.flow().accept());
    await advance(10);
    expect(s.flow().directCallId).toBe('callA');
    expect(s.flow().cameraRefused).toBe(true);
  });
});

// ── Review round 5e ──────────────────────────────────────────────────────────────────────────────────────────────────

/** The page closes (not kept in the back-forward cache). */
function pagehide() {
  const e = new Event('pagehide');
  Object.defineProperty(e, 'persisted', { value: false });
  window.dispatchEvent(e);
}
/** The actions sent for this call with a request that outlives the page. */
const unloads = (id: string) => h.respondCallOnUnload.mock.calls.filter(([cid]) => cid === id).map(([, a]) => a);
function signOut(s: ReturnType<typeof setup>) {
  (s.d as { account: string | null; accessToken: string | null }).account = null;
  (s.d as { account: string | null; accessToken: string | null }).accessToken = null;
  s.view.rerender();
}
/** Holds the reply to this action for call1; returns what releases it as answered at the last moment. */
function holdReply(action: string) {
  let release!: () => void;
  const base = h.respondCall.getMockImplementation()!;
  h.respondCall.mockImplementation((id: string, a: string) => (id === 'call1' && a === action
    ? new Promise((r) => { release = () => r({ ok: true, status: 'answered', state: state(ringingRow({ answeredAt: iso(Date.now()) })) }); })
    : base(id, a)));
  return () => act(async () => { release(); await vi.advanceTimersByTimeAsync(3000); });
}
/** Video call B rings in and is accepted, its reply held; `refuse` releases it as refused. */
async function acceptHeld(s: ReturnType<typeof setup>) {
  let release!: () => void;
  const base = h.respondCall.getMockImplementation()!;
  h.respondCall.mockImplementation((id: string, action: string) => {
    if (id === 'callB' && action === 'ringing') return Promise.resolve({ ok: true, status: 'ringing', state: state({ ...rowB, rangAt: iso(Date.now()) }) });
    if (id === 'callB' && action === 'accept') return new Promise((r) => { release = () => r({ ok: false, reason: 'failed' }); });
    return base(id, action);
  });
  await emit(rowB);
  act(() => s.flow().accept());
  await flush();
  return () => act(async () => { release(); await vi.advanceTimersByTimeAsync(10); });
}
const ringC3 = () => h.ringCall.mockResolvedValue({ ok: true, status: 'ringing', state: state(ringingRow({ id: 'call3', conversationId: 'c3' })) });

describe('P1711 Cancel still out when the page closes or the account signs out (review round 5e, Gemini 6)', () => {
  it('the page closes before the cancel reply: the call is cancelled, and hung up in case it was answered meanwhile', async () => {
    const s = setup();
    await ringOut(s);
    holdReply('cancel');
    act(() => s.flow().closeOutgoing());
    await flush();
    expect(sent('cancel', 'call1')).toHaveLength(1);
    pagehide();
    expect(unloads('call1')).toEqual(['cancel', 'hang_up']);
  });
  it('sign-out before the cancel reply: the same, by the account it belongs to', async () => {
    const s = setup();
    await ringOut(s);
    holdReply('cancel');
    act(() => s.flow().closeOutgoing());
    await flush();
    signOut(s);
    expect(unloads('call1')).toEqual(['cancel', 'hang_up']);
    expect(h.respondCallOnUnload).toHaveBeenCalledWith('call1', 'cancel', 'token');
  });
  it('control: a cancel whose reply is in is not sent again at page close', async () => {
    const s = setup();
    await ringOut(s);
    act(() => s.flow().closeOutgoing());
    await advance(10);
    pagehide();
    expect(unloads('call1')).toEqual([]);
  });
});

// Review round 5e: D22's own case had no test (mutation check). A ring still ringing is cancelled when the page closes or
// the account signs out, once, and nothing else is sent for it.
describe('P1711 a ring still ringing ends with the page or the account (D22)', () => {
  it('the page closes while it rings: the call is cancelled', async () => {
    const s = setup();
    await ringOut(s);
    pagehide();
    expect(unloads('call1')).toEqual(['cancel']);
  });
  it('sign-out while it rings: the call is cancelled by the account it belongs to', async () => {
    const s = setup();
    await ringOut(s);
    signOut(s);
    expect(unloads('call1')).toEqual(['cancel']);
    expect(h.respondCallOnUnload).toHaveBeenCalledWith('call1', 'cancel', 'token');
  });
});

describe('P1711 an expiry still out when No answer is closed or replaced (review round 5e, Opus N8 residual)', () => {
  async function expireHeld(s: ReturnType<typeof setup>) {
    await ringOut(s);
    const finish = holdReply('expire');
    await advance(30_500);
    expect(sent('expire', 'call1')).toHaveLength(1);
    expect(s.flow().outgoing?.phase).toBe('no_answer');
    return finish;
  }
  it('Close on No answer, then the page closes: the call is hung up', async () => {
    const s = setup();
    await expireHeld(s);
    act(() => s.flow().closeOutgoing());
    pagehide();
    expect(unloads('call1')).toContain('hang_up');
  });
  it('Close on No answer, then sign-out: the call is hung up by the account it belongs to', async () => {
    const s = setup();
    const finish = await expireHeld(s);
    act(() => s.flow().closeOutgoing());
    signOut(s);
    expect(unloads('call1')).toContain('hang_up');
    await finish();
  });
  it('Call again in the same chat, then the page closes: the call is hung up', async () => {
    const s = setup();
    await expireHeld(s);
    h.ringCall.mockImplementation(() => new Promise(() => {}));
    act(() => s.flow().ring('c1', false));
    await flush();
    pagehide();
    expect(unloads('call1')).toContain('hang_up');
  });
  it('No answer still on screen at page close: one hang-up, not two', async () => {
    const s = setup();
    await expireHeld(s);
    pagehide();
    expect(unloads('call1').filter((a) => a === 'hang_up')).toHaveLength(1);
  });
  // Review round 5e (mutation check): the expiry's reply is in (answered at the last moment) and the microphone is still
  // being asked for, so nothing is still out, and only the No answer screen says the call may be answered.
  it('answered at the last moment, the page closes while the microphone is asked for: the call is hung up', async () => {
    const s = setup();
    const finish = await expireHeld(s);
    h.acquireMic.mockImplementation(() => new Promise(() => {}));
    const asked = h.acquireMic.mock.calls.length;
    await finish();
    expect(h.acquireMic.mock.calls.length).toBe(asked + 1);
    expect(s.flow().outgoing?.phase).toBe('no_answer');
    pagehide();
    expect(unloads('call1')).toEqual(['hang_up']);
  });
  // Review round 5f (Codex, N8 residual): as above, but Close is pressed first, so the No answer screen no longer says the
  // call may be answered; only the expiry, still recorded until its continuation ends, does.
  it('answered at the last moment, Close is pressed during the microphone prompt, then the page closes: the call is hung up', async () => {
    const s = setup();
    const finish = await expireHeld(s);
    h.acquireMic.mockImplementation(() => new Promise(() => {}));
    await finish();
    act(() => s.flow().closeOutgoing());
    await flush();
    expect(s.flow().outgoing).toBeNull();
    pagehide();
    expect(unloads('call1')).toEqual(['hang_up']);
  });
});

describe('P1711 Call pressed while an Accept is in flight (review round 5e, Gemini 1)', () => {
  it('starts no ring, so a refused Accept cannot stop a camera the ring took over', async () => {
    const s = setup();
    ringC3();
    const refuse = await acceptHeld(s);
    act(() => s.flow().ring('c3', true));
    await flush();
    expect(h.ringCall).not.toHaveBeenCalled();
    expect(s.flow().outgoing).toBeNull();
    await refuse();
    act(() => s.flow().ring('c3', true));
    await flush();
    expect(h.ringCall).toHaveBeenCalledTimes(1);
  });
  it('a microphone refused on Accept does not keep Call from working', async () => {
    const s = setup();
    ringC3();
    h.acquireMic.mockRejectedValueOnce(new Error('denied'));
    await acceptHeld(s);
    expect(s.flow().incoming?.micBlocked).toBe(true);
    act(() => s.flow().ring('c3', false));
    await flush();
    expect(h.ringCall).toHaveBeenCalledTimes(1);
  });
  it('sign-out during an Accept does not keep Call from working for the next account', async () => {
    const s = setup();
    ringC3();
    await acceptHeld(s);
    signOut(s);
    (s.d as { account: string | null; accessToken: string | null }).account = 'u2';
    (s.d as { account: string | null; accessToken: string | null }).accessToken = 'token2';
    s.view.rerender();
    act(() => s.flow().ring('c3', false));
    await flush();
    expect(h.ringCall).toHaveBeenCalledTimes(1);
  });
});

describe('P1711 a camera race between my video ring and an Accept (review round 5e, Opus R4)', () => {
  it('the camera does not come on when the ring screen showed it off throughout', async () => {
    const s = setup();
    const pend: ((m: MediaStream) => void)[] = [];
    gum.mockImplementation(() => new Promise((res) => { pend.push(res); }));
    const row = ringingRow({ video: true });
    h.server.set(row.id, { ...state(row), callerName: null, callerAvatarUrl: null });
    h.ringCall.mockResolvedValue({ ok: true, status: 'ringing', state: state(row) });
    act(() => s.flow().ring('c1', true));
    await flush();
    const refuse = await acceptHeld(s);
    expect(pend).toHaveLength(2);
    // B's camera answers first and is the one held; the ring's arrives second and is let go.
    // `!`: type only (the length is asserted just above), so tsc's possibly-undefined check passes; behaviour unchanged.
    await act(async () => { pend[1]!(fixedStream()); await vi.advanceTimersByTimeAsync(0); });
    await act(async () => { pend[0]!(fixedStream()); await vi.advanceTimersByTimeAsync(0); });
    expect(s.flow().preCameraOn).toBe(false);
    await refuse();
    await emit(ringingRow({ video: true, rangAt: iso(T0 + 500), answeredAt: iso(T0 + 2000) }));
    engine(s, 'joining'); engine(s, 'in-call');
    expect(s.flow().preCameraOn).toBe(false);
    expect(s.d.turnCameraOn).not.toHaveBeenCalled();
  });
});

// ── Review round 5f ──────────────────────────────────────────────────────────────────────────────────────────────────
// Each test is a reviewer's probe of fc1e06bc0, asserting the behaviour the spec requires (D19, D21, D22, D23).

/** Signs straight into another account, with no signed-out render in between (a magic link opened while signed in). */
function switchTo(s: ReturnType<typeof setup>, account: string, token: string) {
  (s.d as { account: string | null; accessToken: string | null }).account = account;
  (s.d as { account: string | null; accessToken: string | null }).accessToken = token;
  s.view.rerender();
}

// Codex 1, Gemini NF2: an Accept whose reply never came blocked Call until a reload, with nothing on screen saying why.
describe('P1711 an Accept still waiting when its card closes or its call ends (review round 5f, Codex 1)', () => {
  it('the card closes at the deadline: Call works at once, and the call is hung up in case the server took the Accept', async () => {
    const s = setup();
    ringC3();
    await acceptHeld(s);
    expect(sent('accept', 'callB')).toHaveLength(1);
    await advance(40_500);
    expect(s.flow().incoming).toBeNull();
    expect(sent('hang_up', 'callB')).toHaveLength(1);
    act(() => s.flow().ring('c3', false));
    await flush();
    expect(h.ringCall).toHaveBeenCalledTimes(1);
  });
  it('the card closes at the deadline while the microphone is still asked for: nothing was sent, so no hang-up', async () => {
    const s = setup();
    ringC3();
    h.acquireMic.mockImplementation(() => new Promise(() => {}));
    await acceptHeld(s);
    expect(sent('accept', 'callB')).toHaveLength(0);
    await advance(40_500);
    expect(sent('hang_up', 'callB')).toHaveLength(0);
    h.acquireMic.mockImplementation(() => Promise.resolve(stream()));
    act(() => s.flow().ring('c3', false));
    await flush();
    expect(h.ringCall).toHaveBeenCalledTimes(1);
  });
  it('the caller ends the call while the Accept waits: the card says it ended, Call works, and nothing more is sent', async () => {
    const s = setup();
    ringC3();
    await acceptHeld(s);
    await emit({ ...rowB, endedAt: iso(Date.now()), endReason: 'cancelled' });
    expect(s.flow().incoming).toBeNull();
    expect(s.flow().incomingClosed).toBe('ended');
    expect(sent('hang_up', 'callB')).toHaveLength(0);
    act(() => s.flow().ring('c3', false));
    await flush();
    expect(h.ringCall).toHaveBeenCalledTimes(1);
  });
  // Review round 6d (Gemini 3, not reproduced): a video Accept whose call ends during its camera prompt lets go the
  // microphone it took (abandonAccept) and the camera granted after it, and sends nothing.
  it('the caller ends a video call during the Accept\'s camera prompt: microphone and camera go, nothing is sent', async () => {
    const s = setup();
    const mic = fixedStream();
    h.acquireMic.mockImplementation(() => Promise.resolve(mic));
    let grantCam: (m: MediaStream) => void = () => {};
    gum.mockImplementation(() => new Promise((r) => { grantCam = r; }));
    await acceptHeld(s);
    expect(gum).toHaveBeenCalledTimes(1);
    expect(mic.track.stop).not.toHaveBeenCalled();
    await emit({ ...rowB, endedAt: iso(Date.now()), endReason: 'cancelled' });
    const cam = fixedStream();
    await act(async () => { grantCam(cam); await vi.advanceTimersByTimeAsync(10); });
    expect(mic.track.stop).toHaveBeenCalled();
    expect(cam.track.stop).toHaveBeenCalled();
    expect(sent('accept', 'callB')).toHaveLength(0);
    expect(s.flow().incomingClosed).toBe('ended');
  });
  it('control: an Accept the server takes before the deadline is not hung up at the deadline', async () => {
    const s = setup();
    const finish = await acceptWhileJoining(s);
    await finish();
    await advance(40_500);
    expect(sent('hang_up', 'callB')).toHaveLength(0);
  });
});

// Gemini NF1: a reply held across an account change was merged into the next account's calls.
describe('P1711 a reply that comes back after the account changed (review round 5f, Gemini NF1)', () => {
  it('a ringing report for the old account does not ring the next account', async () => {
    const s = setup();
    let release!: () => void;
    const base = h.respondCall.getMockImplementation()!;
    h.respondCall.mockImplementation((id: string, action: string) => (id === 'callB' && action === 'ringing'
      ? new Promise((r) => { release = () => r({ ok: true, status: 'ringing', state: state({ ...rowB, rangAt: iso(Date.now()) }) }); })
      : base(id, action)));
    await emit(rowB);
    expect(sent('ringing', 'callB')).toHaveLength(1);
    // u2 cannot see call B: the server's list for u2 is empty, and u2's first read runs inside switchTo.
    h.server.clear();
    signOut(s);
    switchTo(s, 'u2', 'token2');
    await flush();
    expect(s.flow().calls.has('callB')).toBe(false);
    await act(async () => { release(); await vi.advanceTimersByTimeAsync(0); });
    expect(s.flow().calls.has('callB')).toBe(false);
    expect(s.flow().incoming).toBeNull();
  });
});

// Codex 2: Cancel and a page close in the same moment sent the cancel twice.
describe('P1711 Cancel, then the page closes at once (review round 5f, Codex 2)', () => {
  it('the cancel goes out once with the page', async () => {
    const s = setup();
    await ringOut(s);
    holdReply('cancel');
    act(() => { s.flow().closeOutgoing(); pagehide(); });
    expect(unloads('call1').filter((a) => a === 'cancel')).toHaveLength(1);
    expect(unloads('call1')).toContain('hang_up');
  });
});

// GLM 1, Codex on the N8 residual: the hang-up that follows an "answered" reply was not covered by a page close.
describe('P1711 the hang-up after a cancel crossed an answer (review round 5f, GLM 1)', () => {
  it('the page closes while that hang-up is out: it is sent again with the page, and the cancel is not', async () => {
    const s = setup();
    await ringOut(s);
    const base = h.respondCall.getMockImplementation()!;
    h.respondCall.mockImplementation((id: string, a: string) => {
      if (id === 'call1' && a === 'cancel') return Promise.resolve({ ok: true, status: 'answered', state: state(ringingRow({ answeredAt: iso(Date.now()) })) });
      if (id === 'call1' && a === 'hang_up') return new Promise(() => {});
      return base(id, a);
    });
    act(() => s.flow().closeOutgoing());
    await flush();
    expect(sent('hang_up', 'call1')).toHaveLength(1);
    pagehide();
    expect(unloads('call1')).toEqual(['hang_up']);
  });
});

// Codex on Gemini 6: a failed cancel's retry went out after sign-out, under the next account's session.
describe('P1711 a retry after the account changed (review round 5f)', () => {
  it('a cancel that failed is not retried once sign-out has sent it with the page', async () => {
    const s = setup();
    await ringOut(s);
    const base = h.respondCall.getMockImplementation()!;
    h.respondCall.mockImplementation((id: string, a: string) => (id === 'call1' && a === 'cancel'
      ? Promise.resolve({ ok: false, reason: 'failed' })
      : base(id, a)));
    act(() => s.flow().closeOutgoing());
    await flush();
    expect(sent('cancel', 'call1')).toHaveLength(1);
    signOut(s);
    expect(unloads('call1')).toContain('cancel');
    await advance(2000);
    expect(sent('cancel', 'call1')).toHaveLength(1);
  });
});

// Opus F4: signing straight into another account sent the old account's cancel with the new account's token.
describe('P1711 a direct switch to another account (review round 5f, Opus F4)', () => {
  it('the ring still ringing is cancelled with its own account token', async () => {
    const s = setup();
    await ringOut(s);
    switchTo(s, 'u2', 'token2');
    expect(h.respondCallOnUnload).toHaveBeenCalledWith('call1', 'cancel', 'token');
    expect(h.respondCallOnUnload).not.toHaveBeenCalledWith('call1', 'cancel', 'token2');
  });
  it('control: after the switch, a page close uses the new account token', async () => {
    const s = setup();
    switchTo(s, 'u2', 'token2');
    h.ringCall.mockResolvedValue({ ok: true, status: 'ringing', state: state(ringingRow({ startedBy: 'u2' })) });
    h.server.set('call1', { ...state(ringingRow({ startedBy: 'u2' })), callerName: null, callerAvatarUrl: null });
    act(() => s.flow().ring('c1', false));
    await flush();
    pagehide();
    expect(h.respondCallOnUnload).toHaveBeenCalledWith('call1', 'cancel', 'token2');
  });
});
