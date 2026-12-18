/**
 * @file p1857-hidden-thread-mentions.test.tsx
 * @description P1857 with P1521: a round's thread stays mounted in a closed call panel (D69), so the tags in it are seen
 * only while the panel shows it. Outside the call the thread tells nothing of the call.
 */
import { MemoryRouter } from 'react-router-dom';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatSummary } from '@/app/data/chat-service';

const h = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('@/app/pages/chat/use-thread-mentions-read', () => ({ useThreadMentionsRead: (_s: unknown, _r: unknown, _c: unknown, inCall: boolean) => h.read(inCall) }));
vi.mock('@/app/pages/chat/use-conversation', async (importActual) => ({
  ...(await importActual<typeof import('@/app/pages/chat/use-conversation')>()),
  useConversationMessages: () => ({ status: 'loading', messages: [], server: [], hasMore: false, loadingEarlier: false, loadEarlier: vi.fn(), send: vi.fn(), retry: vi.fn(), discard: vi.fn(), reload: vi.fn() }),
}));

import { ThreadPanel } from '@/app/pages/chat/ThreadPanel';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';

const summary = { conversationId: 'c1', kind: 'circle', unreadCount: 0 } as unknown as ChatSummary;
const show = (props: { focusable?: boolean; inCallPanel?: { closePanel: () => void } }) => {
  render(
    <ChatContext.Provider value={{ chats: [summary], userId: 'user-id-1', authors: {}, missingAuthors: new Set(), ensureAuthors: vi.fn() } as unknown as ChatContextValue}>
      <MemoryRouter><ThreadPanel summary={summary} rootId="r1" highlightId={null} onClose={vi.fn()} {...props} /></MemoryRouter>
    </ChatContext.Provider>,
  );
  return h.read.mock.lastCall?.[0];
};

afterEach(() => { cleanup(); h.read.mockClear(); });

describe('a thread in the call panel counts as on screen only while it shows', () => {
  it('shown in the panel: yes', () => { expect(show({ inCallPanel: { closePanel: vi.fn() }, focusable: true })).toBe(true); });
  it('kept in a closed panel: no', () => { expect(show({ inCallPanel: { closePanel: vi.fn() }, focusable: false })).toBe(false); });
  it('outside the call: no', () => { expect(show({})).toBe(false); });
});
