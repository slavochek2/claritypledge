/**
 * @file p1711-chat-list-offer.test.tsx
 * @description P1770 (was P1711 review round 45): the real chats list no longer carries the notification offer.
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
import { noteCallEnded, resetCardMemory } from '@/app/pages/chat/call/call-notify-card-state';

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
  resetCardMemory();
  perm.value = 'default';
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('P1770 the chats list carries no notification offer', () => {
  it('after a call ended, with the browser still to be asked, the list shows none', async () => {
    noteCallEnded(ME);
    await mountList();
    expect(screen.getByTestId('chat-list')).toBeTruthy();
    expect(screen.queryByTestId('call-notify-offer')).toBeNull();
  });
});
