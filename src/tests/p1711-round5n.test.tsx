/**
 * P1711 review round 5n: an account change while a ring request is out ends that ring in the old account's name; of two
 * calls left to a new ring the newer is kept, whichever reply (a stale ring's, or an expiry's) comes last; a retry never
 * goes out from a hidden tab or after a sign-out from this tab has started; a handed-on hang-up stops retrying once a page
 * close or an account change has taken it; and a page close cancels a call that may still be ringing without also
 * sending a hang-up the server refuses.
 * Same harness as p1711-round5k.test.tsx: the data layer, the microphone and the sounds are mocked, the server is a map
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
const mine = (id: string, conversationId: string) => chatCallRow({ id, conversationId, startedBy: 'u1', ringUntil: iso(T0 + 45_000) });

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
/** Production remounts the provider on an account switch (key={current.epoch}); the account cleanup is what runs. */
async function switchAccount(s: S) {
  s.d.account = 'u2';
  s.d.accessToken = 'token2';
  s.view.rerender();
  await flush();
}
function pageClose() {
  const e = new Event('pagehide');
  Object.defineProperty(e, 'persisted', { value: false });
  act(() => { window.dispatchEvent(e); });
}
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
/** A sign-out a test holds open; settled after every test, so a test that fails early cannot leave it under way. */
let settleSignOut: (() => void) | null = null;
afterEach(() => {
  // The sign-out mark is module-level too: a test failing before it settles its sign-out would leave Call doing nothing
  // in every later test.
  settleSignOut?.();
  settleSignOut = null;
  // The sign-out steps live in a module-level registry; an unmounted hook removes its own.
  views.splice(0).forEach((v) => v.unmount());
  vi.useRealTimers();
});

const ringing1 = { ok: true as const, status: 'ringing', state: state(mine('call1', 'c1')) };

// Codex 1 (round 5n): an account change in another tab (no sign-out from this one) left a ring request still out
// untouched. Its reply came after the change and was withdrawn with the next account's login, which the server refuses,
// so the other person's phone rang on until the deadline. The account cleanup now takes it, as a sign-out does.
describe('P1711 an account change ends a ring whose request is still out (review round 5n, Codex 1)', () => {
  it('the reply comes after the change: the call is cancelled in the old account\'s name, nothing ordinary is sent', async () => {
    const s = setup();
    const answer = holdRings();
    act(() => s.flow().ring('c1', false));
    await flush();
    expect(h.ringCall).toHaveBeenCalledTimes(1);
    await switchAccount(s);
    await answer(0, ringing1);
    await flush();
    expect(h.respondCallOnUnload).toHaveBeenCalledWith('call1', 'cancel', 'token');
    expect(sent('cancel', 'call1')).toHaveLength(0);
  });
  it('control: Cancel pressed with no account change, the reply is taken back the ordinary way', async () => {
    const s = setup();
    const answer = holdRings();
    act(() => s.flow().ring('c1', false));
    await flush();
    act(() => s.flow().closeOutgoing());
    await flush();
    await answer(0, ringing1);
    await flush();
    expect(sent('cancel', 'call1')).toHaveLength(1);
    expect(unloads('call1')).toHaveLength(0);
  });
});

