/**
 * @file p1711-chat-list-offer.test.tsx
 * @description P1711 review round 45 (Codex 5): the notification offer at its one production place, the chats list. The
 * banner's own tests render it alone; this renders the real ChatList, so removing the banner from the list fails here.
 * Harness as in p1631-clarify-entries.test.tsx: the database is mocked at the rpc boundary.
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSummary } from '@/app/data/chat-mappers';

const ME = 'user-id-me';
const perm = vi.hoisted(() => ({ value: 'default' as string }));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn(async () => ({ data: null, error: null })), functions: { invoke: vi.fn() } } }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
vi.mock('@/auth', () => ({ useAuth: () => ({ user: { id: ME, name: 'Ada', email: 'ada@example.com' }, sessionChecked: true }) }));
vi.mock('@/app/data/chat-live-transcription', () => ({ getChatLiveTranscription: async () => null, hasTranscribedInChat: async () => false }));
vi.mock('@/app/data/room-transcription-state', () => ({ getChatTranscriptionProcessing: async () => [], getMyRoomStates: async () => new Map() }));
vi.mock('@/lib/device/is-ios', () => ({ isIOSDevice: () => false }));
vi.mock('@/lib/calls/call-notify', () => ({ notifyPermission: () => perm.value, askNotifications: vi.fn(async () => 'default') }));

import { ChatList } from '@/app/pages/chat/ChatList';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';
import { markCallsUsed, resetBannerMemory, subscribeCallsUsed } from '@/app/pages/chat/call/call-notify-banner-state';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';

const MIRROR = {
  conversationId: 'conv-mirror', kind: 'mirror', title: 'Mira', other: null, org: null, event: null, ownerFirstName: 'Ana', lastMessage: null,
  unreadCount: 0, manualUnread: false, archived: false, lastReadAt: null, isPartner: false, membersSince: null, canSend: true, blockedByMe: false,
} as unknown as ChatSummary;

function chatValue(chats: ChatSummary[]): ChatContextValue {
  return {
    userId: ME, status: 'ready', error: null, chats, unreadCount: 0, refresh: vi.fn(async () => chats), setArchived: vi.fn(), setManualUnread: vi.fn(),
    markRead: vi.fn(), subscribe: () => () => undefined, setViewing: vi.fn(), revision: 0, authors: {}, missingAuthors: new Set(), ensureAuthors: vi.fn(),
    outbox: [], sendMessage: vi.fn(), retrySend: vi.fn(), discardSend: vi.fn(), block: vi.fn(), unblock: vi.fn(), goToChat: vi.fn(), resync: vi.fn(),
  } as ChatContextValue;
}
async function mountList() {
  render(
    <MemoryRouter initialEntries={['/chats']}>
      <ChatContext.Provider value={chatValue([MIRROR])}>
        <Routes><Route path="*" element={<ChatList activeId={null} />} /></Routes>
      </ChatContext.Provider>
    </MemoryRouter>,
  );
  await act(async () => {});
}

beforeEach(() => {
  cleanup();
  localStorage.clear();
  // Added (round 46, Gemini 2): the banner's in-memory state too, as the founder file does.
  resetBannerMemory();
  perm.value = 'default';
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('P1711 the notification offer on the chats list', () => {
  it('after this person has been in a call, the chats list shows the offer, without a reload', async () => {
    await mountList();
    expect(screen.queryByTestId('call-notify-offer')).toBeNull();
    act(() => markCallsUsed());
    const offer = screen.getByTestId('call-notify-offer');
    expect(offer.textContent).toContain(CALL_SCREEN_COPY.notifyOffer);
    expect(screen.getByTestId('chat-list').contains(offer)).toBe(true);
  });

  it('control: with notifications already allowed, the chats list shows no offer', async () => {
    perm.value = 'granted';
    markCallsUsed();
    await mountList();
    expect(screen.getByTestId('chat-list')).toBeTruthy();
    expect(screen.queryByTestId('call-notify-offer')).toBeNull();
  });

  // New (review round 50, Gemini 1): another tab's write wakes the list only for the offer's own keys, or a clear.
  // Changed (round 51, Codex 4): each event names its storage area, as a browser's does; session storage is not heard.
  it('another tab\'s storage write wakes the list only for the offer\'s keys or a clear', () => {
    const heard = vi.fn();
    const stop = subscribeCallsUsed(heard);
    // The setup file's localStorage is a plain object, which jsdom refuses as `storageArea`, so the area is set afterwards.
    const inArea = (key: string | null, area: unknown) =>
      Object.defineProperty(new StorageEvent('storage', { key }), 'storageArea', { value: area });
    const local = (key: string | null) => inArea(key, localStorage);
    window.dispatchEvent(local('sb-auth-token'));
    expect(heard, 'an unrelated key').not.toHaveBeenCalled();
    window.dispatchEvent(inArea(null, sessionStorage));
    expect(heard, 'session storage cleared').not.toHaveBeenCalled();
    window.dispatchEvent(local('cp.calls.used'));
    window.dispatchEvent(local('cp.callNotifyBanner.hidden'));
    window.dispatchEvent(local(null));
    expect(heard).toHaveBeenCalledTimes(3);
    stop();
    window.dispatchEvent(local('cp.calls.used'));
    expect(heard, 'nothing after unsubscribing').toHaveBeenCalledTimes(3);
  });
});
