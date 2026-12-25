/**
 * P1711 D16-D23: the ringing state machine (use-direct-call-flow.ts) as a hook, with the data layer, the microphone and the
 * sounds mocked and fake timers for the deadlines. The server is a map of rows: `emit` changes a row the way the chat
 * channel does, and `getMyCalls` reads the same map, so the hook's own resync never contradicts a test.
 */
import { preferredDevice, rememberDevice } from '@/lib/calls/call-devices';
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
  resyncs: new Set<() => void>(),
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
  // Test changed (review round 68, Gemini 5): the resync is captured, so a test can resync the way the chat channel does.
  onChatResync: (fn: () => void) => {
    h.resyncs.add(fn);
    return () => { h.resyncs.delete(fn); };
  },
}));
vi.mock('@/lib/audio/mic-owner', () => ({ onMicSwitch: () => () => undefined, acquireMic: () => h.acquireMic() }));
vi.mock('@/lib/calls/call-sounds', () => ({ playEndTone: vi.fn(), primeCallSound: vi.fn() }));
vi.mock('@/lib/device/is-ios', () => ({ isIOSDevice: () => false }));
vi.mock('@/lib/calls/use-call', () => ({ CALL_CAMERA_CONSTRAINTS: {} }));

import { useDirectCallFlow } from '@/app/contexts/use-direct-call-flow';
import { playEndTone } from '@/lib/calls/call-sounds';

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
  h.resyncs.clear();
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

/** The chat channel resyncs (a reconnect, a return to the tab). */
async function resync() {
  await act(async () => { h.resyncs.forEach((fn) => fn()); await vi.advanceTimersByTimeAsync(0); });
  await flush();
}

function setVisibility(v: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
}

describe('P1711 the caller', () => {
  it('ring: calling, then ringing when rangAt arrives, then connect when answeredAt arrives', async () => {
    const s = setup();
    await ringOut(s);
    expect(h.ringCall).toHaveBeenCalledWith('c1', false);
    expect(s.flow().outgoing?.phase).toBe('calling');
    expect(s.d.connect).not.toHaveBeenCalled();
    await emit(ringingRow({ rangAt: iso(T0 + 1000) }));
    expect(s.flow().outgoing?.phase).toBe('ringing');
    expect(s.d.connect).not.toHaveBeenCalled(); // nobody connects to the engine before the answer
    await emit(ringingRow({ rangAt: iso(T0 + 1000), answeredAt: iso(T0 + 4000) }));
    // The connect carries the mute chosen while ringing (P1711 review round 1, Codex 3): none here. It also names the call
    // (Codex 8, added in review round 1): the engine uses a pass for this call and no other.
    expect(s.d.connect).toHaveBeenCalledWith('c1', { muted: false, callId: 'call1' });
    expect(s.flow().directCallId).toBe('call1');
    expect(s.flow().outgoing).toBeNull();
  });

  // Review round 1 (Codex 7): the other person declines before the ring's own answer reaches the caller. The end
  // arrived for a call this tab did not know yet; once the answer names it, the screen shows Call declined.
  it('a decline that arrives before the ring answer still ends the ringing as declined', async () => {
    const s = setup();
    const row = ringingRow();
    let answer: (v: unknown) => void = () => {};
    h.ringCall.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    act(() => s.flow().ring('c1', false));
    await flush();
    await emit(ringingRow({ endedAt: iso(T0 + 2000), endReason: 'declined' }));
    expect(s.flow().outgoing?.phase).toBe('starting');
    await act(async () => { answer({ ok: true, status: 'ringing', state: state(row) }); await vi.advanceTimersByTimeAsync(0); });
    expect(s.flow().outgoing?.phase).toBe('declined');
  });

  it('control: with no end seen, the ring answer leaves the caller calling', async () => {
    const s = setup();
    await ringOut(s);
    expect(s.flow().outgoing?.phase).toBe('calling');
  });

  // Review round 1 (Codex 3): a mute chosen while it rang must reach the engine's join, so the first publish is muted.
  it('a mute pressed while ringing goes to the connect', async () => {
    const s = setup();
    await ringOut(s);
    act(() => s.flow().togglePreMute());
    await emit(ringingRow({ rangAt: iso(T0 + 1000), answeredAt: iso(T0 + 4000) }));
    expect(s.d.connect).toHaveBeenCalledWith('c1', { muted: true, callId: 'call1' }); // + callId: Codex 8, review round 1
  });

  it('a decline ends the ringing as declined, and the screen closes after 3 seconds', async () => {
    const s = setup();
    await ringOut(s);
    await emit(ringingRow({ endedAt: iso(T0 + 2000), endReason: 'declined' }));
    expect(s.flow().outgoing?.phase).toBe('declined');
    await advance(2900);
    expect(s.flow().outgoing?.phase).toBe('declined');
    await advance(200);
    expect(s.flow().outgoing).toBeNull();
  });

  it('busy and missed rows end the ringing as busy and no_answer', async () => {
    const a = setup();
    await ringOut(a);
    await emit(ringingRow({ endedAt: iso(T0 + 1000), endReason: 'busy' }));
    expect(a.flow().outgoing?.phase).toBe('busy');
    a.view.unmount();
    const b = setup();
    await ringOut(b, ringingRow({ id: 'call2' }));
    await emit(ringingRow({ id: 'call2', endedAt: iso(T0 + 1000), endReason: 'missed' }));
    expect(b.flow().outgoing?.phase).toBe('no_answer');
  });

  // Review round 1 (Codex 11, metered rule 4): a failed cancel is retried once, after a pause of 0.5 to 1.5 s, never
  // straight away. The control in the same test: no third request follows.
  it('a failed cancel is retried once, after a jittered pause, and not again', async () => {
    const s = setup();
    await ringOut(s);
    const cancels = () => h.respondCall.mock.calls.filter(([, action]) => action === 'cancel').length;
    h.respondCall.mockImplementation(() => Promise.resolve({ ok: false, reason: 'failed' }));
    act(() => s.flow().closeOutgoing());
    await flush();
    expect(cancels()).toBe(1);
    await advance(499);
    expect(cancels()).toBe(1);
    await advance(1001);
    expect(cancels()).toBe(2);
    await advance(10_000);
    expect(cancels()).toBe(2);
  });

  it('closeOutgoing sends cancel and closes the screen', async () => {
    const s = setup();
    await ringOut(s);
    act(() => s.flow().closeOutgoing());
    await flush();
    expect(h.respondCall).toHaveBeenCalledWith('call1', 'cancel');
    expect(s.flow().outgoing).toBeNull();
  });

  it('the caller deadline sends expire and shows no answer', async () => {
    const s = setup();
    await ringOut(s);
    await advance(30_000);
    expect(h.respondCall).not.toHaveBeenCalledWith('call1', 'expire'); // the 250 ms grace is not over
    await advance(300);
    expect(h.respondCall).toHaveBeenCalledWith('call1', 'expire');
    expect(s.flow().outgoing?.phase).toBe('no_answer');
  });

  it('the microphone refused: the ring is never sent and the screen says so', async () => {
    h.acquireMic.mockRejectedValue(new Error('denied'));
    const s = setup();
    act(() => s.flow().ring('c1', false));
    await flush();
    expect(h.ringCall).not.toHaveBeenCalled();
    expect(s.flow().outgoing).toMatchObject({ phase: 'refused', refusal: 'mic_refused' });
  });

  it('P1805 S4: too many tries with a time: refused, with the deadline on this tab\'s clock', async () => {
    h.ringCall.mockResolvedValue({ ok: false, reason: 'too_many', retryAfterS: 61 });
    const s = setup();
    act(() => s.flow().ring('c1', true));
    await flush();
    expect(s.flow().outgoing).toMatchObject({ phase: 'refused', refusal: 'too_many', video: true, retryAt: Date.now() + 61_000 });
  });

  it('P1805 S4 control: too many tries without a time: refused, and no deadline', async () => {
    h.ringCall.mockResolvedValue({ ok: false, reason: 'too_many' });
    const s = setup();
    act(() => s.flow().ring('c1', false));
    await flush();
    expect(s.flow().outgoing).toMatchObject({ phase: 'refused', refusal: 'too_many' });
    expect(s.flow().outgoing?.retryAt).toBeUndefined();
  });
});

