/**
 * P1711, privacy review of the call text (2026-11-26): the call screen (its chat panel shows messages) and the incoming
 * card (it shows who is calling) are mounted on every page, not only on the chat page that already stops the session
 * recorder. Each stops it before it first draws anything, and not while it has nothing to show (a page with no call keeps
 * the recorder as it was).
 * The recorder's "stopped" flag lives for the page's life, so each test loads the modules afresh (`vi.resetModules`).
 */
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSummary } from '@/app/data/chat-service';
import type { CallContextValue } from '@/app/contexts/call-context';
import type { ChatContextValue } from '@/app/pages/chat/chat-state';
import { fakeCall, fakeCtx, fakeDirect } from './helpers/p1711-call-fakes';

const h = vi.hoisted(() => ({
  ctx: { value: null as unknown },
  // What was on screen at the moment the recorder was stopped.
  drawnWhenStopped: [] as boolean[],
  stop: vi.fn(),
}));
vi.mock('@/lib/mixpanel', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/mixpanel')>();
  return { ...actual, analytics: { ...actual.analytics, stopSessionRecording: h.stop } };
});
vi.mock('@/app/contexts/call-context', async (importActual) => ({
  ...(await importActual<typeof import('@/app/contexts/call-context')>()),
  useRoomCall: () => h.ctx.value as CallContextValue | null,
}));
vi.mock('@/app/contexts/room-capture-context', async (importActual) => ({
  ...(await importActual<typeof import('@/app/contexts/room-capture-context')>()),
  useRoomCapture: () => ({ phase: 'idle', roomId: null, conversationId: null, eventId: null, endMyCapture: vi.fn() }),
}));
vi.mock('@/lib/calls/call-notify', () => ({ notifyPermission: () => 'granted', askNotifications: vi.fn() }));
vi.mock('@/app/pages/chat/ChatTranscribe', () => ({ ChatTranscribeAction: () => null }));

const dm = { conversationId: 'c1', kind: 'dm', other: { name: 'Alex' }, unreadCount: 0 } as unknown as ChatSummary;
const remote = { identity: 'o', name: 'Alex', isLocal: false, isSpeaking: false, micMuted: false, video: null };
const incoming = { callId: 'call1', conversationId: 'c1', video: false, callerName: 'Alex', callerAvatarUrl: null, noticeOnly: false, answering: false, micBlocked: false };

beforeEach(() => {
  vi.resetModules();
  h.ctx.value = null;
  h.drawnWhenStopped = [];
  h.stop.mockReset();
});

describe('P1711 session recording is off before a call surface draws (privacy review, 2026-11-26)', () => {
  it('the incoming card: the recorder stops first, then the card shows', async () => {
    h.stop.mockImplementation(() => h.drawnWhenStopped.push(!!document.querySelector('[data-testid="incoming-call"]')));
    const { IncomingCall } = await import('@/app/components/calls/IncomingCall');
    h.ctx.value = fakeCtx({ direct: fakeDirect({ incoming } as never) });
    render(<IncomingCall />);
    expect(await screen.findByTestId('incoming-call')).toBeTruthy();
    expect(h.drawnWhenStopped).toEqual([false]);
  });

  // New (review round 4, Codex 4): the closed note can show with no card before it (a ring cancelled before it drew).
  it('the incoming card\'s closed note alone: the recorder stops first, then the note shows', async () => {
    h.stop.mockImplementation(() => h.drawnWhenStopped.push(!!document.querySelector('[data-testid="incoming-call-closed"]')));
    const { IncomingCall } = await import('@/app/components/calls/IncomingCall');
    h.ctx.value = fakeCtx({ direct: fakeDirect({ incomingClosed: 'ended' } as never) });
    render(<IncomingCall />);
    expect(await screen.findByTestId('incoming-call-closed')).toBeTruthy();
    expect(h.drawnWhenStopped).toEqual([false]);
  });

  it('the call screen: the recorder stops first, then the screen (and its chat panel) shows', async () => {
    h.stop.mockImplementation(() => h.drawnWhenStopped.push(!!document.querySelector('[data-testid="call-screen"]')));
    const { CallScreen } = await import('@/app/components/calls/CallScreen');
    const { ChatContext } = await import('@/app/pages/chat/chat-state');
    h.ctx.value = fakeCtx({ conversationId: 'c1', screenOpen: true, call: fakeCall({ status: 'in-call', tiles: [remote] as never }) });
    render(
      <ChatContext.Provider value={{ chats: [dm], goToChat: vi.fn() } as unknown as ChatContextValue}>
        <MemoryRouter initialEntries={['/feed']}>
          <CallScreen />
        </MemoryRouter>
      </ChatContext.Provider>,
    );
    expect(await screen.findByTestId('call-screen')).toBeTruthy();
    expect(h.drawnWhenStopped).toEqual([false]);
  });

  // Review round 3 (Gemini 4): the minimised strip names the chat on any page.
  it('the minimised call strip: the recorder stops first, then the strip shows', async () => {
    h.stop.mockImplementation(() => h.drawnWhenStopped.push(!!document.querySelector('[data-testid="call-bar"]')));
    const { CallBar } = await import('@/app/components/calls/CallBar');
    const { ChatContext } = await import('@/app/pages/chat/chat-state');
    h.ctx.value = fakeCtx({ conversationId: 'c1', screenOpen: false, call: fakeCall({ status: 'in-call', tiles: [remote] as never }) });
    render(
      <ChatContext.Provider value={{ chats: [dm], goToChat: vi.fn() } as unknown as ChatContextValue}>
        <CallBar />
      </ChatContext.Provider>,
    );
    expect(await screen.findByTestId('call-bar')).toBeTruthy();
    expect(h.drawnWhenStopped).toEqual([false]);
  });

  // Review round 3 (Gemini 4): the strip joins this control ("neither" became "no surface").
  it('control: with no call and nothing ringing, no surface stops the recorder', async () => {
    const { IncomingCall } = await import('@/app/components/calls/IncomingCall');
    const { CallScreen } = await import('@/app/components/calls/CallScreen');
    const { CallBar } = await import('@/app/components/calls/CallBar');
    const { ChatContext } = await import('@/app/pages/chat/chat-state');
    h.ctx.value = fakeCtx({});
    render(
      <ChatContext.Provider value={{ chats: [dm], goToChat: vi.fn() } as unknown as ChatContextValue}>
        <MemoryRouter initialEntries={['/feed']}>
          <CallScreen />
          <IncomingCall />
          <CallBar />
        </MemoryRouter>
      </ChatContext.Provider>,
    );
    expect(h.stop).not.toHaveBeenCalled();
  });
});
