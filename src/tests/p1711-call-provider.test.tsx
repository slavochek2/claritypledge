/**
 * P1711: the call provider and the chat-calls data module (already written), one assertion per branch. The call engine
 * hook, auth, the mic owner, the pass request and the pollers are mocked; the call row mapping and its event bus are real.
 */
import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const call = {
    status: 'idle' as string, failure: null as string | null, place: { room: null, session: null, seat: 0 }, moving: null, tiles: [] as { isLocal: boolean }[], // P1793: the provider reads tiles
    // Test changed (review round 67, Codex 2): the engine's server end, which the provider now wraps.
    join: vi.fn(), leave: vi.fn(), endedByServer: vi.fn().mockResolvedValue(undefined),
  };
  return {
    call, auth: { user: { id: 'u1' } as { id: string } | null }, order: [] as string[],
    announce: vi.fn(), holds: vi.fn(), getRunning: vi.fn(), getCall: vi.fn(),
    pollRead: null as (() => void) | null,
    // New (review round 67, Codex 2): what the provider hands the direct call flow, so a test can end a call as the flow does.
    // Test changed (review round 68, Gemini 1): the flow hands over the ended call itself.
    // Test changed (review round 69, Codex 1 and 2): the quiet end too.
    flowDeps: null as null | { endedByServer: (call: ChatCall, reason: 'hour' | 'budget') => Promise<void>; quietEnd: (call: ChatCall) => void },
    // New (review round 70, Codex 2, Gemini 1): what the provider says about an end (tone, and "The call has ended.").
    announced: vi.fn(),
  };
});
vi.mock('@/app/contexts/use-direct-call-flow', async (importActual) => {
  const actual = await importActual<typeof import('@/app/contexts/use-direct-call-flow')>();
  return {
    ...actual,
    useDirectCallFlow: (d: Parameters<typeof actual.useDirectCallFlow>[0]) => {
      h.flowDeps = d;
      return actual.useDirectCallFlow(d);
    },
  };
});

// Review round 15 (Opus L1): the provider keys on the SESSION's person. These unit tests keep one instance and model a
// session that matches the profile; the remount the app does on sign-out or another account is in
// p1711-call-provider-remount.test.tsx (Opus M1).
vi.mock('@/auth', () => ({ useAuth: () => ({ ...h.auth, session: h.auth.user ? { user: h.auth.user } : null }) }));
vi.mock('@/lib/calls/use-call', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/calls/use-call')>()),
  useCall: () => ({ ...h.call }),
}));
vi.mock('@/lib/audio/mic-owner', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/audio/mic-owner')>()),
  announceCallStarting: (...a: unknown[]) => h.announce(...a),
  setCallHoldsMic: (...a: unknown[]) => h.holds(...a),
}));
vi.mock('@/lib/calls/call-pass', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/calls/call-pass')>()),
  requestCallPass: vi.fn(),
}));
// The poll is stubbed; the one-off read helper is real, so the hidden-tab tests below drive it (review round 10, Codex 3).
vi.mock('@/lib/visible-poll', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/visible-poll')>()),
  // Changed (review round 4, Codex 3): the poll's read is kept, so a test can run a second read while the first is pending.
  startVisiblePoll: (fn: () => void) => {
    h.pollRead = fn;
    return () => {};
  },
}));
vi.mock('@/app/contexts/use-call-end-notices', async (importActual) => ({
  ...(await importActual<typeof import('@/app/contexts/use-call-end-notices')>()),
  announceOtherEnded: (...a: unknown[]) => h.announced(...a),
}));
// P1799: every start asks whether the call is being recorded; here it is not.
vi.mock('@/app/data/call-recordings', async (importActual) => ({
  ...(await importActual<typeof import('@/app/data/call-recordings')>()),
  getLiveRecording: vi.fn().mockResolvedValue(null),
}));
// P1799: a press of Call or Join reads the line once too, without options, before it starts; the tests below are about the
// provider's own reader, which always passes options, so only its reads reach `lineRead`.
const lineRead = vi.hoisted(() => vi.fn().mockResolvedValue(null));
vi.mock('@/app/data/chat-live-transcription', () => ({
  getChatLiveTranscription: (id: string, opts?: unknown) => (opts ? lineRead(id, opts) : Promise.resolve(null)),
}));
vi.mock('@/app/data/chat-calls', async (importActual) => ({
  ...(await importActual<typeof import('@/app/data/chat-calls')>()),
  getRunningCall: (...a: unknown[]) => h.getRunning(...a),
  getCall: (...a: unknown[]) => h.getCall(...a),
}));

import { CallProvider } from '@/app/contexts/call-provider';
import { getLiveRecording } from '@/app/data/call-recordings';
import { READ_DEADLINE_MS } from '@/app/contexts/use-server-end-reason';
import { endMessage, ROOM_CALL_COPY } from '@/app/pages/chat/call/call-room-copy';
import { useRoomCall, type CallContextValue } from '@/app/contexts/call-context';
import { emitChatCall, mapChatCallRow, type ChatCall, type ChatCallRow } from '@/app/data/chat-calls';

let ctx: CallContextValue | null = null;
function Probe() {
  ctx = useRoomCall();
  return null;
}
const mount = () => render(<CallProvider><Probe /></CallProvider>);
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const row = (over: Partial<ChatCallRow> = {}): ChatCallRow => ({
  id: 'call-1', conversation_id: 'c1', started_at: '2026-01-01T00:00:00Z', ends_at: '2026-01-01T01:05:00Z', ended_at: null, end_reason: null, ...over,
});
// A row in chat c1, typed as mapChatCallRow needs (a chat id, never null).
const rowInChat = (over: Partial<ChatCallRow> = {}) => ({ ...row(over), conversation_id: 'c1' });
const emit = (r: ChatCallRow) => act(() => { emitChatCall(r); });

beforeEach(() => {
  Object.assign(h.call, { status: 'idle', failure: null });
  h.call.join.mockReset().mockImplementation(async () => { h.order.push('join'); });
  h.call.leave.mockReset().mockImplementation(async () => { h.order.push('leave'); });
  h.call.endedByServer.mockReset().mockResolvedValue(undefined);
  h.order.length = 0;
  h.auth.user = { id: 'u1' };
  h.announce.mockReset().mockImplementation(() => { h.order.push('announce'); });
  h.holds.mockReset();
  h.getRunning.mockReset().mockResolvedValue(null);
  h.getCall.mockReset().mockResolvedValue(null);
  h.announced.mockReset();
  ctx = null;
});

