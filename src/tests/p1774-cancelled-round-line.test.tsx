/**
 * @file p1774-cancelled-round-line.test.tsx
 * @description P1774: a listening round that was cancelled or declined leaves no trace in the chat or the chat list.
 * A message a person deleted keeps saying "Message deleted" (the control in every block).
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatMessage, ChatSummary } from '@/app/data/chat-service';
import type { ConversationApi } from '@/app/pages/chat/MessageList';

vi.mock('@/lib/supabase', () => ({ supabase: {} }));
vi.mock('sonner', () => ({ toast: vi.fn() }));
vi.mock('@/app/pages/chat/MessageRow', () => ({
  MessageRow: ({ msg }: { msg: ChatMessage }) => <li data-msg={msg.id}>{msg.isDeleted ? 'Message deleted' : msg.body}</li>,
}));

import { MessageList } from '@/app/pages/chat/MessageList';
import { listPreview } from '@/app/pages/chat/chat-preview';
import { patchRow } from '@/app/pages/chat/chat-refetch';

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
});

const m = (id: string, createdAt: string, over: Partial<ChatMessage> = {}): ChatMessage => ({
  id, conversationId: 'c', authorId: 'me', body: 'words', createdAt, editedAt: null, deletedAt: null, isDeleted: false, replyToId: null, threadRootId: null,
  forwardedFromMessageId: null, forwardAuthorId: null, forwardSnapshot: null, kind: 'message', attachmentKind: null, attachmentId: null, clientId: null, contextConversationId: null, ...over,
});
const gone = { isDeleted: true, body: null, deletedAt: '2026-12-03T10:00:00.000Z' };
const cancelled = (id: string, at: string) => m(id, at, { ...gone, systemKind: 'listening_round' });

function tree(messages: ChatMessage[]) {
  const conv = {
    status: 'ready', messages, stats: new Map(), hasMore: false, loadingEarlier: false, loadEarlier: vi.fn(), ensureLoaded: vi.fn(), lookup: vi.fn(), getLoaded: vi.fn(),
    syncVersion: 0, retrySend: vi.fn(), discard: vi.fn(), edit: vi.fn(), reload: vi.fn(),
  } as unknown as ConversationApi;
  return <MemoryRouter><MessageList conv={conv} actions={{} as never} viewerId="me" authors={{}} label="Messages" empty="Nothing here yet" /></MemoryRouter>;
}
const mount = (messages: ChatMessage[]) => render(tree(messages));

describe('P1774 chat', () => {
  it('a cancelled round leaves no row and no day divider', () => {
    mount([m('a', '2026-12-01T10:00:00.000Z'), cancelled('x', '2026-12-02T10:00:00.000Z')]);
    expect(document.querySelector('[data-msg="a"]')).not.toBeNull();
    expect(document.querySelector('[data-msg="x"]')).toBeNull();
    expect(screen.queryByText('Message deleted')).toBeNull();
    expect(document.querySelectorAll('li[role="presentation"]')).toHaveLength(1);
  });

  it('a chat holding only cancelled rounds shows its empty state', () => {
    mount([cancelled('x', '2026-12-02T10:00:00.000Z')]);
    expect(screen.getByText('Nothing here yet')).toBeInTheDocument();
  });

  it('CONTROL: a message a person deleted, and another removed system line, still say so', () => {
    mount([m('p', '2026-12-01T10:00:00.000Z', gone), m('s', '2026-12-01T10:01:00.000Z', { ...gone, systemKind: 'round_thread' })]);
    expect(screen.getAllByText('Message deleted')).toHaveLength(2);
  });
});

describe('P1774 a round cancelled while the reader is scrolled up', () => {
  const at = (id: string, minute: number, author: string, over: Partial<ChatMessage> = {}) => m(id, `2026-12-01T10:0${minute}:00.000Z`, { authorId: author, ...over });
  const goneLine = { ...cancelled('x', '2026-12-01T10:02:00.000Z'), authorId: 'u2' };
  function scrolledUp(start: ChatMessage[]) {
    const r = mount(start);
    const el = document.querySelector('ul[role="log"]')!.parentElement!.parentElement as HTMLElement;
    Object.defineProperty(el, 'scrollHeight', { configurable: true, value: 2000 });
    Object.defineProperty(el, 'clientHeight', { configurable: true, value: 400 });
    el.scrollTop = 100;
    fireEvent.scroll(el);
    return { el, show: (next: ChatMessage[]) => r.rerender(tree(next)) };
  }
  const line = at('x', 2, 'u2', { systemKind: 'listening_round' });

  it.each(['me', 'u2'])('keeps the place and counts nothing (last remaining message by %s)', (author) => {
    const a = at('a', 1, author);
    const { el, show } = scrolledUp([a, line]);
    show([a, goneLine]);
    expect(el.scrollTop).toBe(100);
    expect(screen.queryByText(/1 new/)).toBeNull();
    expect(screen.queryByLabelText(/, \d+ new$/)).toBeNull();
  });

  it('a line counted on arrival is uncounted when it goes', () => {
    const a = at('a', 1, 'u2');
    const { show } = scrolledUp([a]);
    show([a, line]);
    expect(screen.getByLabelText('Jump to the newest message, 1 new')).toBeInTheDocument();
    show([a, goneLine]);
    expect(screen.queryByLabelText(/, \d+ new$/)).toBeNull();
  });

  it('CONTROL: a message arriving with the removal still counts', () => {
    const a = at('a', 1, 'u2');
    const { show } = scrolledUp([a, line]);
    show([a, goneLine, at('b', 3, 'u2')]);
    expect(screen.getByLabelText('Jump to the newest message, 1 new')).toBeInTheDocument();
  });
});

const summary = (over: Record<string, unknown>): ChatSummary => ({
  conversationId: 'c', kind: 'event', unreadCount: 0,
  lastMessage: { id: 'x', authorId: 'u2', authorName: 'Ada', body: 'before', kind: 'message', isDeleted: false, createdAt: '2026-12-02T10:00:00.000Z', systemKind: null, ...over },
} as unknown as ChatSummary);

describe('P1774 chat list', () => {
  it('a removed round as the last message reads as nothing until the list refetches', () => {
    expect(listPreview(summary({ isDeleted: true, body: 'Message deleted', systemKind: 'listening_round' }), 'me').text).toBe('');
    const live = patchRow([summary({ systemKind: 'listening_round' })], { type: 'UPDATE', message: cancelled('x', '2026-12-02T10:00:00.000Z') }, 'me', null, null);
    expect(listPreview(live.chats[0] as ChatSummary, 'me').text).toBe('');
  });

  it('an already removed round never replaces the last message when it arrives late', () => {
    const before = [summary({ id: 'a' })];
    const after = patchRow(before, { type: 'INSERT', message: { ...cancelled('x', '2026-12-03T10:00:00.000Z'), authorId: 'u2' } }, 'me', null, null);
    expect(after.chats[0]?.lastMessage?.id).toBe('a');
    expect(after.chats[0]?.unreadCount).toBe(0);
  });

  it('CONTROL: a message a person deleted still says so', () => {
    expect(listPreview(summary({ isDeleted: true, body: 'Message deleted' }), 'me').text).toBe('Message deleted');
    const live = patchRow([summary({})], { type: 'UPDATE', message: m('x', '2026-12-02T10:00:00.000Z', gone) }, 'me', null, null);
    expect(listPreview(live.chats[0] as ChatSummary, 'me').text).toBe('Message deleted');
  });
});
