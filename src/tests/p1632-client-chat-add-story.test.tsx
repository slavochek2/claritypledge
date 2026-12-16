/**
 * P1632 decision 31: "+ Add a story" on a point card in a chat opens the Mirror with that point as the fixed partner, through the same start the feed card uses
 * (clarify_start_story, for_point). The old chat story dialog no longer opens while the Mirror can draft; it stays only as today's form when it cannot.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';

const h = vi.hoisted(() => ({ rpc: vi.fn(), session: vi.fn(), stories: vi.fn(), add: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: h.rpc, functions: { invoke: vi.fn() }, auth: { getSession: h.session } } }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
vi.mock('@/lib/mixpanel', () => ({ analytics: { track: vi.fn() } }));
vi.mock('@/auth', () => ({ useAuth: () => ({ session: { user: { id: 'user-id-1' } }, user: { id: 'user-id-1', isVerified: true } }) }));
vi.mock('@/app/data/stories-service', () => ({ storiesService: { getStoriesForPoints: h.stories } }));
vi.mock('@/app/data/points-service', () => ({ pointsService: { getPositionsForPoint: vi.fn().mockResolvedValue([]) } }));
vi.mock('@/app/data/chat-point-stories-service', () => ({ addChatPointStory: h.add }));
vi.mock('@/app/components/canvas/canvas-add-story-dialog', () => ({
  CanvasAddStoryDialog: ({ state }: { state: { pointId: string } | null }) => (state ? <div data-testid="story-dialog">{state.pointId}</div> : null),
}));
vi.mock('@/app/components/feed/feed-point-card', () => ({
  FeedPointCard: ({ onAddStory }: { onAddStory?: () => void }) => (onAddStory ? <button onClick={onAddStory}>+ Add a story</button> : null),
}));

import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';
import { PrivatePointAttachment } from '@/app/pages/chat/PrivatePointAttachment';
import { TodaysStoryPage } from '@/app/pages/chat/clarify-story-start';
import { resetClarifyAvailability, seedClarifyAvailability } from '@/app/pages/chat/use-clarify-availability';
import { resetClarifyRuns } from '@/app/pages/chat/clarify-run';
import type { PointWithUserPosition } from '@/app/types';

const point = { id: 'p1', visibility: 'private', statement: 'a private point', userPosition: { position: 'agree' } } as unknown as PointWithUserPosition;

function Path() {
  const l = useLocation();
  return <p data-testid="path">{l.pathname}{l.search}</p>;
}

/** As the chat draws it: inside the attachment card, whose other buttons open today's page. */
const mount = () => render(
  <MemoryRouter initialEntries={['/chats/c/c-dm']}>
    <ChatContext.Provider value={{ chats: [] } as unknown as ChatContextValue}>
      <TodaysStoryPage.Provider value>
        <PrivatePointAttachment point={point} conversationId="c-dm" messageId="msg-1" />
      </TodaysStoryPage.Provider>
    </ChatContext.Provider>
    <Path />
  </MemoryRouter>,
);
const press = async () => {
  fireEvent.click(await screen.findByText('+ Add a story'));
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
};

beforeEach(() => {
  vi.clearAllMocks();
  resetClarifyRuns();
  resetClarifyAvailability();
  h.stories.mockResolvedValue(new Map([['p1', []]]));
  h.session.mockResolvedValue({ data: { session: { user: { id: 'user-id-1' } } } });
  h.rpc.mockImplementation(async (name: string) => (name === 'clarify_start_story'
    ? { data: { status: 'started', thread_root_id: 'root-1', mirror_conversation_id: 'conv-mirror' }, error: null }
    : { data: null, error: null }));
});
afterEach(cleanup);

describe('"+ Add a story" on a chat point card', () => {
  it('opens the Mirror with the point as the fixed partner, through the feed card\'s start, and no dialog', async () => {
    seedClarifyAvailability(true);
    mount();
    await press();
    // the card's own message id goes with the start, so Publish puts the story under THIS card in the chat
    expect(h.rpc).toHaveBeenCalledWith('clarify_start_story', { p_kind: 'for_point', p_point: 'p1', p_story: null, p_doc: null, p_card: 'msg-1' });
    // the owner stays in the chat they are in: the Mirror's thread opens in the side panel, as Clarify on a message does
    await waitFor(() => expect(screen.getByTestId('path').textContent).toBe('/chats/c/c-dm?clarify=root-1'));
    expect(screen.queryByTestId('story-dialog')).toBeNull();
    expect(h.add).not.toHaveBeenCalled();
  });
  it('a chat address that already carries a message (?m=) keeps it, and the panel opens on the thread', async () => {
    seedClarifyAvailability(true);
    render(
      <MemoryRouter initialEntries={['/chats/c/c-dm?m=msg-1']}>
        <ChatContext.Provider value={{ chats: [] } as unknown as ChatContextValue}>
          <TodaysStoryPage.Provider value><PrivatePointAttachment point={point} conversationId="c-dm" messageId="msg-1" /></TodaysStoryPage.Provider>
        </ChatContext.Provider>
        <Path />
      </MemoryRouter>,
    );
    await press();
    await waitFor(() => expect(screen.getByTestId('path').textContent).toBe('/chats/c/c-dm?m=msg-1&clarify=root-1'));
  });
  it('when the Mirror cannot draft, today\'s form opens in place (the chat card\'s story dialog) and the chat stays open', async () => {
    seedClarifyAvailability(false);
    mount();
    await press();
    expect(h.rpc).not.toHaveBeenCalledWith('clarify_start_story', expect.anything());
    expect((await screen.findByTestId('story-dialog')).textContent).toBe('p1');
    expect(screen.getByTestId('path').textContent).toBe('/chats/c/c-dm');
  });
});