describe('P1711 call provider: start and leave', () => {
  it('start while idle announces, then joins', async () => {
    mount();
    await act(async () => { await ctx?.start('c1'); });
    expect(h.order).toEqual(['announce', 'join']);
    // The join now carries a second argument, the mute chosen while ringing (P1711 review round 1, Codex 3); undefined from Join.
    expect(h.call.join).toHaveBeenCalledWith('c1', undefined);
  });
  it('the next Call press clears a dismissal', async () => {
    mount();
    act(() => ctx?.dismiss());
    expect(ctx?.dismissed).toBe(true);
    await act(async () => { await ctx?.start('c1'); });
    expect(ctx?.dismissed).toBe(false);
  });
  it('conversationId is the chat once busy, null when idle', async () => {
    const view = mount();
    await act(async () => { await ctx?.start('c1'); });
    expect(ctx?.conversationId).toBeNull();
    h.call.status = 'in-call';
    view.rerender(<CallProvider><Probe /></CallProvider>);
    expect(ctx?.conversationId).toBe('c1');
    h.call.status = 'idle';
    view.rerender(<CallProvider><Probe /></CallProvider>);
    expect(ctx?.conversationId).toBeNull();
  });
  // P1857 D70, D73: someone let in from a meeting link opened no chat that read the call, so its start was unknown.
  it('in a call the tab does not know, the call is read once; one it knows is not read', async () => {
    const view = mount();
    await act(async () => { await ctx?.start('c1'); });
    h.getRunning.mockClear().mockResolvedValue(mapChatCallRow(rowInChat()));
    h.call.status = 'in-call';
    view.rerender(<CallProvider><Probe /></CallProvider>);
    await flush();
    expect(ctx?.running.get('c1')?.startedAt).toBe('2026-01-01T00:00:00Z');
    view.rerender(<CallProvider><Probe /></CallProvider>);
    await flush();
    expect(h.getRunning).toHaveBeenCalledTimes(1);
  });
  it('a chat that has no call row is not asked again and again', async () => {
    const view = mount();
    await act(async () => { await ctx?.start('c1'); });
    h.getRunning.mockClear().mockResolvedValue(null);
    h.call.status = 'in-call';
    for (let i = 0; i < 3; i += 1) { view.rerender(<CallProvider><Probe /></CallProvider>); await flush(); }
    expect(h.getRunning).toHaveBeenCalledTimes(1);
  });
  // Review round 6, Gemini 1: the last call's chat outlives the call, in the provider, so every surface that mounts later
  // can place the end message; signing out forgets it.
  it('lastConversationId keeps the chat after the call ended and is forgotten on sign-out', async () => {
    const view = mount();
    expect(ctx?.lastConversationId).toBeNull();
    await act(async () => { await ctx?.start('c1'); });
    h.call.status = 'failed';
    h.call.failure = 'removed';
    view.rerender(<CallProvider><Probe /></CallProvider>);
    expect(ctx?.conversationId).toBeNull();
    expect(ctx?.lastConversationId).toBe('c1');
    h.auth.user = null;
    view.rerender(<CallProvider><Probe /></CallProvider>);
    expect(ctx?.lastConversationId).toBeNull();
  });
  // Review round 6 (Opus M1): the bar hides only where the call's chat panel is on screen. Moving from chat A to chat B
  // mounts B's panel before A's unmounts, so A's late "off" must not clear B.
  it('panelShown follows the panel on screen; a late off from another chat does not clear it', () => {
    mount();
    expect(ctx?.panelShown).toBeNull();
    act(() => ctx?.showPanel('c1', true));
    expect(ctx?.panelShown).toBe('c1');
    act(() => ctx?.showPanel('c2', true));
    act(() => ctx?.showPanel('c1', false));
    expect(ctx?.panelShown).toBe('c2');
    act(() => ctx?.showPanel('c2', false));
    expect(ctx?.panelShown).toBeNull();
  });
  it('start in another chat while busy leaves before joining', async () => {
    h.call.status = 'in-call';
    mount();
    await act(async () => { await ctx?.start('c2'); });
    expect(h.order).toEqual(['announce', 'leave', 'join']);
  });
  // Review round 12 (Codex 8): two switches pressed while the old call is still leaving. Only the last one joins.
  it('two switches during one pending leave: only the last chat is joined', async () => {
    const leaving: Array<() => void> = []; // each press calls leave; the old call goes once both resolve
    h.call.leave.mockImplementation(() => new Promise<void>((resolve) => { leaving.push(resolve); }));
    h.call.status = 'in-call';
    mount();
    let first: Promise<void> | undefined;
    let second: Promise<void> | undefined;
    await act(async () => {
      first = ctx?.start('c2');
      await vi.waitFor(() => expect(leaving).toHaveLength(1)); // past P1799's recording read: c2 waits on the leave
      second = ctx?.start('c3');
      await vi.waitFor(() => expect(leaving).toHaveLength(2));
    });
    await act(async () => { leaving.forEach((r) => r()); await first; await second; });
    expect(h.call.join).toHaveBeenCalledTimes(1);
    // The join now carries a second argument, the mute chosen while ringing (P1711 review round 1, Codex 3); undefined from Join.
    expect(h.call.join).toHaveBeenCalledWith('c3', undefined);
  });
  // Review round 13 (Gemini 1): Leave pressed while a switch waits on the old call's leave cancels the switch.
  it('leave pressed during a pending switch: the new chat is not joined', async () => {
    const leaving: Array<() => void> = [];
    h.call.leave.mockImplementation(() => new Promise<void>((resolve) => { leaving.push(resolve); }));
    h.call.status = 'in-call';
    mount();
    let switching: Promise<void> | undefined;
    let leftNow: Promise<void> | undefined;
    await act(async () => { switching = ctx?.start('c2'); await vi.waitFor(() => expect(leaving).toHaveLength(1)); }); // past P1799's recording read
    act(() => { leftNow = ctx?.leave(); });
    await act(async () => { leaving.forEach((r) => r()); await switching; await leftNow; });
    expect(h.call.join).not.toHaveBeenCalled();
  });
  // P1799: the press first asks the server whether the call is recorded; Leave, a sign-out or going away in that moment
  // cancels it as it cancels a switch. The control is 'start in another chat while busy leaves before joining'.
  it.each(['leave', 'sign-out', 'unmount'])('%s while the press still asks about a recording: the new chat is not joined', async (how) => {
    let answer: (v: null) => void = () => {};
    vi.mocked(getLiveRecording).mockImplementationOnce(() => new Promise<null>((r) => { answer = r; }));
    const view = mount();
    let starting: Promise<void> | undefined;
    act(() => { starting = ctx?.start('c2'); });
    if (how === 'leave') await act(async () => { await ctx?.leave(); });
    if (how === 'sign-out') { h.auth.user = null; view.rerender(<CallProvider><Probe /></CallProvider>); }
    if (how === 'unmount') view.unmount();
    await act(async () => { answer(null); await starting; });
    expect(h.call.join).not.toHaveBeenCalled();
  });
  // P1799 (review, Opus): an older Join still asking about a recording must not withdraw a ring sent since.
  it('a ring sent while an older Join still asks: the ring stays and the older chat is not joined', async () => {
    let answer: (v: null) => void = () => {};
    vi.mocked(getLiveRecording).mockImplementationOnce(() => new Promise<null>((r) => { answer = r; }));
    mount();
    let starting: Promise<void> | undefined;
    act(() => { starting = ctx?.start('c2'); });
    await act(async () => { ctx?.ring('c1', false); await Promise.resolve(); });
    await act(async () => { answer(null); await starting; });
    expect(h.call.join).not.toHaveBeenCalled();
  });
  // Review round 13 (Codex 5): signing out while a switch waits on the old call's leave cancels the switch too.
  it('sign-out during a pending switch: the new chat is not joined', async () => {
    const leaving: Array<() => void> = [];
    h.call.leave.mockImplementation(() => new Promise<void>((resolve) => { leaving.push(resolve); }));
    h.call.status = 'in-call';
    const view = mount();
    let switching: Promise<void> | undefined;
    await act(async () => { switching = ctx?.start('c2'); await vi.waitFor(() => expect(leaving).toHaveLength(1)); }); // past P1799's recording read
    h.auth.user = null;
    view.rerender(<CallProvider><Probe /></CallProvider>);
    await act(async () => { leaving.forEach((r) => r()); await switching; });
    expect(h.call.join).not.toHaveBeenCalled();
  });
  // Review round 14 (Gemini 1): a switch cancelled by Leave changes nothing else either; the end message the person
  // dismissed stays dismissed.
  it('a cancelled switch keeps the dismissed state', async () => {
    const leaving: Array<() => void> = [];
    h.call.leave.mockImplementation(() => new Promise<void>((resolve) => { leaving.push(resolve); }));
    h.call.status = 'in-call';
    mount();
    act(() => { ctx?.dismiss(); });
    expect(ctx?.dismissed).toBe(true);
    let switching: Promise<void> | undefined;
    await act(async () => { switching = ctx?.start('c2'); await vi.waitFor(() => expect(leaving).toHaveLength(1)); }); // past P1799's recording read
    act(() => { void ctx?.leave(); });
    await act(async () => { leaving.forEach((r) => r()); await switching; });
    expect(h.call.join).not.toHaveBeenCalled();
    expect(ctx?.dismissed).toBe(true);
  });
  it('start in the same chat while busy does nothing', async () => {
    const view = mount();
    await act(async () => { await ctx?.start('c1'); });
    h.call.status = 'in-call';
    view.rerender(<CallProvider><Probe /></CallProvider>);
    h.order.length = 0;
    await act(async () => { await ctx?.start('c1'); });
    expect(h.call.join).toHaveBeenCalledTimes(1);
    expect(h.call.leave).not.toHaveBeenCalled();
    expect(h.order).toEqual([]);
  });
  // P1711 review round 2 (Codex 6): Call pressed on an old call line in the chat whose call is open (minimised) returns to
  // the call: the screen opens, and no ring starts (nothing announced, no outgoing call, no microphone taken).
  it('Call in the chat whose call is open, minimised, returns to the call and rings nobody', async () => {
    const view = mount();
    await act(async () => { await ctx?.start('c1'); });
    h.call.status = 'in-call';
    view.rerender(<CallProvider><Probe /></CallProvider>);
    act(() => ctx?.setScreenOpen(false));
    h.order.length = 0;
    await act(async () => { ctx?.ring('c1', true); await Promise.resolve(); });
    expect(ctx?.screenOpen).toBe(true);
    expect(ctx?.direct.outgoing).toBeNull();
    expect(h.order).toEqual([]);
  });
  it('control: Call in another chat while in a call starts a ring', async () => {
    const view = mount();
    await act(async () => { await ctx?.start('c1'); });
    h.call.status = 'in-call';
    view.rerender(<CallProvider><Probe /></CallProvider>);
    h.order.length = 0;
    await act(async () => { ctx?.ring('c2', false); await Promise.resolve(); });
    expect(ctx?.direct.outgoing).not.toBeNull();
    expect(h.order).toEqual(['announce']);
  });
});

