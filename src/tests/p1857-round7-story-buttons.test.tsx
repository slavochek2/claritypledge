/**
 * P1857 round 7, D97 (founder: "Your Mirror's story draft: edit and delete at the top, while the point draft has them at the bottom with Mention: inconsistent?"):
 * in the Mirror a story draft carries Edit and Delete in the same bottom row as a point draft, in the same order, and nothing sits at the top.
 * A story draft has no Mention button: the server takes only a point card as the target of a mention.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn(async () => ({ data: [], error: null })), functions: { invoke: vi.fn() } } }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
vi.mock('@/auth', () => ({ useAuth: () => ({ user: { id: 'user-id-1', name: 'Ada' }, session: null, sessionChecked: true }) }));
vi.mock('@/lib/mixpanel', () => ({ analytics: { track: vi.fn() } }));

import { mapDraft } from '@/app/data/clarify-draft-map';
import { ClarifyStoryCard } from '@/app/pages/chat/ClarifyStoryTurns';
import { ClarifyDraftCard } from '@/app/pages/chat/ClarifyDraftCard';

afterEach(cleanup);

const story = (over: Record<string, unknown> = {}) => mapDraft({ id: 's1', kind: 'story', state: 'done', story_text: 'My story words', is_latest_story: true, created_at: '2026-01-01T08:00:00.000Z', ...over })!;
const point = mapDraft({ id: 'pd1', kind: 'point', state: 'done', point: { id: 'p1', statement: 'My point words' }, created_at: '2026-01-01T08:00:00.000Z' })!;
const inRouter = (el: React.ReactElement) => render(<MemoryRouter>{el}</MemoryRouter>);
/** The test ids of the buttons in a row, in the order they are drawn. */
const order = (row: HTMLElement) => within(row).getAllByRole('button').map((b) => b.getAttribute('data-testid')?.replace(/-(s1|pd1)$/, ''));

describe('P1857 round 7, D97: a story draft wears the point draft\'s buttons', () => {
  it('puts Edit and Delete in the bottom row, after the words, and nothing in the header', () => {
    inRouter(<ClarifyStoryCard draft={story()} userId="user-id-1" onChanged={() => undefined} />);
    const header = screen.getByTestId('clarify-story-header-s1');
    expect(within(header).queryByTestId('clarify-edit-s1')).toBeNull();
    expect(within(header).queryByTestId('clarify-delete-s1')).toBeNull();
    const row = screen.getByTestId('clarify-actions-s1');
    expect(within(row).getByTestId('clarify-edit-s1')).toBeTruthy();
    expect(within(row).getByTestId('clarify-delete-s1')).toBeTruthy();
    // the row comes after the story's words in the card
    expect(screen.getByTestId('clarify-story-text').compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // on the right, as the point draft's row
    expect(row.className).toContain('justify-end');
  });

  it('keeps the point draft\'s order (Edit, Delete); Mention is the point draft\'s third button and the story has none', () => {
    inRouter(<ClarifyDraftCard draft={point} userId="user-id-1" onChanged={() => undefined} />);
    expect(order(screen.getByTestId('clarify-actions-pd1'))).toEqual(['clarify-edit', 'clarify-delete', 'clarify-mention']);
    cleanup();
    inRouter(<ClarifyStoryCard draft={story()} userId="user-id-1" onChanged={() => undefined} />);
    expect(order(screen.getByTestId('clarify-actions-s1'))).toEqual(['clarify-edit', 'clarify-delete']);
    expect(screen.queryByTestId('clarify-mention-s1')).toBeNull();
  });

  it('uses the same button classes as the point draft', () => {
    inRouter(<ClarifyDraftCard draft={point} userId="user-id-1" onChanged={() => undefined} />);
    const pointEdit = screen.getByTestId('clarify-edit-pd1').className;
    const pointRow = screen.getByTestId('clarify-actions-pd1').className;
    cleanup();
    inRouter(<ClarifyStoryCard draft={story()} userId="user-id-1" onChanged={() => undefined} />);
    expect(screen.getByTestId('clarify-edit-s1').className).toBe(pointEdit);
    expect(screen.getByTestId('clarify-actions-s1').className).toBe(pointRow);
  });

  it('a published story shows neither button; an earlier version keeps Delete only', () => {
    inRouter(<ClarifyStoryCard draft={story({ story_published: true, published_story_id: 'st-1' })} userId="user-id-1" onChanged={() => undefined} />);
    expect(screen.queryByTestId('clarify-edit-s1')).toBeNull();
    expect(screen.queryByTestId('clarify-delete-s1')).toBeNull();
    cleanup();
    inRouter(<ClarifyStoryCard draft={story({ is_latest_story: false })} userId="user-id-1" onChanged={() => undefined} />);
    expect(screen.queryByTestId('clarify-edit-s1')).toBeNull();
    expect(screen.getByTestId('clarify-delete-s1')).toBeTruthy();
  });
});
