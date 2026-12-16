/** P1632 founder testing: a story published from the Mirror shows on the point card in the chat at once, not after a reload. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const rpc = vi.hoisted(() => vi.fn());
const invoke = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { rpc, functions: { invoke }, auth: { getSession: vi.fn() } } }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
vi.mock('@/auth', () => ({ useAuth: () => ({ user: { id: 'user-id-1', name: 'Ada' }, session: null, sessionChecked: true }) }));
vi.mock('@/lib/mixpanel', () => ({ analytics: { track: vi.fn() } }));
const storiesFor = vi.hoisted(() => vi.fn());
vi.mock('@/app/data/stories-service', () => ({ storiesService: { getStoriesForPoints: storiesFor } }));

import { mapDraft } from '@/app/data/clarify-draft-map';
import { StoryPublishRow } from '@/app/pages/chat/ClarifyStoryTurns';
import { useSharedPointStories } from '@/app/pages/chat/use-shared-point-stories';
import { resetClarifyRuns } from '@/app/pages/chat/clarify-run';

const MINE = { id: 'x', authorId: 'user-id-1' };

/** What the point card in the chat reads its story row from. */
function PointCardStories({ pointId }: { pointId: string }) {
  const { stories } = useSharedPointStories(pointId, true);
  return <p data-testid={`count-${pointId}`}>{stories === undefined ? 'loading' : stories.length}</p>;
}

const draft = (over: Record<string, unknown> = {}) => mapDraft({ id: 's', state: 'done', kind: 'story', story_text: 'My words', visibility: 'private', is_latest_story: true, link_point_id: 'pt', ...over })!;
const draw = (d = draft()) => render(<MemoryRouter><PointCardStories pointId="pt" /><PointCardStories pointId="other" /><StoryPublishRow draft={d} all={[]} userId="user-id-1" onChanged={() => undefined} /></MemoryRouter>);
const press = () => act(async () => { fireEvent.click(screen.getByTestId('clarify-publish-s')); });

beforeEach(() => {
  vi.clearAllMocks();
  resetClarifyRuns();
  let published = false;
  storiesFor.mockImplementation(async (ids: string[]) => new Map(ids.map((id) => [id, id === 'pt' && published ? [MINE] : []])));
  rpc.mockImplementation(async (name: string) => {
    if (name === 'clarify_story_publish') { published = true; return { data: { status: 'published', story_id: 'x', linked: true }, error: null }; }
    return { data: [], error: null };
  });
});
afterEach(cleanup);

describe('the point card after a story is published from the Mirror', () => {
  it('reads its stories again and shows the new one, without a reload', async () => {
    draw();
    await waitFor(() => expect(screen.getByTestId('count-pt').textContent).toBe('0'));
    await press();
    await waitFor(() => expect(screen.getByTestId('count-pt').textContent).toBe('1'));
  });
  it('a card for another point is not read again', async () => {
    draw();
    await waitFor(() => expect(screen.getByTestId('count-other').textContent).toBe('0'));
    const reads = () => storiesFor.mock.calls.filter((c) => (c[0] as string[]).includes('other')).length;
    const before = reads();
    await press();
    await waitFor(() => expect(screen.getByTestId('count-pt').textContent).toBe('1'));
    expect(reads()).toBe(before);
  });
  it('a refused publish reads nothing again', async () => {
    rpc.mockImplementation(async () => ({ data: { status: 'refused', code: 'stale' }, error: null }));
    draw();
    await waitFor(() => expect(screen.getByTestId('count-pt').textContent).toBe('0'));
    const before = storiesFor.mock.calls.length;
    await press();
    expect(storiesFor.mock.calls.length).toBe(before);
  });
});
