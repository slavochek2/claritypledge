/** P1813: a forward's photos sit inside the forwarded card, after the forwarder's own note. */
import { act, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/auth', () => ({ useAuth: () => ({ user: { id: 'me' } }) }));
vi.mock('@/app/pages/chat/chat-state', () => ({ useChat: () => ({ chats: [] }) }));
vi.mock('@/app/data/chat-media-service', async (importActual) => ({
  ...(await importActual<typeof import('@/app/data/chat-media-service')>()),
  getMessageMediaUrls: () => new Promise(() => undefined),
  forgetMessageMediaUrls: () => undefined,
}));

import type { ChatMessage } from '@/app/data/chat-mappers';
import { MessageContent } from '@/app/pages/chat/MessageContent';
import { ForwardedBody } from '@/app/pages/chat/MessageParts';

const base = {
  id: 'f1', conversationId: 'c', authorId: 'u', body: 'my note', createdAt: '2026-01-01T00:00:00Z', editedAt: null, deletedAt: null,
  isDeleted: false, replyToId: null, threadRootId: null, forwardedFromMessageId: null, forwardAuthorId: null, forwardSnapshot: null,
  kind: 'message', attachmentKind: null, attachmentId: null, media: [{ id: 'a', width: 8, height: 6 }],
} as unknown as ChatMessage;
const forward = {
  ...base, kind: 'forward',
  forwardSnapshot: { authorName: 'Grace Hopper', body: 'original words', createdAt: '2026-01-01T00:00:00Z', conversationKind: 'group', conversationTitle: null, thread: [] },
} as unknown as ChatMessage;

const row = (m: ChatMessage) => (
  <MemoryRouter>
    <MessageContent server={m} note={<p data-testid="note">my note</p>} />
    <ForwardedBody msg={m} viewerId="me" />
  </MemoryRouter>
);

beforeEach(() => { vi.stubGlobal('IntersectionObserver', undefined); });

describe('P1813 forwarded photos', () => {
  it('a forward with media and a note: the grid is inside the forwarded card, after the note', async () => {
    render(row(forward));
    await act(async () => { await Promise.resolve(); });
    const card = screen.getByTestId('forwarded-card');
    const grid = within(card).getByTestId('photo-grid');
    expect(document.querySelectorAll('[data-testid="photo-grid"]')).toHaveLength(1);
    expect(screen.getByTestId('note').compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('a plain message with media renders the grid outside any forwarded card', async () => {
    render(row(base));
    await act(async () => { await Promise.resolve(); });
    const grid = screen.getByTestId('photo-grid');
    expect(grid.closest('[data-testid="forwarded-card"]')).toBeNull();
    expect(screen.queryByTestId('forwarded-card')).toBeNull();
  });
});
