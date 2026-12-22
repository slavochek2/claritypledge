/**
 * P1778 UAT 1: a story topic is the full story card (its linked points collapsed, with no other stories under them) in the picker and in the round, for a player and for a watcher; a viewer who
 * cannot read the story gets the one line. Other surfaces keep their cards exactly as they were.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { FeedStoryCard } from '@/app/components/feed/feed-story-card';
import { StoryCardDetail } from '@/app/components/social/StoryCardDetail';
import { ListeningTopicPicker } from '@/app/pages/chat/call/ListeningTopicPicker';
import { RoundTopic } from '@/app/pages/chat/call/RoundTopic';
import { keepTopicsOpenFor } from '@/app/pages/chat/call/use-topic-open';
import type { ListeningRound } from '@/app/data/call-listening-types';
import type { PointSummary, StoryWithAuthor } from '@/app/types';

vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn(), functions: { invoke: vi.fn() } } }));
vi.mock('@/lib/mixpanel', () => ({ analytics: { track: vi.fn() } }));
vi.mock('@/auth', () => ({ useAuth: () => ({ session: { user: { id: 'u1' } }, user: { id: 'u1' }, isLoading: false }) }));
vi.mock('@/app/contexts/agent-accounts-context', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/contexts/agent-accounts-context')>()),
  useAgentAccountIds: () => ({ isAgentAccountId: () => false, operatorNameFor: () => null, isLoading: false }),
}));
vi.mock('@/app/components/shared/remove-position-dialog', () => ({
  RemovePositionDialog: () => null,
  useRemovePositionGuard: () => ({ dialogProps: {}, guardedRemovePosition: async () => undefined }),
}));
vi.mock('@/app/pages/chat/call/ListeningRoundPointCard', () => ({ ListeningRoundPointCard: () => <div data-testid="point-card" /> }));
const h = vi.hoisted(() => ({ loadAttachment: vi.fn(), getStoriesForPoints: vi.fn() }));
vi.mock('@/app/data/chat-ui-helpers', async (orig) => ({ ...(await orig<object>()), loadAttachment: h.loadAttachment }));
vi.mock('@/app/data/stories-service', async (orig) => ({
  ...(await orig<object>()),
  storiesService: { getStoriesForPoints: h.getStoriesForPoints },
}));

const story = {
  id: 's1', authorId: 'speaker', content: 'The meeting that went nowhere.', visibility: 'public', currentVersion: 1, understoodCount: 0,
  createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', tags: [], systemTags: [], authorName: 'Sam Speaker', authorSlug: 'sam',
} as unknown as StoryWithAuthor;
const otherStory = (id: string, content: string) => ({ ...story, id, content, authorId: 'other', authorName: 'Olive Other', authorSlug: 'olive' }) as unknown as StoryWithAuthor;
const point = (id: string, statement: string) => ({
  id, statement, tags: [], systemTags: [], visibility: 'public', positionCounts: {}, userPosition: null,
}) as unknown as PointSummary;
const linkedPoints = [point('p1', 'Meetings need a goal'), point('p2', 'Agendas help')];

const round = { id: 'r1', pointId: null, storyId: 's1', speakerId: 'speaker', listenerId: 'listener', partnerId: 'listener', starterId: 'speaker' } as unknown as ListeningRound;
const closed = (viewerId: string, text: string | null = 'The meeting that went nowhere.') => render(
  <MemoryRouter><RoundTopic round={round} viewerId={viewerId} topicPreview={text ? { kind: 'story', id: 's1', text } : null} /></MemoryRouter>,
);
/** P1857 round 11, D123: the story's card opens from its one line, at every size. */
const inRound = (...args: Parameters<typeof closed>) => {
  const v = closed(...args);
  const line = screen.getByTestId('listening-topic-line');
  if (line.getAttribute('aria-expanded') === 'false') fireEvent.click(line);
  return v;
};
let call = 0;

beforeEach(() => {
  call += 1;
  keepTopicsOpenFor(`conv-${call}:`); // another call: every topic starts closed
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  h.loadAttachment.mockReset().mockResolvedValue({ kind: 'story', id: 's1', title: 't', tags: [], story, linkedPoints });
  h.getStoriesForPoints.mockReset().mockResolvedValue(new Map([
    ['p1', [otherStory('o1', 'Another take on goals')]],
    ['p2', [otherStory('o2', 'Agenda tale'), otherStory('o3', 'Another agenda tale')]],
  ]));
});
afterEach(cleanup);

