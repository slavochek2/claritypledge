/**
 * @file p1711-call-provider-room-start.test.tsx
 * @description P1711 review round 1 (Codex 9): a group or event call the person starts ends their direct call and
 * withdraws a ring still going out, before the engine joins the new call. Through the real CallProvider, with the direct
 * flow, the engine hook, auth and the mic owner mocked. The control: the direct flow's own connect (an answered ring) is
 * not hung up by the join it makes.
 */
import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeDirect } from './helpers/p1711-call-fakes';

const h = vi.hoisted(() => ({
  order: [] as string[],
  join: vi.fn(),
  leave: vi.fn(),
  status: 'idle' as string,
  direct: null as null | Record<string, unknown>,
  deps: null as null | { connect: (id: string, opts?: { muted?: boolean }) => Promise<void> },
}));

vi.mock('@/auth', () => ({ useAuth: () => ({ user: { id: 'u1' }, session: { user: { id: 'u1' }, access_token: 't' } }) }));
vi.mock('@/lib/calls/use-call', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/calls/use-call')>()),
  useCall: () => ({ status: h.status, failure: null, place: { room: null, session: null, seat: 0 }, moving: null, join: h.join, leave: h.leave, muted: false, cameraOn: false, toggleMute: vi.fn(), toggleCamera: vi.fn(), tiles: [] }),
}));
vi.mock('@/lib/audio/mic-owner', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/audio/mic-owner')>()),
  announceCallStarting: vi.fn(),
  setCallHoldsMic: vi.fn(),
}));
vi.mock('@/lib/visible-poll', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/visible-poll')>()),
  startVisiblePoll: () => () => {},
}));
vi.mock('@/app/data/chat-live-transcription', () => ({ getChatLiveTranscription: vi.fn().mockResolvedValue(null) }));
vi.mock('@/app/data/chat-calls', async (importActual) => ({
  ...(await importActual<typeof import('@/app/data/chat-calls')>()),
  getRunningCall: vi.fn().mockResolvedValue(null),
  getCall: vi.fn().mockResolvedValue(null),
}));
vi.mock('@/app/contexts/use-direct-call-flow', () => ({
  useDirectCallFlow: (deps: NonNullable<typeof h.deps>) => {
    h.deps = deps;
    return h.direct;
  },
}));
vi.mock('@/app/contexts/use-ring-signals', () => ({ useRingSignals: () => undefined }));
vi.mock('@/app/data/call-recordings', async (importActual) => ({
  ...(await importActual<typeof import('@/app/data/call-recordings')>()),
  getLiveRecording: vi.fn().mockResolvedValue(null),
}));

import { CallProvider } from '@/app/contexts/call-provider';
import { useRoomCall, type CallContextValue } from '@/app/contexts/call-context';
import { whileSigningOut } from '@/app/data/before-sign-out';
import { getLiveRecording } from '@/app/data/call-recordings';
import { getRunningCall, type ChatCall } from '@/app/data/chat-calls';
import { readBreakout } from '@/lib/calls/breakout';
import { fireEvent, screen, waitFor } from '@testing-library/react';

let ctx: CallContextValue | null = null;
function Probe() {
  ctx = useRoomCall();
  return null;
}

beforeEach(() => {
  h.order.length = 0;
  h.status = 'idle';
  h.join.mockReset().mockImplementation(async () => { h.order.push('join'); });
  h.leave.mockReset().mockImplementation(async () => { h.order.push('leave'); });
  h.direct = { ...fakeDirect({
    closeOutgoing: vi.fn(() => { h.order.push('closeOutgoing'); }),
    hangUpDirect: vi.fn(() => { h.order.push('hangUpDirect'); }),
    // P1793: a group start leaves the direct call as Leave does (it ends it for both only when nobody else is in it).
    leaveDirect: vi.fn(() => { h.order.push('leaveDirect'); return 'left' as const; }),
  }) };
  ctx = null;
});

