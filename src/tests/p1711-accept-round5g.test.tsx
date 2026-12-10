/**
 * P1711 review round 5g: an Accept whose reply is late or never comes, and what runs for an account that has gone.
 * Same harness as p1711-accept-media.test.tsx (split out because that file is already long): the data layer, the
 * microphone and the sounds are mocked, the server is a map of rows, and timers are fake. Each test is a reviewer's probe
 * of b2ce0123e, asserting the behaviour the spec requires (D19, D21, D22, D23).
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
import { endOnUnload, sendWithRetry, type Ending } from '@/app/contexts/direct-call-shared';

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

const state = (call: ChatCall) => ({ call, clockOffsetMs: 0 });
const ringingRow = (over: Partial<ChatCall> = {}) => chatCallRow({ id: 'call1', startedBy: 'u1', ringUntil: iso(T0 + 30_000), ...over });
const rowB = chatCallRow({ id: 'callB', conversationId: 'c2', startedBy: 'other', video: false, ringUntil: iso(T0 + 40_000) });

const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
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
type S = ReturnType<typeof setup>;

async function ringOut(s: S, row: ChatCall = ringingRow()) {
  h.server.set(row.id, { ...state(row), callerName: null, callerAvatarUrl: null });
  h.ringCall.mockResolvedValue({ ok: true, status: 'ringing', state: state(row) });
  act(() => s.flow().ring('c1', false));
  await flush();
}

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
const ringC3 = () => h.ringCall.mockResolvedValue({ ok: true, status: 'ringing', state: state(ringingRow({ id: 'call3', conversationId: 'c3' })) });

/** Call B rings in and is accepted, its reply held. The release answers it as the server's: taken (answered) or refused. */
async function acceptHeld(s: S) {
  let release!: (taken: boolean) => void;
  const base = h.respondCall.getMockImplementation()!;
  h.respondCall.mockImplementation((id: string, action: string) => {
    if (id === 'callB' && action === 'ringing') return Promise.resolve({ ok: true, status: 'ringing', state: state({ ...rowB, rangAt: iso(Date.now()) }) });
    if (id === 'callB' && action === 'accept') {
      return new Promise((r) => {
        release = (taken) => r(taken
          ? { ok: true, status: 'answered', state: state({ ...rowB, rangAt: iso(T0 + 500), answeredAt: iso(Date.now()) }) }
          : { ok: false, reason: 'failed' });
      });
    }
    return base(id, action);
  });
  await emit(rowB);
  expect(s.flow().incoming?.callId).toBe('callB');
  act(() => s.flow().accept());
  await flush();
  return (taken: boolean) => act(async () => { release(taken); await vi.advanceTimersByTimeAsync(10); });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  h.server.clear();
  h.listeners.clear();
  h.ringCall.mockReset();
  h.respondCall.mockReset().mockImplementation((id: string, action: string) => {
    if (action === 'ringing') return Promise.resolve({ ok: true, status: 'ringing', state: state(ringingRow({ id, startedBy: 'other', rangAt: iso(Date.now()) })) });
    const endReason = action === 'cancel' ? 'cancelled' : action === 'expire' ? 'missed' : 'hung_up';
    return Promise.resolve({ ok: true, status: 'ended', state: state(ringingRow({ id, endedAt: iso(Date.now()), endReason })) });
  });
  h.respondCallOnUnload.mockReset();
  h.getCall.mockReset().mockResolvedValue(null);
  h.acquireMic.mockReset().mockImplementation(() => Promise.resolve(stream()));
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: () => Promise.resolve(stream()) } });
});
afterEach(() => {
  vi.useRealTimers();
});

