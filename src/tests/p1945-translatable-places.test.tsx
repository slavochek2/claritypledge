// P1945 B1: the places that show full words offer "Translate" under them, outside every link and button, and not under one's own message.
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import type { ChatMessage, ChatSummary } from '@/app/data/chat-mappers';
import type { PointWithUserPosition, StoryWithAuthor } from '@/app/types';

vi.mock('@/lib/mixpanel', () => ({ analytics: { track: vi.fn() } }));
vi.mock('@/auth', () => ({ useAuth: () => ({ session: { user: { id: 'viewer-1' } }, user: { id: 'viewer-1' } }) }));
vi.mock('@/app/contexts/agent-accounts-context', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/contexts/agent-accounts-context')>()),
  useAgentAccountIds: () => ({ isAgentAccountId: () => false, operatorNameFor: () => null, isLoading: false }),
}));

import { FeedStoryCard } from '@/app/components/feed/feed-story-card';
import { FeedPointCard } from '@/app/components/feed/feed-point-card';
import { PointPositionsBlock } from '@/app/components/social/point-positions-block';
import { PointCardWithLinks } from '@/app/components/social/point-card-with-links';
import { StoryCardWithLinks } from '@/app/components/social/story-card-with-links';
import { QuotedPointCard } from '@/app/components/shared/quoted-point-card';
import { keepTranslation } from '@/app/data/kept-translations';
import { translationKey } from '@/app/data/translate-content-service';
import { LetterPositionStoryDialog } from '@/app/components/letters/letter-position-story-dialog';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';
import { MirrorContext } from '@/app/pages/chat/mirror-state';
import { MessageRow, type MessageActions } from '@/app/pages/chat/MessageRow';

const WORDS = 'Guten Morgen, wir sehen uns morgen.';

const story = {
  id: 'story-1', authorId: 'author-1', content: WORDS, visibility: 'public', currentVersion: 1, understoodCount: 0,
  createdAt: '2026-09-01T00:00:00Z', updatedAt: '2026-09-01T00:00:00Z', tags: [], systemTags: [], authorName: 'Ada', authorSlug: 'ada',
} as unknown as StoryWithAuthor;
const point = {
  id: 'point-1', statement: WORDS, tags: [], visibility: 'public', totalPositions: 0, userPosition: null,
  positionCounts: { strongly_agree: 0, agree: 0, somewhat_agree: 0, unsure: 0, somewhat_disagree: 0, disagree: 0, strongly_disagree: 0 },
} as unknown as PointWithUserPosition;

const chat: ChatSummary = {
  conversationId: 'c1', kind: 'dm', title: null, other: { id: 'other', name: 'Ada', slug: 'ada', avatarUrl: null, avatarColor: null }, org: null, event: null,
  ownerFirstName: null, lastMessage: null, unreadCount: 0, manualUnread: false, archived: false, lastReadAt: null, isPartner: false,
  membersSince: null, canSend: true, blockedByMe: false,
};
const message = (authorId: string): ChatMessage => ({
  id: 'm1', conversationId: 'c1', authorId, body: WORDS, createdAt: new Date().toISOString(), editedAt: null, deletedAt: null, isDeleted: false,
  replyToId: null, threadRootId: null, forwardedFromMessageId: null, forwardAuthorId: null, forwardSnapshot: null, kind: 'message', attachmentKind: null,
  attachmentId: null, clientId: null, contextConversationId: null, audio: null,
});
const chatValue = { userId: 'viewer-1', status: 'ready', chats: [chat], authors: {}, missingAuthors: new Set(), ensureAuthors: vi.fn(), outbox: [], subscribe: () => () => undefined } as unknown as ChatContextValue;
const actions: MessageActions = {
  onReply: vi.fn(), onForward: vi.fn(), onClarify: vi.fn(), onThread: vi.fn(), onMarkUnread: vi.fn(), onEdit: vi.fn(), onDelete: vi.fn(),
  onRetry: vi.fn(), onDiscard: vi.fn(), onJumpTo: vi.fn(), lookup: vi.fn(async () => null), getLoaded: () => undefined, version: 0,
};
const row = (authorId: string) => (
  <ChatContext.Provider value={chatValue}>
    <MirrorContext.Provider value={null}>
      <ul><MessageRow msg={message(authorId)} mine={authorId === 'viewer-1'} viewerId="viewer-1" author={undefined} authors={{}} compact={false} highlight={false} actions={actions} /></ul>
    </MirrorContext.Provider>
  </ChatContext.Provider>
);

const show = (node: ReactNode) => render(<MemoryRouter>{node}</MemoryRouter>);
const translate = () => screen.queryByRole('button', { name: 'Translate' });

const cardStory = { id: 'story-1', authorId: 'author-1', text: WORDS, createdAt: '2026-09-01T00:00:00Z', visibility: 'public', linkedPointIds: [], understoodCount: 0 } as never;
const cardPoint = { id: 'point-1', text: WORDS, visibility: 'public', createdAt: '2026-09-01T00:00:00Z' } as never;
const ada = { id: 'author-1', name: 'Ada', slug: 'ada' } as never;

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('cp_languages_preview', '1');
});

