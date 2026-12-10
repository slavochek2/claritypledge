/**
 * P1711: the call surfaces, one assertion per rendered branch. The call context, the chat state, the offer read, the iOS
 * check and the mic flag are mocked (stable objects, created once); no engine, no devices, no network.
 */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSummary } from '@/app/data/chat-service';

const h = vi.hoisted(() => {
  const call = {
    status: 'idle', failure: null as string | null, muted: false, cameraOn: false, cameraPending: false, cameraError: false,
    cameraSendFailed: false, micLost: false, audioBlocked: false, tiles: [] as unknown[],
    toggleMute: vi.fn(), toggleCamera: vi.fn(), reacquireMic: vi.fn(), startAudio: vi.fn(),
    deviceError: null, switchMic: vi.fn(), switchCamera: vi.fn(), setSpeaker: vi.fn(), deviceInUse: vi.fn(() => null),
  };
  const ctx = {
    call, account: 'u1' as string | null, conversationId: null as string | null, lastConversationId: null as string | null, endReason: null as string | null, running: new Map<string, unknown>(),
    readChat: vi.fn(), start: vi.fn(), leave: vi.fn(), panelShown: null as string | null, showPanel: vi.fn(), dismissed: false, dismiss: vi.fn(), live: null as { starterName: string } | null,
    // P1711 D22/D24: the context now carries the ringing flow, the ring action and the call screen's open flag.
    direct: { outgoing: null as unknown, incoming: null as unknown, preMuted: false, togglePreMute: vi.fn(), closeOutgoing: vi.fn(), calls: new Map() },
    ring: vi.fn(), screenOpen: false, setScreenOpen: vi.fn(), left: null, rejoin: vi.fn(), closeLeft: vi.fn(),
  };
  const chatState = { chats: [] as unknown[], goToChat: vi.fn(), subscribe: vi.fn((_fn: (e: { type: string }) => void) => () => {}) }; // typed so a test can capture the listener
  return { call, ctx, chatState, ctxOn: { value: true }, ios: { value: false }, offered: vi.fn(), holds: { value: false } };
});

vi.mock('@/app/contexts/call-context', async (importActual) => ({
  ...(await importActual<typeof import('@/app/contexts/call-context')>()),
  useRoomCall: () => (h.ctxOn.value ? h.ctx : null),
}));
vi.mock('@/app/data/chat-calls', () => ({ callOffered: (...a: unknown[]) => h.offered(...a) }));
vi.mock('@/lib/device/is-ios', () => ({ isIOSDevice: () => h.ios.value }));
// The real ChatContext stays: the bar reads it directly, because it renders while signed out (context null).
vi.mock('@/app/pages/chat/chat-state', async (importActual) => ({
  ...(await importActual<typeof import('@/app/pages/chat/chat-state')>()),
  useChat: () => h.chatState,
}));
vi.mock('@/hooks/use-call-holds-mic', () => ({ useCallHoldsMic: () => h.holds.value }));
vi.mock('@/hooks/use-audio-recorder', () => ({
  useAudioRecorder: () => ({ isRecording: false, startRecording: vi.fn(), stopRecording: vi.fn(), error: null, stream: null, chunkNumber: 0, requestImmediateFlush: vi.fn() }),
}));

import { OFFER_NO_KEPT_MS, resetOfferReads } from '@/app/pages/chat/call/call-offer-reads';
import { CallControl } from '@/app/pages/chat/call/CallControl';
import { CallPanel } from '@/app/pages/chat/call/CallPanel';
import { CallBar } from '@/app/components/calls/CallBar';
import { Composer } from '@/app/pages/chat/Composer';
import { ROOM_CALL_COPY } from '@/app/pages/chat/call/call-room-copy';
import { CALL_HEADER_COPY, GROUP_BAR_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';
import { liveSessionLine, LIVE_SESSION_STATUS } from '@/app/components/session/capture-copy';

const chat = (over: Partial<ChatSummary> = {}) => ({ conversationId: 'c1', kind: 'dm', other: { name: 'Alex' }, ...over }) as ChatSummary;
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const tile = { identity: 'u1', name: 'Alex', isLocal: false, isSpeaking: false, micMuted: false, video: null };

beforeEach(() => {
  Object.assign(h.call, {
    status: 'idle', failure: null, muted: false, cameraOn: false, cameraPending: false, cameraError: false, cameraSendFailed: false,
    micLost: false, audioBlocked: false, tiles: [],
  });
  for (const k of ['toggleMute', 'toggleCamera', 'reacquireMic', 'startAudio'] as const) h.call[k].mockReset();
  Object.assign(h.ctx, { account: 'u1', conversationId: null, lastConversationId: null, endReason: null, live: null, dismissed: false, panelShown: null });
  h.ctx.running = new Map();
  Object.assign(h.ctx, { screenOpen: false });
  h.ctx.direct.outgoing = null;
  h.ctx.direct.preMuted = false;
  for (const k of ['readChat', 'start', 'leave', 'dismiss', 'showPanel', 'ring', 'setScreenOpen'] as const) h.ctx[k].mockReset();
  h.ctx.direct.closeOutgoing.mockReset();
  h.ctx.direct.togglePreMute.mockReset();
  h.chatState.chats = [];
  h.chatState.goToChat.mockReset();
  h.chatState.subscribe.mockReset().mockImplementation(() => () => {});
  h.ctxOn.value = true;
  h.ios.value = false;
  h.holds.value = false;
  h.offered.mockReset().mockResolvedValue(true);
  // Review round 19 (Opus L1): the offer answers are kept for the page now, so each test starts a fresh page.
  resetOfferReads();
});

async function control(c: ChatSummary = chat(), paused?: boolean) {
  const view = render(<CallControl chat={c} paused={paused} />);
  await flush();
  return view;
}
const ctl = () => screen.queryByTestId('chat-call-control');
const setHidden = (hidden: boolean) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
  document.dispatchEvent(new Event('visibilitychange'));
};
/** Every live chat subscriber hears a resync (the control and the offer read both subscribe); `live()` counts them. */
function listen() {
  const fns = new Set<(e: { type: string }) => void>();
  h.chatState.subscribe.mockImplementation((fn: (e: { type: string }) => void) => {
    fns.add(fn);
    return () => { fns.delete(fn); };
  });
  return { resync: () => act(() => { [...fns].forEach((fn) => fn({ type: 'resync' })); }), live: () => fns.size };
}