describe('the story topic in the round (UAT 1)', () => {
  it.each([['a player', 'listener'], ['a watcher', 'watcher']])('is the full story card for %s, read as that viewer', async (_who, viewer) => {
    inRound(viewer);
    expect(await screen.findByTestId('listening-round-story-card')).toBeTruthy();
    expect(screen.getByTestId('feed-story-card-s1').textContent).toContain('The meeting that went nowhere.');
    expect(h.loadAttachment).toHaveBeenCalledWith('story', 's1', viewer);
  });

  it('shows a placeholder, not the words, while it loads, and the card when a watcher has no preview text yet', async () => {
    h.loadAttachment.mockReturnValue(new Promise(() => undefined));
    const v = inRound('listener');
    expect(screen.getByTestId('listening-round-story-loading')).toBeTruthy();
    expect(screen.queryByTestId('listening-topic-preview')).toBeNull();
    v.unmount();
    h.loadAttachment.mockResolvedValue({ kind: 'story', id: 's1', title: 't', tags: [], story, linkedPoints });
    inRound('watcher', null);
    expect(await screen.findByTestId('listening-round-story-card')).toBeTruthy();
  });

  it('keeps the linked points collapsed by default; opened, each has its position buttons and no other stories under it', async () => {
    inRound('listener');
    await screen.findByTestId('listening-round-story-card');
    expect(screen.queryAllByTestId('quoted-point-card')).toHaveLength(0);
    fireEvent.click(screen.getByText('2 points'));
    const cards = await screen.findAllByTestId('quoted-point-card');
    expect(cards).toHaveLength(2);
    for (const c of cards) expect(within(c).getAllByTestId(/-group$/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/^\d+ stor(y|ies)$/)).toBeNull();
    expect(screen.queryByText('Another take on goals')).toBeNull();
  });

  it("does not read the points' other stories (founder UAT 2026-12-08: a story inside the story)", async () => {
    inRound('listener');
    await screen.findByTestId('listening-round-story-card');
    expect(h.getStoriesForPoints).not.toHaveBeenCalled();
  });

  it.each([['cannot be found', () => h.loadAttachment.mockResolvedValue(null)], ['fails to load', () => h.loadAttachment.mockRejectedValue(new Error('offline'))]])(
    'is the one line with its text when the story %s',
    async (_why, arrange) => {
      arrange();
      inRound('watcher');
      await waitFor(() => expect(screen.getByTestId('listening-topic-preview').getAttribute('aria-busy')).toBe('false'));
      expect(screen.getByTestId('listening-topic-preview').textContent).toContain('The meeting that went nowhere.');
      expect(screen.queryByTestId('listening-round-story-card')).toBeNull();
    },
  );

  it('is nothing when the story cannot be read and there are no words', async () => {
    h.loadAttachment.mockResolvedValue(null);
    inRound('watcher', null);
    await waitFor(() => expect(screen.queryByTestId('listening-round-story-loading')).toBeNull());
    expect(screen.queryByTestId('listening-topic-preview')).toBeNull();
    expect(screen.queryByTestId('listening-round-story-card')).toBeNull();
  });

  // Round 11, D123 replaces "the one line that opens on a tap for a phone or a short window" and its preview of the text.
  it('is one quiet line, "See the story", with none of its text and no read, until it is opened; then "Show less"', async () => {
    const v = closed('listener');
    const line = screen.getByTestId('listening-topic-line');
    expect(line.textContent).toBe('See the story');
    expect(line.className).not.toMatch(/lg:hidden|max-height:700px/);
    expect(v.container.textContent).toBe('See the story');
    expect(h.loadAttachment).not.toHaveBeenCalled();
    fireEvent.click(line);
    expect(line.textContent).toBe('Show less');
    await screen.findByTestId('listening-round-story-card');
    fireEvent.click(line);
    expect(line.textContent).toBe('See the story');
    expect(screen.getByTestId('listening-round-story-card').closest('.hidden')).not.toBeNull();
    fireEvent.click(line);
    expect(h.loadAttachment, 'opened again: read once').toHaveBeenCalledTimes(1);
    expect(v.container.querySelector('.hidden [data-testid="listening-round-story-card"]')).toBeNull();
  });
});

