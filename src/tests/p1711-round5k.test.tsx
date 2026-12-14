/**
 * P1711 review round 5k: an account switch leaves a takeover that is still connecting alone, a last-moment answer handed
 * to my next ring is this tab's call, a failed sign-out no longer leaves the incoming card stuck on Answering, and a
 * retry made stale during its backoff waits for nothing. Review round 5l adds the stale-reply handoff: a stale ring reply
 * hands its call, and the proof that this tab rang or answered it, to the newer ring, which takes it or ends it.
 * Same harness as p1711-round5j.test.tsx: the data layer, the microphone and the sounds are mocked, the server is a map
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
import { sendWithRetry } from '@/app/contexts/direct-call-shared';
import { runBeforeSignOut, whileSigningOut } from '@/app/data/before-sign-out';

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
async function engine(s: S, status: string) {
  s.d.engineStatus = status;
  s.view.rerender();
  await flush();
}
/** Production remounts the provider on an account switch (key={current.epoch}); the account cleanup is what runs. */
async function switchAccount(s: S) {
  s.d.account = 'u2';
  s.d.accessToken = 'token2';
  s.view.rerender();
  await flush();
}
const signOut = () => act(async () => { await runBeforeSignOut(2_000); });
// Review round 5l: the page-close helper, as in p1711-round5j.test.tsx.
function pageClose() {
  const e = new Event('pagehide');
  Object.defineProperty(e, 'persisted', { value: false });
  act(() => { window.dispatchEvent(e); });
}
const ringing5l = { ok: true as const, status: 'ringing', state: state(mine('call1', 'c1')) };
// Review round 5m (Codex 4): the hidden-tab helper, as in p1711-round5j.test.tsx, so a test can hide the tab.
let hidden = false;
Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
async function setHidden(v: boolean) {
  hidden = v;
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await vi.advanceTimersByTimeAsync(0); });
}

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
  hidden = false;
  vi.useFakeTimers();
  vi.setSystemTime(T0);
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
  vi.useRealTimers();
});

// Codex 4, Gemini 1 (round 5k): the account cleanup took the direct call without the takeover rule that page close and
// the sign-out step use, so an account switch while a takeover connected ended the call on the device still in it.
describe('P1711 an account switch leaves a takeover still connecting alone (review round 5k, Codex 4, Gemini 1)', () => {
  async function rejoining(s: S) {
    h.ringCall.mockResolvedValue({ ok: true, status: 'answered', answeredHere: false, state: state(elsewhere) });
    act(() => s.flow().ring('c1', false));
    await flush();
    expect(s.d.connect).toHaveBeenCalledTimes(1);
    await engine(s, 'joining');
  }
  it('account switch while connecting: no hang-up of that call', async () => {
    const s = setup();
    await rejoining(s);
    await switchAccount(s);
    expect(unloads('callX')).toEqual([]);
    expect(sent('hang_up', 'callX')).toHaveLength(0);
  });
  it('control: once in the call, an account switch hangs it up', async () => {
    const s = setup();
    await rejoining(s);
    await engine(s, 'in-call');
    await switchAccount(s);
    expect(unloads('callX')).toEqual(['hang_up']);
  });
});

// Codex 1 (round 5k): my ring expired, I pressed Call again, and the expiry's reply said the other person had answered at
// the last moment. That call is handed to the new ring (leftToRing), whose reply then names it as already answered
// (answeredHere false), and the flow took it for another device's call: a failed join then hung up nothing.
describe('P1711 a last-moment answer handed to my next ring is this tab\'s call (review round 5k, Codex 1)', () => {
  it('the join fails: the call is hung up, so the other person does not wait alone', async () => {
    const s = setup();
    const answer = holdRings();
    let expireReply!: (r: Reply) => void;
    const base = h.respondCall.getMockImplementation()!;
    h.respondCall.mockImplementation((id: string, action: string) => id === 'call1' && action === 'expire'
      ? new Promise((r) => { expireReply = r; })
      : base(id, action));
    act(() => s.flow().ring('c1', false));
    await flush();
    await answer(0, { ok: true, status: 'ringing', state: state(mine('call1', 'c1')) });
    await act(async () => { await vi.advanceTimersByTimeAsync(46_000); });
    expect(sent('expire', 'call1')).toHaveLength(1);
    expect(s.flow().outgoing?.phase).toBe('no_answer');
    act(() => s.flow().ring('c1', false));
    await flush();
    expect(h.ringCall).toHaveBeenCalledTimes(2);
    const answered = { ...mine('call1', 'c1'), rangAt: iso(T0 + 1_000), answeredAt: iso(T0 + 44_800) };
    await act(async () => { expireReply({ ok: true, status: 'answered', state: state(answered) }); await vi.advanceTimersByTimeAsync(10); });
    expect(sent('hang_up', 'call1')).toHaveLength(0);
    await answer(1, { ok: true, status: 'answered', answeredHere: false, state: state(answered) });
    expect(s.d.connect).toHaveBeenCalledTimes(1);
    await engine(s, 'joining');
    await engine(s, 'failed');
    expect(sent('hang_up', 'call1')).toHaveLength(1);
  });
  it('control: a call answered on another device of mine (D8), its join failing, is not hung up', async () => {
    const s = setup();
    h.ringCall.mockResolvedValue({ ok: true, status: 'answered', answeredHere: false, state: state(elsewhere) });
    act(() => s.flow().ring('c1', false));
    await flush();
    await engine(s, 'joining');
    await engine(s, 'failed');
    expect(sent('hang_up', 'callX')).toHaveLength(0);
  });
});