describe('Translate under full words', () => {
  it.each([
    ['a feed story card', <FeedStoryCard key="s" story={story} linkedPoints={[]} />],
    ['a feed point card', <FeedPointCard key="p" point={point} />],
    ['a chat message from another person', row('other')],
  ])('is on %s, outside every link and button', (_name, node) => {
    show(node);
    const button = translate();
    expect(button).not.toBeNull();
    expect(button?.parentElement?.closest('a, button, [role="button"], p')).toBeNull();
  });

  it.each([['private', 0], ['public', 1]])('on a shared canvas: a %s story linked to a point has %i', (visibility, count) => {
    const canvas = { setPosition: vi.fn(), removePosition: vi.fn(), reader: true, sharedLabel: 'Shared' } as never;
    show(<FeedPointCard point={{ ...point, visibility: 'private' } as never} surface="canvas" linkedStories={[{ ...story, visibility } as never]} canvas={canvas} />);
    if (!screen.queryAllByText(/Ada/).length) fireEvent.click(screen.getByRole('button', { name: /stor/i }));
    expect(screen.queryAllByRole('button', { name: 'Translate' })).toHaveLength(count);
  });

  it.each([['the other person', false, 1], ['yourself', true, 0]])('on an answer to a letter by %s', (_who, isOwn, count) => {
    const answer = { storyId: 's', authorId: 'a', authorName: 'Ada', authorAvatarUrl: null, authorAvatarColor: null, authorHasPledged: false, content: WORDS, tags: [], isOwn, deliveryId: 'd' };
    show(<LetterPositionStoryDialog state={{ mode: 'view', story: answer }} onClose={vi.fn()} onSaved={vi.fn()} />);
    expect(screen.getByText(WORDS)).toBeTruthy();
    expect(screen.queryAllByRole('button', { name: 'Translate' })).toHaveLength(count);
  });

  // A card that opens on a tap has the line under it; a card that stays has it under the words. Never both, never inside a control.
  it.each([
    ['a story card that opens', <StoryCardWithLinks key="1" story={cardStory} author={ada} linkedPoints={[]} />, 'story'],
    ['a story card that stays', <StoryCardWithLinks key="2" story={cardStory} author={ada} linkedPoints={[]} disableNavigation />, 'story'],
    ['a point card that opens', <PointCardWithLinks key="3" point={cardPoint} linkedStories={[]} />, 'point'],
    ['a point card that stays', <PointCardWithLinks key="4" point={cardPoint} linkedStories={[]} disableNavigation />, 'point'],
    ['a quoted point that opens', <QuotedPointCard key="5" point={point as never} />, 'point'],
    ['a quoted point with its own Details', <QuotedPointCard key="6" point={point as never} openViaDetails />, 'point'],
  ])('is once on %s, and the paragraph turns in place', async (_name, node, kind) => {
    localStorage.setItem('cp_language', JSON.stringify({ tag: 'en', chosen: true }));
    keepTranslation(translationKey({ kind: kind as 'story', id: `${kind}-1` }, 'en'), WORDS, { text: 'Good morning, see you tomorrow.', language: 'de' }, '');
    show(node);
    const button = screen.getByRole('button', { name: 'Translate' });
    expect(button.parentElement?.closest('a, button, [role="button"], p')).toBeNull();
    const paragraph = screen.getByText(WORDS);
    fireEvent.click(button);
    await screen.findByRole('button', { name: 'See original' });
    expect(paragraph).toHaveTextContent('Good morning, see you tomorrow.');
    expect(paragraph.closest('[lang]')?.getAttribute('lang')).toBe('en');
    expect(paragraph.isConnected).toBe(true);
  });

  it.each([['private', 0], ['public', 1]])('on a shared canvas: a %s story in the list of positions has %i', (visibility, count) => {
    const canvas = { sharedLabel: 'Shared', addedStoryIds: new Set<string>(), onRemoveAddedStory: vi.fn() };
    show(<PointPositionsBlock
      positions={[]} counts={{ strongly_agree: 0, agree: 0, somewhat_agree: 0, unsure: 0, somewhat_disagree: 0, disagree: 0, strongly_disagree: 0 } as never}
      stories={[{ ...story, visibility } as never]} viewerId="viewer-1" filter="all" onFilterChange={vi.fn()} expandedId="author-1" onExpandedChange={vi.fn()} canvas={canvas}
    />);
    expect(screen.getByText(WORDS)).toBeTruthy();
    expect(screen.queryAllByRole('button', { name: 'Translate' })).toHaveLength(count);
  });

  it('is not under your own chat message', () => {
    show(row('viewer-1'));
    expect(screen.getByText(WORDS)).toBeTruthy();
    expect(translate()).toBeNull();
  });
});