// Codex 2, Gemini 4 (round 5n): an expiry's late "answered" reply wrote its call over a newer one already left to a new
// ring, skipping the age check the stale-ring path makes. When the new ring then failed, the cleanup went after the
// older call (long ended) and left the newer one ringing. Both paths now keep the newer call.
describe('P1711 a late expiry reply does not displace a newer call left to a new ring (review round 5n, Codex 2, Gemini 4)', () => {
  async function expiredThenCallCancelCall(s: S) {
    const answer = holdRings();
    let expireReply!: (r: Reply) => void;
    const base = h.respondCall.getMockImplementation()!;
    h.respondCall.mockImplementation((id: string, action: string) => id === 'call1' && action === 'expire'
      ? new Promise((r) => { expireReply = r; })
      : base(id, action));
    act(() => s.flow().ring('c1', false));
    await flush();
    await answer(0, ringing1);
    await act(async () => { await vi.advanceTimersByTimeAsync(46_000); });
    expect(sent('expire', 'call1')).toHaveLength(1);
    act(() => s.flow().ring('c1', false));
    await flush();
    act(() => s.flow().closeOutgoing());
    await flush();
    act(() => s.flow().ring('c1', false));
    await flush();
    expect(h.ringCall).toHaveBeenCalledTimes(3);
    const answered = { ...mine('call1', 'c1'), startedAt: iso(T0), rangAt: iso(T0 + 1_000), answeredAt: iso(T0 + 44_800) };
    return { answer, expire: (r: Reply) => act(async () => { expireReply(r); await vi.advanceTimersByTimeAsync(10); }), answered };
  }
  // Review round 6a (Codex 2), fixture corrected: the server sets a ring's deadline 45 s after its start, so the newer
  // call started at 47 s rings until 92 s (it had inherited the first call's 45 s, a deadline before its own start).
  const call2 = { ...mine('call2', 'c1'), startedAt: iso(T0 + 47_000), ringUntil: iso(T0 + 92_000) };
  it('the stale ring\'s newer call is held first, then the expiry\'s answer arrives, then the new ring fails: the newer call is cancelled', async () => {
    const s = setup();
    const { answer, expire, answered } = await expiredThenCallCancelCall(s);
    await answer(1, { ok: true, status: 'ringing', state: state(call2) });
    expect(sent('cancel', 'call2')).toHaveLength(0);
    await expire({ ok: true, status: 'answered', state: state(answered) });
    await answer(2, { ok: false, reason: 'failed' });
    await flush();
    expect(sent('cancel', 'call2')).toHaveLength(1);
  });
  it('control: the expiry\'s answer arrives first, then the stale ring\'s newer call, then the new ring fails: the newer call is cancelled', async () => {
    const s = setup();
    const { answer, expire, answered } = await expiredThenCallCancelCall(s);
    await expire({ ok: true, status: 'answered', state: state(answered) });
    await answer(1, { ok: true, status: 'ringing', state: state(call2) });
    await answer(2, { ok: false, reason: 'failed' });
    await flush();
    expect(sent('cancel', 'call2')).toHaveLength(1);
  });
});

// Codex 3, Gemini 2, 3 (round 5n): a retry with no gate of its own went out from a hidden tab (metered rule 3), and one
// still pending when a sign-out from this tab began went out in a login about to be deleted. Every send now waits for a
// shown tab before its retry, and drops once a sign-out has started.
describe('P1711 a retry never goes out from a hidden tab or after a sign-out began (review round 5n, Codex 3, Gemini 2, 3)', () => {
  async function failFirst(during: () => Promise<void> | void) {
    h.respondCall.mockResolvedValueOnce({ ok: false, reason: 'failed' });
    let done!: Promise<unknown>;
    act(() => { done = sendWithRetry('callZ', 'hang_up'); });
    await flush();
    expect(h.respondCall).toHaveBeenCalledTimes(1);
    await during();
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    // Wrapped: an async function returning the promise itself would adopt it, so awaiting failFirst would wait for a retry
    // a hidden tab is holding.
    return { done };
  }
  it('the tab is hidden during the backoff: no retry while hidden, one once shown', async () => {
    await failFirst(() => setHidden(true));
    expect(h.respondCall).toHaveBeenCalledTimes(1);
    await setHidden(false);
    expect(h.respondCall).toHaveBeenCalledTimes(2);
  });
  it('a sign-out from this tab begins during the backoff: no retry, even after it settles', async () => {
    const { done } = await failFirst(() => { void whileSigningOut(() => new Promise<void>((r) => { settleSignOut = r; })); });
    expect(h.respondCall).toHaveBeenCalledTimes(1);
    await act(async () => { settleSignOut?.(); settleSignOut = null; await vi.advanceTimersByTimeAsync(30_000); await done; });
    expect(h.respondCall).toHaveBeenCalledTimes(1);
  });
  // Review round 5o (Opus 5): the test above holds the sign-out open past the backoff, so either of the two checks
  // (under way now; begun since this request began) blocks the retry alone. Each check gets a case only it decides.
  it('a sign-out begins and settles within the backoff: still no retry (it began since this request did)', async () => {
    const { done } = await failFirst(async () => {
      await act(async () => { await whileSigningOut(() => Promise.resolve()); });
    });
    await act(async () => { await done; });
    expect(h.respondCall).toHaveBeenCalledTimes(1);
  });
  it('a request started while a sign-out is under way sends nothing, not even its first try', async () => {
    let settle!: () => void;
    act(() => { void whileSigningOut(() => new Promise<void>((r) => { settle = r; })); });
    let done!: Promise<unknown>;
    act(() => { done = sendWithRetry('callZ', 'hang_up'); });
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); await done; });
    expect(h.respondCall).not.toHaveBeenCalled();
    await act(async () => { settle(); await vi.advanceTimersByTimeAsync(0); });
  });
  // Changed before this file was first committed: it asserted that the first try waits too. The design chosen for round
  // 5n keeps the first try immediate (a press, or the caller's deadline, which the spec's Risks lets a hidden tab act on
  // once) and holds only the retry, so this asserts that.
  it('a first try from a hidden tab goes at once; its retry waits until the tab is shown', async () => {
    await setHidden(true);
    h.respondCall.mockResolvedValueOnce({ ok: false, reason: 'failed' });
    act(() => { void sendWithRetry('callZ', 'hang_up'); });
    await flush();
    expect(h.respondCall).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(h.respondCall).toHaveBeenCalledTimes(1);
    await setHidden(false);
    expect(h.respondCall).toHaveBeenCalledTimes(2);
  });
  it('control: visible throughout, the failed first try is retried once', async () => {
    await failFirst(() => {});
    expect(h.respondCall).toHaveBeenCalledTimes(2);
  });
});

