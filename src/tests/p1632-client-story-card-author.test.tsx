/** P1632 decision 8 (round 11 review): the Mirror's story card shows its author as the product's story card does: the pledge ring and avatar colour are the author's own, not hard-coded. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn(async () => ({ data: [], error: null })), functions: { invoke: vi.fn() } } }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
const me = vi.hoisted(() => ({ user: { id: 'user-id-1', name: 'Ada', hasPledged: true, avatarColor: '#123456' } as Record<string, unknown> }));
vi.mock('@/auth', () => ({ useAuth: () => ({ user: me.user, session: null, sessionChecked: true }) }));
vi.mock('@/lib/mixpanel', () => ({ analytics: { track: vi.fn() } }));
const avatars = vi.hoisted(() => [] as Array<Record<string, unknown>>);
vi.mock('@/components/ui/gravatar-avatar', () => ({ GravatarAvatar: (p: Record<string, unknown>) => { avatars.push(p); return <span data-testid="avatar" />; } }));
const linkedAuthor = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('@/app/components/feed/story-linked-points', () => ({
  StoryLinkedPoints: ({ author }: { author: unknown }) => { linkedAuthor.current = author; return <div data-testid="story-linked-points" />; },
}));
vi.mock('@/app/data/chat-ui-helpers', async () => ({
  ...(await vi.importActual<object>('@/app/data/chat-ui-helpers')),
  loadAttachment: async () => ({ kind: 'point', id: 'p1', title: 'x', tags: [], systemTags: [], point: { id: 'p1', statement: 'Linked point words', tags: [], systemTags: [], visibility: 'private' } }),
}));

import { mapDraft } from '@/app/data/clarify-draft-map';
import { ClarifyStoryCard } from '@/app/pages/chat/ClarifyStoryTurns';

const draft = mapDraft({ id: 'd1', kind: 'story', state: 'done', story_text: 'My story words', link_point_id: 'p1', is_latest_story: true })!;
const draw = () => render(<MemoryRouter><ClarifyStoryCard draft={draft} userId="user-id-1" onChanged={() => undefined} /></MemoryRouter>);
const ada = () => avatars.filter((a) => a.name === 'Ada');

afterEach(() => { cleanup(); avatars.length = 0; });

describe('the author on the Mirror\'s story card', () => {
  it('a pledger gets the pledge ring and their avatar colour in the header', () => {
    draw();
    expect(ada()[0]).toMatchObject({ isPledger: true, avatarColor: '#123456' });
  });
  it('the linked point under it is handed the same author (pledge and colour carried)', async () => {
    draw();
    fireEvent.click(screen.getByTestId('feed-story-point-expander'));
    await screen.findByTestId('story-linked-points');
    expect(linkedAuthor.current).toMatchObject({ id: 'user-id-1', name: 'Ada', hasPledged: true, avatarColor: '#123456' });
  });
  it('round 12: the story editor follows the button rules as the point editor does: Save filled blue, Cancel a quiet ghost', () => {
    draw();
    fireEvent.click(screen.getByTestId('clarify-edit-d1'));
    const save = screen.getByTestId('clarify-story-editor-save');
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    expect(save.className).toContain('bg-blue-600');
    expect(save.className).not.toContain('border-blue-600');
    expect(cancel.className).not.toContain('bg-blue-600');
    expect(cancel.className).not.toContain('border-blue-600');
    expect(cancel.className).toContain('min-h-11');
  });
  it('CONTROL: someone who has not pledged has no ring', () => {
    me.user = { id: 'user-id-1', name: 'Ada', hasPledged: false };
    draw();
    expect(ada()[0]).toMatchObject({ isPledger: false });
  });
});