describe('P1711 CallProvider: a group start ends the direct call first', () => {
  // Test changed (P1793): switching to a group call leaves the direct call (leaveDirect) instead of hanging it up.
  it('start withdraws a ring and leaves the direct call, then joins the group call', async () => {
    render(<CallProvider><Probe /></CallProvider>);
    await act(async () => { await ctx?.start('group-1'); });
    expect(h.order).toEqual(['closeOutgoing', 'leaveDirect', 'join']);
    // P1920 D3: the direct call is left by a switch, which ends it for both
    expect(h.direct?.leaveDirect).toHaveBeenCalledTimes(1);
    expect(h.direct?.leaveDirect).toHaveBeenCalledWith('switch');
  });

  // New (P1920 D3): the switch leaves the one-on-one only once the recording notice is passed.
  it('a group call already recording: Join leaves the direct call by a switch after the notice; declining the notice keeps the one-on-one', async () => {
    vi.mocked(getLiveRecording).mockResolvedValueOnce({ id: 'rec-1' } as never);
    const view = render(<CallProvider><Probe /></CallProvider>);
    let done: Promise<void> = Promise.resolve();
    act(() => { done = ctx!.start('group-1'); });
    await screen.findByTestId('record-join-notice');
    expect(h.direct?.leaveDirect).not.toHaveBeenCalled(); // not before the notice is answered
    fireEvent.click(screen.getByTestId('record-join-join'));
    await act(async () => { await done; });
    expect(h.direct?.leaveDirect).toHaveBeenCalledTimes(1);
    expect(h.direct?.leaveDirect).toHaveBeenCalledWith('switch');
    expect(h.order).toEqual(['closeOutgoing', 'leaveDirect', 'join']);
    view.unmount();
  });
  it("a group call already recording: Leave in the notice neither switches nor leaves the direct call, and joins nothing", async () => {
    vi.mocked(getLiveRecording).mockResolvedValueOnce({ id: 'rec-1' } as never);
    render(<CallProvider><Probe /></CallProvider>);
    let done: Promise<void> = Promise.resolve();
    act(() => { done = ctx!.start('group-1'); });
    fireEvent.click(await screen.findByTestId('record-join-leave'));
    await act(async () => { await done; });
    // Review round 1 (GLM 4): nothing at all reaches the direct call, not a 'decline' either.
    expect(h.direct?.leaveDirect).not.toHaveBeenCalled();
    expect(h.order).toEqual([]);
  });

  // Review round 5n (Opus 3): a group or event Join pressed while a sign-out from this tab is under way does nothing, as
  // Call and Accept do: its pass would be issued in a login about to be deleted. The test above is the control.
  it('start during a sign-out does nothing; once it settles, start joins', async () => {
    render(<CallProvider><Probe /></CallProvider>);
    let settle: () => void = () => {};
    const signingOut = whileSigningOut(() => new Promise<void>((r) => { settle = r; }));
    await act(async () => { await ctx?.start('group-1'); });
    expect(h.order).toEqual([]);
    settle();
    await signingOut;
    await act(async () => { await ctx?.start('group-1'); });
    expect(h.order).toEqual(['closeOutgoing', 'leaveDirect', 'join']);
  });

  // Review round 1 (Codex 12): the shared ring entry meets the header's device rule, whatever surface pressed it.
  it('ring on an iPhone does nothing; on a desktop it rings', async () => {
    const ringSpy = vi.fn();
    h.direct = { ...h.direct, ring: ringSpy };
    const ua = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)');
    try {
      render(<CallProvider><Probe /></CallProvider>);
      act(() => ctx?.ring('dm-1', false));
      expect(ringSpy).not.toHaveBeenCalled();
    } finally {
      ua.mockRestore();
    }
    act(() => ctx?.ring('dm-1', false));
    // Review round 5g (Gemini 5): the ring now also takes the dictation stop, run only once the ring goes ahead. The test
    // still checks that the chat and the call kind are passed; the third argument is that callback.
    expect(ringSpy).toHaveBeenCalledWith('dm-1', false, expect.any(Function));
  });

  it("control: the direct flow's own connect joins without hanging anything up", async () => {
    render(<CallProvider><Probe /></CallProvider>);
    await act(async () => { await h.deps?.connect('dm-1', { muted: false }); });
    expect(h.order).toEqual(['join']);
  });
});