// Gemini 2 (round 5n): the handed-on call's hang-up retried with no liveness of its own, so after an account change had
// taken it (and sent it in the old account's name) the retry still went out, in the next account's login.
describe('P1711 a handed-on hang-up stops retrying once a cleanup takes it (review round 5n, Gemini 2)', () => {
  const theirRinging = { ...chatCallRow({ id: 'callB', conversationId: 'c1', startedBy: 'other', ringUntil: iso(T0 + 40_000) }), rangAt: iso(T0 - 2_000) };
  const answeredHere = { ok: true as const, status: 'answered', answeredHere: true, state: state({ ...theirRinging, answeredAt: iso(T0) }) };
  function calleeServer() {
    const base = h.respondCall.getMockImplementation()!;
    let failedOnce = false;
    h.respondCall.mockImplementation((id: string, action: string) => {
      if (id === 'callB' && action === 'cancel') return Promise.resolve({ ok: false, reason: 'not_yours' });
      if (id === 'callB' && action === 'hang_up' && !failedOnce) {
        failedOnce = true;
        return Promise.resolve({ ok: false, reason: 'failed' });
      }
      return base(id, action);
    });
  }
  it('the first hang-up fails, then the account changes during its backoff: no ordinary retry', async () => {
    const s = setup();
    calleeServer();
    const answer = await callCancelCall(s);
    await answer(0, answeredHere);
    await answer(1, { ok: false, reason: 'failed' });
    expect(sent('hang_up', 'callB')).toHaveLength(1);
    await switchAccount(s);
    expect(unloads('callB')).toContain('hang_up');
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(sent('hang_up', 'callB')).toHaveLength(1);
  });
  it('control: no cleanup, the failed hang-up is retried once', async () => {
    const s = setup();
    calleeServer();
    const answer = await callCancelCall(s);
    await answer(0, answeredHere);
    await answer(1, { ok: false, reason: 'failed' });
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(sent('hang_up', 'callB')).toHaveLength(2);
  });
});

