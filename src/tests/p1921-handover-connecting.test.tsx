/**
 * @file p1921-handover-connecting.test.tsx
 * @description P1921: a call accepted on the phone's own call screen shows as connecting on the page, never as ringing
 * again. A: the incoming layer's rendering. B: the flow's hand-over states (use-call-handover.ts) through
 * useDirectCallFlow. C: use-store-app-call.ts confirming the marker at once.
 */
import { act, cleanup, render, renderHook, screen, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallContextValue } from '@/app/contexts/call-context';
import type { Incoming } from '@/app/contexts/use-direct-call-flow';
import type { HandoverView } from '@/app/contexts/use-call-handover';
import type { ChatCall, MineCall } from '@/app/data/chat-calls';

const h = vi.hoisted(() => ({
  ctx: { value: null as unknown },
  server: new Map<string, unknown>(),
  listeners: new Set<(call: unknown) => void>(),
  ringCall: vi.fn(),
  respondCall: vi.fn(),
  respondCallOnUnload: vi.fn(),
  acquireMic: vi.fn(),
  getCall: vi.fn(),
}));

vi.mock('@/app/contexts/offline-status-context', async (importActual) => ({
  ...(await importActual<typeof import('@/app/contexts/offline-status-context')>()),
  useOfflineStripShown: () => false,
}));
vi.mock('@/app/contexts/call-context', async (importActual) => ({
  ...(await importActual<typeof import('@/app/contexts/call-context')>()),
  useRoomCall: () => h.ctx.value as CallContextValue | null,
}));
vi.mock('@/lib/calls/call-notify', () => ({ notifyPermission: () => 'granted', askNotifications: vi.fn() }));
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

