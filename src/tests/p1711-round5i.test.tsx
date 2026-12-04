/**
 * P1711 review round 5i: a hang-up's retry in a hidden tab, replies and timers after a sign-out, a deadline corrected
 * earlier, a failed join to a call already answered elsewhere, and a ring whose request is still out at sign-out. Same
 * harness as p1711-accept-round5h.test.tsx: the data layer, the microphone and the sounds are mocked, the server is a
 * map of rows, and timers are fake. Each fix has a control that holds with or without it.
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

import { RETRY_MIN_MS, RETRY_SPREAD_MS, useDirectCallFlow } from '@/app/contexts/use-direct-call-flow';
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
  engineStatus: 'idle' as string,
  turnCameraOn: vi.fn().mockResolvedValue(undefined),
  cameraOn: false,
  muted: false,
  toggleMute: vi.fn(),
  quietEnd: vi.fn(),
});

const state = (call: ChatCall, clockOffsetMs = 0) => ({ call, clockOffsetMs });
const rowB = chatCallRow({ id: 'callB', conversationId: 'c2', startedBy: 'other', video: false, ringUntil: iso(T0 + 40_000) });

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

// Review round 5j (Opus N3): a ring reply now says whether its own request answered the call (answeredHere); type only.
type Reply = { ok: true; status: string; state: unknown; answeredHere?: boolean } | { ok: false; reason: string };
const taken = (): Reply => ({ ok: true, status: 'answered', state: state({ ...rowB, rangAt: iso(T0 + 500), answeredAt: iso(Date.now()) }) });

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

/** The first ordinary hang-up of `id` fails (no answer); later ones are answered. */
function failFirstHangUp(id: string) {
  const base = h.respondCall.getMockImplementation()!;
  let n = 0;
  h.respondCall.mockImplementation((cid: string, action: string) => {
    if (cid === id && action === 'hang_up' && n++ === 0) return Promise.resolve({ ok: false, reason: 'failed' });
    return base(cid, action);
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

// Codex 2 (round 5i), metered rule 3: the hang-up after a failed Accept reply waited for the tab, but its retry did not.
describe('P1711 a hang-up retry waits for the tab too (review round 5i, Codex 2)', () => {
  it('the first send fails, the tab is hidden meanwhile: the retry goes only once the tab is shown', async () => {
    const s = setup();
    const release = await acceptHeld(s);
    failFirstHangUp('callB');
    await release({ ok: false, reason: 'failed' });
    expect(sent('hang_up', 'callB')).toHaveLength(1);
    await setHidden(true);
    await advance(RETRY_MIN_MS + RETRY_SPREAD_MS + 100);
    expect(sent('hang_up', 'callB')).toHaveLength(1);
    await setHidden(false);
    expect(sent('hang_up', 'callB')).toHaveLength(2);
  });
  it('control: in a visible tab the retry goes after its pause', async () => {
    const s = setup();
    const release = await acceptHeld(s);
    failFirstHangUp('callB');
    await release({ ok: false, reason: 'failed' });
    expect(sent('hang_up', 'callB')).toHaveLength(1);
    await advance(RETRY_MIN_MS + RETRY_SPREAD_MS + 100);
    expect(sent('hang_up', 'callB')).toHaveLength(2);
  });
});

// Codex 3, Gemini F1 (round 5i): the sign-out ended the Accept's call with the page's request, but the Accept's own reply
// and its deadline timer still ran until the account change, after the sign-out request, and sent an ordinary hang-up.
describe('P1711 after the sign-out step, nothing of the old account sends again (review round 5i, Codex 3, Gemini F1)', () => {
  it('the Accept reply arriving before the account change sends no hang-up and joins nothing', async () => {
    const s = setup();
    const release = await acceptHeld(s);
    await act(async () => { await runBeforeSignOut(2_000); });
    expect(unloads('callB')).toEqual(['hang_up']);
    await release(taken());
    expect(sent('hang_up', 'callB')).toHaveLength(0);
    expect(s.d.connect).not.toHaveBeenCalled();
    expect(unloads('callB')).toEqual(['hang_up']);
  });
  it('the Accept deadline passing before the account change sends no hang-up', async () => {
    const s = setup();
    await acceptHeld(s);
    await act(async () => { await runBeforeSignOut(2_000); });
    await advance(55_000);
    expect(sent('hang_up', 'callB')).toHaveLength(0);
  });
  it('control: with no sign-out the deadline gives the Accept up and hangs up', async () => {
    const s = setup();
    await acceptHeld(s);
    await advance(55_000);
    expect(sent('hang_up', 'callB')).toHaveLength(1);
  });
});

// Codex 4 (round 5i): a ringing update that moves the deadline earlier closed the card, but the Accept kept its own later
// deadline, so Call stayed blocked and the Accept stayed out past the call's real end.
describe('P1711 a deadline corrected earlier gives up the Accept with the card (review round 5i, Codex 4)', () => {
  // The clock correction arrives as the "ringing" reply, held until the Accept is out (as in round 5h, Codex 1): the
  // server's clock is 20 s ahead of this tab's, so the deadline is 20 s from now rather than 40.
  it('the card closes at the corrected deadline, and the Accept is given up and hung up there', async () => {
    const s = setup();
    let ringingReply!: () => void;
    const base = h.respondCall.getMockImplementation()!;
    h.respondCall.mockImplementation((id: string, action: string) => {
      if (id === 'callB' && action === 'ringing') {
        return new Promise((r) => { ringingReply = () => r({ ok: true, status: 'ringing', state: state({ ...rowB, rangAt: iso(T0 + 500) }, 20_000) }); });
      }
      if (id === 'callB' && action === 'accept') return new Promise(() => {});
      return base(id, action);
    });
    await emit(rowB);
    act(() => s.flow().accept());
    await flush();
    expect(sent('accept', 'callB')).toHaveLength(1);
    await act(async () => { ringingReply(); await vi.advanceTimersByTimeAsync(0); });
    await advance(21_000);
    expect(s.flow().incoming).toBeNull();
    expect(sent('hang_up', 'callB')).toHaveLength(1);
    expect(s.flow().incomingClosed).toBe('ended');
  });
  it('control: with no correction the Accept is still out at that time', async () => {
    const s = setup();
    await acceptHeld(s);
    await advance(21_000);
    expect(sent('hang_up', 'callB')).toHaveLength(0);
    expect(s.flow().incomingClosed).toBeNull();
  });
});

// Codex 1, Opus F1 (round 5i): Call in a chat whose call is already answered on another device of mine joins that call
// (D8); if that join failed, its hang-up ended the call on the device still in it.
describe('P1711 a failed join to a call already answered elsewhere only leaves (review round 5i, Opus F1)', () => {
  const answered = (answeredAtMs: number) =>
    ({ ...chatCallRow({ id: 'callX', conversationId: 'c1', startedBy: 'other', ringUntil: iso(T0 + 30_000) }), rangAt: iso(answeredAtMs - 500), answeredAt: iso(answeredAtMs) });
  it('a call answered a minute ago: the failed join sends no hang-up', async () => {
    const s = setup();
    h.ringCall.mockResolvedValue({ ok: true, status: 'answered', state: state(answered(T0 - 60_000)) });
    act(() => s.flow().ring('c1', false));
    await flush();
    expect(s.d.connect).toHaveBeenCalledTimes(1);
    await engine(s, 'joining');
    await engine(s, 'failed');
    expect(sent('hang_up', 'callX')).toHaveLength(0);
  });
  it('control: both pressed Call (answered by this ring): the failed join hangs up, so the other person is not left waiting', async () => {
    const s = setup();
    // Review round 5j (Opus N3, Codex 2): "answered by this ring" is now ringCall's answeredHere (the server's equal
    // answered_at and server_now), no longer guessed from the answer's age; this control's reply carries it.
    h.ringCall.mockResolvedValue({ ok: true, status: 'answered', answeredHere: true, state: state(answered(T0)) });
    act(() => s.flow().ring('c1', false));
    await flush();
    expect(s.d.connect).toHaveBeenCalledTimes(1);
    await engine(s, 'joining');
    await engine(s, 'failed');
    expect(sent('hang_up', 'callX')).toHaveLength(1);
  });
  it('control: an Accept\'s failed join hangs up', async () => {
    const s = setup();
    const release = await acceptHeld(s);
    await release(taken());
    expect(s.d.connect).toHaveBeenCalledTimes(1);
    await engine(s, 'joining');
    await engine(s, 'failed');
    expect(sent('hang_up', 'callB')).toHaveLength(1);
  });
});

// Opus F3 (round 5i): a sign-out while a ring's own request was still out had no call to cancel; the ring was then
// withdrawn with an ordinary request after the sign-out, which the server refuses, so the other person's phone rang on.
describe('P1711 a ring whose request is still out at sign-out is ended with the page (review round 5i, Opus F3)', () => {
  const row = chatCallRow({ id: 'call1', conversationId: 'c1', startedBy: 'u1', ringUntil: iso(T0 + 30_000) });
  async function ringHeld(s: S) {
    let reply!: (r: Reply) => void;
    h.ringCall.mockImplementation(() => new Promise((r) => { reply = r; }));
    act(() => s.flow().ring('c1', false));
    await flush();
    expect(h.ringCall).toHaveBeenCalledTimes(1);
    let signOut!: Promise<unknown>;
    act(() => { signOut = runBeforeSignOut(2_000); });
    return async (r: Reply) => {
      await act(async () => { reply(r); await vi.advanceTimersByTimeAsync(10); });
      await act(async () => { await signOut; });
    };
  }
  it('a ringing reply: the call is cancelled with the old token, once, and no ordinary cancel follows', async () => {
    const s = setup();
    const answer = await ringHeld(s);
    await answer({ ok: true, status: 'ringing', state: state(row) });
    expect(h.respondCallOnUnload.mock.calls.filter(([cid]) => cid === 'call1')).toEqual([['call1', 'cancel', 'token']]);
    expect(sent('cancel', 'call1')).toHaveLength(0);
    expect(s.flow().outgoing).toBeNull();
  });
  it('an answered reply (both pressed Call): the call is hung up with the page, and nothing is joined', async () => {
    const s = setup();
    const answer = await ringHeld(s);
    // Review round 5j (Opus N2): only a reply this ring answered (answeredHere) is hung up at sign-out; this one is.
    await answer({ ok: true, status: 'answered', answeredHere: true, state: state({ ...row, startedBy: 'other', rangAt: iso(T0), answeredAt: iso(T0) }) });
    expect(unloads('call1')).toEqual(['hang_up']);
    expect(sent('hang_up', 'call1')).toHaveLength(0);
    expect(s.d.connect).not.toHaveBeenCalled();
  });
  it('control: a refused ring sends nothing', async () => {
    const s = setup();
    const answer = await ringHeld(s);
    await answer({ ok: false, reason: 'refused' });
    expect(h.respondCallOnUnload).not.toHaveBeenCalled();
    expect(h.respondCall).not.toHaveBeenCalled();
  });
});