// Gemini 1 (round 5n): a page close sent both a cancel and a hang-up for a call left to a new ring that may still be
// ringing. A hang-up from the caller of a ringing call is refused (a logged error), and the cancel alone ends it either
// way (the caller's cancel of an answered call hangs it up), so only the cancel is sent.
describe('P1711 a page close cancels a call that may still ring, with no refused hang-up (review round 5n, Gemini 1)', () => {
  it('a stale ring\'s call is held for the newer ring, then the page closes: one cancel, no hang-up', async () => {
    const s = setup();
    const answer = await callCancelCall(s);
    await answer(0, ringing1);
    expect(sent('cancel', 'call1')).toHaveLength(0);
    pageClose();
    await flush();
    expect(unloads('call1')).toEqual(['cancel']);
  });
  it('control: a call this ring answered (both pressed Call) is held, then the page closes: it is hung up', async () => {
    const s = setup();
    const theirs = { ...chatCallRow({ id: 'callB', conversationId: 'c1', startedBy: 'other', ringUntil: iso(T0 + 40_000) }), rangAt: iso(T0 - 2_000) };
    const answer = await callCancelCall(s);
    await answer(0, { ok: true, status: 'answered', answeredHere: true, state: state({ ...theirs, answeredAt: iso(T0) }) });
    pageClose();
    await flush();
    expect(unloads('callB')).toContain('hang_up');
  });
});

// Opus 1 (round 5n): Decline pressed while an Accept of the same call was out sent the hang-up first. Since round 5n the
// person called hanging up a call still ringing ends it as missed, so the caller would read "No answer" for a call that
// was declined. The decline now goes first, and the hang-up follows only if the decline did not end the call.
// Codex 2 (round 5o): End call's hang-up was owed to nobody, so once round 5n stopped retries after a sign-out began, a
// first try lost on the network was never sent again: the sign-out did not know of it, and the other person stayed in
// the call. It is owed now until its reply, as an Accept's is, so a sign-out or a page close sends it.
describe('P1711 End call\'s hang-up is owed through its backoff (review round 5o, Codex 2)', () => {
  async function inCall(s: S) {
    h.ringCall.mockResolvedValue(ringing1);
    act(() => s.flow().ring('c1', false));
    await flush();
    await emit({ ...mine('call1', 'c1'), rangAt: iso(T0 + 1_000), answeredAt: iso(T0 + 4_000) });
    expect(s.flow().directCallId).toBe('call1');
  }
  async function signOut() {
    let p!: Promise<unknown>;
    act(() => { p = whileSigningOut(() => runBeforeSignOut(2_000)); });
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); await p; });
  }
  it('its first try fails and a sign-out runs in the backoff: the sign-out sends it, and no retry follows', async () => {
    const s = setup();
    await inCall(s);
    h.respondCall.mockResolvedValueOnce({ ok: false, reason: 'failed' });
    act(() => s.flow().hangUpDirect());
    await flush();
    expect(sent('hang_up', 'call1')).toHaveLength(1);
    await signOut();
    expect(unloads('call1')).toContain('hang_up');
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(sent('hang_up', 'call1')).toHaveLength(1);
  });
  it('its first try fails and the page closes in the backoff: the page close sends it', async () => {
    const s = setup();
    await inCall(s);
    h.respondCall.mockResolvedValueOnce({ ok: false, reason: 'failed' });
    act(() => s.flow().hangUpDirect());
    await flush();
    pageClose();
    await flush();
    expect(unloads('call1')).toContain('hang_up');
  });
  it('a join that fails sends the same owed hang-up: lost, then the page closes, the page close sends it', async () => {
    const s = setup();
    await inCall(s);
    h.respondCall.mockResolvedValueOnce({ ok: false, reason: 'failed' });
    s.d.engineStatus = 'joining';
    s.view.rerender();
    s.d.engineStatus = 'failed';
    s.view.rerender();
    await flush();
    expect(sent('hang_up', 'call1')).toHaveLength(1);
    pageClose();
    await flush();
    expect(unloads('call1')).toContain('hang_up');
    // Review round 5r (Gemini 4): and the page close stops the retry, as at the other two sites.
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(sent('hang_up', 'call1')).toHaveLength(1);
  });
  // Review round 5p (Opus 1): an account change stops the retry only through the owed entry (no sign-out mark is set),
  // so this is the case that the retry's own liveness decides.
  it('its first try fails and the account changes in the backoff: the cleanup sends it, and no retry follows', async () => {
    const s = setup();
    await inCall(s);
    h.respondCall.mockResolvedValueOnce({ ok: false, reason: 'failed' });
    act(() => s.flow().hangUpDirect());
    await flush();
    expect(sent('hang_up', 'call1')).toHaveLength(1);
    await switchAccount(s);
    expect(unloads('call1')).toContain('hang_up');
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(sent('hang_up', 'call1')).toHaveLength(1);
  });
  // Review round 5p (Gemini 4, Codex): the third site, a switch to another call (End and accept), had no test of its own.
  it('End and accept: the old call\'s hang-up is lost, then the page closes: the page close sends it', async () => {
    const s = setup();
    await inCall(s);
    const rowB = chatCallRow({ id: 'callB', conversationId: 'c2', startedBy: 'other', video: false, ringUntil: iso(T0 + 40_000) });
    const base = h.respondCall.getMockImplementation()!;
    h.respondCall.mockImplementation((id: string, action: string) => {
      if (id === 'call1' && action === 'hang_up') return Promise.resolve({ ok: false, reason: 'failed' });
      if (id === 'callB' && action === 'ringing') return Promise.resolve({ ok: true, status: 'ringing', state: state({ ...rowB, rangAt: iso(Date.now()) }) });
      if (id === 'callB' && action === 'accept') return Promise.resolve({ ok: true, status: 'answered', state: state({ ...rowB, rangAt: iso(Date.now()), answeredAt: iso(Date.now()) }) });
      return base(id, action);
    });
    await emit(rowB);
    act(() => s.flow().accept());
    await flush();
    expect(s.flow().directCallId).toBe('callB');
    expect(sent('hang_up', 'call1')).toHaveLength(1);
    pageClose();
    await flush();
    expect(unloads('call1')).toContain('hang_up');
    // Review round 5q (Gemini 3): and the page close stops the retry (its liveness is the owed entry it took).
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(sent('hang_up', 'call1')).toHaveLength(1);
  });
  it('control: its reply is in, then a sign-out runs: nothing more is sent for it', async () => {
    const s = setup();
    await inCall(s);
    act(() => s.flow().hangUpDirect());
    await flush();
    expect(sent('hang_up', 'call1')).toHaveLength(1);
    await signOut();
    expect(unloads('call1')).not.toContain('hang_up');
  });
});