// Codex 2, Gemini 4 (round 5k): the sign-out step made an Accept waiting on the microphone stale but left the card
// showing it as answering; if the sign-out itself failed, the still-ringing card could not be accepted again.
describe('P1711 a failed sign-out leaves the incoming card usable (review round 5k, Codex 2, Gemini 4)', () => {
  async function acceptWaitingOnMic(s: S) {
    const base = h.respondCall.getMockImplementation()!;
    h.respondCall.mockImplementation((id: string, action: string) => id === 'callB' && action === 'ringing'
      ? Promise.resolve({ ok: true, status: 'ringing', state: state({ ...rowB, rangAt: iso(Date.now()) }) })
      : base(id, action));
    h.acquireMic.mockImplementation(() => new Promise(() => {}));
    await emit(rowB);
    act(() => s.flow().accept());
    await flush();
    expect(h.acquireMic).toHaveBeenCalledTimes(1);
    expect(s.flow().incoming?.answering).toBe(true);
  }
  it('the sign-out step, then the sign-out fails: the card is not answering, and Accept asks for the microphone again', async () => {
    const s = setup();
    await acceptWaitingOnMic(s);
    await signOut();
    expect(s.flow().incoming?.callId).toBe('callB');
    expect(s.flow().incoming?.answering).toBe(false);
    act(() => s.flow().accept());
    await flush();
    expect(h.acquireMic).toHaveBeenCalledTimes(2);
  });
  it('control: with no sign-out, the card stays answering and a second Accept does nothing', async () => {
    const s = setup();
    await acceptWaitingOnMic(s);
    act(() => s.flow().accept());
    await flush();
    expect(s.flow().incoming?.answering).toBe(true);
    expect(h.acquireMic).toHaveBeenCalledTimes(1);
  });
});

// Opus 3 (round 5k): Call, Cancel, then Call again in the same chat before the first reply. The server hands both requests
// the same ringing call (one per chat), and the first, stale reply cancelled it: the second ring's screen closed without a
// word and the other phone stopped ringing.
describe('P1711 a stale ring reply leaves its call to a newer ring in the same chat (review round 5k, Opus 3)', () => {
  /** Call in c1, Cancel while its request is out, then Call in `again`. */
  async function cancelAndCallAgain(s: S, again: string) {
    const answer = holdRings();
    act(() => s.flow().ring('c1', false));
    await flush();
    expect(h.ringCall).toHaveBeenCalledTimes(1);
    act(() => s.flow().closeOutgoing());
    await flush();
    act(() => s.flow().ring(again, false));
    await flush();
    return answer;
  }
  it('the newer ring\'s request is out: the stale reply cancels nothing, and the newer ring shows the call', async () => {
    const s = setup();
    const answer = await cancelAndCallAgain(s, 'c1');
    expect(h.ringCall).toHaveBeenCalledTimes(2);
    await answer(0, { ok: true, status: 'ringing', state: state(mine('call1', 'c1')) });
    expect(sent('cancel', 'call1')).toHaveLength(0);
    await answer(1, { ok: true, status: 'ringing', state: state(mine('call1', 'c1')) });
    expect(s.flow().outgoing?.callId).toBe('call1');
    expect(sent('cancel', 'call1')).toHaveLength(0);
  });
  it('control: the newer ring is still taking the microphone, so the stale reply takes its call back', async () => {
    const s = setup();
    h.acquireMic.mockImplementationOnce(() => Promise.resolve(stream())).mockImplementationOnce(() => new Promise(() => {}));
    const answer = await cancelAndCallAgain(s, 'c1');
    expect(h.ringCall).toHaveBeenCalledTimes(1);
    await answer(0, { ok: true, status: 'ringing', state: state(mine('call1', 'c1')) });
    expect(sent('cancel', 'call1')).toHaveLength(1);
  });
  it('control: the newer ring is in another chat, so the stale reply takes its call back', async () => {
    const s = setup();
    const answer = await cancelAndCallAgain(s, 'c2');
    expect(h.ringCall).toHaveBeenCalledTimes(2);
    await answer(0, { ok: true, status: 'ringing', state: state(mine('call1', 'c1')) });
    expect(sent('cancel', 'call1')).toHaveLength(1);
  });
});