describe('P1711 the person called', () => {
  const incomingRow = (over: Partial<ChatCall> = {}) => chatCallRow({ id: 'call1', startedBy: 'other', ringUntil: iso(T0 + 30_000), ...over });

  it('a ringing row becomes the incoming card, and the first tab reports ringing', async () => {
    const s = setup();
    await emit(incomingRow());
    expect(s.flow().incoming).toMatchObject({ callId: 'call1', callerName: 'Alex', micBlocked: false, answering: false });
    expect(h.respondCall).toHaveBeenCalledWith('call1', 'ringing');
  });

  it('accept with the microphone refused: micBlocked, and no accept is sent', async () => {
    const s = setup();
    await emit(incomingRow());
    h.acquireMic.mockRejectedValue(new Error('denied'));
    act(() => s.flow().accept());
    await flush();
    expect(s.flow().incoming?.micBlocked).toBe(true);
    expect(h.respondCall.mock.calls.filter(([, action]) => action === 'accept')).toHaveLength(0);
    expect(s.d.connect).not.toHaveBeenCalled();
  });

  it('accept refused as not_yours on a call answered elsewhere: the card closes with "elsewhere"', async () => {
    const s = setup();
    await emit(incomingRow());
    let refuse: (v: unknown) => void = () => {};
    h.respondCall.mockImplementation((id: string, action: string) =>
      action === 'accept'
        ? new Promise((resolve) => { refuse = resolve; })
        : Promise.resolve({ ok: true, status: 'ringing', state: state(incomingRow({ id })) }));
    act(() => s.flow().accept());
    await flush();
    // Another device answered while this tab's accept was out.
    await emit(incomingRow({ answeredAt: iso(T0 + 3000) }));
    await act(async () => { refuse({ ok: false, reason: 'not_yours' }); await vi.advanceTimersByTimeAsync(0); });
    expect(s.flow().incomingClosed).toBe('elsewhere');
    expect(s.d.connect).not.toHaveBeenCalled();
  });

  it('control: accept refused as not_yours on a call nobody answered closes with "ended"', async () => {
    const s = setup();
    await emit(incomingRow());
    h.respondCall.mockImplementation((id: string, action: string) =>
      Promise.resolve(action === 'accept' ? { ok: false, reason: 'not_yours' } : { ok: true, status: 'ringing', state: state(incomingRow({ id })) }));
    act(() => s.flow().accept());
    await flush();
    expect(s.flow().incomingClosed).toBe('ended');
  });

  // The refusal can arrive before the other device's answer reaches this tab's list, so the flow reads the call itself.
  it('accept refused as not_yours: the server read says answered, though the list never saw it, so "elsewhere"', async () => {
    const s = setup();
    await emit(incomingRow());
    h.respondCall.mockImplementation((id: string, action: string) =>
      Promise.resolve(action === 'accept' ? { ok: false, reason: 'not_yours' } : { ok: true, status: 'ringing', state: state(incomingRow({ id })) }));
    h.getCall.mockResolvedValue(incomingRow({ answeredAt: iso(T0 + 2000) }));
    act(() => s.flow().accept());
    await flush();
    expect(h.getCall).toHaveBeenCalledWith('call1');
    expect(s.flow().incomingClosed).toBe('elsewhere');
    expect(s.d.connect).not.toHaveBeenCalled();
  });

  it('control: accept refused as not_yours on a call the server read shows ended closes with "ended"', async () => {
    const s = setup();
    await emit(incomingRow());
    h.respondCall.mockImplementation((id: string, action: string) =>
      Promise.resolve(action === 'accept' ? { ok: false, reason: 'not_yours' } : { ok: true, status: 'ringing', state: state(incomingRow({ id })) }));
    h.getCall.mockResolvedValue(incomingRow({ answeredAt: iso(T0 + 2000), endedAt: iso(T0 + 2500), endReason: 'hung_up' }));
    act(() => s.flow().accept());
    await flush();
    expect(s.flow().incomingClosed).toBe('ended');
  });

  it("P1918: the server's answered row before the Accept's own reply keeps the card, no longer ringing, until the call connects", async () => {
    const s = setup();
    await emit(incomingRow());
    let reply: (v: unknown) => void = () => {};
    const answered = incomingRow({ answeredAt: iso(T0 + 2000) });
    h.respondCall.mockImplementation((_id: string, action: string) =>
      (action === 'accept' ? new Promise((r) => { reply = r; }) : Promise.resolve({ ok: true, status: 'ringing', state: state(incomingRow()) })));
    act(() => s.flow().accept());
    await flush();
    await emit(answered);
    expect(s.flow().incoming).toMatchObject({ callId: 'call1', answering: true, answered: true });
    await act(async () => { reply({ ok: true, status: 'answered', state: state(answered) }); await vi.advanceTimersByTimeAsync(0); });
    expect(s.flow().incoming).toBeNull();
    expect(s.d.connect).toHaveBeenCalledTimes(1);
  });

  it('P1918: Decline in that moment drops the Accept: the call is hung up, never joined', async () => {
    const s = setup();
    await emit(incomingRow());
    let reply: (v: unknown) => void = () => {};
    const answered = incomingRow({ answeredAt: iso(T0 + 2000) });
    h.respondCall.mockImplementation((_id: string, action: string) => {
      if (action === 'accept') return new Promise((r) => { reply = r; });
      if (action === 'decline') return Promise.resolve({ ok: true, status: 'answered', state: state(answered) }); // refused: it is answered
      return Promise.resolve({ ok: true, status: 'ringing', state: state(incomingRow()) });
    });
    act(() => s.flow().accept());
    await flush();
    await emit(answered);
    act(() => s.flow().decline());
    await flush();
    expect(s.flow().incoming).toBeNull();
    expect(h.respondCall).toHaveBeenCalledWith('call1', 'hang_up');
    await act(async () => { reply({ ok: true, status: 'answered', state: state(answered) }); await vi.advanceTimersByTimeAsync(0); });
    expect(s.d.connect).not.toHaveBeenCalled();
  });

  it('P1918: answered on another device while Accept here still waits for the microphone: the card closes at once', async () => {
    const s = setup();
    await emit(incomingRow());
    h.acquireMic.mockImplementation(() => new Promise(() => {})); // the browser's question is still open
    act(() => s.flow().accept());
    await flush();
    expect(s.flow().incoming).toMatchObject({ callId: 'call1', answering: true });
    await emit(incomingRow({ answeredAt: iso(T0 + 2000) }));
    expect(h.respondCall).not.toHaveBeenCalledWith('call1', 'accept');
    expect(s.flow().incoming).toBeNull();
  });

  it('P1918 control: a call answered on another device, with no Accept here, closes the card at once', async () => {
    const s = setup();
    await emit(incomingRow());
    await emit(incomingRow({ answeredAt: iso(T0 + 2000) }));
    expect(s.flow().incoming).toBeNull();
  });

  it('accept that wins connects to the call', async () => {
    const s = setup();
    await emit(incomingRow());
    h.respondCall.mockImplementation((id: string, action: string) =>
      Promise.resolve({ ok: true, status: action === 'accept' ? 'answered' : 'ringing', state: state(incomingRow({ id, answeredAt: action === 'accept' ? iso(T0 + 2000) : null })) }));
    act(() => s.flow().accept());
    await flush();
    // The connect carries the mute chosen while ringing (P1711 review round 1, Codex 3): none here. It also names the call
    // (Codex 8, added in review round 1): the engine uses a pass for this call and no other.
    expect(s.d.connect).toHaveBeenCalledWith('c1', { muted: false, callId: 'call1' });
    expect(s.flow().incoming).toBeNull();
  });

  // Review round 1 (Codex 8): a join put off until the tab is shown runs only if the call is still on.
  // P1847: only a Rejoin still waits for the tab; a call just placed or accepted connects at once (p1847 tests).
  it('a Rejoin waiting for a hidden tab, its call ended before the tab is shown: no connect when the tab comes back', async () => {
    const s = setup();
    await emit(ringingRow({ rangAt: iso(T0 + 1000), answeredAt: iso(T0 + 4000) }));
    setVisibility('hidden');
    act(() => s.flow().rejoinDirect('call1', 'c1', false));
    expect(s.d.connect).not.toHaveBeenCalled();
    await emit(ringingRow({ rangAt: iso(T0 + 1000), answeredAt: iso(T0 + 4000), endedAt: iso(T0 + 6000), endReason: 'hung_up' }));
    setVisibility('visible');
    await flush();
    expect(s.d.connect).not.toHaveBeenCalled();
  });

  it('control: a Rejoin waiting for a hidden tab runs when the tab is shown', async () => {
    const s = setup();
    await emit(ringingRow({ rangAt: iso(T0 + 1000), answeredAt: iso(T0 + 4000) }));
    setVisibility('hidden');
    act(() => s.flow().rejoinDirect('call1', 'c1', false));
    expect(s.d.connect).not.toHaveBeenCalled();
    setVisibility('visible');
    await flush();
    expect(s.d.connect).toHaveBeenCalledWith('c1', { muted: false, callId: 'call1', rejoin: true });
  });

  it('decline sends decline and hides the card', async () => {
    const s = setup();
    await emit(incomingRow());
    act(() => s.flow().decline());
    await flush();
    expect(h.respondCall).toHaveBeenCalledWith('call1', 'decline');
    expect(s.flow().incoming).toBeNull();
  });
});