describe('P1711 CallControl', () => {
  it('hidden for the mirror', async () => {
    await control(chat({ kind: 'mirror' }));
    expect(ctl()).toBeNull();
  });
  it('hidden on iOS', async () => {
    h.ios.value = true;
    await control();
    expect(ctl()).toBeNull();
  });
  it('hidden when the call is not offered', async () => {
    h.offered.mockResolvedValue(false);
    await control();
    expect(ctl()).toBeNull();
  });
  // Review round 14 (GLM 6): the offer is the signed-in person's own answer, so another account in the same tab reads it
  // again and the last account's answer is not shown meanwhile.
  it('another account: the offer is read again, and the old answer is not shown meanwhile', async () => {
    const view = await control();
    expect(ctl()).not.toBeNull();
    let answer: (v: boolean) => void = () => {};
    h.offered.mockImplementation(() => new Promise<boolean>((resolve) => { answer = resolve; }));
    h.ctx.account = 'u2';
    view.rerender(<CallControl chat={chat()} />);
    await flush();
    expect(h.offered).toHaveBeenCalledTimes(2);
    expect(ctl()).toBeNull();
    await act(async () => { answer(false); });
    expect(ctl()).toBeNull();
  });
  it('hidden outside the provider', async () => {
    h.ctxOn.value = false;
    await control();
    expect(ctl()).toBeNull();
  });
  it('label Call when nothing runs, and it reads the chat on mount', async () => {
    await control();
    expect(ctl()?.getAttribute('data-label')).toBe('call');
    // P1711 D22: a direct chat's header button is the icon "Call" (CALL_HEADER_COPY), beside "Video call".
    expect(ctl()?.getAttribute('aria-label')).toBe(CALL_HEADER_COPY.call);
    expect(h.ctx.readChat).toHaveBeenCalledWith('c1');
  });
  it('label Join call when a call runs in this chat', async () => {
    h.ctx.running = new Map([['c1', {}]]);
    // P1711 D25: Join is for groups and events; a direct chat rings instead, so this chat is a group.
    await control(chat({ kind: 'group' }));
    expect(ctl()?.getAttribute('data-label')).toBe('join');
  });
  it('label Switch to this call when busy in another chat', async () => {
    h.ctx.conversationId = 'other';
    h.call.status = 'in-call';
    await control();
    expect(ctl()?.getAttribute('data-label')).toBe('switch');
  });
  it('press starts this chat', async () => {
    // P1711 D22/D25: a group's press starts the call; a direct chat's press rings (see p1711-call-control.test.tsx).
    await control(chat({ kind: 'group' }));
    fireEvent.click(ctl() as HTMLElement);
    expect(h.ctx.start).toHaveBeenCalledWith('c1');
  });
  it('this chat call busy: the Call button gives way to Return to call', async () => {
    h.ctx.conversationId = 'c1';
    h.call.status = 'joining';
    await control();
    // P1711 D24: in this chat's call the header shows one button back to the call screen, not nothing.
    expect(ctl()).toBeNull();
    expect(screen.getByTestId('chat-call-return')).toBeTruthy();
  });
  // Review round 12 (Codex 4): a chat opened in a hidden tab makes no request until the tab is shown; resyncs while
  // hidden add none; showing the tab makes exactly one of each. Control: 'label Call ...' above reads at once when visible.
  it('in a hidden tab: no reads until shown, then one of each', async () => {
    let onEvent: (e: { type: string }) => void = () => {};
    h.chatState.subscribe.mockImplementationOnce((fn: (e: { type: string }) => void) => { onEvent = fn; return () => {}; });
    setHidden(true);
    try {
      await control();
      act(() => { onEvent({ type: 'resync' }); onEvent({ type: 'resync' }); });
      expect(h.offered).not.toHaveBeenCalled();
      expect(h.ctx.readChat).not.toHaveBeenCalled();
      act(() => setHidden(false));
      await flush();
      expect(h.offered).toHaveBeenCalledTimes(1);
      expect(h.ctx.readChat).toHaveBeenCalledTimes(1);
      expect(ctl()).not.toBeNull();
      // Review round 14 (Gemini 4): once shown, a later resync reads again (the wait for the tab is not left behind).
      // The gap is measured with performance.now since round 15 (Opus L2), so that is the clock moved here.
      const later = performance.now() + 3_000;
      const clock = vi.spyOn(performance, 'now').mockImplementation(() => later);
      try {
        act(() => { onEvent({ type: 'resync' }); });
        expect(h.ctx.readChat).toHaveBeenCalledTimes(2);
      } finally {
        clock.mockRestore();
      }
    } finally {
      setHidden(false);
    }
  });
  // Review round 13 (Opus M1): in a visible tab every resync re-reads the running call, not only the first one. Round 14
  // (GLM 2): resyncs closer together than RESYNC_GAP_MS (returning to a tab fires both focus and visibility) make one
  // read, so the resyncs here are spaced past the gap; the next test covers the close pair.
  it('in a visible tab: each resync reads the running call again', async () => {
    let now = 1_000_000;
    // performance.now: the gap's clock since review round 15 (Opus L2).
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      let onEvent: (e: { type: string }) => void = () => {};
      h.chatState.subscribe.mockImplementationOnce((fn: (e: { type: string }) => void) => { onEvent = fn; return () => {}; });
      await control();
      expect(h.ctx.readChat).toHaveBeenCalledTimes(1);
      now += 3_000;
      act(() => { onEvent({ type: 'resync' }); });
      now += 3_000;
      act(() => { onEvent({ type: 'resync' }); });
      expect(h.ctx.readChat).toHaveBeenCalledTimes(3);
      // Two resyncs a moment apart (focus and visibility on one return) make one read now.
      now += 3_000;
      act(() => { onEvent({ type: 'resync' }); onEvent({ type: 'resync' }); });
      expect(h.ctx.readChat).toHaveBeenCalledTimes(4);
    } finally {
      clock.mockRestore();
    }
  });
  // Review round 14 (Opus L3): a resync inside the gap is not lost (a reconnect just after a read would leave the button
  // wrong until the 60-second poll); it makes one read once the gap has passed, however many arrive.
  it('resyncs inside the gap: one trailing read after it, none lost', async () => {
    // 'performance' faked too: the gap's clock since review round 15 (Opus L2).
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] });
    try {
      let onEvent: (e: { type: string }) => void = () => {};
      h.chatState.subscribe.mockImplementation((fn: (e: { type: string }) => void) => { onEvent = fn; return () => {}; });
      await control();
      expect(h.ctx.readChat).toHaveBeenCalledTimes(1);
      act(() => { onEvent({ type: 'resync' }); onEvent({ type: 'resync' }); onEvent({ type: 'resync' }); });
      expect(h.ctx.readChat).toHaveBeenCalledTimes(1);
      act(() => { vi.advanceTimersByTime(2_000); });
      expect(h.ctx.readChat).toHaveBeenCalledTimes(2);
      act(() => { vi.advanceTimersByTime(10_000); });
      expect(h.ctx.readChat).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
  it('unmount cancels a trailing read', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      let onEvent: (e: { type: string }) => void = () => {};
      h.chatState.subscribe.mockImplementation((fn: (e: { type: string }) => void) => { onEvent = fn; return () => {}; });
      const view = await control();
      act(() => { onEvent({ type: 'resync' }); });
      view.unmount();
      act(() => { vi.advanceTimersByTime(5_000); });
      expect(h.ctx.readChat).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
  // Review round 14 (Codex 6): a chat covered by a phone thread reads nothing on resync; uncovered, it reads once.
  // Round 15 (Opus L3): the resync while covered now reaches every live subscriber, and none is left listening.
  it('a covered chat makes no running-call read until uncovered, then one', async () => {
    const chatEvents = listen();
    const view = await control();
    expect(h.ctx.readChat).toHaveBeenCalledTimes(1);
    expect(chatEvents.live()).toBe(1);
    view.rerender(<CallControl chat={chat()} paused />);
    await flush();
    expect(chatEvents.live()).toBe(0);
    chatEvents.resync();
    expect(h.ctx.readChat).toHaveBeenCalledTimes(1);
    view.rerender(<CallControl chat={chat()} paused={false} />);
    await flush();
    expect(h.ctx.readChat).toHaveBeenCalledTimes(2);
  });
  // Review round 15 (Codex 2): covered, the offer is not read either; a settled answer is kept, not read again.
  it('a covered chat makes no offer read until uncovered, and a settled answer is not read again', async () => {
    const view = await control(chat(), true);
    expect(h.offered).not.toHaveBeenCalled();
    view.rerender(<CallControl chat={chat()} paused={false} />);
    await flush();
    expect(h.offered).toHaveBeenCalledTimes(1);
    view.rerender(<CallControl chat={chat()} paused />);
    await flush();
    view.rerender(<CallControl chat={chat()} paused={false} />);
    await flush();
    expect(h.offered).toHaveBeenCalledTimes(1);
  });
  // Review round 15 (Gemini 3, GLM 2): an offer read that failed is tried again on the chat's next resync, so a network
  // blip at mount does not hide the button until the chat is reopened. A settled answer is not read again.
  it('a failed offer read is tried again on the next resync; a settled answer is not', async () => {
    const chatEvents = listen();
    h.offered.mockResolvedValueOnce(null).mockResolvedValue(true);
    await control();
    expect(ctl()).toBeNull();
    chatEvents.resync();
    await flush();
    expect(h.offered).toHaveBeenCalledTimes(2);
    expect(ctl()).not.toBeNull();
    chatEvents.resync();
    await flush();
    expect(h.offered).toHaveBeenCalledTimes(2);
  });
  // Review round 16 (Opus L2): a failed read is tried again when a covering thread closes, not only on the next resync
  // (up to a minute later). Controls: a failure that was never covered is read once and waits; a cover over a settled
  // answer reads nothing more.
  it('a failed offer read is tried again when the chat is uncovered', async () => {
    h.offered.mockResolvedValueOnce(null).mockResolvedValue(true);
    const view = await control();
    expect(ctl()).toBeNull();
    view.rerender(<CallControl chat={chat()} paused />);
    await flush();
    expect(h.offered).toHaveBeenCalledTimes(1);
    view.rerender(<CallControl chat={chat()} paused={false} />);
    await flush();
    expect(h.offered).toHaveBeenCalledTimes(2);
    expect(ctl()).not.toBeNull();
  });
  it('control: a failure never covered is read once and waits for a resync', async () => {
    h.offered.mockResolvedValueOnce(null).mockResolvedValue(true);
    const view = await control();
    view.rerender(<CallControl chat={chat()} />);
    await flush();
    expect(h.offered).toHaveBeenCalledTimes(1);
    expect(ctl()).toBeNull();
  });
  it('control: uncovering a settled answer reads nothing more', async () => {
    const view = await control();
    view.rerender(<CallControl chat={chat()} paused />);
    await flush();
    view.rerender(<CallControl chat={chat()} paused={false} />);
    await flush();
    expect(h.offered).toHaveBeenCalledTimes(1);
  });
  // Review round 17 (Codex 2, metered-services rule 4): retries of a failing offer read are bounded and spaced. The clock
  // and the random spread are fixed here (spread factor 1), so the waits are exactly OFFER_RETRY_WAITS_MS.
  // Round 18 (Codex 5, Opus L2): the waits now run on performance.now, a clock that never goes back, so that is the one
  // faked here (it was Date.now); what the test asserts is unchanged.
  it('a read that keeps failing: retries wait their turn, and one chat makes at most 4 reads', async () => {
    let now = 1_000_000;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    const spread = vi.spyOn(Math, 'random').mockReturnValue(0.5);
    try {
      const chatEvents = listen();
      h.offered.mockResolvedValue(null);
      const view = await control();
      expect(h.offered).toHaveBeenCalledTimes(1);
      chatEvents.resync(); // the first retry goes at once
      await flush();
      expect(h.offered).toHaveBeenCalledTimes(2);
      now += 19_000; // inside the 20-second wait: neither a resync nor an uncover reads
      chatEvents.resync();
      view.rerender(<CallControl chat={chat()} paused />);
      view.rerender(<CallControl chat={chat()} paused={false} />);
      await flush();
      expect(h.offered).toHaveBeenCalledTimes(2);
      now += 2_000; // past it: the next trigger reads
      chatEvents.resync();
      await flush();
      expect(h.offered).toHaveBeenCalledTimes(3);
      now += 61_000;
      chatEvents.resync();
      await flush();
      expect(h.offered).toHaveBeenCalledTimes(4);
      // An hour of minute resyncs and closing threads after that reads nothing more.
      for (let i = 0; i < 60; i++) {
        now += 60_000;
        chatEvents.resync();
        if (i % 3 === 0) {
          view.rerender(<CallControl chat={chat()} paused />);
          view.rerender(<CallControl chat={chat()} paused={false} />);
        }
        await flush();
      }
      expect(h.offered).toHaveBeenCalledTimes(4);
      expect(ctl()).toBeNull();
    } finally {
      clock.mockRestore();
      spread.mockRestore();
    }
  });
  // Review round 18 (Codex 1, Opus L3): a read in flight when a thread covers the chat is neither dropped nor sent again.
  it('reads that hang: closing a thread over and over sends no second read while one is in flight', async () => {
    h.offered.mockImplementation(() => new Promise(() => {}));
    const view = await control();
    for (let i = 0; i < 20; i++) {
      view.rerender(<CallControl chat={chat()} paused />);
      view.rerender(<CallControl chat={chat()} paused={false} />);
      await flush();
    }
    expect(h.offered).toHaveBeenCalledTimes(1);
  });
  it('a read answered while a thread covers the chat keeps its answer', async () => {
    let answer!: (ok: boolean | null) => void;
    h.offered.mockImplementationOnce(() => new Promise((r) => { answer = r; })).mockResolvedValue(true);
    const view = await control();
    view.rerender(<CallControl chat={chat()} paused />);
    await act(async () => { answer(true); });
    view.rerender(<CallControl chat={chat()} paused={false} />);
    await flush();
    expect(h.offered).toHaveBeenCalledTimes(1);
    expect(ctl()).not.toBeNull();
  });
  it('a read that fails while covered is retried once on uncover, and the failure counts', async () => {
    let answer!: (ok: boolean | null) => void;
    h.offered.mockImplementationOnce(() => new Promise((r) => { answer = r; })).mockResolvedValue(true);
    const view = await control();
    view.rerender(<CallControl chat={chat()} paused />);
    await act(async () => { answer(null); });
    view.rerender(<CallControl chat={chat()} paused={false} />);
    await flush();
    expect(h.offered).toHaveBeenCalledTimes(2);
    expect(ctl()).not.toBeNull();
  });
  // Round 18 (Codex 5, Opus L2): a wall clock set back an hour after a failure does not hold the retry for that hour.
  it('a wall clock set back does not hold a failed offer read', async () => {
    let mono = 1_000_000;
    let wall = 1_700_000_000_000;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => mono);
    const date = vi.spyOn(Date, 'now').mockImplementation(() => wall);
    const spread = vi.spyOn(Math, 'random').mockReturnValue(0.5);
    try {
      const chatEvents = listen();
      h.offered.mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValue(true);
      await control();
      chatEvents.resync();
      await flush();
      expect(h.offered).toHaveBeenCalledTimes(2); // second failure: the next retry waits 20 seconds
      wall -= 3_600_000;
      mono += 21_000;
      wall += 21_000;
      chatEvents.resync();
      await flush();
      expect(h.offered).toHaveBeenCalledTimes(3);
      expect(ctl()).not.toBeNull();
    } finally {
      clock.mockRestore();
      date.mockRestore();
      spread.mockRestore();
    }
  });
  it('control: the bound is per chat, so another chat still reads', async () => {
    const chatEvents = listen();
    h.offered.mockResolvedValue(null);
    const view = await control();
    for (let i = 0; i < 3; i++) {
      chatEvents.resync();
      await flush();
    }
    expect(h.offered).toHaveBeenCalledTimes(2); // the first retry; the second waits
    h.offered.mockResolvedValue(true);
    view.rerender(<CallControl chat={chat({ conversationId: 'c2' })} />);
    await flush();
    expect(h.offered).toHaveBeenCalledTimes(3);
    expect(ctl()).not.toBeNull();
  });
  // Review round 19 (Opus L1, Gemini 1): the control is rebuilt each time a chat is opened (the chat body is keyed by
  // chat), and its own record of reads started again with it. The answers are kept for the page now.
  it('reopening a chat (the control rebuilt) reads nothing more once it has an answer', async () => {
    let view = await control();
    expect(ctl()).not.toBeNull();
    for (let i = 0; i < 5; i++) {
      view.unmount();
      view = await control();
    }
    expect(h.offered).toHaveBeenCalledTimes(1);
    expect(ctl()).not.toBeNull();
  });
  // Review round 20 (Opus 6): a "no" kept for the page hid Call until a reload after calls were switched on for the chat.
  it('a "no" is kept for 10 minutes, then read again when the chat is opened; a "yes" is kept', async () => {
    let now = 1_000_000;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      h.offered.mockResolvedValue(false);
      let view = await control();
      expect(ctl()).toBeNull();
      now += OFFER_NO_KEPT_MS - 1; // still kept: reopening reads nothing
      view.unmount();
      view = await control();
      expect(h.offered).toHaveBeenCalledTimes(1);
      h.offered.mockResolvedValue(true); // calls switched on meanwhile
      now += 1;
      view.unmount();
      view = await control();
      expect(h.offered).toHaveBeenCalledTimes(2);
      expect(ctl()).not.toBeNull();
      now += 10 * OFFER_NO_KEPT_MS; // control: a "yes" is never read again
      view.unmount();
      await control();
      expect(h.offered).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
    }
  });
  // Review round 21 (Codex 5, Gemini 4): the chat left open past the 10 minutes reads again and shows Call.
  it('a "no" is read again at its expiry while the chat stays open', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] });
    try {
      h.offered.mockResolvedValue(false);
      await control();
      expect(ctl()).toBeNull();
      h.offered.mockResolvedValue(true);
      await act(async () => { vi.advanceTimersByTime(OFFER_NO_KEPT_MS - 1_000); });
      expect(h.offered).toHaveBeenCalledTimes(1);
      await act(async () => { vi.advanceTimersByTime(2_000); });
      await act(async () => { await Promise.resolve(); });
      expect(h.offered).toHaveBeenCalledTimes(2);
      expect(ctl()).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
  // Review round 22 (Opus 3): a clock coarser than the timer still reads "no" when it fires; the timer re-arms.
  it('a "no" whose timer fires a moment early is read once the clock passes its expiry', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let now = 1_000;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      h.offered.mockResolvedValue(false);
      await act(async () => { render(<CallControl chat={chat()} />); await Promise.resolve(); await Promise.resolve(); });
      expect(ctl()).toBeNull();
      h.offered.mockResolvedValue(true);
      now += OFFER_NO_KEPT_MS - 17; // the timer fires, but the coarse clock is still 17 ms short
      await act(async () => { vi.advanceTimersByTime(OFFER_NO_KEPT_MS + 1); });
      expect(h.offered).toHaveBeenCalledTimes(1);
      now += 17;
      // Round 23 (Gemini 3): the re-armed wait is at least 50 ms, so a clock in coarse steps cannot spin it every
      // millisecond; nothing is read before then, even though the clock has now passed the expiry.
      await act(async () => { vi.advanceTimersByTime(45); });
      expect(h.offered).toHaveBeenCalledTimes(1);
      await act(async () => { vi.advanceTimersByTime(10); });
      await act(async () => { await Promise.resolve(); await Promise.resolve(); });
      expect(h.offered).toHaveBeenCalledTimes(2);
      expect(ctl()).not.toBeNull();
    } finally {
      clock.mockRestore();
      vi.useRealTimers();
    }
  });
  // Review round 21 (Opus 4): a settled answer starts the failure count again, so 3 old failures and a "no" in between
  // still leave the full retries for a later failure.
  it('a settled answer resets the failure count', async () => {
    let now = 1_000_000;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      const chatEvents = listen();
      h.offered.mockResolvedValue(null);
      await control();
      for (let i = 0; i < 2; i++) { now += 120_000; chatEvents.resync(); await flush(); }
      expect(h.offered).toHaveBeenCalledTimes(3); // 3 failures: one retry left before none
      h.offered.mockResolvedValueOnce(false).mockResolvedValue(null);
      now += 120_000; chatEvents.resync(); await flush(); // the 4th read answers "no"
      expect(h.offered).toHaveBeenCalledTimes(4);
      now += OFFER_NO_KEPT_MS; // the "no" expires; failures from here on have their full 4
      const view = await control(chat({ conversationId: 'c1' }));
      for (let i = 0; i < 6; i++) { now += 120_000; chatEvents.resync(); await flush(); }
      view.unmount();
      expect(h.offered).toHaveBeenCalledTimes(8);
    } finally {
      clock.mockRestore();
    }
  });
  it('switching chats while reads hang sends one read per chat, however often they are opened', async () => {
    h.offered.mockImplementation(() => new Promise(() => {}));
    let view = await control();
    for (let i = 0; i < 10; i++) {
      view.unmount();
      view = await control(chat({ conversationId: i % 2 ? 'c1' : 'c2' }));
    }
    expect(h.offered.mock.calls.map((c) => c[0])).toEqual(['c1', 'c2']);
  });
  it('the 4-read bound holds across reopening the chat', async () => {
    let now = 1_000_000;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      const chatEvents = listen();
      h.offered.mockResolvedValue(null);
      let view = await control();
      for (let i = 0; i < 20; i++) {
        now += 120_000;
        view.unmount();
        view = await control();
        chatEvents.resync();
        await flush();
      }
      expect(h.offered).toHaveBeenCalledTimes(4);
    } finally {
      clock.mockRestore();
    }
  });
  // Review round 19 (Codex 5): a read that never answers held the one in-flight slot for good, so Call never showed.
  it('a read with no answer after 15 seconds is cancelled and counts as failed; the next resync reads again', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    try {
      const signals: AbortSignal[] = [];
      h.offered.mockImplementation((_id: string, signal: AbortSignal) => {
        signals.push(signal);
        return new Promise(() => {});
      });
      const chatEvents = listen();
      await control();
      await act(async () => { vi.advanceTimersByTime(14_999); });
      chatEvents.resync();
      await flush();
      expect(signals[0]?.aborted, 'not cancelled before its deadline').toBe(false);
      expect(h.offered).toHaveBeenCalledTimes(1);
      await act(async () => { vi.advanceTimersByTime(1); });
      await flush();
      expect(signals[0]?.aborted, 'cancelled at its deadline').toBe(true);
      h.offered.mockResolvedValue(true);
      chatEvents.resync();
      await flush();
      expect(h.offered).toHaveBeenCalledTimes(2);
      expect(ctl()).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
  // Review round 15 (Codex 3): returning to the tab inside the gap waits for it, like any other resync.
  it('returning to the tab inside the gap reads once, when the gap has passed', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] });
    try {
      const chatEvents = listen();
      await control();
      expect(h.ctx.readChat).toHaveBeenCalledTimes(1);
      act(() => setHidden(true));
      chatEvents.resync();
      act(() => setHidden(false));
      expect(h.ctx.readChat).toHaveBeenCalledTimes(1);
      act(() => { vi.advanceTimersByTime(2_000); });
      expect(h.ctx.readChat).toHaveBeenCalledTimes(2);
      act(() => { vi.advanceTimersByTime(10_000); });
      expect(h.ctx.readChat).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
      setHidden(false);
    }
  });
  // Review round 15 (GLM 1, disproved, pinned): a trailing read that falls due while the tab is hidden waits for the tab.
  it('a trailing read due while the tab is hidden waits for the tab, then reads once', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] });
    try {
      const chatEvents = listen();
      await control();
      chatEvents.resync();
      act(() => setHidden(true));
      act(() => { vi.advanceTimersByTime(5_000); });
      expect(h.ctx.readChat).toHaveBeenCalledTimes(1);
      act(() => setHidden(false));
      expect(h.ctx.readChat).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
      setHidden(false);
    }
  });
  // Review round 15 (Opus L2): the gap is measured on a clock that does not go back; a wall clock set back an hour does
  // not stop resync reads for that hour.
  it('a wall clock set back does not stop resync reads', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] });
    try {
      const chatEvents = listen();
      await control();
      act(() => { vi.advanceTimersByTime(3_000); });
      vi.setSystemTime(Date.now() - 3_600_000);
      chatEvents.resync();
      expect(h.ctx.readChat).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
  // Review round 14 (GLM 3): where the call is not offered there is no control, so the running call is not read.
  it('not offered: no running-call read', async () => {
    h.offered.mockResolvedValue(false);
    await control();
    expect(h.ctx.readChat).not.toHaveBeenCalled();
  });
});