describe('P1711 call provider: the microphone flag', () => {
  it.each(['joining', 'in-call', 'reconnecting', 'leaving'])('%s holds the microphone', (status) => {
    h.call.status = status;
    mount();
    expect(h.holds).toHaveBeenLastCalledWith(true);
  });
  it.each(['idle', 'failed'])('%s does not hold the microphone', (status) => {
    h.call.status = status;
    mount();
    expect(h.holds).toHaveBeenLastCalledWith(false);
  });
});

describe('P1711 call provider: running calls', () => {
  it('a running row adds the call', async () => {
    mount();
    await emit(row());
    expect(ctx?.running.get('c1')?.id).toBe('call-1');
  });
  it('the same call ended removes it', async () => {
    mount();
    await emit(row());
    await emit(row({ ended_at: '2026-01-01T00:30:00Z', end_reason: 'alone' }));
    expect(ctx?.running.has('c1')).toBe(false);
  });
  it('an ended row for a different call id leaves the running one', async () => {
    mount();
    await emit(row());
    await emit(row({ id: 'call-0', ended_at: '2026-01-01T00:30:00Z', end_reason: 'hour' }));
    expect(ctx?.running.get('c1')?.id).toBe('call-1');
  });
  it('readChat with no running call removes it', async () => {
    mount();
    await emit(row());
    ctx?.readChat('c1');
    await flush();
    expect(h.getRunning).toHaveBeenCalledWith('c1');
    expect(ctx?.running.has('c1')).toBe(false);
  });
  it('P1777: a readChat that FAILED (undefined) keeps the running call: a network error is not "the call ended"', async () => {
    h.getRunning.mockResolvedValue(undefined);
    mount();
    await emit(row());
    ctx?.readChat('c1');
    await flush();
    expect(ctx?.running.get('c1')?.id).toBe('call-1');
  });
  it('readChat with a running call adds it', async () => {
    h.getRunning.mockResolvedValue(mapChatCallRow({ ...row(), conversation_id: 'c9' }));
    mount();
    ctx?.readChat('c9');
    await flush();
    expect(ctx?.running.has('c9')).toBe(true);
  });
  // Review round 10 (Codex 5): a read is a snapshot from when it started. An event that arrives while it is in flight is
  // newer, so the late "no call" answer must not clear it (Join would turn back into Call); and of two reads, the older
  // answer must not land last. The two readChat tests above are the controls: with nothing in between, the read applies.
  it('an event during a pending read wins over the late answer', async () => {
    let answer: (v: null) => void = () => {};
    h.getRunning.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    mount();
    ctx?.readChat('c1');
    await emit(row());
    await act(async () => { answer(null); });
    await flush();
    expect(ctx?.running.get('c1')?.id).toBe('call-1');
  });
  it('an older read answering after a newer one is dropped', async () => {
    const answers: Array<(v: unknown) => void> = [];
    h.getRunning.mockImplementation(() => new Promise((resolve) => { answers.push(resolve); }));
    mount();
    ctx?.readChat('c1');
    ctx?.readChat('c1');
    await act(async () => { answers[1]?.(mapChatCallRow({ ...row({ id: 'call-new' }), conversation_id: 'c1' })); });
    await act(async () => { answers[0]?.(null); });
    await flush();
    expect(ctx?.running.get('c1')?.id).toBe('call-new');
  });
  // Review round 11 (Codex 8): an end event for ANOTHER call during a pending read does not discard the read (the chat
  // would show Call over a running call). The end of the SAME call does. Controls: each other.
  it('an end for another call during a pending read: the read still applies', async () => {
    let answer: (v: unknown) => void = () => {};
    h.getRunning.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    mount();
    ctx?.readChat('c1');
    await emit(row({ id: 'call-old', ended_at: '2026-01-01T00:30:00Z', end_reason: 'empty' }));
    await act(async () => { answer(mapChatCallRow(rowInChat({ id: 'call-b' }))); });
    await flush();
    expect(ctx?.running.get('c1')?.id).toBe('call-b');
  });
  it('control: the end of the same call during a pending read drops the late answer', async () => {
    let answer: (v: unknown) => void = () => {};
    h.getRunning.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    mount();
    ctx?.readChat('c1');
    await emit(row({ id: 'call-b', ended_at: '2026-01-01T00:30:00Z', end_reason: 'empty' }));
    await act(async () => { answer(mapChatCallRow(rowInChat({ id: 'call-b' }))); });
    await flush();
    expect(ctx?.running.has('c1')).toBe(false);
  });
  it('a read still pending at sign-out does not refill the cleared list', async () => {
    let answer: (v: unknown) => void = () => {};
    h.getRunning.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    const view = mount();
    ctx?.readChat('c1');
    h.auth.user = null;
    view.rerender(<CallProvider><Probe /></CallProvider>);
    await act(async () => { answer(mapChatCallRow(rowInChat({ id: 'call-b' }))); });
    await flush();
    expect(ctx?.running.size).toBe(0);
  });
  // Review round 12 (Gemini 1): the tab still lists call-1 (its end event never arrived). A read finds call-2, and
  // call-2 ends while that read is out. Nothing runs in the chat, so the stale call-1 goes too. Control for the
  // "nothing between" case: 'readChat with no running call removes it' above.
  it('a read whose call ended meanwhile counts as no call and clears a stale entry', async () => {
    let answer: (v: unknown) => void = () => {};
    mount();
    await emit(row({ id: 'call-1' }));
    h.getRunning.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    ctx?.readChat('c1');
    await emit(row({ id: 'call-2', ended_at: '2026-01-01T00:30:00Z', end_reason: 'alone' }));
    expect(ctx?.running.get('c1')?.id).toBe('call-1');
    await act(async () => { answer(mapChatCallRow(rowInChat({ id: 'call-2' }))); });
    await flush();
    expect(ctx?.running.has('c1')).toBe(false);
  });
  // Review round 12 (Codex 7): a late unended copy of a call the tab saw end (the end-reason read, a slow event) never
  // puts it back. Control: 'a running row adds the call' above, the same row with no end before it.
  it('a running row for a call already seen ended is ignored', async () => {
    mount();
    await emit(row({ ended_at: '2026-01-01T00:30:00Z', end_reason: 'alone' }));
    await emit(row());
    expect(ctx?.running.has('c1')).toBe(false);
  });
  it('a row without a conversation changes nothing', async () => {
    mount();
    await emit(row({ conversation_id: null }));
    expect(ctx?.running.size).toBe(0);
  });
});