// P1711 review round 2: the late Accept (Codex 2), the two directions cancelled apart (Codex 3), the camera pressed twice
// (Codex 4), the hour and budget ends (Codex 5), and Call pressed in the call already open (Codex 6).
describe('P1711 review round 2: the direct flow', () => {
  const incomingRow = (over: Partial<ChatCall> = {}) =>
    chatCallRow({ id: 'call1', startedBy: 'other', ringUntil: iso(T0 + 30_000), ...over });
  const trackedStream = () => {
    const stop = vi.fn();
    return { stop, s: { getTracks: () => [{ stop }], getAudioTracks: () => [{ enabled: true }] } as unknown as MediaStream };
  };
  /** The tab is in an answered direct call `callC` in chat c1. */
  async function inCall(s: ReturnType<typeof setup>) {
    const row = ringingRow({ id: 'callC' });
    await ringOut(s, row);
    await emit(ringingRow({ id: 'callC', rangAt: iso(T0 + 500), answeredAt: iso(T0 + 1000) }));
    expect(s.flow().directCallId).toBe('callC');
    s.d.connect.mockClear();
  }
  const sent = (action: string, id?: string) => h.respondCall.mock.calls.filter(([cid, a]) => a === action && (!id || cid === id));

  it('Codex 2: the caller hangs up before the Accept answer arrives: the call I am in stays, and the card says ended', async () => {
    const s = setup();
    await inCall(s);
    await emit(incomingRow());
    let answer: (v: unknown) => void = () => {};
    h.respondCall.mockImplementation((id: string, action: string) =>
      action === 'accept'
        ? new Promise((resolve) => { answer = resolve; })
        : Promise.resolve({ ok: true, status: 'ringing', state: state(incomingRow({ id })) }));
    act(() => s.flow().accept());
    await flush();
    await emit(incomingRow({ answeredAt: iso(T0 + 3000), endedAt: iso(T0 + 3500), endReason: 'hung_up' }));
    await act(async () => {
      answer({ ok: true, status: 'answered', state: state(incomingRow({ answeredAt: iso(T0 + 3000) })) });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(s.d.connect).not.toHaveBeenCalled();
    expect(sent('hang_up', 'callC')).toHaveLength(0);
    expect(s.flow().directCallId).toBe('callC');
    expect(s.flow().incomingClosed).toBe('ended');
  });

  it('control: an Accept whose call is still on switches to it (End and accept)', async () => {
    const s = setup();
    await inCall(s);
    await emit(incomingRow());
    h.respondCall.mockImplementation((id: string, action: string) =>
      Promise.resolve({ ok: true, status: action === 'accept' ? 'answered' : 'ringing', state: state(incomingRow({ id, answeredAt: action === 'accept' ? iso(T0 + 2000) : null })) }));
    act(() => s.flow().accept());
    await flush();
    expect(s.d.connect).toHaveBeenCalledWith('c1', { muted: false, callId: 'call1' });
    expect(sent('hang_up', 'callC')).toHaveLength(1);
  });

  it('Codex 3: a Decline while my own ring is on its way leaves my call going out, with its microphone', async () => {
    const s = setup();
    const mic = trackedStream();
    h.acquireMic.mockImplementation(() => Promise.resolve(mic.s));
    const row = ringingRow({ id: 'callOut' });
    let answer: (v: unknown) => void = () => {};
    h.ringCall.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    act(() => s.flow().ring('c1', false));
    await flush();
    await emit(incomingRow());
    act(() => s.flow().decline());
    await flush();
    h.server.set(row.id, { ...state(row), callerName: null, callerAvatarUrl: null });
    await act(async () => { answer({ ok: true, status: 'ringing', state: state(row) }); await vi.advanceTimersByTimeAsync(0); });
    expect(s.flow().outgoing).toMatchObject({ callId: 'callOut', phase: 'calling' });
    expect(sent('cancel', 'callOut')).toHaveLength(0);
    expect(mic.stop).not.toHaveBeenCalled();
  });

  it('Codex 3: accepting an incoming call while my own call rings takes my ring back', async () => {
    const s = setup();
    await ringOut(s, ringingRow({ id: 'callOut' }));
    await emit(incomingRow());
    h.respondCall.mockImplementation((id: string, action: string) => {
      if (action === 'accept') return Promise.resolve({ ok: true, status: 'answered', state: state(incomingRow({ id, answeredAt: iso(T0 + 2000) })) });
      if (action === 'cancel') return Promise.resolve({ ok: true, status: 'ended', state: state(ringingRow({ id, endedAt: iso(Date.now()), endReason: 'cancelled' })) });
      return Promise.resolve({ ok: true, status: 'ringing', state: state(incomingRow({ id })) });
    });
    act(() => s.flow().accept());
    await flush();
    expect(s.d.connect).toHaveBeenCalledWith('c1', { muted: false, callId: 'call1' });
    expect(sent('cancel', 'callOut')).toHaveLength(1);
    expect(s.flow().outgoing).toBeNull();
  });

  describe('Codex 4: the camera while ringing', () => {
    let gum: ReturnType<typeof vi.fn>;
    const pending: ((s: MediaStream) => void)[] = [];
    beforeEach(() => {
      pending.length = 0;
      gum = vi.fn(() => new Promise<MediaStream>((resolve) => { pending.push(resolve); }));
      Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: gum } });
    });

    it('two presses while the camera opens open one camera', async () => {
      const s = setup();
      await ringOut(s);
      act(() => s.flow().togglePreCamera());
      act(() => s.flow().togglePreCamera());
      expect(gum).toHaveBeenCalledTimes(1);
      const cam = trackedStream();
      await act(async () => { pending[0]!(cam.s); await vi.advanceTimersByTimeAsync(0); });
      expect(s.flow().preCameraOn).toBe(true);
      act(() => s.flow().closeOutgoing());
      expect(cam.stop).toHaveBeenCalled();
    });

    it('a camera that opens after the ringing ended (no answer) is stopped at once', async () => {
      const s = setup();
      await ringOut(s);
      act(() => s.flow().togglePreCamera());
      await emit(ringingRow({ endedAt: iso(T0 + 5000), endReason: 'missed' }));
      expect(s.flow().outgoing?.phase).toBe('no_answer');
      const cam = trackedStream();
      await act(async () => { pending[0]!(cam.s); await vi.advanceTimersByTimeAsync(0); });
      expect(cam.stop).toHaveBeenCalled();
      expect(s.flow().preCameraOn).toBe(false);
    });

    it('control: one press while ringing shows the camera', async () => {
      const s = setup();
      await ringOut(s);
      act(() => s.flow().togglePreCamera());
      const cam = trackedStream();
      await act(async () => { pending[0]!(cam.s); await vi.advanceTimersByTimeAsync(0); });
      expect(s.flow().preCameraOn).toBe(true);
      expect(cam.stop).not.toHaveBeenCalled();
    });
  });

  it('Codex 5: a direct call ended at the hour leaves as ended by the server, so the end message shows', async () => {
    const s = setup();
    await inCall(s);
    await emit(ringingRow({ id: 'callC', rangAt: iso(T0 + 500), answeredAt: iso(T0 + 1000), endedAt: iso(T0 + 3_600_000), endReason: 'hour' }));
    expect(s.d.endedByServer).toHaveBeenCalledTimes(1);
    // Test changed (review round 67, Codex 2): the call and its reason go with the end, so the message needs no second read.
    // Test changed again (review round 68, Gemini 1): the ended call itself goes, so it can leave the chat's running calls.
    expect(s.d.endedByServer).toHaveBeenCalledWith(expect.objectContaining({ id: 'callC', endReason: 'hour' }), 'hour');
    expect(s.d.quietEnd).not.toHaveBeenCalled();
  });

  it('Codex 5: the same for the month\'s limit', async () => {
    const s = setup();
    await inCall(s);
    await emit(ringingRow({ id: 'callC', rangAt: iso(T0 + 500), answeredAt: iso(T0 + 1000), endedAt: iso(T0 + 60_000), endReason: 'budget' }));
    expect(s.d.endedByServer).toHaveBeenCalledTimes(1);
    // Test changed, review round 67 (Codex 2), and round 68 (Gemini 1): the ended call itself goes.
    expect(s.d.endedByServer).toHaveBeenCalledWith(expect.objectContaining({ id: 'callC', endReason: 'budget' }), 'budget');
  });

  // New (review round 68, Gemini 5): which calls the flow reads the row of when a resync no longer returns them. The call
  // this tab is in: its row is read, and the hour it carries reaches the end.
  it('a resync that no longer returns the call I am in reads its row and ends it with its reason', async () => {
    const s = setup();
    await inCall(s);
    h.getCall.mockResolvedValue(ringingRow({ id: 'callC', rangAt: iso(T0 + 500), answeredAt: iso(T0 + 1000), endedAt: iso(T0 + 3_600_000), endReason: 'hour' }));
    h.server.delete('callC'); // ended on the server, with no chat event
    await resync();
    expect(h.getCall).toHaveBeenCalledWith('callC', expect.anything());
    expect(s.d.endedByServer).toHaveBeenCalledWith(expect.objectContaining({ id: 'callC' }), 'hour');
  });

  // New (review round 69, Gemini 3): the other half of which calls are read, my own ring going out. A resync that no longer
  // returns it reads its row, and the outcome the row gives ends the ringing.
  it('a resync that no longer returns my own ring reads its row and shows its outcome', async () => {
    const s = setup();
    await ringOut(s, ringingRow({ id: 'callOut' }));
    h.getCall.mockResolvedValue(ringingRow({ id: 'callOut', endedAt: iso(T0 + 1000), endReason: 'busy' }));
    h.server.delete('callOut'); // ended on the server, with no chat event
    await resync();
    expect(h.getCall).toHaveBeenCalledWith('callOut', expect.anything());
    expect(s.flow().outgoing?.phase).toBe('busy');
  });

  // Control for the test above: a ring to me that a resync no longer returns ends with no row read (it shows no reason).
  it('control: a resync that no longer returns a ring to me reads no row', async () => {
    const s = setup();
    await emit(incomingRow());
    expect(s.flow().incoming?.callId).toBe('call1');
    h.server.delete('call1');
    await resync();
    expect(h.getCall).not.toHaveBeenCalled();
    expect(s.flow().incoming?.callId).not.toBe('call1');
  });

  it('control: a hang-up by the other person closes quietly (D23)', async () => {
    const s = setup();
    await inCall(s);
    vi.mocked(playEndTone).mockClear();
    await emit(ringingRow({ id: 'callC', rangAt: iso(T0 + 500), answeredAt: iso(T0 + 1000), endedAt: iso(T0 + 60_000), endReason: 'hung_up' }));
    expect(s.d.endedByServer).not.toHaveBeenCalled();
    // Test changed (review round 69, Codex 2, Gemini 1): the ended call goes with the quiet end, for the running calls.
    // Test changed (review round 70, Codex 1): the provider leaves the engine (p1711-call-provider.test.tsx), since only it
    // knows whether the engine's own end already shows a message; the flow no longer leaves it first.
    expect(s.d.quietEnd).toHaveBeenCalledWith(expect.objectContaining({ id: 'callC', endReason: 'hung_up' }));
    expect(s.d.leaveEngine).not.toHaveBeenCalled();
    // New (review round 71, Gemini 4): the provider says the end; the flow plays nothing of its own, so the tone is not doubled.
    expect(vi.mocked(playEndTone)).not.toHaveBeenCalled();
  });

  // Test changed, review round 3 (Gemini 5): the round-2 version expected the held microphone to be let go. A Call in this
  // chat now opens nothing at all, so the microphone held for the call's own join stays with that join (releasing it
  // mid-join, and a camera opened by the press, were the defects).
  it('Codex 6, Gemini 5: Call in the chat whose call I am already in opens nothing and keeps the join\'s microphone', async () => {
    const s = setup();
    // The microphone taken for the first call is still held here (the engine in this rig never reports it joined).
    const mic = trackedStream();
    h.acquireMic.mockImplementation(() => Promise.resolve(mic.s));
    await inCall(s);
    expect(mic.stop).not.toHaveBeenCalled();
    h.ringCall.mockClear();
    h.acquireMic.mockClear();
    act(() => s.flow().ring('c1', true));
    await flush();
    expect(h.ringCall).not.toHaveBeenCalled();
    expect(h.acquireMic).not.toHaveBeenCalled();
    expect(s.d.connect).not.toHaveBeenCalled();
    expect(s.flow().outgoing).toBeNull();
    expect(mic.stop).not.toHaveBeenCalled();
    expect(s.flow().directCallId).toBe('callC');
  });

  it('control: Call in another chat while in a call still rings', async () => {
    const s = setup();
    await inCall(s);
    h.ringCall.mockClear();
    h.ringCall.mockResolvedValue({ ok: true, status: 'ringing', state: state(ringingRow({ id: 'callD', conversationId: 'c2' })) });
    act(() => s.flow().ring('c2', false));
    await flush();
    expect(h.ringCall).toHaveBeenCalledWith('c2', false);
  });
});