describe('P1711 Decline while its Accept is out declines first (review round 5n, Opus 1)', () => {
  const rowB = chatCallRow({ id: 'callB', conversationId: 'c2', startedBy: 'other', video: false, ringUntil: iso(T0 + 40_000) });
  const actionsB = () => h.respondCall.mock.calls.filter(([cid, a]) => cid === 'callB' && a !== 'ringing').map(([, a]) => a);
  async function declineWhileAcceptOut(s: S, declineReply: Reply) {
    const base = h.respondCall.getMockImplementation()!;
    h.respondCall.mockImplementation((id: string, action: string) => {
      if (id === 'callB' && action === 'ringing') return Promise.resolve({ ok: true, status: 'ringing', state: state({ ...rowB, rangAt: iso(Date.now()) }) });
      if (id === 'callB' && action === 'accept') return new Promise(() => {});
      if (id === 'callB' && action === 'decline') return Promise.resolve(declineReply);
      return base(id, action);
    });
    await emit(rowB);
    act(() => s.flow().accept());
    await flush();
    expect(actionsB()).toEqual(['accept']);
    act(() => s.flow().decline());
    await flush();
  }
  it('the decline ends the call: nothing more is sent', async () => {
    const s = setup();
    await declineWhileAcceptOut(s, { ok: true, status: 'ended', state: state({ ...rowB, endedAt: iso(Date.now()), endReason: 'declined' }) });
    expect(actionsB()).toEqual(['accept', 'decline']);
  });
  it('the server took the Accept, so the decline is refused: the hang-up follows the decline', async () => {
    const s = setup();
    await declineWhileAcceptOut(s, { ok: false, reason: 'not_yours' });
    expect(actionsB()).toEqual(['accept', 'decline', 'hang_up']);
  });
  // Review round 5o (Gemini 1): the Accept's reply lands (lost on the way, though the server may have taken it) while the
  // decline is still out, then the page closes. The call stays owed until the decline's reply, so the page close hangs
  // it up. Before the fix nothing was owed in that window and nothing was sent.
  async function acceptLostThenDeclineHeld(s: S) {
    const base = h.respondCall.getMockImplementation()!;
    let acceptReply: (r: Reply) => void = () => {};
    h.respondCall.mockImplementation((id: string, action: string) => {
      if (id === 'callB' && action === 'ringing') return Promise.resolve({ ok: true, status: 'ringing', state: state({ ...rowB, rangAt: iso(Date.now()) }) });
      if (id === 'callB' && action === 'accept') return new Promise((r) => { acceptReply = r; });
      if (id === 'callB' && action === 'decline') return new Promise(() => {});
      return base(id, action);
    });
    await emit(rowB);
    act(() => s.flow().accept());
    await flush();
    act(() => s.flow().decline());
    await flush();
    await act(async () => { acceptReply({ ok: false, reason: 'failed' }); await vi.advanceTimersByTimeAsync(10); });
  }
  it('the Accept\'s reply is lost while the decline is out, then the page closes: the call is hung up', async () => {
    const s = setup();
    await acceptLostThenDeclineHeld(s);
    expect(actionsB()).toEqual(['accept', 'decline']);
    pageClose();
    await flush();
    expect(unloads('callB')).toContain('hang_up');
  });
  it('control: Decline with no Accept out, then the page closes while the decline is out: no hang-up', async () => {
    const s = setup();
    const base = h.respondCall.getMockImplementation()!;
    h.respondCall.mockImplementation((id: string, action: string) => {
      if (id === 'callB' && action === 'ringing') return Promise.resolve({ ok: true, status: 'ringing', state: state({ ...rowB, rangAt: iso(Date.now()) }) });
      if (id === 'callB' && action === 'decline') return new Promise(() => {});
      return base(id, action);
    });
    await emit(rowB);
    act(() => s.flow().decline());
    await flush();
    pageClose();
    await flush();
    expect(unloads('callB')).not.toContain('hang_up');
  });
  // Review round 5o (Gemini 3, Opus 8): the decline's retry belongs to the account that pressed Decline. Its first try
  // fails, the account changes during the backoff: no second decline goes out in the new account's name.
  it('the decline fails, then the account changes during its backoff: no retry', async () => {
    const s = setup();
    const base = h.respondCall.getMockImplementation()!;
    h.respondCall.mockImplementation((id: string, action: string) => {
      if (id === 'callB' && action === 'ringing') return Promise.resolve({ ok: true, status: 'ringing', state: state({ ...rowB, rangAt: iso(Date.now()) }) });
      if (id === 'callB' && action === 'decline') return Promise.resolve({ ok: false, reason: 'failed' });
      return base(id, action);
    });
    await emit(rowB);
    act(() => s.flow().decline());
    await flush();
    expect(actionsB()).toEqual(['decline']);
    await switchAccount(s);
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(actionsB()).toEqual(['decline']);
  });
  it('control: the decline fails with no account change: it is retried once', async () => {
    const s = setup();
    const base = h.respondCall.getMockImplementation()!;
    h.respondCall.mockImplementation((id: string, action: string) => {
      if (id === 'callB' && action === 'ringing') return Promise.resolve({ ok: true, status: 'ringing', state: state({ ...rowB, rangAt: iso(Date.now()) }) });
      if (id === 'callB' && action === 'decline') return Promise.resolve({ ok: false, reason: 'failed' });
      return base(id, action);
    });
    await emit(rowB);
    act(() => s.flow().decline());
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(actionsB()).toEqual(['decline', 'decline']);
  });
  it('control: Decline with no Accept out sends the decline alone', async () => {
    const s = setup();
    const base = h.respondCall.getMockImplementation()!;
    h.respondCall.mockImplementation((id: string, action: string) => id === 'callB' && action === 'ringing'
      ? Promise.resolve({ ok: true, status: 'ringing', state: state({ ...rowB, rangAt: iso(Date.now()) }) })
      : base(id, action));
    await emit(rowB);
    act(() => s.flow().decline());
    await flush();
    expect(actionsB()).toEqual(['decline']);
  });
});