// Review round 3 (Opus 1, Opus 2): the "already in this chat's call" guards hold only for that same call. A call still
// leaving, or a new direct call in the same chat (called back at once), is a new call: the old one is left, then joined.
describe('P1711 CallProvider: a new call in the same chat', () => {
  const at = async (status: string, view: ReturnType<typeof render>) => {
    h.status = status;
    view.rerender(<CallProvider><Probe /></CallProvider>);
  };
  it('Opus 1: a new direct call accepted while the last one in this chat is still leaving is joined after the leave', async () => {
    const view = render(<CallProvider><Probe /></CallProvider>);
    await act(async () => { await h.deps?.connect('dm-1', { callId: 'X' } as never); });
    await at('leaving', view);
    h.order.length = 0;
    await act(async () => { await h.deps?.connect('dm-1', { callId: 'Y' } as never); });
    expect(h.order).toEqual(['leave', 'join']);
  });
  it('Opus 1: a different direct call in the chat whose call I am in leaves that one, then joins', async () => {
    const view = render(<CallProvider><Probe /></CallProvider>);
    await act(async () => { await h.deps?.connect('dm-1', { callId: 'X' } as never); });
    await at('in-call', view);
    h.order.length = 0;
    await act(async () => { await h.deps?.connect('dm-1', { callId: 'Y' } as never); });
    expect(h.order).toEqual(['leave', 'join']);
  });
  it('control: the same direct call again joins nothing', async () => {
    const view = render(<CallProvider><Probe /></CallProvider>);
    await act(async () => { await h.deps?.connect('dm-1', { callId: 'X' } as never); });
    await at('in-call', view);
    h.order.length = 0;
    await act(async () => { await h.deps?.connect('dm-1', { callId: 'X' } as never); });
    expect(h.order).toEqual([]);
  });
  it('Opus 2: Call pressed in a chat whose call is still leaving rings again', async () => {
    const ringSpy = vi.fn();
    h.direct = { ...h.direct, ring: ringSpy };
    const view = render(<CallProvider><Probe /></CallProvider>);
    await act(async () => { await ctx?.start('dm-1'); });
    await at('leaving', view);
    act(() => ctx?.ring('dm-1', false));
    // Review round 5g (Gemini 5): third argument is the dictation stop the ring runs once it goes ahead.
    expect(ringSpy).toHaveBeenCalledWith('dm-1', false, expect.any(Function));
  });
  // Added in review round 5i (Opus F2): a new test, no existing assertion changed. Call pressed in another chat while my
  // ring is still going out did nothing (a new ring waits until that one is cancelled); it now opens my ring's screen.
  it('Opus F2: Call pressed in another chat while my ring is going out opens that ring, and rings nobody', () => {
    const ringSpy = vi.fn();
    h.direct = { ...h.direct, ring: ringSpy, outgoing: { conversationId: 'dm-1', video: false, callId: 'c1', phase: 'ringing', refusal: null } };
    render(<CallProvider><Probe /></CallProvider>);
    expect(ctx?.screenOpen).toBe(false);
    act(() => ctx?.ring('dm-2', false));
    expect(ringSpy).not.toHaveBeenCalled();
    expect(ctx?.screenOpen).toBe(true);
  });
  it('control: a ring of mine already refused does not hold Call back in another chat', () => {
    const ringSpy = vi.fn();
    h.direct = { ...h.direct, ring: ringSpy, outgoing: { conversationId: 'dm-1', video: false, callId: null, phase: 'refused', refusal: 'refused' } };
    render(<CallProvider><Probe /></CallProvider>);
    act(() => ctx?.ring('dm-2', false));
    expect(ringSpy).toHaveBeenCalledWith('dm-2', false, expect.any(Function));
  });
  it('control: Call pressed in a chat whose call is open rings nobody', async () => {
    const ringSpy = vi.fn();
    h.direct = { ...h.direct, ring: ringSpy };
    const view = render(<CallProvider><Probe /></CallProvider>);
    await act(async () => { await ctx?.start('dm-1'); });
    await at('in-call', view);
    act(() => ctx?.ring('dm-1', false));
    expect(ringSpy).not.toHaveBeenCalled();
  });
});

