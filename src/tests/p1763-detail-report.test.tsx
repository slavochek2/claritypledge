/**
 * @file p1763-detail-report.test.tsx
 * @description P1763: Report sits in the ⋯ menu on a story's own page, and stays out of a canvas reader's copy
 * of the same card. (Review round 4: the own page showed Share only.)
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
vi.mock('@/lib/mixpanel', () => ({ analytics: { track: vi.fn() } }));
vi.mock('@/auth', () => ({ useAuth: () => ({ session: { user: { id: 'v1' } }, user: { id: 'v1', name: 'Viewer' } }) }));
vi.mock('@/app/contexts/agent-accounts-context', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/contexts/agent-accounts-context')>()),
  useAgentAccountIds: () => ({ isAgentAccountId: () => false, operatorNameFor: () => null, isLoading: false }),
}));

import { StoryCardDetail } from '@/app/components/social/StoryCardDetail';
import type { StoryWithAuthor } from '@/app/types';

const story = {
  id: 's1', authorId: 'a1', authorName: 'Ann', content: 'A story', createdAt: new Date().toISOString(),
  visibility: 'public', points: [], tags: [],
} as unknown as StoryWithAuthor;

function menuItems(allowReport: boolean): string[] {
  render(
    <MemoryRouter>
      <StoryCardDetail story={story} linkedPoints={[]} positionCounts={new Map()} userPositions={new Map()}
        currentUserId="v1" allowReport={allowReport} />
    </MemoryRouter>,
  );
  fireEvent.pointerDown(screen.getByRole('button', { name: /More actions/ }), { button: 0, ctrlKey: false, pointerType: 'mouse' });
  return within(screen.getByRole('menu')).getAllByRole('menuitem').map((i) => i.textContent ?? '');
}

describe('StoryCardDetail ⋯ menu', () => {
  it('on the story\'s own page: Share, then Report', () => {
    expect(menuItems(true)).toEqual(['Share', 'Report']);
  });

  it('in a canvas reader\'s copy: Share only', () => {
    expect(menuItems(false)).toEqual(['Share']);
  });
});