// P1711 D24/D25: the in-chat call panel (mute, camera, leave, notices) moved to the call screen (p1711-call-screen.test.tsx,
// p1711-call-controls.test.tsx); CallPanel is now only the group/event Join bar, so the old panel tests are replaced here.
function panel(c: ChatSummary = chat({ kind: 'group' })) {
  return render(<CallPanel chat={c} />);
}

describe('P1711 CallPanel (the group and event Join bar)', () => {
  beforeEach(() => {
    h.ctx.running = new Map([['c1', { people: 2 }]]);
  });

  it('a running call in a group shows the bar with the count, and Join starts the call', () => {
    panel();
    expect(screen.getByTestId('chat-call-join-bar').textContent).toContain(GROUP_BAR_COPY.inProgress(2));
    fireEvent.click(screen.getByTestId('chat-call-join'));
    expect(h.ctx.start).toHaveBeenCalledWith('c1');
  });
  it('an event chat gets the bar too', () => {
    panel(chat({ kind: 'event' }));
    expect(screen.getByTestId('chat-call-join-bar')).toBeTruthy();
  });
  it('nothing for a direct chat, even with a running call', () => {
    panel(chat({ kind: 'dm' }));
    expect(screen.queryByTestId('chat-call-join-bar')).toBeNull();
  });
  it('nothing when no call runs in this chat', () => {
    h.ctx.running = new Map();
    panel();
    expect(screen.queryByTestId('chat-call-join-bar')).toBeNull();
  });
  it('nothing while this tab is in this chat call', () => {
    h.ctx.conversationId = 'c1';
    h.call.status = 'in-call';
    panel();
    expect(screen.queryByTestId('chat-call-join-bar')).toBeNull();
  });
  it('nothing in a hidden pane (a thread covers the chat)', () => {
    render(<CallPanel chat={chat({ kind: 'group' })} visible={false} />);
    expect(screen.queryByTestId('chat-call-join-bar')).toBeNull();
  });
  it('nothing outside the provider', () => {
    h.ctxOn.value = false;
    panel();
    expect(screen.queryByTestId('chat-call-join-bar')).toBeNull();
  });
  // Review round 33 (Gemini 2, GLM 6): every string the founder approved ships without the draft marker; the one string not
  // on the wording page keeps it until approved, so it cannot reach people unnoticed as if approved.
  it('approved wording carries no [copy] marker; only hidden_limit still does', () => {
    const all: [string, string][] = [];
    const walk = (o: object, at: string) => {
      for (const [k, v] of Object.entries(o)) {
        if (typeof v === 'string') all.push([at + k, v]);
        else if (typeof v === 'function') all.push([at + k, String((v as (n: string) => string)('Book club'))]);
        else if (v && typeof v === 'object') walk(v, `${at}${k}.`);
      }
    };
    walk(ROOM_CALL_COPY, '');
    expect(all.length).toBeGreaterThan(40);
    expect(all.filter(([, v]) => v.includes('[copy]')).map(([k]) => k)).toEqual(['ends.hidden_limit']);
  });
});