describe('P1711 review round 3: the direct flow', () => {
  const incomingRow = (over: Partial<ChatCall> = {}) =>
    chatCallRow({ id: 'call1', startedBy: 'other', ringUntil: iso(T0 + 30_000), ...over });
  const trackedStream = () => {
    const stop = vi.fn();
    return { stop, s: { getTracks: () => [{ stop }], getAudioTracks: () => [{ enabled: true }] } as unknown as MediaStream };
  };
  const engine = (s: ReturnType<typeof setup>, st: 'joining' | 'in-call') => {
    (s.d as { engineStatus: string }).engineStatus = st;
    s.view.rerender();
  };
  let gum: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    gum = vi.fn();
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: gum } });
  });

  async function acceptAudioWhileVideoRings(s: ReturnType<typeof setup>, cam: ReturnType<typeof trackedStream>) {
    gum.mockResolvedValue(cam.s);
    const row = ringingRow({ id: 'callOut', video: true });
    h.server.set(row.id, { ...state(row), callerName: null, callerAvatarUrl: null });
    h.ringCall.mockResolvedValue({ ok: true, status: 'ringing', state: state(row) });
    act(() => s.flow().ring('c1', true));
    await flush();
    expect(s.flow().preCameraOn).toBe(true);
    h.respondCall.mockImplementation((id: string, action: string) => {
      if (action === 'accept') return Promise.resolve({ ok: true, status: 'answered', state: state(incomingRow({ id, conversationId: 'c2', answeredAt: iso(T0 + 2000) })) });
      if (action === 'cancel') return Promise.resolve({ ok: true, status: 'ended', state: state(ringingRow({ id, endedAt: iso(Date.now()), endReason: 'cancelled' })) });
      return Promise.resolve({ ok: true, status: 'ringing', state: state(incomingRow({ id, conversationId: 'c2' })) });
    });
    await emit(incomingRow({ conversationId: 'c2', video: false }));
    act(() => s.flow().accept());
    await flush();
    expect(s.d.connect).toHaveBeenCalledWith('c2', { muted: false, callId: 'call1' });
  }

  it('Gemini 6: an audio Accept while my video ring was out lets the ring\'s camera go once the call connects', async () => {
    const s = setup();
    const cam = trackedStream();
    await acceptAudioWhileVideoRings(s, cam);
    engine(s, 'joining');
    engine(s, 'in-call');
    expect(cam.stop).toHaveBeenCalled();
    expect(s.flow().preCameraOn).toBe(false);
    expect(s.d.turnCameraOn).not.toHaveBeenCalled();
  });

  it('control: a video call that connects turns the call camera on', async () => {
    const s = setup();
    const cam = trackedStream();
    gum.mockResolvedValue(cam.s);
    await ringOut(s, ringingRow({ id: 'callV', video: true }));
    act(() => s.flow().togglePreCamera());
    await flush();
    await emit(ringingRow({ id: 'callV', video: true, rangAt: iso(T0 + 500), answeredAt: iso(T0 + 1000) }));
    engine(s, 'joining');
    engine(s, 'in-call');
    expect(s.d.turnCameraOn).toHaveBeenCalledTimes(1);
    expect(cam.stop).toHaveBeenCalled();
  });

  it('Gemini 7: a camera refused after the ringing ended does not mark the next screen as camera blocked', async () => {
    const s = setup();
    let refuse: (e: unknown) => void = () => {};
    gum.mockImplementation(() => new Promise((_, reject) => { refuse = reject; }));
    await ringOut(s);
    act(() => s.flow().togglePreCamera());
    act(() => s.flow().closeOutgoing());
    await act(async () => { refuse(new Error('denied')); await vi.advanceTimersByTimeAsync(0); });
    expect(s.flow().cameraRefused).toBe(false);
  });

  it('control: a camera refused while ringing says so', async () => {
    const s = setup();
    let refuse: (e: unknown) => void = () => {};
    gum.mockImplementation(() => new Promise((_, reject) => { refuse = reject; }));
    await ringOut(s);
    act(() => s.flow().togglePreCamera());
    await act(async () => { refuse(new Error('denied')); await vi.advanceTimersByTimeAsync(0); });
    expect(s.flow().cameraRefused).toBe(true);
  });
});