describe('P1799 x P1793: Leave in the recording notice of a direct call', () => {
  // Review r4 (Opus 1): the notice shows only for a call someone is recording, so Leave there must not end it for them.
  it('leaves the direct call (it goes on for the other person) and never hangs it up', async () => {
    vi.mocked(getLiveRecording).mockResolvedValueOnce({ id: 'rec-1' } as never);
    render(<CallProvider><Probe /></CallProvider>);
    let done: Promise<void> = Promise.resolve();
    act(() => { done = h.deps!.connect('dm-1'); });
    fireEvent.click(await screen.findByTestId('record-join-leave'));
    await act(async () => { await done; });
    expect(h.order).toEqual(['leaveDirect']);
    // P1920: this Leave is a 'decline' (P1793's rule), never a hang-up or a switch
    expect(h.direct?.leaveDirect).toHaveBeenCalledWith('decline');
    await waitFor(() => expect(screen.queryByTestId('record-join-notice')).toBeNull());
  });

  it('Join goes ahead and joins (the control)', async () => {
    vi.mocked(getLiveRecording).mockResolvedValueOnce({ id: 'rec-1' } as never);
    render(<CallProvider><Probe /></CallProvider>);
    let done: Promise<void> = Promise.resolve();
    act(() => { done = h.deps!.connect('dm-1'); });
    fireEvent.click(await screen.findByTestId('record-join-join'));
    await act(async () => { await done; });
    expect(h.order).toEqual(['join']);
  });
});

describe('P1908: pressed right after a refresh, before the chat knows of its call', () => {
  const at = new Date(Date.now() - 60_000).toISOString();
  const running = {
    id: 'k1', conversationId: 'c1', endedAt: null,
    breakout: readBreakout({
      session: 's1', rev: 4, open: true, at, opened_at: at, close_at: null, host: 'h', rooms: [{ id: 'r1', name: 'Red', root: 'm1' }],
      people: { u1: { assigned: 'r1', current: 'r1', present: true, prompt: false, seat: 1 } }, help: [],
    }),
  } as unknown as ChatCall;
  const press = async () => {
    let answer: (c: ChatCall | null) => void = () => undefined;
    vi.mocked(getRunningCall).mockImplementationOnce(() => new Promise((r) => { answer = r; }));
    render(<CallProvider><Probe /></CallProvider>);
    act(() => { ctx!.readChat('c1'); });
    let started: Promise<void> = Promise.resolve();
    await act(async () => { started = ctx!.start('c1'); await vi.advanceTimersByTimeAsync(50); });
    return { answer, started };
  };
  beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); });
  afterEach(() => { vi.useRealTimers(); });

  it('waits for the read that is out, then goes back to the room, with no second read', async () => {
    vi.mocked(getRunningCall).mockClear();
    const p = await press();
    expect(h.join).not.toHaveBeenCalled();
    await act(async () => { p.answer(running); await p.started; });
    expect(h.join).toHaveBeenCalledExactlyOnceWith('c1', { room: 'r1', roomOf: 'k1' });
    expect(getRunningCall).toHaveBeenCalledTimes(1);
  });
  it('a read that does not answer holds the join for two seconds at most', async () => {
    const p = await press();
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); await p.started; });
    expect(h.join).toHaveBeenCalledExactlyOnceWith('c1', undefined);
  });
  it('Leave pressed while it waits: nothing is joined', async () => {
    const p = await press();
    await act(async () => { await ctx!.leave(); p.answer(running); await p.started; });
    expect(h.join).not.toHaveBeenCalled();
  });
});