const chatOn = { value: true };
function barTree(path: string) {
  const value = (chatOn.value ? h.chatState : null) as ChatContextValue | null;
  return <ChatContext.Provider value={value}><MemoryRouter initialEntries={[path]}><CallBar /></MemoryRouter></ChatContext.Provider>;
}
function bar(path: string) {
  return render(barTree(path));
}
function ended(failure: string) {
  h.ctx.conversationId = null;
  h.ctx.lastConversationId = 'c1';
  h.call.status = 'failed';
  h.call.failure = failure;
}

// P1711 D24: the bar is the green strip now; its ringing and screenOpen rules are in p1711-call-bar-strip.test.tsx. What
// stays here is what the strip kept from D8: the signed-out guard, the end message and the transcribing line.
describe('P1711 CallBar', () => {
  beforeEach(() => {
    h.ctx.conversationId = 'c1';
    h.ctx.lastConversationId = 'c1';
    h.call.status = 'in-call';
    h.call.tiles = [tile];
    h.chatState.chats = [chat()];
    chatOn.value = true;
  });

  // The e2e run found every page crashing: the chat context is null before the session restores and while signed out
  // (chat-provider.tsx), and the bar called useChat(), which throws there.
  it('no chat context (signed out, session not restored yet): renders nothing and does not throw', () => {
    chatOn.value = false;
    bar('/feed');
    expect(screen.queryByTestId('call-bar')).toBeNull();
  });
  it('control: the same call with a chat context shows the bar', () => {
    bar('/feed');
    expect(screen.getByTestId('call-bar')).toBeTruthy();
  });
  // P1711 D24: the strip shows the chat's name and "Tap to return"; Return opens the call screen (was: go to the chat).
  it('elsewhere: shows the chat name; Return opens the call screen; End call leaves', () => {
    bar('/feed');
    expect(screen.getByTestId('call-bar-label').textContent).toContain('Alex');
    fireEvent.click(screen.getByTestId('call-bar-return'));
    expect(h.ctx.setScreenOpen).toHaveBeenCalledWith(true);
    fireEvent.click(screen.getByTestId('call-bar-end'));
    expect(h.ctx.leave).toHaveBeenCalled();
  });
  // P1711 D24: the strip is on every page including the call's own chat; the old panelShown hiding rules are gone.
  it('shown inside the call chat too', () => {
    h.ctx.panelShown = 'c1';
    bar('/chats/c/c1');
    expect(screen.getByTestId('call-bar')).toBeTruthy();
  });
  // Changed (P1711 review round 13, Codex 3): the name and "is transcribing" are two spans now, as on the call screen and in
  // the chat, so the line is read as a whole by its text content.
  it('shows the transcribing line when live is set', () => {
    h.ctx.live = { starterName: 'Sam' };
    bar('/feed');
    expect(screen.getByTestId('call-bar-live').textContent).toBe(liveSessionLine('Sam'));
  });
  // New (P1711 review round 13, Codex 3): the third site of the split line; jsdom measures no layout, so this pins the structure.
  it('a long name is cut short on its own in the bar: "is transcribing" stays whole', () => {
    const longName = 'Maximiliana Alexandrina Featherstonehaugh-Worthington';
    h.ctx.live = { starterName: longName };
    bar('/feed');
    const [name, status] = Array.from(within(screen.getByTestId('call-bar-live')).getByTestId('live-session-text').children) as HTMLElement[];
    expect(name.textContent).toBe(longName);
    expect(name.className).toContain('truncate');
    expect(status.textContent).toBe(LIVE_SESSION_STATUS);
    expect(status.className).toContain('shrink-0');
  });
  // New (P1711 review round 15, Codex 5): the line appearing is said to a screen reader: the announcer is there, empty,
  // before anyone transcribes, and the same element then holds the line.
  it('someone starting to transcribe is announced: the bar\'s status line fills in place', () => {
    const view = bar('/feed');
    const announcer = screen.getByTestId('live-session-announcer');
    expect(announcer.getAttribute('role')).toBe('status');
    expect(announcer.textContent).toBe('');
    h.ctx.live = { starterName: 'Sam' };
    view.rerender(barTree('/feed'));
    expect(screen.getByTestId('live-session-announcer')).toBe(announcer);
    expect(announcer.textContent).toBe(liveSessionLine('Sam'));
  });
  // New (P1711 review round 16, Gemini 1): once said, the announcer empties, so reading line by line meets the sentence
  // once (in the visible line); the line going and coming back is said again, even for the same person.
  it('the announcement empties after a few seconds and is said again when the line returns', () => {
    vi.useFakeTimers();
    try {
      h.ctx.live = { starterName: 'Sam' };
      const view = bar('/feed');
      const announcer = screen.getByTestId('live-session-announcer');
      expect(announcer.textContent).toBe(liveSessionLine('Sam'));
      act(() => { vi.advanceTimersByTime(5_000); });
      expect(announcer.textContent).toBe('');
      expect(screen.getByTestId('call-bar-live').textContent).toBe(liveSessionLine('Sam'));
      h.ctx.live = null;
      view.rerender(barTree('/feed'));
      h.ctx.live = { starterName: 'Sam' };
      view.rerender(barTree('/feed'));
      expect(screen.getByTestId('live-session-announcer')).toBe(announcer);
      expect(announcer.textContent).toBe(liveSessionLine('Sam'));
    } finally {
      vi.useRealTimers();
    }
  });
  // New (P1711 review round 17, Gemini 3): Sam, then Kim for under the 5 s, then Sam again: Sam is said again.
  it('a name that returns after a short switch to another is said again', () => {
    vi.useFakeTimers();
    try {
      h.ctx.live = { starterName: 'Sam' };
      const view = bar('/feed');
      const announcer = screen.getByTestId('live-session-announcer');
      act(() => { vi.advanceTimersByTime(5_000); });
      h.ctx.live = { starterName: 'Kim' };
      view.rerender(barTree('/feed'));
      expect(announcer.textContent).toBe(liveSessionLine('Kim'));
      act(() => { vi.advanceTimersByTime(2_000); });
      h.ctx.live = { starterName: 'Sam' };
      view.rerender(barTree('/feed'));
      expect(announcer.textContent).toBe(liveSessionLine('Sam'));
    } finally {
      vi.useRealTimers();
    }
  });
  it('shows no transcribing line when nobody transcribes', () => {
    bar('/feed');
    expect(screen.queryByTestId('call-bar-live')).toBeNull();
  });
  // Spec change (review round 6, Gemini 5): this test used to assert that a lost connection shows nothing in the bar. Nothing
  // rejoins after it (isFinalEnd is not used to retry), so away from the chat the bar vanished with no word; D8 gives every
  // end its own message. Now the bar shows it.
  it('a call that ended while away shows its end message, a lost connection included', () => {
    const view = bar('/feed');
    ended('removed');
    view.rerender(barTree('/feed'));
    expect(screen.getByTestId('call-bar-end-message').textContent).toContain(ROOM_CALL_COPY.ends.removed);
    h.call.failure = 'connection_lost';
    view.rerender(barTree('/feed'));
    expect(screen.getByTestId('call-bar-end-message').textContent).toContain(ROOM_CALL_COPY.ends.connection_lost);
  });
  // New (review round 75, Codex 4): the server ends a group or event call by removing its people; with the row's reason
  // read, the bar shows that reason, not the removal. Control: the test above, no reason, shows the removal.
  it('a removal with a server reason shows that reason', () => {
    ended('removed');
    h.ctx.endReason = 'hour';
    bar('/feed');
    expect(screen.getByTestId('call-bar-end-message').textContent).toContain(ROOM_CALL_COPY.serverEnds.hour);
  });
  it('the end message OK calls dismiss', () => {
    ended('removed');
    bar('/feed');
    fireEvent.click(screen.getByText(ROOM_CALL_COPY.dismiss));
    expect(h.ctx.dismiss).toHaveBeenCalled();
  });
  // Review round 6, Gemini 1: the last call's chat comes from the call context, so a bar mounted after the end still shows it.
  it('a bar first mounted after the call ended still shows the end message', () => {
    ended('ended');
    h.ctx.endReason = 'hour';
    bar('/feed');
    expect(screen.getByTestId('call-bar-end-message').textContent).toContain(ROOM_CALL_COPY.serverEnds.hour);
  });
  // P1793 (review round 1, Opus 4, Gemini 2): a one-on-one whose connection was lost while minimised offers Rejoin beside
  // OK; it opens the screen and rejoins. OK also forgets the kept leave state. Control: an end with no lost call, no Rejoin.
  describe('P1793 a lost one-on-one while minimised', () => {
    const lostLeft = { conversationId: 'c1', muted: false, cameraOn: false, directCallId: 'X', lost: true, ended: false };
    beforeEach(() => {
      h.ctx.rejoin.mockReset();
      h.ctx.closeLeft.mockReset();
    });
    afterEach(() => { (h.ctx as { left: unknown }).left = null; });
    it('Rejoin dismisses the message, opens the screen and rejoins', () => {
      ended('connection_lost');
      (h.ctx as { left: unknown }).left = lostLeft;
      bar('/feed');
      fireEvent.click(screen.getByTestId('call-bar-rejoin'));
      expect(h.ctx.dismiss).toHaveBeenCalled();
      expect(h.ctx.setScreenOpen).toHaveBeenCalledWith(true);
      expect(h.ctx.rejoin).toHaveBeenCalled();
    });
    it('OK dismisses and forgets the lost call', () => {
      ended('connection_lost');
      (h.ctx as { left: unknown }).left = lostLeft;
      bar('/feed');
      fireEvent.click(screen.getByText(ROOM_CALL_COPY.dismiss));
      expect(h.ctx.dismiss).toHaveBeenCalled();
      expect(h.ctx.closeLeft).toHaveBeenCalled();
    });
    it('no Rejoin once the call has ended, or with no lost call (control)', () => {
      ended('connection_lost');
      (h.ctx as { left: unknown }).left = { ...lostLeft, ended: true };
      const view = bar('/feed');
      expect(screen.queryByTestId('call-bar-rejoin')).toBeNull();
      (h.ctx as { left: unknown }).left = null;
      view.rerender(barTree('/feed'));
      expect(screen.getByTestId('call-bar-end-message')).toBeTruthy();
      expect(screen.queryByTestId('call-bar-rejoin')).toBeNull();
    });
  });
  it('a dismissed end message is not shown', () => {
    const view = bar('/feed');
    ended('removed');
    view.rerender(barTree('/feed'));
    expect(screen.getByTestId('call-bar-end-message')).toBeTruthy();
    h.ctx.dismissed = true;
    view.rerender(barTree('/feed'));
    expect(screen.queryByTestId('call-bar')).toBeNull();
  });
});

describe('P1711 Composer while a call holds the microphone', () => {
  const nav = globalThis.navigator;
  function ui() {
    return (
      <MemoryRouter>
        <Composer draftKey="p1711-call" placeholder="Message" onSend={vi.fn()} onVoiceNote={vi.fn()} />
      </MemoryRouter>
    );
  }
  beforeEach(() => {
    Object.defineProperty(nav, 'mediaDevices', { value: { getUserMedia: vi.fn() }, configurable: true });
    (globalThis as Record<string, unknown>).MediaRecorder = vi.fn();
    (globalThis as Record<string, unknown>).AudioContext = vi.fn();
  });

  it('the dictation and voice-note buttons are present when no call holds the mic', () => {
    render(ui());
    expect(screen.queryByRole('button', { name: 'Dictate a message' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Record a voice message' })).toBeTruthy();
  });
  it('both are absent while a call holds the mic', () => {
    h.holds.value = true;
    render(ui());
    expect(screen.queryByRole('button', { name: 'Dictate a message' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Record a voice message' })).toBeNull();
  });
});