// Codex 2, Opus N1, N7: the card's own deadline timer stops once the call stops ringing here. Answered on another device
// while this Accept's reply hangs, Call stayed blocked with nothing on screen saying why.
describe('P1711 an Accept whose reply never comes, after the call stopped ringing here (review round 5g, Codex 2)', () => {
  it('Call works again at the deadline, the card says the call ended, and the call is hung up once', async () => {
    const s = setup();
    ringC3();
    await acceptHeld(s);
    await emit({ ...rowB, rangAt: iso(T0 + 500), answeredAt: iso(T0 + 1000) });
    // Still waiting on the reply: Call is blocked, as it should be while the Accept may yet connect.
    act(() => s.flow().ring('c3', false));
    await flush();
    expect(h.ringCall).not.toHaveBeenCalled();
    // Changed in review round 5h (Codex 1): the server shows this call answered, possibly by this very Accept whose reply
    // is late, so the deadline waits once more, 10 seconds, before giving up. Round 5g gave up at the deadline itself.
    await advance(40_500);
    expect(s.flow().incomingClosed).toBeNull();
    expect(sent('hang_up', 'callB')).toHaveLength(0);
    await advance(10_000);
    expect(s.flow().incomingClosed).toBe('ended');
    expect(sent('hang_up', 'callB')).toHaveLength(1);
    act(() => s.flow().ring('c3', false));
    await flush();
    expect(h.ringCall).toHaveBeenCalledTimes(1);
  });
});

// Codex 1, Opus N5: an Accept dropped while out, which the server took anyway, was left connected with nobody here.
describe('P1711 an Accept dropped while its reply is out, then taken by the server (review round 5g, Codex 1, Opus N5)', () => {
  it('dropped at the deadline: the call is hung up again once the reply says it was answered', async () => {
    const s = setup();
    const release = await acceptHeld(s);
    await advance(40_500);
    expect(sent('hang_up', 'callB')).toHaveLength(1);
    await release(true);
    expect(sent('hang_up', 'callB')).toHaveLength(2);
    expect(s.d.connect).not.toHaveBeenCalled();
  });
  it('dropped by Decline: the call is hung up once the reply says it was answered', async () => {
    const s = setup();
    const release = await acceptHeld(s);
    act(() => s.flow().decline());
    await flush();
    expect(sent('decline', 'callB')).toHaveLength(1);
    // Changed in review round 5n (Opus 1; flagged to the founder): Decline no longer hangs up at once. Since round 5n the
    // person called hanging up a ringing call ends it as missed, so a hang-up sent first told the caller "No answer" for a
    // declined call. The decline goes first and the hang-up follows only if the decline did not end the call (covered in
    // p1711-round5n.test.tsx). Here the decline's reply says ended, so nothing is sent until the Accept's own reply.
    expect(sent('hang_up', 'callB')).toHaveLength(0);
    await release(true);
    // Unchanged: the Accept's reply says the server took it, so the call is hung up.
    expect(sent('hang_up', 'callB')).toHaveLength(1);
    expect(s.d.connect).not.toHaveBeenCalled();
  });
  it('dropped because my own ring was answered meanwhile: that call connects, and the accepted one is hung up', async () => {
    const s = setup();
    await ringOut(s);
    const release = await acceptHeld(s);
    await emit(ringingRow({ rangAt: iso(T0 + 500), answeredAt: iso(T0 + 1000) }));
    await release(true);
    expect(s.d.connect).toHaveBeenCalledTimes(1);
    expect(s.d.connect.mock.calls[0]?.[0]).toBe('c1');
    expect(sent('hang_up', 'callB')).toHaveLength(1);
    expect(s.flow().directCallId).toBe('call1');
  });
  it('control: a dropped Accept the server refused sends no second hang-up', async () => {
    const s = setup();
    const release = await acceptHeld(s);
    await advance(40_500);
    await release(false);
    expect(sent('hang_up', 'callB')).toHaveLength(1);
  });
});