describe('P1711 review round 3 (Opus): the direct flow', () => {
  const incomingRow = (over: Partial<ChatCall> = {}) =>
    chatCallRow({ id: 'call2', conversationId: 'c2', startedBy: 'other', ringUntil: iso(T0 + 30_000), ...over });
  const trackedStream = () => {
    const stop = vi.fn();
    return { stop, s: { getTracks: () => [{ stop }], getAudioTracks: () => [{ enabled: true }], getVideoTracks: () => [{ stop }] } as unknown as MediaStream };
  };
  const engine = (s: ReturnType<typeof setup>, st: 'joining' | 'in-call' | 'idle') => {
    (s.d as { engineStatus: string }).engineStatus = st;
    s.view.rerender();
  };
  const sent = (action: string, id?: string) => h.respondCall.mock.calls.filter(([cid, a]) => a === action && (!id || cid === id));
  /** The incoming call's ringing report keeps its own row (the default rig answers with a row in chat c1, audio), and,
   *  with `accept`, the server takes an Accept; every other action answers as the default rig does. */
  const incomingAnswers = (over: Partial<ChatCall> = {}, accept = true) => {
    const base = h.respondCall.getMockImplementation()!;
    h.respondCall.mockImplementation((id: string, action: string) => {
      if (id === 'call2' && action === 'ringing') return Promise.resolve({ ok: true, status: 'ringing', state: state(incomingRow({ ...over, rangAt: iso(Date.now()) })) });
      if (id === 'call2' && action === 'accept' && accept) return Promise.resolve({ ok: true, status: 'answered', state: state(incomingRow({ ...over, answeredAt: iso(Date.now()) })) });
      return base(id, action);
    });
  };
  const acceptAnswers = () => incomingAnswers();
  let gum: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    gum = vi.fn();
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: gum } });
  });

  it('Opus 3: an Unmute pressed while the call connects is not undone when it connects', async () => {
    const s = setup();
    await ringOut(s);
    act(() => s.flow().togglePreMute());
    await emit(ringingRow({ rangAt: iso(T0 + 1000), answeredAt: iso(T0 + 4000) }));
    expect(s.d.connect).toHaveBeenCalledWith('c1', { muted: true, callId: 'call1' });
    engine(s, 'joining');
    // The person presses Unmute on the connecting screen: the engine reports unmuted (d.muted stays false).
    engine(s, 'in-call');
    expect(s.d.toggleMute).not.toHaveBeenCalled();
  });

  it('Opus 4: a Mute chosen on a ring that was declined does not carry into the next call I accept', async () => {
    const s = setup();
    await ringOut(s);
    act(() => s.flow().togglePreMute());
    await emit(ringingRow({ endedAt: iso(T0 + 2000), endReason: 'declined' }));
    await advance(3100);
    expect(s.flow().outgoing).toBeNull();
    acceptAnswers();
    await emit(incomingRow());
    act(() => s.flow().accept());
    await flush();
    expect(s.d.connect).toHaveBeenCalledWith('c2', { muted: false, callId: 'call2' });
  });

  it('control: a Mute chosen on my ring still going out carries into the call I accept instead', async () => {
    const s = setup();
    await ringOut(s);
    act(() => s.flow().togglePreMute());
    acceptAnswers();
    await emit(incomingRow());
    act(() => s.flow().accept());
    await flush();
    expect(s.d.connect).toHaveBeenCalledWith('c2', { muted: true, callId: 'call2' });
  });

  it('Opus 5: a video Accept that does not go ahead while my audio ring is out lets its camera go, and my call stays audio', async () => {
    const s = setup();
    const cam = trackedStream();
    gum.mockResolvedValue(cam.s);
    await ringOut(s); // audio
    incomingAnswers({ video: true }, false);
    await emit(incomingRow({ video: true }));
    act(() => s.flow().accept()); // the rig's default answer: the caller had already hung up
    await flush();
    expect(gum).toHaveBeenCalledTimes(1);
    expect(cam.stop).toHaveBeenCalled();
    await emit(ringingRow({ rangAt: iso(T0 + 1000), answeredAt: iso(T0 + 4000) }));
    engine(s, 'joining');
    engine(s, 'in-call');
    expect(s.d.turnCameraOn).not.toHaveBeenCalled();
  });

  it('Opus 6: Close on No answer before the expire reply says answered ends the call for both', async () => {
    const s = setup();
    await ringOut(s);
    let reply: (v: unknown) => void = () => {};
    const base = h.respondCall.getMockImplementation()!;
    h.respondCall.mockImplementation((id: string, action: string) =>
      action === 'expire' ? new Promise((r) => { reply = r; }) : base(id, action));
    await advance(30_500);
    expect(s.flow().outgoing?.phase).toBe('no_answer');
    act(() => s.flow().closeOutgoing());
    await act(async () => {
      reply({ ok: true, status: 'answered', state: state(ringingRow({ answeredAt: iso(T0 + 29_900) })) });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(sent('hang_up', 'call1')).toHaveLength(1);
    expect(s.d.connect).not.toHaveBeenCalled();
  });

  it('control: an expire reply that says answered with No answer still on screen connects', async () => {
    const s = setup();
    await ringOut(s);
    const base = h.respondCall.getMockImplementation()!;
    h.respondCall.mockImplementation((id: string, action: string) => action === 'expire'
      ? Promise.resolve({ ok: true, status: 'answered', state: state(ringingRow({ answeredAt: iso(T0 + 29_900) })) })
      : base(id, action));
    await advance(30_500);
    await flush();
    expect(s.d.connect).toHaveBeenCalledWith('c1', { muted: false, callId: 'call1' });
    expect(sent('hang_up', 'call1')).toHaveLength(0);
  });

  it('Opus 7: a ring cancelled before its reply, answered for me meanwhile (both pressed), is taken back', async () => {
    const s = setup();
    let answer: (v: unknown) => void = () => {};
    h.ringCall.mockImplementation(() => new Promise((r) => { answer = r; }));
    act(() => s.flow().ring('c1', false));
    await flush();
    act(() => s.flow().closeOutgoing());
    await act(async () => {
      // Review round 5j (Opus N3): ringCall now says whether its request answered the call (answeredHere, from the
      // server's equal answered_at and server_now); this reply is that case (both pressed), so it says so. Assertions unchanged.
      answer({ ok: true, status: 'answered', answeredHere: true, state: state(ringingRow({ id: 'callB', startedBy: 'other', answeredAt: iso(T0 + 500) })) });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(sent('cancel', 'callB')).toHaveLength(1);
    expect(s.d.connect).not.toHaveBeenCalled();
  });

  it('Opus 11: a group call started while a video direct call connects does not turn the camera on', async () => {
    const s = setup();
    const cam = trackedStream();
    gum.mockResolvedValue(cam.s);
    const row = ringingRow({ video: true });
    h.server.set(row.id, { ...state(row), callerName: null, callerAvatarUrl: null });
    h.ringCall.mockResolvedValue({ ok: true, status: 'ringing', state: state(row) });
    act(() => s.flow().ring('c1', true));
    await flush();
    expect(s.flow().preCameraOn).toBe(true);
    await emit(ringingRow({ video: true, rangAt: iso(T0 + 500), answeredAt: iso(T0 + 1000) }));
    engine(s, 'joining');
    // startRoom: the ring screen and the direct call go, and the engine moves straight on to the group call's join.
    act(() => { s.flow().closeOutgoing(); s.flow().hangUpDirect(); });
    engine(s, 'in-call');
    expect(s.d.turnCameraOn).not.toHaveBeenCalled();
  });

  it('P1857 R4: answered while a camera is being switched: the call opens its camera once that is over, never beside it', async () => {
    const s = setup();
    const cam = trackedStream();
    gum.mockResolvedValue(cam.s);
    await ringOut(s, ringingRow({ id: 'callW', video: true }));
    act(() => s.flow().togglePreCamera());
    await flush();
    const late = trackedStream();
    let opened: () => void = () => undefined;
    gum.mockRejectedValueOnce(new DOMException('in use', 'NotReadableError')).mockImplementationOnce(() => new Promise((r) => { opened = () => r(late.s); }));
    act(() => { void s.flow().switchPreCamera('cam-2'); });
    await flush();
    await emit(ringingRow({ id: 'callW', video: true, rangAt: iso(T0 + 500), answeredAt: iso(T0 + 1000) }));
    engine(s, 'joining');
    engine(s, 'in-call');
    await flush();
    expect(s.d.turnCameraOn).not.toHaveBeenCalled();
    await act(async () => { opened(); });
    await flush();
    expect(late.stop).toHaveBeenCalled();
    expect(s.d.turnCameraOn).toHaveBeenCalledTimes(1);
    expect(preferredDevice('cam')).toBe('cam-2');
    rememberDevice('cam', null);
  });

  it('P1857 R4: answered before the phone refuses the second camera: the choice is kept for the call', async () => {
    const s = setup();
    gum.mockResolvedValue(trackedStream().s);
    await ringOut(s, ringingRow({ id: 'callX', video: true }));
    act(() => s.flow().togglePreCamera());
    await flush();
    let refuse: () => void = () => undefined;
    gum.mockImplementationOnce(() => new Promise((_, no) => { refuse = () => no(new DOMException('in use', 'NotReadableError')); }));
    act(() => { void s.flow().switchPreCamera('cam-2'); });
    await emit(ringingRow({ id: 'callX', video: true, rangAt: iso(T0 + 500), answeredAt: iso(T0 + 1000) }));
    engine(s, 'joining');
    engine(s, 'in-call');
    await act(async () => { refuse(); });
    await flush();
    expect(s.d.turnCameraOn).toHaveBeenCalledTimes(1);
    expect(preferredDevice('cam')).toBe('cam-2');
    rememberDevice('cam', null);
  });

  it('control: the video direct call itself turns the camera on when it connects', async () => {
    const s = setup();
    const cam = trackedStream();
    gum.mockResolvedValue(cam.s);
    const row = ringingRow({ video: true });
    h.server.set(row.id, { ...state(row), callerName: null, callerAvatarUrl: null });
    h.ringCall.mockResolvedValue({ ok: true, status: 'ringing', state: state(row) });
    act(() => s.flow().ring('c1', true));
    await flush();
    await emit(ringingRow({ video: true, rangAt: iso(T0 + 500), answeredAt: iso(T0 + 1000) }));
    engine(s, 'joining');
    engine(s, 'in-call');
    expect(s.d.turnCameraOn).toHaveBeenCalledTimes(1);
  });
});

describe('P1711 review round 4 (Gemini): the direct flow', () => {
  const trackedStream = () => {
    const stop = vi.fn();
    return { stop, s: { getTracks: () => [{ stop }], getAudioTracks: () => [{ enabled: true }] } as unknown as MediaStream };
  };
  const engine = (s: ReturnType<typeof setup>, st: 'joining' | 'in-call' | 'idle') => {
    (s.d as { engineStatus: string }).engineStatus = st;
    s.view.rerender();
  };
  const sent = (action: string, id?: string) => h.respondCall.mock.calls.filter(([cid, a]) => a === action && (!id || cid === id));
  const expireAnswers = () => {
    const base = h.respondCall.getMockImplementation()!;
    h.respondCall.mockImplementation((id: string, action: string) => action === 'expire'
      ? Promise.resolve({ ok: true, status: 'answered', state: state(ringingRow({ answeredAt: iso(T0 + 29_900) })) })
      : base(id, action));
  };
  let gum: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    gum = vi.fn();
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: gum } });
  });

  it('Gemini 1: hanging up an answered call whose join has not reached the engine lets the microphone go', async () => {
    const s = setup();
    const mic = trackedStream();
    h.acquireMic.mockImplementation(() => Promise.resolve(mic.s));
    await ringOut(s);
    setVisibility('hidden');
    await emit(ringingRow({ rangAt: iso(T0 + 1000), answeredAt: iso(T0 + 4000) }));
    expect(s.d.connect).toHaveBeenCalledTimes(1); // P1847: no wait for the tab; the engine is still idle
    act(() => s.flow().hangUpDirect());
    expect(mic.stop).toHaveBeenCalled();
    expect(sent('hang_up', 'call1')).toHaveLength(1);
  });

  it('control: an answered call waiting for the tab keeps the microphone for its join', async () => {
    const s = setup();
    const mic = trackedStream();
    h.acquireMic.mockImplementation(() => Promise.resolve(mic.s));
    await ringOut(s);
    setVisibility('hidden');
    await emit(ringingRow({ rangAt: iso(T0 + 1000), answeredAt: iso(T0 + 4000) }));
    expect(mic.stop).not.toHaveBeenCalled();
  });

  it('Gemini 3: Close pressed while a last-moment answer takes the microphone again ends the call for both', async () => {
    const s = setup();
    await ringOut(s);
    expireAnswers();
    let grant: (m: MediaStream) => void = () => {};
    h.acquireMic.mockImplementation(() => new Promise((r) => { grant = r; }));
    await advance(30_500);
    expect(h.acquireMic).toHaveBeenCalledTimes(2); // the ring's, then the late answer's
    act(() => s.flow().closeOutgoing());
    await act(async () => { grant(stream()); await vi.advanceTimersByTimeAsync(0); });
    expect(s.d.connect).not.toHaveBeenCalled();
    expect(sent('hang_up', 'call1')).toHaveLength(1);
  });

  it('Gemini 3: a camera turned on while an audio call rang is on when a last-moment answer connects', async () => {
    const s = setup();
    gum.mockImplementation(() => Promise.resolve(trackedStream().s));
    await ringOut(s); // audio
    act(() => s.flow().togglePreCamera());
    await flush();
    expect(s.flow().preCameraOn).toBe(true);
    expireAnswers();
    await advance(30_500);
    await flush();
    expect(s.d.connect).toHaveBeenCalledWith('c1', { muted: false, callId: 'call1' });
    engine(s, 'joining');
    engine(s, 'in-call');
    expect(s.d.turnCameraOn).toHaveBeenCalledTimes(1);
  });

  it('control: an audio call with no camera turned on connects a last-moment answer as audio', async () => {
    const s = setup();
    await ringOut(s);
    expireAnswers();
    await advance(30_500);
    await flush();
    expect(s.d.connect).toHaveBeenCalledWith('c1', { muted: false, callId: 'call1' });
    engine(s, 'joining');
    engine(s, 'in-call');
    expect(gum).not.toHaveBeenCalled();
    expect(s.d.turnCameraOn).not.toHaveBeenCalled();
  });

  // Review round 6b (Codex 2): a last-moment answer the other person hung up before the expiry's reply landed (the end
  // heard first, by the channel) is not joined: no microphone, no join, no hang-up of a call already over.
  const answeredThenEnded = { answeredAt: iso(T0 + 29_900), endedAt: iso(T0 + 30_300), endReason: 'hung_up' as const };
  it('a last-moment answer whose end is heard before the expiry\'s reply is not joined', async () => {
    const s = setup();
    await ringOut(s);
    let reply: (r: unknown) => void = () => {};
    const base = h.respondCall.getMockImplementation()!;
    h.respondCall.mockImplementation((id: string, action: string) => action === 'expire'
      ? new Promise((r) => { reply = r; })
      : base(id, action));
    await advance(30_500);
    expect(sent('expire', 'call1')).toHaveLength(1);
    await emit(ringingRow(answeredThenEnded));
    await act(async () => { reply({ ok: true, status: 'answered', state: state(ringingRow({ answeredAt: iso(T0 + 29_900) })) }); await vi.advanceTimersByTimeAsync(10); });
    expect(h.acquireMic).toHaveBeenCalledTimes(1); // the ring's only
    expect(s.d.connect).not.toHaveBeenCalled();
    expect(sent('hang_up', 'call1')).toHaveLength(0);
  });

  it('Close pressed on No answer, the end heard, then the expiry\'s answered reply: no hang-up is sent for a call that is over', async () => {
    const s = setup();
    await ringOut(s);
    let reply: (r: unknown) => void = () => {};
    const base = h.respondCall.getMockImplementation()!;
    h.respondCall.mockImplementation((id: string, action: string) => action === 'expire'
      ? new Promise((r) => { reply = r; })
      : base(id, action));
    await advance(30_500);
    act(() => s.flow().closeOutgoing());
    await emit(ringingRow(answeredThenEnded));
    await act(async () => { reply({ ok: true, status: 'answered', state: state(ringingRow({ answeredAt: iso(T0 + 29_900) })) }); await vi.advanceTimersByTimeAsync(2_000); });
    expect(sent('hang_up', 'call1')).toHaveLength(0);
  });

  it('a last-moment answer whose end is heard during its microphone prompt lets the microphone go and joins nothing', async () => {
    const s = setup();
    await ringOut(s);
    expireAnswers();
    let grant: (m: MediaStream) => void = () => {};
    h.acquireMic.mockImplementation(() => new Promise((r) => { grant = r; }));
    await advance(30_500);
    expect(h.acquireMic).toHaveBeenCalledTimes(2); // the ring's, then the late answer's
    await emit(ringingRow(answeredThenEnded));
    const mic = trackedStream();
    await act(async () => { grant(mic.s); await vi.advanceTimersByTimeAsync(10); });
    expect(mic.stop).toHaveBeenCalled();
    expect(s.d.connect).not.toHaveBeenCalled();
    expect(sent('hang_up', 'call1')).toHaveLength(0);
  });

  // Review round 6c (Codex 1): a video last-moment answer holds the microphone while the camera prompt is open; an end
  // heard then lets both go (the No answer screen is no longer a live ring, so the end itself releases nothing).
  const videoLateAnswer = async (s: ReturnType<typeof setup>) => {
    gum.mockImplementation(() => Promise.resolve(trackedStream().s));
    await ringOut(s);
    act(() => s.flow().togglePreCamera());
    await flush();
    expireAnswers();
  };
  it('a video last-moment answer whose end is heard during its camera prompt lets the microphone and camera go', async () => {
    const s = setup();
    await videoLateAnswer(s);
    const mic = trackedStream();
    h.acquireMic.mockImplementation(() => Promise.resolve(mic.s));
    let grantCam: (m: MediaStream) => void = () => {};
    gum.mockImplementation(() => new Promise((r) => { grantCam = r; }));
    await advance(30_500);
    expect(gum).toHaveBeenCalledTimes(2); // the preview's, then the late answer's
    await emit(ringingRow(answeredThenEnded));
    const cam = trackedStream();
    await act(async () => { grantCam(cam.s); await vi.advanceTimersByTimeAsync(10); });
    expect(cam.stop).toHaveBeenCalled();
    expect(mic.stop).toHaveBeenCalled();
    expect(s.d.connect).not.toHaveBeenCalled();
    expect(sent('hang_up', 'call1')).toHaveLength(0);
  });

  // Review round 6c (Codex 3): an end heard during the microphone prompt opens no camera prompt after it.
  it('a video last-moment answer whose end is heard during its microphone prompt opens no camera prompt', async () => {
    const s = setup();
    await videoLateAnswer(s);
    let grant: (m: MediaStream) => void = () => {};
    h.acquireMic.mockImplementation(() => new Promise((r) => { grant = r; }));
    await advance(30_500);
    await emit(ringingRow(answeredThenEnded));
    const mic = trackedStream();
    await act(async () => { grant(mic.s); await vi.advanceTimersByTimeAsync(10); });
    expect(gum).toHaveBeenCalledTimes(1); // the preview's only
    expect(mic.stop).toHaveBeenCalled();
    expect(s.d.connect).not.toHaveBeenCalled();
  });

  it('control: a video last-moment answer with no end heard connects with its camera', async () => {
    const s = setup();
    await videoLateAnswer(s);
    await advance(30_500);
    await flush();
    expect(gum).toHaveBeenCalledTimes(2);
    expect(s.d.connect).toHaveBeenCalledWith('c1', { muted: false, callId: 'call1' });
  });

  // Review round 6d (Gemini 1): the media a ring and an Accept hold are shared. A last-moment answer whose end is heard
  // during its microphone prompt lets go only what it took itself, never the microphone an Accept of another call took
  // meanwhile.
  it('a last-moment answer ended during its prompt leaves alone the microphone an Accept of another call took', async () => {
    const s = setup();
    await ringOut(s);
    const rowB = chatCallRow({ id: 'callB', conversationId: 'c2', startedBy: 'other', ringUntil: iso(T0 + 60_000) });
    const base = h.respondCall.getMockImplementation()!;
    let answerB: () => void = () => {};
    h.respondCall.mockImplementation((id: string, action: string) => {
      if (action === 'expire') return Promise.resolve({ ok: true, status: 'answered', state: state(ringingRow({ answeredAt: iso(T0 + 29_900) })) });
      if (id === 'callB' && action === 'ringing') return Promise.resolve({ ok: true, status: 'ringing', state: state({ ...rowB, rangAt: iso(Date.now()) }) });
      // Held: the window is while B's accept is out, before its connect hands the microphone to the engine.
      if (id === 'callB' && action === 'accept') return new Promise((r) => { answerB = () => r({ ok: true, status: 'answered', state: state({ ...rowB, rangAt: iso(T0 + 31_000), answeredAt: iso(Date.now()) }) }); });
      return base(id, action);
    });
    const grants: ((m: MediaStream) => void)[] = [];
    h.acquireMic.mockImplementation(() => new Promise((r) => { grants.push(r); }));
    await advance(30_500);
    expect(grants).toHaveLength(1); // the late answer's microphone prompt
    await emit(rowB);
    expect(s.flow().incoming?.callId).toBe('callB');
    act(() => s.flow().accept());
    await flush();
    expect(grants).toHaveLength(2);
    const micB = trackedStream();
    await act(async () => { grants[1](micB.s); await vi.advanceTimersByTimeAsync(10); });
    await emit(ringingRow(answeredThenEnded));
    const micA = trackedStream();
    await act(async () => { grants[0](micA.s); await vi.advanceTimersByTimeAsync(10); });
    expect(micA.stop).toHaveBeenCalled();
    expect(micB.stop).not.toHaveBeenCalled();
    await act(async () => { answerB(); await vi.advanceTimersByTimeAsync(10); });
    expect(micB.stop).not.toHaveBeenCalled();
    expect(s.d.connect).toHaveBeenCalledWith('c2', expect.objectContaining({ callId: 'callB' }));
    expect(sent('hang_up', 'call1')).toHaveLength(0);
  });

  it('Gemini 5: their ring answered for me by a Call I cancelled closes its incoming card without a channel event', async () => {
    const s = setup();
    const theirs = ringingRow({ id: 'callB', startedBy: 'other' });
    const base = h.respondCall.getMockImplementation()!;
    h.respondCall.mockImplementation((id: string, action: string) => id === 'callB' && action === 'ringing'
      ? Promise.resolve({ ok: true, status: 'ringing', state: state({ ...theirs, rangAt: iso(Date.now()) }) })
      : base(id, action));
    await emit(theirs);
    expect(s.flow().incoming?.callId).toBe('callB');
    let answer: (v: unknown) => void = () => {};
    h.ringCall.mockImplementation(() => new Promise((r) => { answer = r; }));
    act(() => s.flow().ring('c1', false));
    await flush();
    act(() => s.flow().closeOutgoing());
    await act(async () => {
      // Review round 5j (Opus N3): their ring answered by my Call (both pressed): ringCall now marks it answeredHere.
      answer({ ok: true, status: 'answered', answeredHere: true, state: state({ ...theirs, answeredAt: iso(T0 + 500) }) });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(s.flow().incoming).toBeNull();
    expect(sent('cancel', 'callB')).toHaveLength(1);
  });
});