describe('P1711 call provider: server end', () => {
  it('reads the call row for the end reason, and dismiss clears it', async () => {
    const pass = await import('@/lib/calls/call-pass');
    expect(pass.requestCallPass).toBeDefined();
    // The pass callId is recorded by the provider's own requestPass wrapper: drive it through the mocked engine deps.
    const useCallMod = await import('@/lib/calls/use-call');
    expect(useCallMod.useCall).toBeDefined();
    vi.mocked(pass.requestCallPass).mockResolvedValue({ ok: true, pass: { callId: 'call-7' } } as never);
    let deps: { requestPass: (id: string, s: AbortSignal) => Promise<unknown> } | null = null;
    vi.spyOn(useCallMod, 'useCall').mockImplementation(((d: never) => {
      deps = d;
      return { ...h.call };
    }) as never);
    h.getCall.mockResolvedValue(mapChatCallRow({ ...row({ id: 'call-7', ended_at: '2026-01-01T01:05:00Z', end_reason: 'hour' }), conversation_id: 'c1' }));
    const view = mount();
    await act(async () => { await deps?.requestPass('c1', new AbortController().signal); });
    h.call.status = 'failed';
    h.call.failure = 'ended';
    view.rerender(<CallProvider><Probe /></CallProvider>);
    await flush();
    expect(h.getCall).toHaveBeenCalledWith('call-7', expect.any(AbortSignal)); // test changed (round 74, Codex 2): the read's deadline signal
    expect(ctx?.endReason).toBe('hour');
    expect(ctx?.dismissed).toBe(false);
    act(() => ctx?.dismiss());
    expect(ctx?.endReason).toBeNull();
    expect(ctx?.dismissed).toBe(true);
  });

  /** call-7 in chat c1, ended at the hour. */
  const endedAtHour = () => mapChatCallRow(rowInChat({ id: 'call-7', ended_at: '2026-01-01T01:00:00Z', end_reason: 'hour' }));

  // New (review round 67, Codex 2): the direct flow ends a call at the hour with its reason; the message keeps it and the
  // row is not read again, so a failed second read cannot turn it into the plain end.
  it('an end the flow gives a reason keeps that reason and reads no row', async () => {
    const pass = await import('@/lib/calls/call-pass');
    const useCallMod = await import('@/lib/calls/use-call');
    vi.mocked(pass.requestCallPass).mockResolvedValue({ ok: true, pass: { callId: 'call-7' } } as never);
    let deps: { requestPass: (id: string, s: AbortSignal) => Promise<unknown> } | null = null;
    vi.spyOn(useCallMod, 'useCall').mockImplementation(((d: never) => {
      deps = d;
      return { ...h.call };
    }) as never);
    const view = mount();
    await act(async () => { await deps?.requestPass('c1', new AbortController().signal); });
    // Test changed (review round 68, Gemini 1): the flow hands over the ended call itself.
    await act(async () => { await h.flowDeps?.endedByServer(endedAtHour(), 'hour'); });
    expect(h.call.endedByServer).toHaveBeenCalledTimes(1);
    h.call.status = 'failed';
    h.call.failure = 'ended';
    view.rerender(<CallProvider><Probe /></CallProvider>);
    await flush();
    expect(h.getCall).not.toHaveBeenCalled();
    expect(ctx?.endReason).toBe('hour');
  });

  /** This tab joins call-7 through the pass, with the useCall spy so a rerender keeps the state set on h.call. */
  /** The next call's pass, after joinCall7 (review round 72): the provider's call id moves to it. */
  let passFor: (callId: string) => Promise<void> = async () => {};
  async function joinCall7() {
    const pass = await import('@/lib/calls/call-pass');
    const useCallMod = await import('@/lib/calls/use-call');
    vi.mocked(pass.requestCallPass).mockResolvedValue({ ok: true, pass: { callId: 'call-7' } } as never);
    let deps: { requestPass: (id: string, s: AbortSignal) => Promise<unknown> } | null = null;
    vi.spyOn(useCallMod, 'useCall').mockImplementation(((d: never) => {
      deps = d;
      return { ...h.call };
    }) as never);
    const view = mount();
    await act(async () => { await deps?.requestPass('c1', new AbortController().signal); });
    passFor = async (callId: string) => {
      vi.mocked(pass.requestCallPass).mockResolvedValue({ ok: true, pass: { callId } } as never);
      await act(async () => { await deps?.requestPass('c1', new AbortController().signal); });
    };
    return view;
  }

  // New (review round 68, Gemini 3): the engine's end arrives first and the provider reads the row; the flow then hands
  // over the hour; the row read then fails. The hour stays. Control: the round 10 test above, where a failed read with no
  // reason handed over leaves the plain end.
  it('a row read that fails after the flow handed over the hour keeps the hour', async () => {
    let answer: (v: unknown) => void = () => {};
    h.getCall.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    const view = await joinCall7();
    h.call.status = 'failed';
    h.call.failure = 'ended';
    view.rerender(<CallProvider><Probe /></CallProvider>);
    await flush();
    expect(h.getCall).toHaveBeenCalledWith('call-7', expect.any(AbortSignal)); // test changed (round 74, Codex 2): the read's deadline signal
    await act(async () => { await h.flowDeps?.endedByServer(endedAtHour(), 'hour'); });
    await act(async () => { answer(null); await Promise.resolve(); });
    await flush();
    expect(ctx?.endReason).toBe('hour');
  });

  // New (review round 68, Gemini 1): the flow learnt of the end from its own row read, so no chat event reached the running
  // list; the ended call it hands over leaves that list. Control: 'a running row adds the call' above.
  it('the ended call the flow hands over leaves its chat\'s running calls', async () => {
    await joinCall7();
    await emit(rowInChat({ id: 'call-7' }));
    expect(ctx?.running.get('c1')?.id).toBe('call-7');
    // The end goes to the flow only, never through the chat channel.
    await act(async () => { await h.flowDeps?.endedByServer(endedAtHour(), 'hour'); });
    expect(ctx?.running.has('c1')).toBe(false);
  });

  /** call-7 in chat c1, ended with no reason known (the flow's own row read failed). */
  const endedUnknown = () => mapChatCallRow(rowInChat({ id: 'call-7', ended_at: '2026-01-01T01:00:00Z', end_reason: null }));

  // New (review round 69, Codex 1): the engine's end comes first and the row read shows the hour; the flow then ends the
  // call quietly because its own read failed. The message with OK stays. Control: the next test, a quiet end with no reason
  // shown closes the message.
  it('a quiet end after the row read showed the hour keeps the hour message', async () => {
    h.getCall.mockResolvedValue(endedAtHour());
    const view = await joinCall7();
    h.call.status = 'failed';
    h.call.failure = 'ended';
    view.rerender(<CallProvider><Probe /></CallProvider>);
    await flush();
    expect(ctx?.endReason).toBe('hour');
    act(() => h.flowDeps?.quietEnd(endedUnknown()));
    await flush();
    expect(ctx?.endReason).toBe('hour');
    expect(ctx?.dismissed).toBe(false);
    // Test changed (review round 70, Codex 1 and 2, Gemini 1): the engine is not left (that would land it on idle and close
    // the message), and the end is said as the hour (its tone), never "The call has ended." on top of it.
    expect(h.call.leave).not.toHaveBeenCalled();
    expect(h.announced.mock.calls).toEqual([['hour']]);
  });

  // Test changed (review round 70, Codex 1): the provider now leaves the engine, then closes the message, and says the end.
  it('control: a quiet end with no reason shown says the end, leaves the engine and closes the message', async () => {
    await joinCall7();
    await act(async () => { h.flowDeps?.quietEnd(endedUnknown()); });
    await flush();
    expect(h.announced).toHaveBeenCalledWith(null);
    expect(h.call.leave).toHaveBeenCalled();
    expect(ctx?.dismissed).toBe(true);
    expect(ctx?.endReason).toBeNull();
  });

  // New (review round 70, Codex 1, Gemini 2): the engine's end arrived first and its row read is still out (a hidden tab,
  // a slow answer) when the flow's own read fails. The engine is left as it is, so its row read still decides the message.
  // Control: the next test, a hang-up the flow knows of closes as usual whatever the engine shows.
  // Test changed (review round 71, Codex 3): the 'leaving' case now goes forward, as the engine does: leaving, the quiet end,
  // then failed with 'ended', which opens the row read. Each case answers its read, so none is left pending.
  /** Moves the engine (call-7 joined) to `status`, rendering it. */
  const engineTo = (view: ReturnType<typeof mount>, status: string, failure: string | null) => {
    h.call.status = status;
    h.call.failure = failure;
    view.rerender(<CallProvider><Probe /></CallProvider>);
  };
  /** The engine ending on its own (`from`), a quiet end with no reason, then the row read answering `row`. */
  async function heldEnd(from: 'failed' | 'leaving', row: unknown) {
    let answer: (v: unknown) => void = () => {};
    h.getCall.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    const view = await joinCall7();
    engineTo(view, from, from === 'failed' ? 'ended' : null);
    await flush();
    await act(async () => { h.flowDeps?.quietEnd(endedUnknown()); });
    await flush();
    expect(h.call.leave).not.toHaveBeenCalled();
    expect(h.announced).not.toHaveBeenCalled();
    expect(ctx?.dismissed).toBe(false);
    if (from === 'leaving') engineTo(view, 'failed', 'ended');
    await flush();
    expect(h.getCall).toHaveBeenCalledWith('call-7', expect.any(AbortSignal)); // test changed (round 74, Codex 2): the read's deadline signal
    await act(async () => { answer(row); await Promise.resolve(); });
    await flush();
  }
  it.each(['failed', 'leaving'] as const)('a quiet end with no reason while the engine ends on its own (%s) leaves the hour to the row read', async (from) => {
    await heldEnd(from, endedAtHour());
    expect(ctx?.endReason).toBe('hour');
    expect(ctx?.dismissed).toBe(false);
    expect(h.call.leave).not.toHaveBeenCalled();
    // New (review round 71): the held end is said once its reason is known, as the hour (its tone only).
    expect(h.announced.mock.calls).toEqual([['hour']]);
  });

  // New (review round 71, Codex 1, Gemini 1): the held end turns out to be a hang-up, or the row read fails too. It is said
  // ("The call has ended.") and closed as any plain end, not left on the engine's generic end. Control: the test above.
  it.each([
    ['a hang-up', 'hung_up'],
    ['a failed read', null],
  ] as const)('a held quiet end whose row read finds %s is said and closed', async (_label, reason) => {
    const row = reason ? mapChatCallRow(rowInChat({ id: 'call-7', ended_at: '2026-01-01T00:30:00Z', end_reason: reason })) : null;
    await heldEnd('failed', row);
    expect(h.announced.mock.calls).toEqual([[reason]]);
    expect(h.call.leave).toHaveBeenCalled();
    expect(ctx?.dismissed).toBe(true);
  });

  // New (review round 71): the engine's way out lands on idle (it was the person's own leave), so no row read follows; the
  // held end is said and closed then. Control: the hour test above, where the engine lands on its server end.
  // Test changed (review round 72, Gemini 3, Codex 1): on idle the engine has nothing left to leave and no end message to
  // close, so the held end is only said; leaving or closing there could reach a call started in the meantime.
  it('a held quiet end whose engine lands on idle is said', async () => {
    const view = await joinCall7();
    engineTo(view, 'leaving', null);
    await act(async () => { h.flowDeps?.quietEnd(endedUnknown()); });
    expect(h.announced).not.toHaveBeenCalled();
    engineTo(view, 'idle', null);
    await flush();
    expect(h.announced.mock.calls).toEqual([[null]]);
    expect(h.call.leave).not.toHaveBeenCalled();
  });

  // New (review round 72, Codex 1, Gemini 3): a new call started while the old call's end is held. The old end is dropped
  // unsaid and the new call is not left. Control: the idle test above, the same call still owning the engine.
  it.each([
    ['joining straight from leaving', true],
    ['idle, with the new call\'s pass already taken', false],
  ] as const)('a held quiet end is dropped when a new call takes the engine (%s)', async (_label, viaJoining) => {
    const view = await joinCall7();
    engineTo(view, 'leaving', null);
    await act(async () => { h.flowDeps?.quietEnd(endedUnknown()); });
    await passFor('call-8');
    if (viaJoining) engineTo(view, 'joining', null);
    await flush();
    engineTo(view, 'idle', null);
    await flush();
    expect(h.announced).not.toHaveBeenCalled();
    expect(h.call.leave).not.toHaveBeenCalled();
  });

  // New (review round 72, Gemini 1): another person signs in while an end is held; nothing of it is said to them.
  // Control: the idle test above, the same person.
  it('a held quiet end is dropped when another person signs in', async () => {
    const view = await joinCall7();
    engineTo(view, 'leaving', null);
    await act(async () => { h.flowDeps?.quietEnd(endedUnknown()); });
    h.auth.user = { id: 'u2' };
    engineTo(view, 'idle', null);
    await flush();
    expect(h.announced).not.toHaveBeenCalled();
  });

  // New (review round 72, Codex 2): the row read answered before the flow's plain end arrived; that end is said and closed
  // with the read's reason, not held for a read that will not come again. Control: the hour test above (read after).
  it.each([
    ['a hang-up', 'hung_up'],
    ['a failed read', null],
  ] as const)('a quiet end after the row read found %s is said and closed', async (_label, reason) => {
    h.getCall.mockResolvedValue(reason ? mapChatCallRow(rowInChat({ id: 'call-7', ended_at: '2026-01-01T00:30:00Z', end_reason: reason })) : null);
    const view = await joinCall7();
    engineTo(view, 'failed', 'ended');
    await flush();
    await flush();
    expect(h.getCall).toHaveBeenCalledWith('call-7', expect.any(AbortSignal)); // test changed (round 74, Codex 2): the read's deadline signal
    await act(async () => { h.flowDeps?.quietEnd(endedUnknown()); });
    await flush();
    expect(h.announced.mock.calls).toEqual([[reason]]);
    expect(h.call.leave).toHaveBeenCalled();
    expect(ctx?.dismissed).toBe(true);
  });

  // New (review round 72, Gemini 4): an end held, then the flow learns it was the hour. The hour is said once, and
  // nothing more when the person closes the message. Control: the held-hour tests above.
  it('a held quiet end that turns out to be the hour is said once', async () => {
    h.getCall.mockImplementation(() => new Promise(() => {}));
    const view = await joinCall7();
    engineTo(view, 'failed', 'ended');
    await flush();
    await act(async () => { h.flowDeps?.quietEnd(endedUnknown()); });
    await act(async () => { await h.flowDeps?.endedByServer(endedAtHour(), 'hour'); });
    engineTo(view, 'idle', null);
    await flush();
    expect(h.announced.mock.calls).toEqual([['hour']]);
  });

  // New (review round 73, Gemini 5): held while the engine was on its way out, which then lands on a failure of its own
  // (the connection): said and closed. Control: the held tests above landing on idle and on the server's end.
  it('a held quiet end whose engine lands on a failure of its own is said and closed', async () => {
    const view = await joinCall7();
    engineTo(view, 'leaving', null);
    await act(async () => { h.flowDeps?.quietEnd(endedUnknown()); });
    expect(h.announced).not.toHaveBeenCalled();
    engineTo(view, 'failed', 'connection_lost');
    await flush();
    expect(h.announced.mock.calls).toEqual([[null]]);
    expect(h.call.leave).toHaveBeenCalled();
    expect(ctx?.dismissed).toBe(true);
  });

  const hungUp7 = () => mapChatCallRow(rowInChat({ id: 'call-7', ended_at: '2026-01-01T00:30:00Z', end_reason: 'hung_up' }));

  // New (review round 73, Gemini 1 and 2): the flow hears a call's end only after another call took the engine (here its
  // pass came back). The end is said, but the new call is not left, and its message is not the old call's. Control: the
  // hang-up and hour tests above, the same call still owning the engine, leave it.
  it('a late hang-up of the last call does not leave the call taken up since', async () => {
    await joinCall7();
    await passFor('call-8');
    await act(async () => { h.flowDeps?.quietEnd(hungUp7()); });
    await flush();
    expect(h.announced.mock.calls).toEqual([['hung_up']]);
    expect(h.call.leave).not.toHaveBeenCalled();
    expect(ctx?.dismissed).toBe(false);
  });
  it('a late hour end of the last call does not end the call taken up since', async () => {
    await joinCall7();
    await passFor('call-8');
    await act(async () => { await h.flowDeps?.endedByServer(endedAtHour(), 'hour'); });
    await flush();
    expect(h.call.endedByServer).not.toHaveBeenCalled();
    expect(ctx?.endReason).toBe(null);
  });
  // The direct call being joined, its pass still out, is this call's engine: its hang-up leaves it. Control for the
  // ownership check's second half: removed, this test fails.
  it('a hang-up while its direct call is still joining, before the pass, leaves it', async () => {
    mount();
    const flow = h.flowDeps as unknown as { connect: (id: string, opts: { callId: string }) => Promise<void> };
    await act(async () => { await flow.connect('c1', { callId: 'call-7' }); });
    await act(async () => { h.flowDeps?.quietEnd(hungUp7()); });
    await flush();
    expect(h.announced.mock.calls).toEqual([['hung_up']]);
    expect(h.call.leave).toHaveBeenCalled();
  });

  // New (review round 73, Codex 2): the engine's end came, its chat event did not (late or lost), and the row read finds
  // the hang-up: said and closed, as the flow's own end of it would be; that end, arriving after, adds nothing. Control: the
  // round 10 tests above, where the read finds no reason, keep the end message.
  it('a hang-up the row read finds is said and closed before the flow hears of it, and only once', async () => {
    h.getCall.mockResolvedValue(hungUp7());
    const view = await joinCall7();
    engineTo(view, 'failed', 'ended');
    await flush();
    await flush();
    expect(h.announced.mock.calls).toEqual([['hung_up']]);
    expect(h.call.leave).toHaveBeenCalled();
    expect(ctx?.dismissed).toBe(true);
    await act(async () => { h.flowDeps?.quietEnd(hungUp7()); });
    await flush();
    expect(h.announced.mock.calls).toEqual([['hung_up']]);
    expect(h.call.leave).toHaveBeenCalledTimes(1);
  });

  const hungUp8 = () => mapChatCallRow(rowInChat({ id: 'call-8', ended_at: '2026-01-01T00:40:00Z', end_reason: 'hung_up' }));

  // New (review round 74, Gemini 2): with the call taken up since connected, the last call's late end is not said over
  // it, as a held end is not (round 72). Control: the round 73 late hang-up test above, nothing else on (idle), says it.
  it('a late end of the last call is not said over the call taken up since', async () => {
    const view = await joinCall7();
    await passFor('call-8');
    engineTo(view, 'in-call', null);
    await act(async () => { h.flowDeps?.quietEnd(hungUp7()); });
    await act(async () => { await h.flowDeps?.endedByServer(endedAtHour(), 'hour'); });
    await flush();
    expect(h.announced).not.toHaveBeenCalled();
    expect(h.call.leave).not.toHaveBeenCalled();
    expect(h.call.endedByServer).not.toHaveBeenCalled();
  });

  // New (review round 74, Gemini 3): two calls closed here in turn; the first one's late flow end still adds nothing.
  it('every call closed here is said once, not only the last', async () => {
    await joinCall7();
    await act(async () => { h.flowDeps?.quietEnd(hungUp7()); });
    await passFor('call-8');
    await act(async () => { h.flowDeps?.quietEnd(hungUp8()); });
    await flush();
    expect(h.announced.mock.calls).toEqual([['hung_up'], ['hung_up']]);
    await act(async () => { h.flowDeps?.quietEnd(hungUp7()); });
    await flush();
    expect(h.announced.mock.calls).toEqual([['hung_up'], ['hung_up']]);
    expect(h.call.leave).toHaveBeenCalledTimes(2);
  });

  // New (review round 74, Gemini 4): a group call started since, its pass still out (no call id, no direct call): the
  // last call's late hang-up does not leave it. Control: the still-joining direct call test above is left.
  it('a late hang-up of the last call does not leave a group call still joining', async () => {
    const view = await joinCall7();
    await act(async () => { await ctx?.start('c2'); });
    engineTo(view, 'joining', null);
    const leaves = h.call.leave.mock.calls.length;
    await act(async () => { h.flowDeps?.quietEnd(hungUp7()); });
    await flush();
    expect(h.call.leave).toHaveBeenCalledTimes(leaves);
    expect(h.announced).not.toHaveBeenCalled();
  });

  // New (review round 74, Codex 1): the server ends a group or event call by removing its people before deleting its
  // room, so the engine lands on 'removed'; the row is read and its reason shown. Control: a takeover reads nothing.
  it('a removal from a call the server ended reads its reason', async () => {
    h.getCall.mockResolvedValue(endedAtHour());
    const view = await joinCall7();
    engineTo(view, 'failed', 'removed');
    await flush();
    expect(h.getCall).toHaveBeenCalledWith('call-7', expect.any(AbortSignal));
    expect(ctx?.endReason).toBe('hour');
    expect(endMessage('removed', 'hour')).toBe(ROOM_CALL_COPY.serverEnds.hour);
    expect(endMessage('removed', null)).toBe(ROOM_CALL_COPY.ends.removed);
  });
  it.each(['taken_over', 'own_time_over'])('control: %s reads no row', async (kind) => {
    const view = await joinCall7();
    engineTo(view, 'failed', kind);
    await flush();
    expect(h.getCall).not.toHaveBeenCalled();
  });

  // New (review round 76, Codex 1): OK was pressed on the removal while the row read was out; the hour it then finds opens
  // the message again with that reason. Control: a read that finds no reason leaves it closed.
  it.each([
    ['the hour', true],
    ['no reason', false],
  ] as const)('OK pressed while the row read is out, which then finds %s', async (_label, hour) => {
    let answer: (v: unknown) => void = () => {};
    h.getCall.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    const view = await joinCall7();
    engineTo(view, 'failed', 'removed');
    await flush();
    act(() => ctx?.dismiss());
    expect(ctx?.dismissed).toBe(true);
    await act(async () => { answer(hour ? endedAtHour() : null); await Promise.resolve(); });
    await flush();
    expect(ctx?.dismissed).toBe(!hour);
    expect(ctx?.endReason).toBe(hour ? 'hour' : null);
  });

  // New (review round 77, Gemini 1, Codex 1): OK was pressed on the removal while the row read was out, and the flow's own
  // end then brought the hour before the read answered; the message opens again with it. Control: the row-read order above.
  it('OK pressed before the flow brings the hour opens the message again with it', async () => {
    h.getCall.mockImplementation(() => new Promise(() => {}));
    const view = await joinCall7();
    engineTo(view, 'failed', 'removed');
    await flush();
    act(() => ctx?.dismiss());
    expect(ctx?.dismissed).toBe(true);
    await act(async () => { await h.flowDeps?.endedByServer(endedAtHour(), 'hour'); });
    await flush();
    expect(ctx?.dismissed).toBe(false);
    expect(ctx?.endReason).toBe('hour');
  });

  // New (review round 78, Codex 1): the row read showed the hour, OK was pressed, and the flow's own end then brought the same
  // hour; the message stays closed. Control: the test above, OK pressed while the read was still out, opens again.
  it('OK pressed on the hour stays closed when the flow brings the same hour', async () => {
    h.getCall.mockResolvedValue(endedAtHour());
    const view = await joinCall7();
    engineTo(view, 'failed', 'removed');
    await flush();
    expect(ctx?.endReason).toBe('hour');
    act(() => ctx?.dismiss());
    await act(async () => { await h.flowDeps?.endedByServer(endedAtHour(), 'hour'); });
    await flush();
    expect(ctx?.dismissed).toBe(true);
  });

  // New (review round 79, Gemini 2): the same two arrivals in the other order. The flow brings the hour while the row read
  // is out, OK is pressed, and the read then answers the same hour; the message stays closed.
  it('OK pressed on the hour stays closed when the row read then finds the same hour', async () => {
    let answer: (v: unknown) => void = () => {};
    h.getCall.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    const view = await joinCall7();
    engineTo(view, 'failed', 'removed');
    await flush();
    await act(async () => { await h.flowDeps?.endedByServer(endedAtHour(), 'hour'); });
    await flush();
    expect(ctx?.endReason).toBe('hour');
    act(() => ctx?.dismiss());
    // Closed before the read answers, so the check below proves it stayed closed (review round 80, Gemini 2).
    expect(ctx?.dismissed).toBe(true);
    expect(ctx?.endReason).toBeNull();
    await act(async () => { answer(endedAtHour()); await Promise.resolve(); });
    await flush();
    expect(ctx?.dismissed).toBe(true);
    expect(ctx?.endReason).toBeNull();
  });

  // New (review round 76, Gemini 3 and 5): a call was started before the engine moved on from the last one's removal; the
  // last call's row read, answering then, gives the new call neither its reason nor its tone. Control: the removal test
  // above, nothing started, shows the hour. Test changed (review round 77, Codex 2): the old call's plain end is held
  // first, so the tone is reachable and its assertion can fail.
  it('a row read answering after a new call was started gives that call nothing', async () => {
    let answer: (v: unknown) => void = () => {};
    h.getCall.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    const view = await joinCall7();
    engineTo(view, 'failed', 'removed');
    await flush();
    await act(async () => { h.flowDeps?.quietEnd(endedUnknown()); });
    await act(async () => { await ctx?.start('c2'); });
    await act(async () => { answer(endedAtHour()); await Promise.resolve(); });
    await flush();
    expect(h.announced).not.toHaveBeenCalled();
    expect(ctx?.endReason).toBeNull();
  });

  // New (review round 75, Gemini 1, Codex 1): a removal is a server end, so a plain end the flow hands over then is held
  // for the row read, in either order, and the hour it finds is shown. Control: the round 71 held tests above ('ended').
  it.each(['failed first', 'leaving first'] as const)('a plain end with the engine removed (%s) waits for the row read', async (order) => {
    let answer: (v: unknown) => void = () => {};
    h.getCall.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    const view = await joinCall7();
    engineTo(view, order === 'failed first' ? 'failed' : 'leaving', order === 'failed first' ? 'removed' : null);
    await flush();
    await act(async () => { h.flowDeps?.quietEnd(endedUnknown()); });
    if (order === 'leaving first') engineTo(view, 'failed', 'removed');
    await flush();
    expect(h.announced).not.toHaveBeenCalled();
    expect(h.call.leave).not.toHaveBeenCalled();
    await act(async () => { answer(endedAtHour()); await Promise.resolve(); });
    await flush();
    expect(h.announced.mock.calls).toEqual([['hour']]);
    expect(ctx?.endReason).toBe('hour');
    expect(h.call.leave).not.toHaveBeenCalled();
  });

  // New (review round 75, Codex 2): the row read found the hour, and the flow's plain end of that call comes only after
  // another call is connected: not said over it. Control: the round 69 test above, the same call still on, says the hour.
  it('a late plain end of a call whose hour is known is not said over the call taken up since', async () => {
    h.getCall.mockResolvedValue(endedAtHour());
    const view = await joinCall7();
    engineTo(view, 'failed', 'ended');
    await flush();
    expect(ctx?.endReason).toBe('hour');
    await passFor('call-8');
    engineTo(view, 'in-call', null);
    await act(async () => { h.flowDeps?.quietEnd(endedUnknown()); });
    await flush();
    expect(h.announced).not.toHaveBeenCalled();
  });

  // New (review round 74, Codex 2): a row read with no answer is given up at its deadline, and the held end is said and
  // closed. Control: before the deadline nothing is said. Test changed (round 75, Gemini 2, Codex 3): the read now never
  // settles, even when cancelled, so the wait must end by itself; its request is cancelled too.
  it('a held end whose row read never answers is said and closed at the read deadline', async () => {
    let seen: AbortSignal | null = null;
    h.getCall.mockImplementation((_id: unknown, signal: AbortSignal) => {
      seen = signal;
      return new Promise(() => {});
    });
    vi.useFakeTimers();
    try {
      const view = await joinCall7();
      engineTo(view, 'failed', 'ended');
      await flush();
      await act(async () => { h.flowDeps?.quietEnd(endedUnknown()); });
      await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS - 1); });
      expect(h.announced).not.toHaveBeenCalled();
      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      await flush();
      expect(h.announced.mock.calls).toEqual([[null]]);
      expect(h.call.leave).toHaveBeenCalled();
      expect(ctx?.dismissed).toBe(true);
      expect((seen as AbortSignal | null)?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  // New (review round 71, Gemini 2): a failure of the engine's own (its connection) has no row read to wait for, so a quiet
  // end then is said and closed at once. Control: the hour test above, a server end.
  it('a quiet end with no reason while the engine failed on its own is said and closed at once', async () => {
    const view = await joinCall7();
    engineTo(view, 'failed', 'connection_lost');
    await act(async () => { h.flowDeps?.quietEnd(endedUnknown()); });
    await flush();
    expect(h.announced.mock.calls).toEqual([[null]]);
    expect(h.call.leave).toHaveBeenCalled();
    expect(ctx?.dismissed).toBe(true);
  });

  it('control: a hang-up the flow knows of closes as usual while the engine shows its end', async () => {
    const view = await joinCall7();
    h.call.status = 'failed';
    h.call.failure = 'ended';
    view.rerender(<CallProvider><Probe /></CallProvider>);
    await flush();
    await act(async () => { h.flowDeps?.quietEnd(mapChatCallRow(rowInChat({ id: 'call-7', ended_at: '2026-01-01T00:30:00Z', end_reason: 'hung_up' }))); });
    await flush();
    expect(h.announced).toHaveBeenCalledWith('hung_up');
    expect(h.call.leave).toHaveBeenCalled();
    expect(ctx?.dismissed).toBe(true);
  });

  // New (review round 70, Gemini 3): another person signs in while the engine is still leaving; the end message is not
  // closed for them. Control: the test above, the same person, closes it.
  it('a quiet end whose leave lands after another person signed in does not close their message', async () => {
    // Every leave is held, the account change's own one too, and all land together after the change.
    const pending: (() => void)[] = [];
    h.call.leave.mockImplementation(() => new Promise<void>((resolve) => { pending.push(resolve); }));
    const view = await joinCall7();
    await act(async () => { h.flowDeps?.quietEnd(endedUnknown()); });
    expect(pending.length).toBe(1);
    h.auth.user = { id: 'u2' };
    view.rerender(<CallProvider><Probe /></CallProvider>);
    await flush();
    await act(async () => { pending.forEach((land) => land()); await Promise.resolve(); });
    await flush();
    expect(ctx?.dismissed).toBe(false);
  });

  // New (review round 69, Codex 2, Gemini 1): a hang-up the flow learnt of from its own row read leaves the chat's running
  // calls too. Control: 'a running row adds the call' above.
  it('the call a quiet end hands over leaves its chat\'s running calls', async () => {
    await joinCall7();
    await emit(rowInChat({ id: 'call-7' }));
    expect(ctx?.running.get('c1')?.id).toBe('call-7');
    act(() => h.flowDeps?.quietEnd(mapChatCallRow(rowInChat({ id: 'call-7', ended_at: '2026-01-01T00:30:00Z', end_reason: 'hung_up' }))));
    expect(ctx?.running.has('c1')).toBe(false);
  });
});

// Review round 10 (Codex 3): a hidden tab makes no requests (metered-services rule 3; only the call's own media connection
// is exempt). The end reason and the transcribing line are read when the tab is shown, not while it is hidden.
describe('P1711 call provider: hidden tab', () => {
  const setHidden = (hidden: boolean) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
  };
  afterEach(() => setHidden(false));
  const endWhile = async (hidden: boolean) => {
    const pass = await import('@/lib/calls/call-pass');
    const useCallMod = await import('@/lib/calls/use-call');
    vi.mocked(pass.requestCallPass).mockResolvedValue({ ok: true, pass: { callId: 'call-8' } } as never);
    let deps: { requestPass: (id: string, s: AbortSignal) => Promise<unknown> } | null = null;
    vi.spyOn(useCallMod, 'useCall').mockImplementation(((d: never) => {
      deps = d;
      return { ...h.call };
    }) as never);
    const view = mount();
    await act(async () => { await deps?.requestPass('c1', new AbortController().signal); });
    setHidden(hidden);
    h.call.status = 'failed';
    h.call.failure = 'ended';
    view.rerender(<CallProvider><Probe /></CallProvider>);
    await flush();
  };
  it('a server end while hidden reads the reason only when the tab is shown, once', async () => {
    await endWhile(true);
    expect(h.getCall).not.toHaveBeenCalled();
    setHidden(false);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await flush();
    expect(h.getCall).toHaveBeenCalledTimes(1);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(h.getCall).toHaveBeenCalledTimes(1);
  });
  it('control: a server end while visible reads it at once', async () => {
    await endWhile(false);
    expect(h.getCall).toHaveBeenCalledWith('call-8', expect.any(AbortSignal)); // test changed (round 74, Codex 2): the read's deadline signal
  });
  it('the transcribing line is not read while hidden; control: it is read at once while visible', async () => {
    const read = lineRead;
    read.mockClear();
    setHidden(true);
    h.call.status = 'in-call';
    const view = mount();
    await act(async () => { await ctx?.start('c1'); });
    view.rerender(<CallProvider><Probe /></CallProvider>);
    await flush();
    expect(read).not.toHaveBeenCalled();
    view.unmount();
    setHidden(false);
    mount();
    await act(async () => { await ctx?.start('c1'); });
    await flush();
    // Changed in review round 3 (Codex 2): the call's read now asks for a failure to reject, so it is not taken as "nobody".
    // Changed in review round 34 (Codex 2): the read also carries the signal that cancels it; the rejecting read is unchanged.
    expect(read).toHaveBeenCalledWith('c1', expect.objectContaining({ throwOnError: true, signal: expect.any(AbortSignal) }));
  });
});