// Codex 3 (round 5k): a retry checked its liveness only after waiting for the tab to be shown, so a retry made stale
// during its backoff (a sign-out) still installed a fresh wait.
describe('P1711 a retry made stale during its backoff waits for nothing (review round 5k, Codex 3)', () => {
  async function failOnce(staleDuringBackoff: boolean) {
    let alive = true;
    const ready = vi.fn().mockResolvedValue(undefined);
    h.respondCall.mockResolvedValue({ ok: false, reason: 'failed' });
    let done!: Promise<unknown>;
    act(() => { done = sendWithRetry('callZ', 'hang_up', () => alive, ready); });
    await flush();
    expect(h.respondCall).toHaveBeenCalledTimes(1);
    if (staleDuringBackoff) alive = false;
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); await done; });
    return ready;
  }
  it('stale during the backoff: no second wait, no second request', async () => {
    const ready = await failOnce(true);
    expect(ready).toHaveBeenCalledTimes(1);
    expect(h.respondCall).toHaveBeenCalledTimes(1);
  });
  it('control: still live, it waits again and retries', async () => {
    const ready = await failOnce(false);
    expect(ready).toHaveBeenCalledTimes(2);
    expect(h.respondCall).toHaveBeenCalledTimes(2);
  });
});

// Gemini 2 (round 5l): Call, Cancel, Call again in one chat while the other person's ring there had not reached this tab
// yet. The first (now stale) request answered their ring (both pressed Call, D17); the second found it already answered,
// so its reply looked like another device's answer (D8). The Opus 3 skip dropped the first reply's "answered here", so a
// failed join, or a Cancel of the second ring, left the other person waiting alone.
describe('P1711 a stale reply that answered the call hands that answer to the newer ring (review round 5l, Gemini 2)', () => {
  const crossed = { ...chatCallRow({ id: 'callB', conversationId: 'c1', startedBy: 'other', ringUntil: iso(T0 + 40_000) }), rangAt: iso(T0 - 2_000), answeredAt: iso(T0) };
  const answeredHere = { ok: true as const, status: 'answered', answeredHere: true, state: state(crossed) };
  const answeredElsewhere = { ok: true as const, status: 'answered', answeredHere: false, state: state(crossed) };
  async function callCancelCall(s: S) {
    const answer = holdRings();
    act(() => s.flow().ring('c1', false));
    await flush();
    act(() => s.flow().closeOutgoing());
    await flush();
    act(() => s.flow().ring('c1', false));
    await flush();
    expect(h.ringCall).toHaveBeenCalledTimes(2);
    return answer;
  }
  it('the stale reply comes first, then the join fails: the call is hung up', async () => {
    const s = setup();
    const answer = await callCancelCall(s);
    await answer(0, answeredHere);
    expect(sent('hang_up', 'callB')).toHaveLength(0);
    await answer(1, answeredElsewhere);
    expect(s.d.connect).toHaveBeenCalledTimes(1);
    await engine(s, 'joining');
    await engine(s, 'failed');
    expect(sent('hang_up', 'callB')).toHaveLength(1);
  });
  it('the stale reply comes first, then the newer ring is cancelled before its reply: the call is hung up', async () => {
    const s = setup();
    const answer = await callCancelCall(s);
    await answer(0, answeredHere);
    act(() => s.flow().closeOutgoing());
    await flush();
    await answer(1, answeredElsewhere);
    expect(sent('hang_up', 'callB')).toHaveLength(1);
    expect(s.d.connect).not.toHaveBeenCalled();
  });
  it('the replies arrive the other way round, then the join fails: the call is hung up', async () => {
    const s = setup();
    const answer = await callCancelCall(s);
    await answer(1, answeredElsewhere);
    expect(s.d.connect).toHaveBeenCalledTimes(1);
    await answer(0, answeredHere);
    await engine(s, 'joining');
    await engine(s, 'failed');
    expect(sent('hang_up', 'callB')).toHaveLength(1);
  });
  it('control: neither request answered it here (another device of mine did, D8): a failed join only leaves', async () => {
    const s = setup();
    const answer = await callCancelCall(s);
    await answer(0, answeredElsewhere);
    await answer(1, answeredElsewhere);
    await engine(s, 'joining');
    await engine(s, 'failed');
    expect(sent('hang_up', 'callB')).toHaveLength(0);
  });
});