// Added in review round 5 (Gemini 2, 4; Opus H1, M1, M2, L1, L2): each finding has a test that fails without its fix.
describe('P1711 review round 5: the direct flow', () => {
  const trackedStream = () => {
    const stop = vi.fn();
    return { stop, s: { getTracks: () => [{ stop }], getAudioTracks: () => [{ enabled: true }] } as unknown as MediaStream };
  };
  // 'failed' added for the delta tests below (a join that fails after a ring took its media).
  const engine = (s: ReturnType<typeof setup>, st: 'joining' | 'in-call' | 'idle' | 'failed') => {
    (s.d as { engineStatus: string }).engineStatus = st;
    s.view.rerender();
  };
  const sent = (action: string, id?: string) => h.respondCall.mock.calls.filter(([cid, a]) => a === action && (!id || cid === id));
  const answered = (over: Partial<ChatCall> = {}) => ringingRow({ rangAt: iso(T0 + 500), answeredAt: iso(T0 + 1000), ...over });
  let gum: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    gum = vi.fn();
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: gum } });
  });

  /** Both pressed Call: my ring's reply says their ring was answered for me (callB). `endedFirst`: they hung up before
   *  that reply arrived. */
  async function bothPressed(s: ReturnType<typeof setup>, endedFirst: boolean) {
    let answer: (v: unknown) => void = () => {};
    h.ringCall.mockImplementation(() => new Promise((r) => { answer = r; }));
    act(() => s.flow().ring('c1', false));
    await flush();
    const theirs = ringingRow({ id: 'callB', startedBy: 'other', answeredAt: iso(T0 + 500) });
    if (endedFirst) await emit({ ...theirs, endedAt: iso(T0 + 800), endReason: 'hung_up' });
    await act(async () => { answer({ ok: true, status: 'answered', state: state(theirs) }); await vi.advanceTimersByTimeAsync(0); });
  }

  it('Gemini 4: both pressed Call, and they hung up before my reply arrived: nothing connects and the screen closes', async () => {
    const s = setup();
    await bothPressed(s, true);
    expect(s.d.connect).not.toHaveBeenCalled();
    expect(s.flow().directCallId).toBeNull();
    expect(s.flow().outgoing).toBeNull();
  });

  it('control: both pressed Call, and the call is still on: it connects', async () => {
    const s = setup();
    await bothPressed(s, false);
    expect(s.d.connect).toHaveBeenCalledWith('c1', { muted: false, callId: 'callB' });
  });

  it('Gemini 2: a camera refused on a ring that was then cancelled is not shown on the next call screen', async () => {
    const s = setup();
    gum.mockRejectedValue(new Error('denied'));
    await ringOut(s);
    act(() => s.flow().togglePreCamera());
    await flush();
    expect(s.flow().cameraRefused).toBe(true);
    act(() => s.flow().closeOutgoing());
    expect(s.flow().cameraRefused).toBe(false);
  });

  it('Opus H1: a video call answered while hidden and hung up before the tab is shown does not turn the camera on in a later group call', async () => {
    const s = setup();
    gum.mockResolvedValue(trackedStream().s);
    const row = ringingRow({ video: true });
    h.server.set(row.id, { ...state(row), callerName: null, callerAvatarUrl: null });
    h.ringCall.mockResolvedValue({ ok: true, status: 'ringing', state: state(row) });
    act(() => s.flow().ring('c1', true));
    await flush();
    setVisibility('hidden');
    await emit(answered({ video: true }));
    await emit(answered({ video: true, endedAt: iso(T0 + 5000), endReason: 'hung_up' }));
    setVisibility('visible');
    expect(s.d.connect).toHaveBeenCalledTimes(1); // P1847: asked for at once; the call ended before the engine took it
    // A group call joined now.
    engine(s, 'joining');
    engine(s, 'in-call');
    expect(s.d.turnCameraOn).not.toHaveBeenCalled();
  });

  it('Opus M1: a Call in another chat while a call connects takes its own microphone, which that call\'s connect does not stop', async () => {
    const s = setup();
    const first = trackedStream();
    const second = trackedStream();
    h.acquireMic.mockImplementationOnce(() => Promise.resolve(first.s)).mockImplementationOnce(() => Promise.resolve(second.s));
    gum.mockResolvedValue(trackedStream().s);
    const row = ringingRow({ video: true });
    h.server.set(row.id, { ...state(row), callerName: null, callerAvatarUrl: null });
    h.ringCall.mockResolvedValue({ ok: true, status: 'ringing', state: state(row) });
    act(() => s.flow().ring('c1', true));
    await flush();
    await emit(answered({ video: true }));
    engine(s, 'joining');
    h.ringCall.mockImplementation(() => new Promise(() => {}));
    act(() => s.flow().ring('c2', false));
    await flush();
    expect(h.acquireMic).toHaveBeenCalledTimes(2);
    engine(s, 'in-call');
    expect(second.stop).not.toHaveBeenCalled();
    // The first call gave up its video choice with its held camera; the camera can be turned on in the call.
    expect(s.d.turnCameraOn).not.toHaveBeenCalled();
  });

  it('Opus M2: Call again while a last-moment answer takes the microphone does not end that call', async () => {
    const s = setup();
    await ringOut(s);
    const base = h.respondCall.getMockImplementation()!;
    h.respondCall.mockImplementation((id: string, action: string) => action === 'expire'
      ? Promise.resolve({ ok: true, status: 'answered', state: state(ringingRow({ answeredAt: iso(T0 + 29_900) })) })
      : base(id, action));
    const grants: ((m: MediaStream) => void)[] = [];
    h.acquireMic.mockImplementation(() => new Promise((r) => { grants.push(r); }));
    h.ringCall.mockImplementation(() => new Promise(() => {}));
    await advance(30_500);
    expect(grants).toHaveLength(1); // the late answer's
    act(() => s.flow().ring('c1', false));
    await flush();
    // `?.` only for the typecheck: the length is asserted just above (type only; vitest never typechecked it).
    await act(async () => { grants[0]?.(stream()); await vi.advanceTimersByTimeAsync(0); });
    expect(sent('hang_up', 'call1')).toHaveLength(0);
  });

  it('Opus L1: a Decline while my answered call connects keeps that call\'s microphone', async () => {
    const s = setup();
    const mic = trackedStream();
    h.acquireMic.mockImplementation(() => Promise.resolve(mic.s));
    await ringOut(s);
    await emit(answered());
    expect(s.d.connect).toHaveBeenCalled();
    await emit(chatCallRow({ id: 'call2', conversationId: 'c2', startedBy: 'other', ringUntil: iso(T0 + 30_000) }));
    expect(s.flow().incoming?.callId).toBe('call2');
    act(() => s.flow().decline());
    await flush();
    expect(mic.stop).not.toHaveBeenCalled();
  });

  it('Opus L2: signing out during a direct call ends it for both', async () => {
    const s = setup();
    await ringOut(s);
    await emit(answered());
    expect(s.flow().directCallId).toBe('call1');
    (s.d as { account: string | null }).account = null;
    s.view.rerender();
    expect(h.respondCallOnUnload).toHaveBeenCalledWith('call1', 'hang_up', 'token');
  });

  it('control: signing out with no call sends nothing', async () => {
    const s = setup();
    (s.d as { account: string | null }).account = null;
    s.view.rerender();
    expect(h.respondCallOnUnload).not.toHaveBeenCalled();
  });

  // Added after the review of the round-5 fixes (Gemini 1, and Gemini delta 2, 3, 4).
  it('Gemini 1: clearIncomingClosed is the same function across renders', () => {
    const s = setup();
    const first = s.flow().clearIncomingClosed;
    s.view.rerender();
    expect(s.flow().clearIncomingClosed).toBe(first);
  });

  it('Gemini delta 2: a camera refused on a ring in another chat, then cancelled, is not shown on the call I am in', async () => {
    const s = setup();
    await ringOut(s);
    await emit(answered());
    expect(s.flow().directCallId).toBe('call1');
    gum.mockRejectedValue(new Error('denied'));
    h.ringCall.mockImplementation(() => new Promise(() => {}));
    act(() => s.flow().ring('c2', true));
    await flush();
    expect(s.flow().cameraRefused).toBe(true);
    act(() => s.flow().closeOutgoing());
    expect(s.flow().cameraRefused).toBe(false);
  });

  it('Gemini delta 3: a microphone refused for a last-moment answer connects nothing and ends the call', async () => {
    const s = setup();
    await ringOut(s);
    const base = h.respondCall.getMockImplementation()!;
    h.respondCall.mockImplementation((id: string, action: string) => action === 'expire'
      ? Promise.resolve({ ok: true, status: 'answered', state: state(ringingRow({ answeredAt: iso(T0 + 29_900) })) })
      : base(id, action));
    h.acquireMic.mockRejectedValue(new Error('denied'));
    await advance(30_500);
    await flush();
    expect(s.d.connect).not.toHaveBeenCalled();
    expect(sent('hang_up', 'call1')).toHaveLength(1);
  });

  it('Gemini delta 4: a video Accept in flight while my audio call connects does not turn that call\'s camera on', async () => {
    const s = setup();
    gum.mockResolvedValue(trackedStream().s);
    await ringOut(s); // audio
    await emit(answered());
    engine(s, 'joining');
    const base = h.respondCall.getMockImplementation()!;
    const theirs = chatCallRow({ id: 'call2', conversationId: 'c2', startedBy: 'other', video: true, ringUntil: iso(T0 + 30_000) });
    // Their ringing report keeps their row (the rig's default answers with an audio row in c1); the Accept stays in flight.
    h.respondCall.mockImplementation((id: string, action: string) => {
      if (id === 'call2' && action === 'ringing') return Promise.resolve({ ok: true, status: 'ringing', state: state({ ...theirs, rangAt: iso(Date.now()) }) });
      if (id === 'call2' && action === 'accept') return new Promise(() => {});
      return base(id, action);
    });
    await emit(theirs);
    act(() => s.flow().accept());
    await flush();
    expect(gum).toHaveBeenCalled(); // the Accept opened its camera
    engine(s, 'in-call');
    expect(s.d.turnCameraOn).not.toHaveBeenCalled();
  });

  // Added after the Opus review of the round-5 fixes (its probes P1, P2, P3, P5, ported): the join's media and the ring's
  // are kept apart, a join a ring took the media from is still ended if it fails, and a last-moment answer left to a new
  // ring is ended when that ring does not take it.
  it('Opus delta M1: the other person hanging up my call does not undo the Mute of my ring to someone else', async () => {
    const s = setup();
    await ringOut(s);
    await emit(ringingRow({ rangAt: iso(T0 + 500), answeredAt: iso(T0 + 1000) }));
    engine(s, 'joining');
    engine(s, 'in-call');
    const rowC = chatCallRow({ id: 'callC', conversationId: 'c2', startedBy: 'u1', ringUntil: iso(T0 + 30_000) });
    h.server.set('callC', { ...state(rowC), callerName: null, callerAvatarUrl: null });
    h.ringCall.mockResolvedValue({ ok: true, status: 'ringing', state: state(rowC) });
    const ringMic = trackedStream();
    h.acquireMic.mockImplementation(() => Promise.resolve(ringMic.s));
    act(() => s.flow().ring('c2', true));
    await flush();
    act(() => s.flow().togglePreMute());
    await emit(ringingRow({ rangAt: iso(T0 + 500), answeredAt: iso(T0 + 1000), endedAt: iso(T0 + 2000), endReason: 'hung_up' }));
    expect(s.flow().preMuted).toBe(true);
    expect(ringMic.stop).not.toHaveBeenCalled(); // the ring keeps its microphone
    await emit({ ...rowC, rangAt: iso(T0 + 2500), answeredAt: iso(T0 + 3000) });
    expect(s.d.connect).toHaveBeenLastCalledWith('c2', { muted: true, callId: 'callC' });
  });

  it('Opus delta L1: a Call in another chat while a join connects, then that join fails: the answered call is ended', async () => {
    const s = setup();
    await ringOut(s);
    await emit(ringingRow({ rangAt: iso(T0 + 500), answeredAt: iso(T0 + 1000) }));
    engine(s, 'joining');
    h.ringCall.mockImplementation(() => new Promise(() => {}));
    act(() => s.flow().ring('c2', false));
    await flush();
    engine(s, 'failed');
    await flush();
    expect(sent('hang_up', 'call1')).toHaveLength(1);
    expect(s.flow().directCallId).toBeNull();
  });

  it('Opus delta L1: after that, with the ring closed, Call in the first chat rings again', async () => {
    const s = setup();
    await ringOut(s);
    await emit(ringingRow({ rangAt: iso(T0 + 500), answeredAt: iso(T0 + 1000) }));
    engine(s, 'joining');
    h.ringCall.mockImplementation(() => new Promise(() => {}));
    act(() => s.flow().ring('c2', false));
    await flush();
    engine(s, 'failed');
    await flush();
    act(() => s.flow().closeOutgoing());
    await flush();
    h.ringCall.mockClear();
    act(() => s.flow().ring('c1', false));
    await flush();
    expect(s.flow().outgoing).not.toBeNull();
    expect(h.ringCall).toHaveBeenCalledTimes(1);
  });

  it('control: a failed join with no ring in between is ended', async () => {
    const s = setup();
    await ringOut(s);
    await emit(ringingRow({ rangAt: iso(T0 + 500), answeredAt: iso(T0 + 1000) }));
    engine(s, 'joining');
    engine(s, 'failed');
    await flush();
    expect(sent('hang_up', 'call1')).toHaveLength(1);
  });

  it('Opus delta L2: Call again after a last-moment answer, cancelled at the camera prompt: the answered call is ended', async () => {
    const s = setup();
    await ringOut(s);
    const base = h.respondCall.getMockImplementation()!;
    h.respondCall.mockImplementation((id: string, action: string) => action === 'expire'
      ? Promise.resolve({ ok: true, status: 'answered', state: state(ringingRow({ answeredAt: iso(T0 + 29_900) })) })
      : base(id, action));
    const grants: ((m: MediaStream) => void)[] = [];
    h.acquireMic.mockImplementation(() => new Promise((r) => { grants.push(r); }));
    gum.mockImplementation(() => new Promise(() => {})); // the camera prompt stays open
    await advance(30_500);
    h.ringCall.mockClear();
    act(() => s.flow().ring('c1', true));
    await flush();
    // The real mic-owner opens one microphone for both waits, so both are granted together.
    await act(async () => { grants.forEach((g) => g(stream())); await vi.advanceTimersByTimeAsync(0); });
    expect(sent('hang_up', 'call1')).toHaveLength(0); // left to the new ring while it starts (Opus M2)
    act(() => s.flow().closeOutgoing());
    await advance(5000);
    expect(h.ringCall).not.toHaveBeenCalled();
    expect(sent('hang_up', 'call1')).toHaveLength(1);
  });

  it('control: a new ring that takes the last-moment answer connects to it and does not end it', async () => {
    const s = setup();
    await ringOut(s);
    const answeredRow = ringingRow({ answeredAt: iso(T0 + 29_900) });
    const base = h.respondCall.getMockImplementation()!;
    h.respondCall.mockImplementation((id: string, action: string) => action === 'expire'
      ? Promise.resolve({ ok: true, status: 'answered', state: state(answeredRow) })
      : base(id, action));
    const grants: ((m: MediaStream) => void)[] = [];
    h.acquireMic.mockImplementation(() => new Promise((r) => { grants.push(r); }));
    h.ringCall.mockResolvedValue({ ok: true, status: 'answered', state: state(answeredRow) });
    await advance(30_500);
    act(() => s.flow().ring('c1', false));
    await flush();
    await act(async () => { grants.forEach((g) => g(stream())); await vi.advanceTimersByTimeAsync(0); });
    await advance(5000);
    expect(s.flow().directCallId).toBe('call1');
    expect(sent('hang_up', 'call1')).toHaveLength(0);
  });

  // Added after the review of the round-5 delta fixes (Gemini delta 2, GLM delta 1): the same start as Opus delta L2, up to
  // the point where the answered call waits on the new ring (its camera prompt never answers).
  async function answerLeftToRing() {
    const s = setup();
    await ringOut(s);
    const base = h.respondCall.getMockImplementation()!;
    h.respondCall.mockImplementation((id: string, action: string) => action === 'expire'
      ? Promise.resolve({ ok: true, status: 'answered', state: state(ringingRow({ answeredAt: iso(T0 + 29_900) })) })
      : base(id, action));
    const grants: ((m: MediaStream) => void)[] = [];
    h.acquireMic.mockImplementation(() => new Promise((r) => { grants.push(r); }));
    gum.mockImplementation(() => new Promise(() => {}));
    await advance(30_500);
    act(() => s.flow().ring('c1', true));
    await flush();
    await act(async () => { grants.forEach((g) => g(stream())); await vi.advanceTimersByTimeAsync(0); });
    expect(sent('hang_up', 'call1')).toHaveLength(0);
    return s;
  }

  it('Gemini delta 2 / GLM delta 1: signing out while the answer waits on the new ring ends it, as the old account', async () => {
    const s = await answerLeftToRing();
    (s.d as { account: string | null }).account = null;
    s.view.rerender();
    expect(h.respondCallOnUnload).toHaveBeenCalledWith('call1', 'hang_up', 'token');
    await advance(5000);
    expect(sent('hang_up', 'call1')).toHaveLength(0); // not sent again later, with no account
  });

  it('Gemini delta 2: closing the page while the answer waits on the new ring ends it', async () => {
    await answerLeftToRing();
    const hide = new Event('pagehide');
    Object.defineProperty(hide, 'persisted', { value: false });
    window.dispatchEvent(hide);
    expect(h.respondCallOnUnload).toHaveBeenCalledWith('call1', 'hang_up', 'token');
  });
});