import { IncomingCall } from '@/app/components/calls/IncomingCall';
import { ChatContext } from '@/app/pages/chat/chat-state';
import { CALL_SCREEN_COPY, INCOMING_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { useDirectCallFlow } from '@/app/contexts/use-direct-call-flow';
import { useStoreAppCall } from '@/app/contexts/use-store-app-call';
import { __resetStoreAppForTests } from '@/lib/store-app';
import { confirmHandover, endHandover, handedOverCall, takeAnswerMarker, __resetHandoverForTests } from '@/lib/store-app-calls';
import { chatCallRow, fakeCtx, fakeDirect } from './helpers/p1711-call-fakes';
import { runBeforeSignOut } from '@/app/data/before-sign-out';

const CALL = '11111111-1111-4111-8111-111111111111';
const CONV = '33333333-3333-4333-8333-333333333333';
type W = { Capacitor?: unknown };
type Shell = Record<string, ReturnType<typeof vi.fn>>;

function installApp(over: Shell = {}): Shell {
  const shell: Shell = {
    setAccount: vi.fn(async () => ({})),
    setReceiveCalls: vi.fn(async () => ({})),
    openCallSetting: vi.fn(async () => {}),
    callState: vi.fn(async () => {}),
    confirmAnswer: vi.fn(async () => ({ ok: true })),
    getInfo: vi.fn(async () => ({})),
    addListener: vi.fn(async () => ({ remove: vi.fn() })),
    ...over,
  };
  (window as unknown as W).Capacitor = { isNativePlatform: () => true, Plugins: { StoreShell: shell } };
  __resetStoreAppForTests();
  return shell;
}
const openAnswer = (call = CALL) => history.replaceState(null, '', `/chats/c/${CONV}#answer=${call}`);

afterEach(() => {
  cleanup();
  __resetHandoverForTests();
  vi.useRealTimers();
  delete (window as unknown as W).Capacitor;
  history.replaceState(null, '', '/');
  h.ctx.value = null;
});

// ---------------------------------------------------------------- A: rendering
const incoming = (over: Partial<Incoming> = {}): Incoming => ({
  callId: 'call1', conversationId: 'c1', video: false, callerName: 'Alex', callerAvatarUrl: null,
  noticeOnly: false, answering: false, micBlocked: false, ...over,
});
const handoverView = (over: Partial<HandoverView> = {}): HandoverView => ({
  callId: 'call1', conversationId: 'c1', video: false, callerName: 'Alex', callerAvatarUrl: null, ...over,
});

describe('P1921 IncomingCall rendering', () => {
  it('a handed-over call that is also the incoming call shows Connecting, with only Leave', () => {
    const direct = fakeDirect({ incoming: incoming({ answering: true }), handover: handoverView() });
    h.ctx.value = fakeCtx({ direct });
    render(<IncomingCall />);
    expect(screen.queryByTestId('incoming-accept')).toBeNull();
    expect(screen.queryByTestId('incoming-decline')).toBeNull();
    expect(screen.queryByText(INCOMING_COPY.audio)).toBeNull();
    expect(screen.queryByTestId('call-rings')).toBeNull();
    const card = screen.getByTestId('incoming-connecting');
    expect(card.textContent).toContain('Alex');
    expect(card.textContent).toContain(CALL_SCREEN_COPY.connecting);
    fireEvent.click(screen.getByRole('button', { name: CALL_SCREEN_COPY.leave }));
    expect(direct.giveUpHandover).toHaveBeenCalledTimes(1);
  });

  it('with no caller name, the chat list names the caller', () => {
    h.ctx.value = fakeCtx({ direct: fakeDirect({ handover: handoverView({ callerName: null, conversationId: 'convA' }) }) });
    const chats = [{ conversationId: 'convA', kind: 'dm', other: { name: 'Ann' } }];
    render(
      <ChatContext.Provider value={{ chats } as never}>
        <IncomingCall />
      </ChatContext.Provider>,
    );
    const card = screen.getByTestId('incoming-connecting');
    expect(card.textContent).toContain('Ann');
    expect(card.textContent).toContain(CALL_SCREEN_COPY.connecting);
  });

  it('with neither the call nor the chat list knowing the caller, a neutral name shows', () => {
    h.ctx.value = fakeCtx({ direct: fakeDirect({ handover: handoverView({ callerName: null, conversationId: null }) }) });
    render(<IncomingCall />);
    const card = screen.getByTestId('incoming-connecting');
    expect(card.textContent).toContain(INCOMING_COPY.who(null));
    expect(card.textContent).toContain(CALL_SCREEN_COPY.connecting);
  });

  it('review: while the app has not confirmed the hand-over, that call shows no Accept at all', () => {
    h.ctx.value = fakeCtx({ direct: fakeDirect({ incoming: incoming({ answering: true }), handoverPending: 'call1' }) });
    render(<IncomingCall />);
    expect(screen.queryByTestId('incoming-accept')).toBeNull();
    expect(screen.queryByText(INCOMING_COPY.audio)).toBeNull();
    expect(screen.queryByTestId('incoming-connecting')).toBeNull();
  });

  it('control: a pending hand-over of another call leaves this call its Accept', () => {
    h.ctx.value = fakeCtx({ direct: fakeDirect({ incoming: incoming(), handoverPending: 'callOther' }) });
    render(<IncomingCall />);
    expect(screen.getByTestId('incoming-accept')).toBeTruthy();
  });

  it('a different call ringing in keeps its own Accept and Decline', () => {
    h.ctx.value = fakeCtx({ direct: fakeDirect({ incoming: incoming({ callId: 'callB' }), handover: handoverView({ callId: 'callA' }) }) });
    render(<IncomingCall />);
    expect(screen.getByTestId('incoming-accept')).toBeTruthy();
    expect(screen.getByTestId('incoming-decline')).toBeTruthy();
    expect(screen.queryByTestId('incoming-connecting')).toBeNull();
  });

  it('control: no hand-over shows the ordinary card', () => {
    h.ctx.value = fakeCtx({ direct: fakeDirect({ incoming: incoming() }) });
    render(<IncomingCall />);
    expect(screen.getByTestId('incoming-accept')).toBeTruthy();
    expect(screen.getByTestId('incoming-decline')).toBeTruthy();
    expect(screen.queryByTestId('incoming-connecting')).toBeNull();
  });
});

// ---------------------------------------------------------------- B: the flow
const T0 = Date.parse('2026-11-25T10:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();
const stream = () => ({ getTracks: () => [{ stop: vi.fn() }], getAudioTracks: () => [{ enabled: true }] }) as unknown as MediaStream;
const state = (call: ChatCall) => ({ call, clockOffsetMs: 0 });
const ringingRow = (over: Partial<ChatCall> = {}) =>
  chatCallRow({ id: CALL, conversationId: CONV, startedBy: 'other', ringUntil: iso(T0 + 30_000), ...over });

const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
async function emit(call: ChatCall, caller?: Partial<MineCall>) {
  if (call.endedAt) h.server.delete(call.id);
  else h.server.set(call.id, { ...state(call), callerName: 'Alex', callerAvatarUrl: null, ...caller });
  await act(async () => { h.listeners.forEach((fn) => fn(call)); await vi.advanceTimersByTimeAsync(0); });
}
const sent = (action: string, id?: string) => h.respondCall.mock.calls.filter(([cid, a]) => a === action && (!id || cid === id));

function setup() {
  const d = {
    account: 'u1' as string | null,
    accessToken: 'token' as string | null,
    busy: false,
    connect: vi.fn().mockResolvedValue(undefined),
    leaveEngine: vi.fn().mockResolvedValue(undefined),
    endedByServer: vi.fn().mockResolvedValue(undefined),
    engineStatus: 'idle' as const,
    engineFailure: null,
    othersHere: false,
    turnCameraOn: vi.fn().mockResolvedValue(undefined),
    cameraOn: false,
    muted: false,
    toggleMute: vi.fn(),
    quietEnd: vi.fn(),
  };
  const view = renderHook(() => useDirectCallFlow(d));
  return { d, view, flow: () => view.result.current };
}

/** A hand-over the app confirmed, as the page reads it from the address. */
async function handOver() {
  installApp();
  openAnswer();
  expect(takeAnswerMarker()).toBe(CALL);
  confirmHandover(CALL);
  await flush();
}

describe('P1921 the flow shows a handed-over call as connecting', () => {
  let micDeferred: { resolve: (s: MediaStream | null) => void };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    h.server.clear();
    h.listeners.clear();
    h.ringCall.mockReset();
    h.respondCall.mockReset().mockImplementation((id: string, action: string) => {
      if (action === 'ringing') return Promise.resolve({ ok: true, status: 'ringing', state: state(ringingRow({ id, rangAt: iso(Date.now()) })) });
      if (action === 'accept') return Promise.resolve({ ok: true, status: 'answered', state: state(ringingRow({ id, rangAt: iso(T0), answeredAt: iso(Date.now()) })) });
      const endReason = action === 'decline' ? 'declined' : 'hung_up';
      return Promise.resolve({ ok: true, status: 'ended', state: state(ringingRow({ id, endedAt: iso(Date.now()), endReason })) });
    });
    h.respondCallOnUnload.mockReset();
    h.getCall.mockReset().mockResolvedValue(null);
    h.acquireMic.mockReset().mockImplementation(() => Promise.resolve(stream()));
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: () => Promise.resolve(stream()) } });
  });

  /** The microphone question stays open until the test answers it. */
  function holdMic() {
    h.acquireMic.mockImplementation(() => new Promise((resolve) => { micDeferred = { resolve }; }));
  }

  it('before the call list has the call, the hand-over shows from the marker alone', async () => {
    const s = setup();
    await handOver();
    expect(s.flow().handover).not.toBeNull();
    expect(s.flow().handover?.conversationId).toBe(CONV);
    expect(s.flow().handover?.callerName).toBeNull();
  });

  it('THE REGRESSION: pressing Accept while the microphone is asked keeps the connecting view; joining ends it', async () => {
    holdMic();
    const s = setup();
    await handOver();
    await emit(ringingRow());
    expect(s.flow().incoming?.callId).toBe(CALL);
    expect(s.flow().handover).not.toBeNull();
    act(() => s.flow().accept());
    await flush();
    expect(s.flow().handover).not.toBeNull();
    await act(async () => { micDeferred.resolve(stream()); await vi.advanceTimersByTimeAsync(10); });
    expect(sent('accept', CALL)).toHaveLength(1);
    expect(s.flow().handover).toBeNull();
    expect(s.d.connect).toHaveBeenCalled();
    expect(s.d.connect.mock.calls[0]).toContain(CONV);
  });

  it('a refused microphone ends the hand-over so the ordinary card shows its help', async () => {
    holdMic();
    const s = setup();
    await handOver();
    await emit(ringingRow());
    act(() => s.flow().accept());
    await flush();
    await act(async () => { micDeferred.resolve(null); await vi.advanceTimersByTimeAsync(10); });
    expect(s.flow().handover).toBeNull();
    expect(s.flow().incoming?.micBlocked).toBe(true);
  });

  it('P1940: a microphone refused earlier on the same call does not end a later hand-over of it', async () => {
    holdMic();
    const s = setup();
    await emit(ringingRow());
    act(() => s.flow().accept());
    await flush();
    await act(async () => { micDeferred.resolve(null); await vi.advanceTimersByTimeAsync(10); });
    expect(s.flow().incoming?.micBlocked).toBe(true);
    holdMic();
    await handOver();
    expect(s.flow().handover).not.toBeNull();
    act(() => s.flow().accept()); // what the app's answer (useStoreAppCall) does
    await flush();
    expect(s.flow().handover).not.toBeNull();
    await act(async () => { micDeferred.resolve(stream()); await vi.advanceTimersByTimeAsync(10); });
    expect(sent('accept', CALL)).toHaveLength(1);
    expect(s.flow().handover).toBeNull();
  });

  /** An in-app Accept of the call whose microphone is refused, before any hand-over. */
  async function refuseFirst() {
    holdMic();
    const s = setup();
    await emit(ringingRow());
    act(() => s.flow().accept());
    await flush();
    await act(async () => { micDeferred.resolve(null); await vi.advanceTimersByTimeAsync(10); });
    expect(s.flow().incoming?.micBlocked).toBe(true);
    return s;
  }

  it('P1940 review: after an earlier refusal, the call ending during Connecting ends the hand-over with the ended note', async () => {
    const s = await refuseFirst();
    await handOver();
    expect(s.flow().handover).not.toBeNull();
    await emit(ringingRow({ endedAt: iso(T0 + 1000), endReason: 'cancelled' }));
    expect(s.flow().handover).toBeNull();
    expect(s.flow().incomingClosed).toBe('ended');
  });

  it('P1940 review: a hand-over whose own Accept was refused does not end a second hand-over of the same call', async () => {
    holdMic();
    const s = setup();
    await handOver();
    await emit(ringingRow());
    act(() => s.flow().accept());
    await flush();
    await act(async () => { micDeferred.resolve(null); await vi.advanceTimersByTimeAsync(10); });
    expect(s.flow().handover).toBeNull();
    holdMic();
    await handOver();
    expect(s.flow().handover).not.toBeNull();
    act(() => s.flow().accept());
    await flush();
    await act(async () => { micDeferred.resolve(stream()); await vi.advanceTimersByTimeAsync(10); });
    expect(sent('accept', CALL)).toHaveLength(1);
    expect(s.flow().handover).toBeNull();
  });

  it('the call ending before any Accept ends the hand-over with the ended note', async () => {
    const s = setup();
    await handOver();
    await emit(ringingRow({ endedAt: iso(T0 + 1000), endReason: 'cancelled' }));
    expect(s.flow().handover).toBeNull();
    expect(s.flow().incomingClosed).toBe('ended');
  });

  it('the caller hung up before the page loaded (no event will come): the hand-over reads its call and ends', async () => {
    h.getCall.mockResolvedValue(ringingRow({ endedAt: iso(T0 - 1000), endReason: 'cancelled' }));
    const s = setup();
    await handOver();
    await flush();
    expect(h.getCall).toHaveBeenCalledWith(CALL, expect.anything());
    expect(s.flow().handover).toBeNull();
    expect(s.flow().incomingClosed).toBe('ended');
  });

  it('control: the call read still ringing leaves the hand-over connecting', async () => {
    h.getCall.mockResolvedValue(ringingRow());
    const s = setup();
    await handOver();
    await flush();
    expect(s.flow().handover).not.toBeNull();
    expect(s.flow().incomingClosed).toBeNull();
  });

  it('the call answered on another device ends the hand-over with the elsewhere note', async () => {
    const s = setup();
    await handOver();
    await emit(ringingRow({ rangAt: iso(T0), answeredAt: iso(T0 + 1000) }));
    expect(s.flow().handover).toBeNull();
    expect(s.flow().incomingClosed).toBe('elsewhere');
  });

  it('20 seconds with no call in the list: the end note', async () => {
    const s = setup();
    await handOver();
    await advance(20_000);
    expect(s.flow().handover).toBeNull();
    expect(s.flow().incomingClosed).toBe('ended');
  });

  it('control: a call ringing when the hand-over lapses stays ringing, with no note', async () => {
    const s = setup();
    await handOver();
    await emit(ringingRow());
    await advance(20_000);
    expect(s.flow().handover).toBeNull();
    expect(s.flow().incomingClosed).toBeNull();
    expect(s.flow().incoming?.callId).toBe(CALL);
  });

  it('review: the handed-over call waiting behind an older ringing call lapses with no false end note', async () => {
    const OLDER = '44444444-4444-4444-8444-444444444444';
    const s = setup();
    await handOver();
    await emit(ringingRow({ id: OLDER, startedAt: iso(T0 - 5000) }));
    await emit(ringingRow({ startedAt: iso(T0) }));
    expect(s.flow().incoming?.callId).toBe(OLDER);
    await advance(20_000);
    expect(s.flow().handover).toBeNull();
    expect(s.flow().incomingClosed).toBeNull();
  });

  it('review: a call the list already holds is not read again', async () => {
    const s = setup();
    await emit(ringingRow());
    await handOver();
    await flush();
    expect(h.getCall).not.toHaveBeenCalled();
    expect(s.flow().handover).not.toBeNull();
  });

  it('review: signing out ends a confirmed hand-over at once, before any Accept', async () => {
    const s = setup();
    await handOver();
    expect(s.flow().handover).not.toBeNull();
    await act(async () => { await runBeforeSignOut(1000); await vi.advanceTimersByTimeAsync(0); });
    expect(handedOverCall()).toBeNull();
    expect(s.flow().handover).toBeNull();
  });

  it('review: the pending id names an unconfirmed hand-over and clears on confirmation', async () => {
    const s = setup();
    installApp();
    openAnswer();
    expect(takeAnswerMarker()).toBe(CALL);
    await flush();
    expect(s.flow().handoverPending).toBe(CALL);
    confirmHandover(CALL);
    await flush();
    expect(s.flow().handoverPending).toBeNull();
    expect(s.flow().handover).not.toBeNull();
  });

  it('review: an Accept pressed before the app confirmed leaves the hand-over to end by itself', async () => {
    holdMic();
    const s = setup();
    installApp();
    openAnswer();
    expect(takeAnswerMarker()).toBe(CALL);
    await emit(ringingRow());
    act(() => s.flow().accept());
    await flush();
    await advance(20_000);
    expect(handedOverCall()).toBeNull();
  });

  it('giving up before the list has the call declines it', async () => {
    const s = setup();
    await handOver();
    act(() => s.flow().giveUpHandover());
    await flush();
    expect(sent('decline', CALL)).toHaveLength(1);
    expect(s.flow().handover).toBeNull();
  });

  it('an unconfirmed hand-over shows nothing and giving up sends nothing', async () => {
    const s = setup();
    installApp();
    openAnswer();
    expect(takeAnswerMarker()).toBe(CALL);
    await flush();
    expect(s.flow().handover).toBeNull();
    act(() => s.flow().giveUpHandover());
    await flush();
    expect(h.respondCall).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------- C: use-store-app-call
describe('P1921 useStoreAppCall confirms the marker at once', () => {
  type Props = { incomingCallId: string | null };
  const mount = () => {
    const accept = vi.fn();
    const view = renderHook((p: Props) => useStoreAppCall({ ...p, connected: false, conversationId: null, muted: false, accept, toggleMute: vi.fn() }), {
      initialProps: { incomingCallId: null } as Props,
    });
    return { accept, view };
  };

  it('asks the app to confirm at mount, before any incoming call shows', async () => {
    const shell = installApp();
    openAnswer();
    mount();
    await waitFor(() => expect(shell.confirmAnswer).toHaveBeenCalledWith({ callId: CALL }));
  });

  it('a refused marker ends the hand-over at once', async () => {
    const shell = installApp({ confirmAnswer: vi.fn(async () => ({ ok: false })) });
    openAnswer();
    mount();
    await waitFor(() => expect(shell.confirmAnswer).toHaveBeenCalled());
    await waitFor(() => expect(handedOverCall()).toBeNull());
  });

  it('after the red button ends the hand-over, the call ringing later is never answered', async () => {
    const shell = installApp();
    openAnswer();
    const { accept, view } = mount();
    await waitFor(() => expect(shell.confirmAnswer).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    expect(handedOverCall()).toBe(CALL);
    act(() => endHandover(CALL));
    view.rerender({ incomingCallId: CALL });
    await act(async () => { await Promise.resolve(); });
    expect(accept).not.toHaveBeenCalled();
  });
});
