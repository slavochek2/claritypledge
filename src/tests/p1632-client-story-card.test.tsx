/**
 * P1632 (founder, from a screenshot): the draft story card's Edit and Delete belong to the story. They sit in the story's own header, where the shared
 * story card puts its owner controls, and do not move when the linked point opens. The point opens the way it opens on every story card.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn(async () => ({ data: [], error: null })), functions: { invoke: vi.fn() } } }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
vi.mock('@/auth', () => ({ useAuth: () => ({ user: { id: 'user-id-1', name: 'Ada' }, session: null, sessionChecked: true }) }));
vi.mock('@/lib/mixpanel', () => ({ analytics: { track: vi.fn() } }));
const POINT = vi.hoisted(() => ({ id: 'p1', statement: 'Linked point words', tags: [], systemTags: [], visibility: 'private' }));
vi.mock('@/app/data/chat-ui-helpers', async () => ({
  ...(await vi.importActual<object>('@/app/data/chat-ui-helpers')),
  loadAttachment: async () => ({ kind: 'point', id: 'p1', title: 'x', tags: [], systemTags: [], point: POINT }),
}));

import { mapDraft } from '@/app/data/clarify-draft-map';
import { ClarifyStoryCard } from '@/app/pages/chat/ClarifyStoryTurns';
import { laterPartnerPointId } from '@/app/pages/chat/clarify-story-chat';

const draft = mapDraft({ id: 'd1', kind: 'story', state: 'done', story_text: 'My story words', link_point_id: 'p1', is_latest_story: true, created_at: '2026-01-01T08:00:00.000Z' })!;

afterEach(cleanup);

describe('the draft story card', () => {
  const draw = () => render(<MemoryRouter><ClarifyStoryCard draft={draft} userId="user-id-1" onChanged={() => undefined} /></MemoryRouter>);

  // P1857 round 7, D97: the story draft's Edit and Delete sit where the point draft's do, in the card's bottom row (they were in its header).
  it('keeps Edit and Delete in the card\'s bottom row, closed and open, and never in the header or beside the linked point', async () => {
    draw();
    const header = screen.getByTestId('clarify-story-header-d1');
    const actions = screen.getByTestId('clarify-actions-d1');
    expect(within(actions).getByTestId('clarify-edit-d1')).toBeTruthy();
    expect(within(actions).getByTestId('clarify-delete-d1')).toBeTruthy();
    expect(within(header).queryByTestId('clarify-edit-d1')).toBeNull();
    fireEvent.click(screen.getByTestId('feed-story-point-expander'));
    const points = await screen.findByTestId('story-linked-points');
    expect(within(points).getByText('Linked point words')).toBeTruthy();
    expect(within(screen.getByTestId('clarify-actions-d1')).getByTestId('clarify-edit-d1')).toBeTruthy();
    expect(within(points).queryByTestId('clarify-edit-d1')).toBeNull();
    expect(within(points).queryByTestId('clarify-delete-d1')).toBeNull();
    expect(within(screen.getByTestId('story-card-footer')).queryByTestId('clarify-delete-d1')).toBeNull();
  });

  it('opens the point with the story cards\' own footer and expander', async () => {
    draw();
    const footer = screen.getByTestId('story-card-footer');
    const expander = within(footer).getByTestId('feed-story-point-expander');
    expect(expander.textContent).toContain('1 point');
    fireEvent.click(expander);
    await waitFor(() => expect(within(footer).getByTestId('story-linked-points')).toBeTruthy());
  });
});

// Story first (AC "in either order ... Mirror thread"): the story is published before its point exists, so its draft never gets link_point_id.
// The point, drafted after with link_story_id, holds the published point once it is published; the story card then shows "1 point" too.
describe('story first: the published story card finds its later-published point', () => {
  const story = mapDraft({ id: 's1', kind: 'story', state: 'done', story_text: 'Story told first', published_story_id: 'st-1', story_published: true, is_latest_story: true, created_at: '2026-01-01T08:00:00.000Z' })!;
  const pointDraft = (ever: boolean, linkStory = 'st-1') => mapDraft({ id: 'pd1', kind: 'point', state: 'done', link_story_id: linkStory, ever_published: ever, point: { id: 'p-pub', statement: 'Linked point words' }, created_at: '2026-01-01T08:01:00.000Z' })!;
  const drawWith = (laterPointId?: string) => render(<MemoryRouter><ClarifyStoryCard draft={story} userId="user-id-1" onChanged={() => undefined} laterPointId={laterPointId} /></MemoryRouter>);

  it('the published point linked to this story is its partner', () => {
    expect(laterPartnerPointId(story, [story, pointDraft(true)])).toBe('p-pub');
  });
  it('CONTROL: a point not yet published is not (its point is still the held private one)', () => {
    expect(laterPartnerPointId(story, [story, pointDraft(false)])).toBeUndefined();
  });
  it('CONTROL: a published point linked to another story is not', () => {
    expect(laterPartnerPointId(story, [story, pointDraft(true, 'st-other')])).toBeUndefined();
  });
  it('CONTROL: a story drafted for a point keeps its own link and asks nothing', () => {
    expect(laterPartnerPointId(draft, [draft, pointDraft(true)])).toBeUndefined();
  });
  it('the card shows "1 point" and opens that point', async () => {
    drawWith('p-pub');
    const expander = within(screen.getByTestId('story-card-footer')).getByTestId('feed-story-point-expander');
    expect(expander.textContent).toContain('1 point');
    fireEvent.click(expander);
    await waitFor(() => expect(screen.getByTestId('story-linked-points')).toBeTruthy());
  });
  it('CONTROL: with no partner the card has no footer', () => {
    drawWith(undefined);
    expect(screen.queryByTestId('story-card-footer')).toBeNull();
  });
});