// Added after the Opus review of round 5c (L-1, L-4), from its probes PA0-PA2 and PC; the last test is the round-5 delta's
// Opus L4, accepted then and fixed with L-4.
describe('P1711 an Accept keeps its own camera choice and camera note (Opus round 5c)', () => {
  const engine = (s: ReturnType<typeof setup>, st: 'joining' | 'in-call' | 'idle' | 'failed' | 'leaving') => {
    (s.d as { engineStatus: string }).engineStatus = st;
    s.view.rerender();
  };
  beforeEach(() => {
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn().mockResolvedValue(stream()) } });
  });
  const rowB = chatCallRow({ id: 'callB', conversationId: 'c2', startedBy: 'other', video: true, ringUntil: iso(T0 + 40_000) });

  /** Call A is connecting (engine joining), video call B rings in, and Accept is pressed with its reply held. */
  async function acceptWhileJoining(s: ReturnType<typeof setup>) {
    await ringOut(s);
    await emit(ringingRow({ rangAt: iso(T0 + 500), answeredAt: iso(T0 + 1000) }));
    engine(s, 'joining');
    let release!: () => void;
    const base = h.respondCall.getMockImplementation()!;
    h.respondCall.mockImplementation((id: string, action: string) => {
      if (id === 'callB' && action === 'ringing') return Promise.resolve({ ok: true, status: 'ringing', state: state({ ...rowB, rangAt: iso(Date.now()) }) });
      if (id === 'callB' && action === 'accept') {
        return new Promise((r) => {
          release = () => r({ ok: true, status: 'answered', state: state({ ...rowB, rangAt: iso(T0 + 1500), answeredAt: iso(Date.now()) }) });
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
  /** `aStillUp`: call A is still connecting, so the engine leaves it first (the provider's start), then joins B. */
  async function connectsWithCamera(s: ReturnType<typeof setup>, finish: () => Promise<void>, aStillUp = false) {
    await finish();
    expect(s.d.connect).toHaveBeenLastCalledWith('c2', expect.objectContaining({ callId: 'callB' }));
    if (aStillUp) {
      engine(s, 'leaving');
      engine(s, 'idle');
    }
    engine(s, 'joining');
    engine(s, 'in-call');
    expect(s.d.turnCameraOn).toHaveBeenCalledTimes(1);
  }

  it('control: a video call accepted while another call connects turns its camera on', async () => {
    const s = setup();
    const finish = await acceptWhileJoining(s);
    await connectsWithCamera(s, finish, true);
  });

  it('L-1: the connecting call fails before the Accept is answered: the video call still turns its camera on', async () => {
    const s = setup();
    const finish = await acceptWhileJoining(s);
    engine(s, 'failed');
    await flush();
    await connectsWithCamera(s, finish);
  });

  it('L-1: the connecting call is hung up before the Accept is answered: the video call still turns its camera on', async () => {
    const s = setup();
    const finish = await acceptWhileJoining(s);
    await emit(ringingRow({ rangAt: iso(T0 + 500), answeredAt: iso(T0 + 1000), endedAt: iso(T0 + 2000), endReason: 'hung_up' }));
    engine(s, 'leaving');
    engine(s, 'idle');
    await connectsWithCamera(s, finish);
  });

  /** An Accept of `row` while my ring is out, refused by the server. */
  async function failedAccept(s: ReturnType<typeof setup>, row: ChatCall) {
    const base = h.respondCall.getMockImplementation()!;
    h.respondCall.mockImplementation((id: string, action: string) => (id === 'callB' && action === 'accept' ? Promise.resolve({ ok: false, reason: 'failed' })
      : id === 'callB' && action === 'ringing' ? Promise.resolve({ ok: true, status: 'ringing', state: state({ ...row, rangAt: iso(Date.now()) }) }) : base(id, action)));
    await emit(row);
    act(() => s.flow().accept());
    await advance(3000);
    expect(s.flow().incoming).toBeNull();
  }

  it('L-4: a video Accept whose camera is refused, then refused itself, leaves no camera note on my audio ring', async () => {
    const s = setup();
    await ringOut(s);
    expect(s.flow().outgoing?.phase).toBe('calling');
    (navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('denied'));
    await failedAccept(s, rowB);
    expect(s.flow().outgoing?.phase).toBe('calling');
    expect(s.flow().cameraRefused).toBe(false);
  });

  it('L-4 (round-5 delta Opus L4): a refused audio Accept gives my video ring back its own camera note', async () => {
    const s = setup();
    (navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('denied'));
    const row = ringingRow({ video: true });
    h.server.set(row.id, { ...state(row), callerName: null, callerAvatarUrl: null });
    h.ringCall.mockResolvedValue({ ok: true, status: 'ringing', state: state(row) });
    act(() => s.flow().ring('c1', true));
    await flush();
    expect(s.flow().cameraRefused).toBe(true);
    await failedAccept(s, { ...rowB, video: false });
    expect(s.flow().outgoing?.phase).toBe('calling');
    expect(s.flow().cameraRefused).toBe(true);
  });
});
