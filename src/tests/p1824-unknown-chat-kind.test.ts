import { describe, it, expect, vi, beforeEach } from 'vitest';
import { splitChats } from '@/app/pages/chat/chat-view-model';
import type { ChatSummary } from '@/app/data/chat-mappers';

// P1824: a migration can add a chat kind (P1748's 'circle' was the first) before the frontend that knows it is
// deployed. One such row crashed the whole /chats page: chatTitle() returned undefined and the
// sort called localeCompare on it. 'future_kind' stands for any kind this build does not know yet.

const rpcMock = vi.fn();
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: (...a: unknown[]) => rpcMock(...a) } }));

const NOW = new Date('2026-12-09T12:00:00Z');
const chat = (kind: string, extra: Partial<ChatSummary> = {}): ChatSummary =>
  ({ conversationId: `${kind}-${Math.random()}`, kind, archived: false, unreadCount: 0, manualUnread: false, lastMessage: null, isPartner: false, ...extra }) as ChatSummary;

describe('P1824: a chat kind this build does not know', () => {
  beforeEach(() => rpcMock.mockReset());

  it('the list does not throw when such a chat sits beside known ones', () => {
    const list = [chat('future_kind'), chat('group', { org: { name: 'A' } } as never), chat('future_kind')];
    const { active } = splitChats(list, 'inbox', NOW);
    expect(active.map((c) => c.kind)).toContain('group');
  });

  it('getMyChats leaves out chats of an unknown kind and keeps the rest', async () => {
    const { getMyChats } = await import('@/app/data/chat-service');
    rpcMock.mockResolvedValue({
      data: [
        { conversation_id: 'c1', kind: 'future_kind' },
        { conversation_id: 'g1', kind: 'group' },
      ],
      error: null,
    });
    const chats = await getMyChats();
    expect(chats.map((c) => c.conversationId)).toEqual(['g1']);
  });
});