// Codex 3, Gemini 3, GLM 1, Opus N4: an Accept's follow-up ran after the account changed, in the next account's name.
// Opus N2: an Accept the server may have taken was not ended with the page or the account.
describe('P1711 an Accept still out when the account changes (review round 5g, Codex 3, Opus N2, N8)', () => {
  it('a direct switch: the old account hangs the call up with its own token, and the reply sends nothing more', async () => {
    const s = setup();
    const release = await acceptHeld(s);
    switchTo(s, 'u2', 'token2');
    expect(h.respondCallOnUnload).toHaveBeenCalledWith('callB', 'hang_up', 'token');
    expect(h.respondCallOnUnload).not.toHaveBeenCalledWith('callB', 'hang_up', 'token2');
    await release(true);
    await advance(41_000);
    expect(sent('hang_up', 'callB')).toHaveLength(0);
  });
  it('sign-out (the provider remounts): the call is hung up with the old token, and nothing is sent afterwards', async () => {
    const s = setup();
    const release = await acceptHeld(s);
    s.view.unmount();
    expect(h.respondCallOnUnload).toHaveBeenCalledWith('callB', 'hang_up', 'token');
    await release(true);
    await advance(41_000);
    expect(sent('hang_up', 'callB')).toHaveLength(0);
  });
  it('control: the microphone still asked for at the switch: nothing was sent, so nothing is hung up', async () => {
    const s = setup();
    h.acquireMic.mockImplementation(() => new Promise(() => {}));
    await acceptHeld(s);
    expect(sent('accept', 'callB')).toHaveLength(0);
    switchTo(s, 'u2', 'token2');
    expect(unloads('callB')).toEqual([]);
  });
});

describe('P1711 the page closes while an Accept is out (review round 5g, Opus N2)', () => {
  it('a sent Accept: the call is hung up with the page', async () => {
    const s = setup();
    await acceptHeld(s);
    expect(sent('accept', 'callB')).toHaveLength(1);
    pagehide();
    expect(unloads('callB')).toEqual(['hang_up']);
  });
  it('control: an Accept still asking for the microphone sends nothing with the page', async () => {
    const s = setup();
    h.acquireMic.mockImplementation(() => new Promise(() => {}));
    await acceptHeld(s);
    pagehide();
    expect(unloads('callB')).toEqual([]);
  });
});

// Gemini 2: after a sign-out, the next account's token-less start kept the old account's token for a page close.
describe('P1711 a new account before its token is in (review round 5g, Gemini 2)', () => {
  it('a page close sends nothing in the old account name', async () => {
    const s = setup();
    switchTo(s, null, null);
    switchTo(s, 'u2', null);
    await ringOut(s, ringingRow({ startedBy: 'u2' }));
    h.respondCallOnUnload.mockClear();
    pagehide();
    expect(h.respondCallOnUnload).not.toHaveBeenCalledWith('call1', 'cancel', 'token');
  });
  it('control: once its token is in, a page close cancels its ring with that token', async () => {
    const s = setup();
    switchTo(s, null, null);
    switchTo(s, 'u2', 'token2');
    await ringOut(s, ringingRow({ startedBy: 'u2' }));
    pagehide();
    expect(h.respondCallOnUnload).toHaveBeenCalledWith('call1', 'cancel', 'token2');
  });
});

// Gemini 1b, Codex 4: answered at the last moment, then the account changed during the microphone prompt. The old
// continuation left that answer to the next account's new ring in the same chat.
describe('P1711 a last-moment answer whose microphone prompt outlives the account (review round 5g, Gemini 1b)', () => {
  it("the next account's ring in that chat does not take the old account's call", async () => {
    const s = setup();
    await ringOut(s);
    let release!: () => void;
    const base = h.respondCall.getMockImplementation()!;
    h.respondCall.mockImplementation((id: string, a: string) => (id === 'call1' && a === 'expire'
      ? new Promise((r) => { release = () => r({ ok: true, status: 'answered', state: state(ringingRow({ answeredAt: iso(Date.now()) })) }); })
      : base(id, a)));
    await advance(30_500);
    let grant!: (m: MediaStream) => void;
    h.acquireMic.mockImplementation(() => new Promise((r) => { grant = r; }));
    await act(async () => { release(); await vi.advanceTimersByTimeAsync(0); });
    switchTo(s, 'u2', 'token2');
    // u2 presses Call in the same chat; the ring stays at its first step (starting).
    h.ringCall.mockImplementation(() => new Promise(() => {}));
    h.acquireMic.mockImplementation(() => Promise.resolve(stream()));
    act(() => s.flow().ring('c1', false));
    await act(async () => { grant(stream()); await vi.advanceTimersByTimeAsync(3000); });
    h.respondCallOnUnload.mockClear();
    pagehide();
    expect(h.respondCallOnUnload).not.toHaveBeenCalledWith('call1', 'hang_up', 'token2');
    expect(s.d.connect).not.toHaveBeenCalled();
  });
});