// Codex 1, 2 and Opus N1, N3 (round 5l): the Opus 3 skip dropped the stale reply's call instead of handing it to the newer
// ring. If that ring's own request then failed, or the page closed or the account signed out before its reply, nothing
// cancelled the call and the other phone kept ringing. Codex 2: in the other reply order the newer ring had already
// joined the call when the stale "ringing" reply came, and that reply cancelled the call being joined.
describe('P1711 a stale ring reply hands its call to the newer ring, which takes it or ends it (review round 5l, Codex 1, 2, Opus N1, N3)', () => {
  const ringing = { ok: true as const, status: 'ringing', state: state(mine('call1', 'c1')) };
  async function callCancelCall(s: S) {
    const answer = holdRings();
    act(() => s.flow().ring('c1', false));
    await flush();
    act(() => s.flow().closeOutgoing());
    await flush();
    act(() => s.flow().ring('c1', false));
    await flush();
    expect(h.ringCall).toHaveBeenCalledTimes(2);
    return answer;
  }
  it('the newer ring\'s request fails: the call the stale reply named is cancelled', async () => {
    const s = setup();
    const answer = await callCancelCall(s);
    await answer(0, ringing);
    expect(sent('cancel', 'call1')).toHaveLength(0);
    await answer(1, { ok: false, reason: 'failed' });
    expect(s.flow().outgoing?.phase).toBe('refused');
    expect(sent('cancel', 'call1')).toHaveLength(1);
  });
  it('both replies in one turn, the newer failing first (Gemini 3): the call is still cancelled', async () => {
    const s = setup();
    const replies: ((r: Reply) => void)[] = [];
    h.ringCall.mockImplementation(() => new Promise((r) => { replies.push(r); }));
    act(() => s.flow().ring('c1', false));
    await flush();
    act(() => s.flow().closeOutgoing());
    await flush();
    act(() => s.flow().ring('c1', false));
    await flush();
    await act(async () => {
      replies[1]({ ok: false, reason: 'failed' });
      replies[0](ringing);
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(sent('cancel', 'call1')).toHaveLength(1);
  });
  it('the page closes before the newer ring\'s reply: the call is cancelled', async () => {
    const s = setup();
    const answer = await callCancelCall(s);
    await answer(0, ringing);
    pageClose();
    await flush();
    expect(unloads('call1')).toContain('cancel');
  });
  it('a sign-out before the newer ring\'s reply, which then fails: the call is cancelled', async () => {
    const s = setup();
    const answer = await callCancelCall(s);
    await answer(0, ringing);
    let done!: Promise<unknown>;
    act(() => { done = runBeforeSignOut(2_000); });
    await answer(1, { ok: false, reason: 'failed' });
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); await done; });
    expect(unloads('call1')).toContain('cancel');
  });
  it('control: the newer ring\'s reply names the same call: nothing is cancelled', async () => {
    const s = setup();
    const answer = await callCancelCall(s);
    await answer(0, ringing);
    await answer(1, ringing);
    expect(s.flow().outgoing?.callId).toBe('call1');
    expect(sent('cancel', 'call1')).toHaveLength(0);
    expect(sent('hang_up', 'call1')).toHaveLength(0);
  });
  it('the newer ring joined the answered call first (Codex 2): the stale reply cancels nothing, and a failed join hangs it up', async () => {
    const s = setup();
    const answer = await callCancelCall(s);
    const answered = { ...mine('call1', 'c1'), rangAt: iso(T0 + 1_000), answeredAt: iso(T0 + 5_000) };
    await answer(1, { ok: true, status: 'answered', answeredHere: false, state: state(answered) });
    expect(s.d.connect).toHaveBeenCalledTimes(1);
    await answer(0, ringing);
    expect(sent('cancel', 'call1')).toHaveLength(0);
    await engine(s, 'joining');
    await engine(s, 'failed');
    expect(sent('hang_up', 'call1')).toHaveLength(1);
  });
});