describe('the picked story in the picker (UAT 1)', () => {
  it('is the full story card, with Change and Remove below it', async () => {
    render(
      <MemoryRouter>
        <ListeningTopicPicker topics={[]} loading={false} selected={{ kind: 'story', id: 's1', label: 'The meeting that went nowhere.' }} viewerId="u1" partnerId="listener" onSelect={vi.fn()} />
      </MemoryRouter>,
    );
    expect(await screen.findByTestId('listening-round-story-card')).toBeTruthy();
    expect(screen.queryByTestId('listening-topic-line')).toBeNull();
    expect(screen.getByRole('button', { name: 'Change' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove' })).toBeTruthy();
    const area = screen.getByTestId('listening-topic-card-area');
    expect(area.className).toContain('overflow-y-auto');
    // D66: it may shrink and scroll but never grows, so Change and Remove stand directly under the card.
    expect(area.className).toContain('shrink');
    expect(area.className).not.toContain('flex-1');
    expect(area.className).not.toMatch(/(^| )max-h-/);
  });

  it('on a phone or a short window is one line that opens the card on a tap', async () => {
    render(
      <MemoryRouter>
        <ListeningTopicPicker topics={[]} loading={false} selected={{ kind: 'story', id: 's1', label: 'The meeting that went nowhere.' }} viewerId="u1" partnerId="listener" onSelect={vi.fn()} />
      </MemoryRouter>,
    );
    const line = screen.getByTestId('listening-topic-selected-line');
    expect(line.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByTestId('listening-topic-card-area').className).toContain('max-lg:hidden'); // P1857 D83: the call's phone layout runs to 1023 px
    fireEvent.click(line);
    expect(line.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByTestId('listening-topic-card-area').className).not.toContain('max-lg:hidden');
  });

  // D83 replaces "a newly picked topic starts as its one line again": opened is kept per point or story (use-topic-open.ts).
  it('D83: another topic starts as its one line; the opened one is still open when it comes back', () => {
    const pick = (id: string) => (
      <MemoryRouter>
        <ListeningTopicPicker topics={[]} loading={false} selected={{ kind: 'story', id, label: 'A story' }} viewerId="u1" partnerId="listener" onSelect={vi.fn()} />
      </MemoryRouter>
    );
    const v = render(pick('s-d83-a'));
    fireEvent.click(screen.getByTestId('listening-topic-selected-line'));
    expect(screen.getByTestId('listening-topic-selected-line').getAttribute('aria-expanded')).toBe('true');
    v.rerender(pick('s-d83-b'));
    expect(screen.getByTestId('listening-topic-selected-line').getAttribute('aria-expanded')).toBe('false');
    v.rerender(pick('s-d83-a'));
    expect(screen.getByTestId('listening-topic-selected-line').getAttribute('aria-expanded')).toBe('true');
  });
});

describe('other surfaces are unchanged', () => {
  it('a story card keeps its points closed and shows no stories toggle', () => {
    render(<MemoryRouter><FeedStoryCard story={story} linkedPoints={linkedPoints} currentUserId="u1" /></MemoryRouter>);
    expect(screen.getByTestId('feed-story-point-expander').getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByTestId('quoted-point-card')).toBeNull();
    fireEvent.click(screen.getByTestId('feed-story-point-expander'));
    expect(screen.getAllByTestId('quoted-point-card')).toHaveLength(2);
    expect(screen.queryByText(/^\d+ stor(y|ies)$/)).toBeNull();
  });

  it('the story page still hides the linked-stories toggle on its quoted points', () => {
    render(
      <MemoryRouter>
        <StoryCardDetail
          story={story}
          linkedPoints={linkedPoints}
          positionCounts={new Map()}
          userPositions={new Map()}
          currentUserId="u1"
          context="story-detail"
          linkedStoriesForPoints={new Map([['p1', [otherStory('o1', 'Another take on goals')]]])}
        />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Expand linked points' }));
    expect(screen.getByText('Meetings need a goal')).toBeTruthy();
    expect(screen.getByText('Agendas help')).toBeTruthy();
    expect(screen.queryByText(/^\d+ stor(y|ies)$/)).toBeNull();
  });
});