// Gemini NF5, Codex (coverage): a cancel held across a direct switch is not followed by an ordinary hang-up or a merge.
describe('P1711 a cancel whose reply comes after a direct switch (review round 5g, Gemini NF5)', () => {
  it('sends no ordinary hang-up and leaves the next account its own calls', async () => {
    const s = setup();
    await ringOut(s);
    let release!: () => void;
    const base = h.respondCall.getMockImplementation()!;
    h.respondCall.mockImplementation((id: string, a: string) => (id === 'call1' && a === 'cancel'
      ? new Promise((r) => { release = () => r({ ok: true, status: 'answered', state: state(ringingRow({ answeredAt: iso(Date.now()) })) }); })
      : base(id, a)));
    act(() => s.flow().closeOutgoing());
    await flush();
    h.server.clear();
    // In the app an account change remounts the provider (chat-provider.tsx, key={current.epoch}), so the next account
    // starts with an empty list. A rerender straight to u2 keeps u1's list for one render, where u1's ring would look like
    // a call to u2 and its ringing report would add it again; the signed-out render in between gives the remount's state.
    switchTo(s, null, null);
    switchTo(s, 'u2', 'token2');
    await flush();
    expect(s.flow().calls.has('call1')).toBe(false);
    await act(async () => { release(); await vi.advanceTimersByTimeAsync(3000); });
    expect(sent('hang_up', 'call1')).toHaveLength(0);
    expect(s.flow().calls.has('call1')).toBe(false);
  });
});

// Gemini 5: a Call press ignored while an Accept waits must not stop a dictation; one that goes ahead stops it first.
describe('P1711 the ring runs its start callback only when it goes ahead (review round 5g, Gemini 5)', () => {
  it('a press while an Accept is out does not run it; once Call works, a press does', async () => {
    const s = setup();
    ringC3();
    const release = await acceptHeld(s);
    const onStart = vi.fn();
    act(() => s.flow().ring('c3', false, onStart));
    await flush();
    expect(onStart).not.toHaveBeenCalled();
    await release(false);
    act(() => s.flow().ring('c3', false, onStart));
    await flush();
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(h.ringCall).toHaveBeenCalledTimes(1);
  });
});

describe('P1711 the shared reply helpers (review round 5g, Gemini 1a, 1b)', () => {
  it('sendWithRetry sends nothing when its request no longer stands', async () => {
    const r = await sendWithRetry('callX', 'hang_up', () => false);
    expect(r.ok).toBe(false);
    expect(h.respondCall).not.toHaveBeenCalled();
  });
  it('control: sendWithRetry sends while its request stands', async () => {
    await sendWithRetry('callX', 'hang_up', () => true);
    expect(sent('hang_up', 'callX')).toHaveLength(1);
  });
  it('endOnUnload with no token sends nothing and clears the records', () => {
    const ending: Ending = new Map([['callX', { action: 'cancel', replied: false }]]);
    endOnUnload(null, ending, 'callY');
    expect(h.respondCallOnUnload).not.toHaveBeenCalled();
    expect(ending.size).toBe(0);
  });
});