// Codex 4 (round 5l): the Codex 1 handoff in the other reply order. The new ring's "answered" reply came before the expiry's,
// so it joined my own ring's call as another device's, and a failed join left the other person waiting alone.
describe('P1711 my expired ring\'s answer is this tab\'s call whichever reply comes first (review round 5l, Codex 4)', () => {
  it('the new ring\'s reply first, then the expiry\'s: a failed join hangs the call up', async () => {
    const s = setup();
    const answer = holdRings();
    let expireReply!: (r: Reply) => void;
    const base = h.respondCall.getMockImplementation()!;
    h.respondCall.mockImplementation((id: string, action: string) => id === 'call1' && action === 'expire'
      ? new Promise((r) => { expireReply = r; })
      : base(id, action));
    act(() => s.flow().ring('c1', false));
    await flush();
    await answer(0, ringing5l);
    await act(async () => { await vi.advanceTimersByTimeAsync(46_000); });
    expect(sent('expire', 'call1')).toHaveLength(1);
    act(() => s.flow().ring('c1', false));
    await flush();
    const answered = { ...mine('call1', 'c1'), rangAt: iso(T0 + 1_000), answeredAt: iso(T0 + 44_800) };
    await answer(1, { ok: true, status: 'answered', answeredHere: false, state: state(answered) });
    expect(s.d.connect).toHaveBeenCalledTimes(1);
    await act(async () => { expireReply({ ok: true, status: 'answered', state: state(answered) }); await vi.advanceTimersByTimeAsync(10); });
    expect(sent('hang_up', 'call1')).toHaveLength(0);
    await engine(s, 'joining');
    await engine(s, 'failed');
    expect(sent('hang_up', 'call1')).toHaveLength(1);
  });
});

// Review round 5m. Codex 4: the handoff's cancel was sent from a hidden tab (metered rule 3); it now waits until the tab
// is shown, and the call stays held, so a page close meanwhile still cancels it. Gemini 4: the account-switch cleanup,
// the third place that ends a held call, had no test. (Gemini 1's fix, clearing the call id at a failed join, has no test
// here: under act the next render always comes before the reply, so a test passed with the fix removed and was dropped.)
describe('P1711 the handed-on call waits for a shown tab, and every cleanup ends it (review round 5m, Codex 4, Gemini 4)', () => {
  async function callCancelCall(s: S) {
    const answer = holdRings();
    act(() => s.flow().ring('c1', false));
    await flush();
    act(() => s.flow().closeOutgoing());
    await flush();
    act(() => s.flow().ring('c1', false));
    await flush();
    await answer(0, ringing5l);
    return answer;
  }
  it('the newer ring fails while the tab is hidden: no cancel until the tab is shown, then one', async () => {
    const s = setup();
    const answer = await callCancelCall(s);
    await setHidden(true);
    await answer(1, { ok: false, reason: 'failed' });
    expect(s.flow().outgoing?.phase).toBe('refused');
    expect(sent('cancel', 'call1')).toHaveLength(0);
    await setHidden(false);
    expect(sent('cancel', 'call1')).toHaveLength(1);
  });
  // A non-persisted pagehide means the page is gone, so nothing after it is asserted (no later shown tab exists).
  it('the page closes while hidden, before the tab is shown: the call is cancelled as the page goes', async () => {
    const s = setup();
    const answer = await callCancelCall(s);
    await setHidden(true);
    await answer(1, { ok: false, reason: 'failed' });
    expect(sent('cancel', 'call1')).toHaveLength(0);
    pageClose();
    await flush();
    expect(unloads('call1')).toContain('cancel');
  });
  it('an account switch before the newer ring\'s reply: the call is cancelled (Gemini 4)', async () => {
    const s = setup();
    await callCancelCall(s);
    await switchAccount(s);
    expect(unloads('call1')).toContain('cancel');
  });
});

