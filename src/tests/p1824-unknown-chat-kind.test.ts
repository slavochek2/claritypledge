import { describe, it, expect, vi, beforeEach } from 'vitest';
import { splitChats } from '@/app/pages/chat/chat-view-model';
import type { ChatSummary } from '@/app/data/chat-mappers';

// P1824: a migration can add a chat kind (P1748's 'circle') before the frontend that knows it is
// deployed. One such row crashed the whole /chats page: chatTitle() returned undefined and the
// sort called localeCompare on it.

const rpcMock = vi.fn();
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: (...a: unknown[]) => rpcMock(...a) } }));

const NOW = new Date('2026-12-09T12:00:00Z');
const chat = (kind: string, extra: Partial<ChatSummary> = {}): ChatSummary =>
  ({ conversationId: `${kind}-${Math.random()}`, kind, archived: false, unreadCount: 0, manualUnread: false, lastMessage: null, isPartner: false, ...extra }) as ChatSummary;

describe('P1824: a chat kind this build does not know', () => {
  beforeEach(() => rpcMock.mockReset());

  it('the list does not throw when such a chat sits beside known ones', () => {
    const list = [chat('circle'), chat('group', { org: { name: 'A' } } as never), chat('circle')];
    const { active } = splitChats(list, 'inbox', NOW);
    expect(active.map((c) => c.kind)).toContain('group');
  });

  it('getMyChats leaves out chats of an unknown kind and keeps the rest', async () => {
    const { getMyChats } = await import('@/app/data/chat-service');
    rpcMock.mockResolvedValue({
      data: [
        { conversation_id: 'c1', kind: 'circle' },
        { conversation_id: 'g1', kind: 'group' },
      ],
      error: null,
    });
    const chats = await getMyChats();
    expect(chats.map((c) => c.conversationId)).toEqual(['g1']);
  });
});
