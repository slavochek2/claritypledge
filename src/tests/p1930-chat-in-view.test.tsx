/**
 * @file p1930-chat-in-view.test.tsx
 * @description P1930: the Android app is told which chat is in view, so it shows no notification for it and removes the one it
 * has, unread or not. A call over the chat, or a hidden page, is not "in view"; a tap on the covered chat's own notification
 * brings that chat back.
 */
import { act, cleanup, render, renderHook, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import type { ChatSummary } from '@/app/data/chat-service';
import type { CallContextValue } from '@/app/contexts/call-context';

const h = vi.hoisted(() => ({ ctx: { value: null as unknown } }));
vi.mock('@/app/contexts/call-context', async (importActual) => ({
  ...(await importActual<typeof import('@/app/contexts/call-context')>()),
  useRoomCall: () => h.ctx.value as CallContextValue | null,
}));
vi.mock('@/lib/calls/call-notify', () => ({ notifyPermission: () => 'granted', askNotifications: vi.fn() }));
vi.mock('@/app/pages/chat/ConversationPane', () => ({ ConversationPane: () => null }));
vi.mock('@/app/pages/chat/ChatTranscribe', () => ({ ChatTranscribeAction: () => null }));

import { CallScreen } from '@/app/components/calls/CallScreen';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';
import { useConversationRead } from '@/app/pages/chat/use-conversation-read';
import { useThreadMentionsRead } from '@/app/pages/chat/use-thread-mentions-read';
import type { useConversationMessages } from '@/app/pages/chat/use-conversation';
import { DESKTOP_QUERY } from '@/app/hooks/use-media-query';
import { __resetStoreAppForTests } from '@/lib/store-app';
import { fakeCall, fakeCtx } from './helpers/p1711-call-fakes';

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
type Conv = ReturnType<typeof useConversationMessages>;
type Fn = (d: { conversationId?: string }) => void;
type W = { Capacitor?: unknown };

const setChatInView = vi.fn(async (_o: { conversationId: string | null }) => undefined);
const told = () => setChatInView.mock.calls.map((c) => c[0].conversationId);
const heard: { openChat?: Fn } = {};
const markRead = vi.fn(async () => undefined);
const chat = { markRead, setViewing: vi.fn(), markThreadMentions: vi.fn(async () => undefined), goToChat: vi.fn() };
const conv = (status = 'ready') => ({ status, server: [] }) as unknown as Conv;
const summary = (id = A) => ({ conversationId: id, kind: 'dm', other: { name: 'Alex' }, unreadCount: 0, manualUnread: false, unseenMentions: [] }) as unknown as ChatSummary;
const wrapper = ({ children }: { children: ReactNode }) => (
  <ChatContext.Provider value={{ ...chat, chats: [summary()] } as unknown as ChatContextValue}>{children}</ChatContext.Provider>
);

beforeEach(() => {
  h.ctx.value = null;
  setChatInView.mockClear();
  markRead.mockClear();
  heard.openChat = undefined;
  (window as unknown as W).Capacitor = {
    isNativePlatform: () => true,
    Plugins: { StoreShell: { setChatInView, getInfo: async () => ({}), addListener: async (event: string, fn: Fn) => { Object.assign(heard, { [event]: fn }); return { remove: () => undefined }; } } },
  };
  __resetStoreAppForTests();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete (window as unknown as W).Capacitor;
  __resetStoreAppForTests();
});

describe('the chat in view', () => {
  it('is told although nothing in it is unread, and taken back when it closes', () => {
    const { unmount } = renderHook(() => useConversationRead(summary(), conv(), true), { wrapper });
    expect(told()).toEqual([A]);
    expect(markRead).not.toHaveBeenCalled();
    unmount();
    expect(told()).toEqual([A, null]);
  });

  it('is not told while the call covers it, nor before its messages are here', () => {
    const { rerender } = renderHook(({ shown, status }) => useConversationRead(summary(), conv(status), shown), { wrapper, initialProps: { shown: false, status: 'ready' } });
    rerender({ shown: true, status: 'loading' });
    expect(told()).toEqual([]);
    rerender({ shown: true, status: 'ready' });
    expect(told()).toEqual([A]);
    rerender({ shown: false, status: 'ready' });
    expect(told()).toEqual([A, null]);
  });

  it('is told by an open thread, but not by one under the call screen', () => {
    h.ctx.value = { screenOpen: true };
    const { rerender } = renderHook(() => useThreadMentionsRead(summary(), 'r1', conv()), { wrapper });
    expect(told()).toEqual([]);
    h.ctx.value = { screenOpen: false };
    rerender();
    expect(told()).toEqual([A]);
  });

  it.each([
    ['a call accepted on the phone, connecting (P1921)', { handover: { callId: 'k' }, incoming: null }],
    ['a ringing call', { handover: null, incoming: { callId: 'k' } }],
    ['a call accepted on the phone, its card about to be drawn,', { handover: null, handoverPending: 'k', incoming: null }],
  ])('%s fills the screen: the chat and its thread are neither told nor read until it goes', (_name, direct) => {
    const unread = { ...summary(), unreadCount: 1, lastMessage: { id: 'm1' } } as unknown as ChatSummary;
    h.ctx.value = { screenOpen: false, direct };
    const page = renderHook(() => useConversationRead(unread, conv(), true), { wrapper });
    const thread = renderHook(() => useThreadMentionsRead(unread, 'r1', conv()), { wrapper });
    expect(told()).toEqual([]);
    expect(markRead).not.toHaveBeenCalled();
    h.ctx.value = { screenOpen: false, direct: { handover: null, incoming: null } };
    page.rerender();
    thread.rerender();
    expect(told()).toEqual([A, A]);
    expect(markRead).toHaveBeenCalled();
  });

  it('a notice that only names a call, or a ringing card in a browser, does not hide the chat', () => {
    h.ctx.value = { screenOpen: false, direct: { handover: null, incoming: { callId: 'k', noticeOnly: true } } };
    const app = renderHook(() => useConversationRead(summary(), conv(), true), { wrapper });
    expect(told()).toEqual([A]);
    app.unmount();
    delete (window as unknown as W).Capacitor;
    sessionStorage.clear(); // where the page remembers that it runs in the app
    __resetStoreAppForTests();
    h.ctx.value = { screenOpen: false, direct: { handover: null, incoming: { callId: 'k' } } };
    renderHook(() => useConversationRead({ ...summary(), unreadCount: 1 } as ChatSummary, conv(), true), { wrapper });
    expect(markRead).toHaveBeenCalled();
  });

  it('on a wide screen the call is a small card: the chat beside it is read and told', () => {
    vi.spyOn(window, 'matchMedia').mockImplementation((q: string) => ({ matches: q === DESKTOP_QUERY, media: q, addEventListener: () => undefined, removeEventListener: () => undefined }) as unknown as MediaQueryList);
    h.ctx.value = { screenOpen: false, direct: { handover: null, incoming: { callId: 'k' } } };
    renderHook(() => useConversationRead(summary(), conv(), true), { wrapper });
    expect(told()).toEqual([A]);
  });

  it('stays told while a second view of it remains, and moves with the person', () => {
    const page = renderHook(() => useConversationRead(summary(), conv(), true), { wrapper });
    const thread = renderHook(() => useThreadMentionsRead(summary(), 'r1', conv()), { wrapper });
    page.unmount();
    expect(told().at(-1)).toBe(A);
    const other = renderHook(() => useConversationRead(summary(B), conv(), true), { wrapper });
    expect(told().at(-1)).toBe(B);
    other.unmount();
    thread.unmount();
    expect(told().at(-1)).toBeNull();
  });
});

describe('a notification tapped during a call', () => {
  const show = (path: string) => {
    const ctx = fakeCtx({ conversationId: A, screenOpen: true, call: fakeCall({ status: 'in-call', tiles: [] as never }) });
    h.ctx.value = ctx;
    render(<MemoryRouter initialEntries={[path]}>{wrapper({ children: <CallScreen /> })}</MemoryRouter>);
    return ctx;
  };

  it('for the chat under the call screen: the screen gives way to it', async () => {
    const ctx = show(`/chats/c/${A}`);
    await waitFor(() => expect(heard.openChat).toBeTruthy());
    expect(ctx.setScreenOpen).not.toHaveBeenCalled();
    act(() => heard.openChat?.({ conversationId: A }));
    expect(ctx.setScreenOpen).toHaveBeenCalledWith(false);
  });

  it('for another chat: left to the page change, which a page may refuse', async () => {
    const ctx = show(`/chats/c/${A}`);
    await waitFor(() => expect(heard.openChat).toBeTruthy());
    act(() => heard.openChat?.({ conversationId: B }));
    expect(ctx.setScreenOpen).not.toHaveBeenCalled();
  });
});