// Review round 5m (Opus R1-R3, Codex 1), from the Opus probes M1-M3. R1: a stale reply handed on was never applied, so
// their incoming card stayed up when Realtime missed the answer. R2: the hand-on's hang-up was not recorded, so a page
// close during it ended nothing. R3 / Codex 1: a second stale reply overwrote the record; now the newer call is kept and
// the older one withdrawn, so the call a newer ring takes is never cancelled and none is left ringing.
describe('P1711 a call handed on is applied, its hang-up is owed, and of two the newer is kept (review round 5m, Opus R1-R3, Codex 1)', () => {
  const theirRinging = { ...chatCallRow({ id: 'callB', conversationId: 'c1', startedBy: 'other', ringUntil: iso(T0 + 40_000) }), rangAt: iso(T0 - 2_000) };
  const answeredHere = { ok: true as const, status: 'answered', answeredHere: true, state: state({ ...theirRinging, answeredAt: iso(T0) }) };
  /** The 5k server: the person called may not cancel an answered call (CC020, not_yours); the hang-up can be held. */
  function calleeServer(holdHangUp: boolean) {
    const base = h.respondCall.getMockImplementation()!;
    h.respondCall.mockImplementation((id: string, action: string) => {
      if (id === 'callB' && action === 'cancel') return Promise.resolve({ ok: false, reason: 'not_yours' });
      if (id === 'callB' && action === 'hang_up' && holdHangUp) return new Promise(() => {});
      return base(id, action);
    });
  }
  async function callCancelCall(s: S) {
    const answer = holdRings();
    act(() => s.flow().ring('c1', false));
    await flush();
    act(() => s.flow().closeOutgoing());
    await flush();
    act(() => s.flow().ring('c1', false));
    await flush();
    return answer;
  }
  it('R1: their ring answered by my stale request, then the newer ring fails: the call is hung up and their card closes', async () => {
    const s = setup();
    calleeServer(false);
    await emit(theirRinging);
    expect(s.flow().incoming?.callId).toBe('callB');
    const answer = await callCancelCall(s);
    await answer(0, answeredHere);
    expect(s.flow().incoming).toBeNull();
    await answer(1, { ok: false, reason: 'failed' });
    await flush();
    expect(sent('hang_up', 'callB')).toHaveLength(1);
  });
  // Review round 6c (Codex 2): a call handed on whose end this tab hears before the newer ring settles is over: the
  // newer ring failing sends nothing for it (R1 above is the control, with no end heard).
  it('the handed-on call ends before the newer ring fails: no hang-up is sent for it', async () => {
    const s = setup();
    calleeServer(false);
    await emit(theirRinging);
    const answer = await callCancelCall(s);
    await answer(0, answeredHere);
    await emit({ ...theirRinging, answeredAt: iso(T0), endedAt: iso(T0 + 1_000), endReason: 'hung_up' });
    await answer(1, { ok: false, reason: 'failed' });
    await flush();
    expect(sent('hang_up', 'callB')).toHaveLength(0);
    expect(sent('cancel', 'callB')).toHaveLength(0);
  });
  it('R2: the page closes while that hang-up is out: it is sent again as the page goes', async () => {
    const s = setup();
    calleeServer(true);
    const answer = await callCancelCall(s);
    await answer(0, answeredHere);
    await answer(1, { ok: false, reason: 'failed' });
    expect(sent('hang_up', 'callB')).toHaveLength(1);
    pageClose();
    await flush();
    expect(unloads('callB')).toContain('hang_up');
  });
  const call1 = { ...mine('call1', 'c1'), startedAt: iso(T0) };
  // Review round 6a (Codex 2, same shape): a ring's deadline is 45 s after its own start (it had the first call's 45 s).
  const call2 = { ...mine('call2', 'c1'), startedAt: iso(T0 + 5_000), ringUntil: iso(T0 + 50_000) };
  async function threeRings(s: S) {
    const answer = holdRings();
    for (let n = 0; n < 3; n++) {
      if (n) act(() => s.flow().closeOutgoing());
      act(() => s.flow().ring('c1', false));
      await flush();
    }
    expect(h.ringCall).toHaveBeenCalledTimes(3);
    return answer;
  }
  it('R3: the newer stale call is held, a late reply about the older one comes in, the third ring takes the newer: it is not cancelled', async () => {
    const s = setup();
    const answer = await threeRings(s);
    await answer(1, { ok: true, status: 'ringing', state: state(call2) });
    await emit({ ...call1, endedAt: iso(Date.now()), endReason: 'declined' });
    await answer(0, { ok: true, status: 'ringing', state: state(call1) });
    await answer(2, { ok: true, status: 'ringing', state: state(call2) });
    await flush();
    expect(s.flow().outgoing?.callId).toBe('call2');
    expect(sent('cancel', 'call2')).toHaveLength(0);
  });
  it('R3 (Codex 1): the replies the other way round, then the third ring fails: each stale call is cancelled once', async () => {
    const s = setup();
    const answer = await threeRings(s);
    await answer(0, { ok: true, status: 'ringing', state: state(call1) });
    await answer(1, { ok: true, status: 'ringing', state: state(call2) });
    expect(sent('cancel', 'call1')).toHaveLength(1);
    await answer(2, { ok: false, reason: 'failed' });
    await flush();
    expect(sent('cancel', 'call1')).toHaveLength(1);
    expect(sent('cancel', 'call2')).toHaveLength(1);
  });
});

// Review round 5m coverage (Gemini 5): the sign-out ends my calls, then deletes the login. A Call or an Accept pressed in
// between reached the server after the calls were ended, in a login about to go, so nothing ended it but its deadline.
describe('P1711 Call and Accept do nothing while a sign-out is under way (review round 5m coverage, Gemini 5)', () => {
  /** A sign-out held open until the returned function is called. */
  function holdSignOut() {
    let release: () => void = () => {};
    const done = whileSigningOut(() => new Promise<void>((r) => { release = r; }));
    return async () => { release(); await act(async () => { await done; }); };
  }
  it('Call during the sign-out sends no ring; after it settles (it failed) Call rings', async () => {
    const s = setup();
    h.ringCall.mockResolvedValue(ringing5l);
    const settle = holdSignOut();
    act(() => s.flow().ring('c1', false));
    await flush();
    expect(h.ringCall).not.toHaveBeenCalled();
    expect(s.flow().outgoing).toBeNull();
    await settle();
    act(() => s.flow().ring('c1', false));
    await flush();
    expect(h.ringCall).toHaveBeenCalledTimes(1);
  });
  it('Accept during the sign-out asks for no microphone and sends no Accept; after it settles Accept goes ahead', async () => {
    const s = setup();
    await emit(rowB);
    const settle = holdSignOut();
    act(() => s.flow().accept());
    await flush();
    expect(h.acquireMic).not.toHaveBeenCalled();
    expect(sent('accept', 'callB')).toHaveLength(0);
    expect(s.flow().incoming?.answering).toBe(false);
    await settle();
    act(() => s.flow().accept());
    await flush();
    expect(h.acquireMic).toHaveBeenCalledTimes(1);
  });
});