// Review round 3 (Codex 2): a failed read of the transcribing line is not an answer. The end-of-call notice takes the first
// answer as "was the partner already transcribing", so a failure read as "nobody" would announce a stop the call never caused.
describe('P1711 call provider: a failed read of the transcribing line', () => {
  const inCall = async () => {
    h.call.status = 'idle';
    const view = mount();
    await act(async () => { await ctx?.start('c1'); });
    h.call.status = 'in-call';
    view.rerender(<CallProvider><Probe /></CallProvider>);
    await flush();
  };
  it('leaves the line unread (undefined), not "nobody"', async () => {
    lineRead.mockClear().mockRejectedValueOnce(new Error('offline'));
    await inCall();
    expect(lineRead).toHaveBeenCalledTimes(1);
    expect(ctx?.live).toBeUndefined();
  });
  // Changed (review round 33, Codex 1): replaces round 4's 'an older read answering after a newer one does not replace it'.
  // Reads no longer overlap: a poll while a read is out sends nothing, so reads cannot pile up on a stalled connection.
  it('a poll while a read is still out sends no second read; the next poll after it answers does', async () => {
    const read = lineRead;
    let answerFirst: (v: unknown) => void = () => {};
    read.mockClear().mockImplementationOnce(() => new Promise((r) => { answerFirst = r as (v: unknown) => void; }) as never);
    const newer = { starterName: 'Alex', iAmRecording: false };
    read.mockResolvedValueOnce(newer as never);
    await inCall();
    await act(async () => { h.pollRead?.(); });
    await flush();
    expect(read, 'not doubled while the first is out').toHaveBeenCalledTimes(1);
    await act(async () => { answerFirst(null); });
    await flush();
    expect(ctx?.live).toBeNull();
    await act(async () => { h.pollRead?.(); });
    await flush();
    expect(read).toHaveBeenCalledTimes(2);
    expect(ctx?.live).toEqual(newer);
  });
  // New (review round 33, Codex 1): a read that never answers is given up after its deadline (10 s), so the next poll reads.
  it('a read that never answers is given up, and the next poll reads again', async () => {
    const read = lineRead;
    read.mockClear().mockImplementationOnce(() => new Promise(() => {}) as never);
    // Fake timers before the call starts: the read that never answers is the first one, and its deadline starts with it.
    vi.useFakeTimers();
    try {
      await inCall();
      await act(async () => { h.pollRead?.(); });
      expect(read, 'not doubled inside the deadline').toHaveBeenCalledTimes(1);
      await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
      await act(async () => { h.pollRead?.(); });
      expect(read, 'read again once the first is given up').toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
  // New (review round 34, Codex 1 and Gemini 3): a call event re-reads at once, and the read still open is cancelled first,
  // so call events during a stalled read never leave more than one request open.
  it('a call event while a read is open cancels that read before the fresh one', async () => {
    const read = lineRead;
    const signals: Array<AbortSignal | undefined> = [];
    read.mockClear().mockImplementation(((_id: string, opts?: { signal?: AbortSignal }) => {
      signals.push(opts?.signal);
      return new Promise(() => {});
    }) as never);
    try {
      await inCall();
      expect(read).toHaveBeenCalledTimes(1);
      emit(rowInChat({ id: 'call-1' }));
      await flush();
      expect(read, 'the call event re-reads').toHaveBeenCalledTimes(2);
      expect(signals[0]?.aborted, 'the stalled read is cancelled').toBe(true);
      expect(signals[1]?.aborted).toBe(false);
    } finally {
      read.mockReset().mockResolvedValue(null);
    }
  });
  it('control: a read that answers nobody gives null', async () => {
    lineRead.mockClear().mockResolvedValueOnce(null);
    await inCall();
    expect(ctx?.live).toBeNull();
  });
});

// Review round 11 (Codex 4): the chat's own panel reads the transcribing line while it is on screen and the bar is hidden
// there, so the provider does not read it as well. Control: the panel goes, the provider reads.
describe('P1711 call provider: one reader for the transcribing line', () => {
  it("no read while the call's chat shows its panel; one read once the panel goes", async () => {
    const read = lineRead;
    read.mockClear();
    h.call.status = 'idle';
    const view = mount();
    act(() => { ctx?.showPanel('c1', true); });
    await act(async () => { await ctx?.start('c1'); });
    h.call.status = 'in-call';
    view.rerender(<CallProvider><Probe /></CallProvider>);
    await flush();
    expect(read).not.toHaveBeenCalled();
    act(() => { ctx?.showPanel('c1', false); });
    await flush();
    expect(read).toHaveBeenCalledTimes(1);
  });
});

// Review round 14 (Opus M1): a new account in the same tab (a sign-in link opened while signed in) never passes through
// "signed out", so the guards key on the account, not on signed-in. Controls: the sign-out tests above.
describe('P1711 call provider: another account signs in', () => {
  it('the call is left, its chat forgotten, and the known running calls cleared', async () => {
    const view = mount();
    await act(async () => { await ctx?.start('c1'); });
    await emit(row());
    expect(ctx?.running.get('c1')?.id).toBe('call-1');
    h.call.status = 'in-call';
    view.rerender(<CallProvider><Probe /></CallProvider>);
    h.auth.user = { id: 'u2' };
    view.rerender(<CallProvider><Probe /></CallProvider>);
    await flush();
    expect(h.call.leave).toHaveBeenCalledTimes(1);
    expect(ctx?.lastConversationId).toBeNull();
    expect(ctx?.running.size).toBe(0);
  });
  it('a switch still waiting on the old call\'s leave does not join', async () => {
    const leaving: Array<() => void> = [];
    h.call.leave.mockImplementation(() => new Promise<void>((resolve) => { leaving.push(resolve); }));
    h.call.status = 'in-call';
    const view = mount();
    let switching: Promise<void> | undefined;
    await act(async () => { switching = ctx?.start('c2'); await vi.waitFor(() => expect(leaving).toHaveLength(1)); }); // past P1799's recording read
    h.auth.user = { id: 'u2' };
    view.rerender(<CallProvider><Probe /></CallProvider>);
    await act(async () => { leaving.forEach((r) => r()); await switching; });
    expect(h.call.join).not.toHaveBeenCalled();
  });
  // Review round 15 (Gemini 1, Codex 4): the previous account's end message, and a read of it still pending, never reach
  // the next account. In the app this change remounts the provider (p1711-call-provider-remount); this is the same
  // instance, kept as defence in depth.
  it('the previous account\'s end message is cleared, and a read still pending is dropped', async () => {
    const pass = await import('@/lib/calls/call-pass');
    const useCallMod = await import('@/lib/calls/use-call');
    vi.mocked(pass.requestCallPass).mockResolvedValue({ ok: true, pass: { callId: 'call-9' } } as never);
    let deps: { requestPass: (id: string, s: AbortSignal) => Promise<unknown> } | null = null;
    vi.spyOn(useCallMod, 'useCall').mockImplementation(((d: never) => {
      deps = d;
      return { ...h.call };
    }) as never);
    let answer: (v: unknown) => void = () => {};
    h.getCall.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    const view = mount();
    await act(async () => { await deps?.requestPass('c1', new AbortController().signal); });
    act(() => ctx?.dismiss());
    h.call.status = 'failed';
    h.call.failure = 'ended';
    view.rerender(<CallProvider><Probe /></CallProvider>);
    await flush();
    expect(h.getCall).toHaveBeenCalledWith('call-9', expect.any(AbortSignal)); // test changed (round 74, Codex 2): the read's deadline signal
    h.auth.user = { id: 'u2' };
    view.rerender(<CallProvider><Probe /></CallProvider>);
    await act(async () => { answer(mapChatCallRow({ ...rowInChat({ id: 'call-9', ended_at: '2026-01-01T01:05:00Z', end_reason: 'hour' }) })); });
    await flush();
    expect(ctx?.endReason).toBeNull();
    expect(ctx?.dismissed).toBe(false);
    expect(h.getCall).toHaveBeenCalledTimes(1);
  });
  it('control: the same account re-rendering leaves nothing', async () => {
    h.call.status = 'in-call';
    const view = mount();
    h.auth.user = { id: 'u1' };
    view.rerender(<CallProvider><Probe /></CallProvider>);
    await flush();
    expect(h.call.leave).not.toHaveBeenCalled();
  });
});

describe('P1711 call provider: signed out', () => {
  // Review round 15 (Gemini 2): nobody signed in has no call to start, so nothing is announced (a recording elsewhere is
  // not stopped) and nothing joins.
  it('start does nothing', async () => {
    h.auth.user = null;
    mount();
    await act(async () => { await ctx?.start('c1'); });
    expect(h.announce).not.toHaveBeenCalled();
    expect(h.call.join).not.toHaveBeenCalled();
  });
  it('running is empty and emitted rows are ignored', async () => {
    h.auth.user = null;
    mount();
    await emit(row());
    expect(ctx?.running.size).toBe(0);
  });
});