// Review round 5u (Gemini 1): an expiry sent early (the client's clock ahead of the server's) changes nothing on the
// server, which answers "ringing", while this tab already shows No answer, where Close sends nothing and the deadline is
// not set again. So the other person rang on, and an answer then was ignored here. The reply now takes the call back.
describe('P1711 an expiry the server says came early takes the call back (review round 5u, Gemini 1)', () => {
  // Review round 5y (Codex 3) and 5z (Codex 3), fixture corrected: the server never moves a call's deadline, so an expiry
  // is early only because the first clock sample was off. Replies after it carry a fresh sample (the server 2 s behind
  // this clock), which is why the server still says ringing past the deadline this clock computed.
  const skew = -2_000;
  async function expireWith(reply: Reply) {
    const s = setup();
    h.ringCall.mockResolvedValue({ ok: true, status: 'ringing', state: state(mine('call1', 'c1')) });
    const base = h.respondCall.getMockImplementation()!;
    // The reply takes 100 ms, as a network round trip does at the least, so No answer has rendered when it lands.
    h.respondCall.mockImplementation((id: string, action: string) => (id === 'call1' && action === 'expire'
      ? new Promise((r) => setTimeout(() => r(reply), 100))
      : base(id, action)));
    act(() => s.flow().ring('c1', false));
    await flush();
    await act(async () => { await vi.advanceTimersByTimeAsync(46_200); });
    expect(sent('expire', 'call1')).toHaveLength(1);
    expect(s.flow().outgoing?.phase).toBe('no_answer');
    return s;
  }
  it('the server still rings it: one cancel is sent', async () => {
    await expireWith({ ok: true, status: 'ringing', state: state(mine('call1', 'c1'), skew) });
    expect(sent('cancel', 'call1')).toHaveLength(1);
  });
  it('Close pressed on that No answer before the reply: the cancel is still sent', async () => {
    const s = setup();
    h.ringCall.mockResolvedValue({ ok: true, status: 'ringing', state: state(mine('call1', 'c1')) });
    const base = h.respondCall.getMockImplementation()!;
    let expireReply!: (r: Reply) => void;
    h.respondCall.mockImplementation((id: string, action: string) => (id === 'call1' && action === 'expire' ? new Promise((r) => { expireReply = r; }) : base(id, action)));
    act(() => s.flow().ring('c1', false));
    await flush();
    await act(async () => { await vi.advanceTimersByTimeAsync(46_000); });
    act(() => s.flow().closeOutgoing());
    await flush();
    expect(sent('cancel', 'call1')).toHaveLength(0);
    await act(async () => { expireReply({ ok: true, status: 'ringing', state: state(mine('call1', 'c1'), skew) }); await vi.advanceTimersByTimeAsync(10); });
    expect(sent('cancel', 'call1')).toHaveLength(1);
    expect(s.flow().outgoing).toBeNull();
  });
  // Review round 5v (Gemini 1, 5): Call pressed again in this chat gets that same call back (one call per chat), since the
  // server's deadline has not passed; the early expiry's reply must not cancel it, on screen or still out.
  // Review round 5y (Codex 3), fixture corrected: it had ringUntil 90 s here; later replies now carry the same deadline
  // and the fresh clock sample above (`skew`), so about a second of the ring is left.
  const later = () => state(mine('call1', 'c1'), skew);
  async function earlyThenCallAgain() {
    const s = setup();
    const answer = holdRings();
    const base = h.respondCall.getMockImplementation()!;
    let expireReply: ((r: Reply) => void) | undefined;
    h.respondCall.mockImplementation((id: string, action: string) => (id === 'call1' && action === 'expire'
      ? new Promise((r) => { expireReply ??= r; })
      : base(id, action)));
    act(() => s.flow().ring('c1', false));
    await flush();
    await answer(0, { ok: true, status: 'ringing', state: state(mine('call1', 'c1')) });
    await act(async () => { await vi.advanceTimersByTimeAsync(46_000); });
    expect(s.flow().outgoing?.phase).toBe('no_answer');
    act(() => s.flow().ring('c1', false));
    await flush();
    const expired = async () => act(async () => { expireReply!({ ok: true, status: 'ringing', state: later() }); await vi.advanceTimersByTimeAsync(10); });
    return { s, answer, expired };
  }
  it('Call pressed again, its ring already on screen as that call: no cancel', async () => {
    const { s, answer, expired } = await earlyThenCallAgain();
    await answer(1, { ok: true, status: 'ringing', state: later() });
    await expired();
    expect(sent('cancel', 'call1')).toHaveLength(0);
    expect(s.flow().outgoing?.callId).toBe('call1');
  });
  it('Call pressed again, its ring still out when the expiry replies: no cancel, and the ring then shows it', async () => {
    const { s, answer, expired } = await earlyThenCallAgain();
    await expired();
    await answer(1, { ok: true, status: 'ringing', state: later() });
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(sent('cancel', 'call1')).toHaveLength(0);
    expect(s.flow().outgoing?.callId).toBe('call1');
  });
  // Review round 5w (Gemini 4): the expiry's reply on the call this tab has meanwhile joined. Nothing of it is ended.
  // Review round 5x (Codex 3), fixture corrected: the person called answered my first ring, so the newer ring finds that
  // answer and the server says answeredHere: false (it was true, a reply this call never gets). The tab first takes it
  // for another device's call; the expiry's reply proves it is mine, so a failed join then hangs it up.
  const joined = () => ({ ok: true as const, status: 'answered', answeredHere: false, state: state({ ...mine('call1', 'c1'), rangAt: iso(T0 + 1_000), answeredAt: iso(T0 + 44_000) }, skew) });
  it('Call pressed again, that call answered and joined before the expiry replies: nothing of it is ended', async () => {
    const { s, answer, expired } = await earlyThenCallAgain();
    await answer(1, joined());
    expect(s.d.connect).toHaveBeenCalledTimes(1);
    await expired();
    expect(sent('cancel', 'call1')).toHaveLength(0);
    expect(sent('hang_up', 'call1')).toHaveLength(0);
    await engine(s, 'joining');
    await engine(s, 'failed');
    expect(sent('hang_up', 'call1')).toHaveLength(1);
  });
  // Review round 5w (Gemini 1): handed on while the tab is hidden, then joined by the newer ring. The record goes at once,
  // so a page close ends that call once (the hang-up of the call joined), with no cancel besides.
  it('handed on in a hidden tab, then joined by the newer ring: a page close sends one request for it', async () => {
    const { s, answer, expired } = await earlyThenCallAgain();
    await setHidden(true);
    await expired();
    await answer(1, joined());
    expect(s.d.connect).toHaveBeenCalledTimes(1); // P1847: the call is this tab's, and its join does not wait for the tab
    pageClose();
    expect(unloads('call1')).toEqual(['hang_up']);
  });
  // Review round 5y (Gemini 3): the round-5x page-close guard also keeps the test above passing without the round-5w fix,
  // so this one checks the fix where only it applies: the call ends while the tab is hidden, and showing the tab then
  // sends nothing for it (a held record would be withdrawn on show, a cancel of a call already over).
  it('handed on in a hidden tab, joined by the newer ring, then ended there: showing the tab sends nothing for it', async () => {
    const { answer, expired } = await earlyThenCallAgain();
    await setHidden(true);
    await expired();
    await answer(1, joined());
    await emit({ ...mine('call1', 'c1'), rangAt: iso(T0 + 1_000), answeredAt: iso(T0 + 44_000), endedAt: iso(Date.now()), endReason: 'hung_up' });
    const before = h.respondCall.mock.calls.length;
    await setHidden(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(h.respondCall.mock.calls.slice(before).filter(([id]) => id === 'call1')).toHaveLength(0);
  });
  // Review round 5w (Codex 1): the handoff itself. A handler that only returned while the press is out would pass the two
  // tests above; when that press then fails, only the handed-on record lets this tab take the call back.
  it('Call pressed again, its ring still out when the expiry replies, then that press fails: the call is taken back', async () => {
    const { answer, expired } = await earlyThenCallAgain();
    await expired();
    expect(sent('cancel', 'call1')).toHaveLength(0);
    await answer(1, { ok: false, reason: 'failed' });
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(sent('cancel', 'call1')).toHaveLength(1);
  });
  it('control: the server ended it as missed: no cancel', async () => {
    await expireWith({ ok: true, status: 'ended', state: state(chatCallRow({ id: 'call1', endedAt: iso(Date.now()), endReason: 'missed' })) });
    expect(sent('cancel', 'call1')).toHaveLength(0);
  });
});
