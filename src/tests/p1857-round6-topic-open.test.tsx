/**
 * P1857 round 6, D83: a point or story opened to its whole text stays open, per point or story, for the whole call: from the
 * choice to the request, the round and its end, and from the notice to the round.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ListeningRound } from '@/app/data/call-listening-game';

vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn(), functions: { invoke: vi.fn() } } }));
vi.mock('@/app/pages/chat/call/ListeningRoundPointCard', () => ({ ListeningRoundPointCard: ({ pointId }: { pointId: string }) => <div data-testid="point-card">{pointId}</div> }));
vi.mock('@/app/pages/chat/call/ListeningRoundStoryCard', () => ({ ListeningRoundStoryCard: ({ storyId }: { storyId: string }) => <div data-testid="story-card">{storyId}</div> }));
vi.mock('@/app/pages/chat/call/use-topic-preview', () => ({ useTopicPreview: () => null }));

import { ListeningTopicPicker } from '@/app/pages/chat/call/ListeningTopicPicker';
import { RoundTopic } from '@/app/pages/chat/call/RoundTopic';
import { RequestNotice } from '@/app/components/calls/room/RequestNotice';
import { keepTopicsOpenFor } from '@/app/pages/chat/call/use-topic-open';

const round = (over: Partial<ListeningRound> = {}) => ({
  id: 'r1', status: 'active', starterId: 'user-id-2', partnerId: 'user-id-1', speakerId: 'user-id-2', listenerId: 'user-id-1',
  pointId: null, storyId: null, endedBy: null, threadRootId: 'root-1', ...over,
}) as unknown as ListeningRound;

let call = 0;
beforeEach(() => { call += 1; act(() => keepTopicsOpenFor(`conv-${call}:`)); });
afterEach(cleanup);

const picker = (kind: 'point' | 'story', id: string) => (
  <MemoryRouter>
    <ListeningTopicPicker topics={[]} loading={false} selected={{ kind, id, label: 'Words' }} viewerId="user-id-1" partnerId="user-id-2" onSelect={vi.fn()} />
  </MemoryRouter>
);
const pickerOpen = () => screen.getByTestId('listening-topic-selected-line').getAttribute('aria-expanded');
const roundOpen = () => screen.getByTestId('listening-round-topic').hasAttribute('data-topic-open');

const notice = (r: ListeningRound) => (
  <MemoryRouter>
    <RequestNotice
      round={r}
      userId="user-id-1"
      quiet={false}
      game={{ listening: { busyAction: null, openRound: r, selfOptedIn: true, optedInIds: new Set(), rosterLoaded: true } as never, authorNames: { 'user-id-2': 'Grace' }, ask: { acceptRequest: vi.fn(), declineRequest: vi.fn() } as never }}
    />
  </MemoryRouter>
);

describe('D83: opened or closed is kept per point or story', () => {
  it.each([['point', 'pointId'], ['story', 'storyId']] as const)('a %s opened in the choice is open in the round for the same one, and another is closed', (kind, field) => {
    const v = render(picker(kind, 'id-a'));
    expect(pickerOpen()).toBe('false');
    fireEvent.click(screen.getByTestId('listening-topic-selected-line'));
    expect(pickerOpen()).toBe('true');
    v.unmount();
    const r = render(<MemoryRouter><RoundTopic round={round({ [field]: 'id-a' })} viewerId="user-id-1" topicPreview={null} /></MemoryRouter>);
    expect(roundOpen()).toBe(true);
    expect(screen.getByTestId('listening-topic-line').getAttribute('aria-expanded')).toBe('true');
    r.rerender(<MemoryRouter><RoundTopic round={round({ [field]: 'id-b' })} viewerId="user-id-1" topicPreview={null} /></MemoryRouter>);
    expect(roundOpen()).toBe(false);
  });

  it('a point opened in the notice of a request is open in the round once accepted; a story with the same id is its own', () => {
    const asked = round({ status: 'pending', pointId: 'id-a' });
    const n = render(notice(asked));
    expect(screen.getByTestId('request-topic').getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByTestId('request-topic-body')).toBeNull();
    fireEvent.click(screen.getByTestId('request-topic'));
    expect(screen.getByTestId('request-topic').getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByTestId('request-topic-body')).toBeInTheDocument();
    n.unmount();
    render(<MemoryRouter><RoundTopic round={round({ pointId: 'id-a' })} viewerId="user-id-1" topicPreview={null} /></MemoryRouter>);
    expect(roundOpen()).toBe(true);
    cleanup();
    render(<MemoryRouter><RoundTopic round={round({ storyId: 'id-a' })} viewerId="user-id-1" topicPreview={null} /></MemoryRouter>);
    expect(roundOpen()).toBe(false);
  });

  it('closing holds: closed in the round it is closed in the notice and the choice', () => {
    const r = render(<MemoryRouter><RoundTopic round={round({ pointId: 'id-a' })} viewerId="user-id-1" topicPreview={null} /></MemoryRouter>);
    fireEvent.click(screen.getByTestId('listening-topic-line'));
    expect(roundOpen()).toBe(true);
    fireEvent.click(screen.getByTestId('listening-topic-line'));
    expect(roundOpen()).toBe(false);
    r.unmount();
    const n = render(notice(round({ status: 'pending', pointId: 'id-a' })));
    expect(screen.getByTestId('request-topic').getAttribute('aria-expanded')).toBe('false');
    n.unmount();
    render(picker('point', 'id-a'));
    expect(pickerOpen()).toBe('false');
  });

  it('it is still open when the step changes under the same mounted line', () => {
    const r = render(<MemoryRouter><RoundTopic round={round({ pointId: 'id-a', status: 'pending' })} viewerId="user-id-1" topicPreview={null} /></MemoryRouter>);
    fireEvent.click(screen.getByTestId('listening-topic-line'));
    r.rerender(<MemoryRouter><RoundTopic round={round({ pointId: 'id-a', status: 'active' })} viewerId="user-id-1" topicPreview={null} /></MemoryRouter>);
    expect(roundOpen()).toBe(true);
    r.rerender(<MemoryRouter><RoundTopic round={round({ pointId: 'id-a', status: 'ended' })} viewerId="user-id-1" topicPreview={null} /></MemoryRouter>);
    expect(roundOpen()).toBe(true);
  });

  it('on a round the other person ended the topic is still rendered, and open as it was left', () => {
    const r = render(<MemoryRouter><RoundTopic round={round({ pointId: 'id-a' })} viewerId="user-id-1" topicPreview={null} /></MemoryRouter>);
    fireEvent.click(screen.getByTestId('listening-topic-line'));
    r.rerender(<MemoryRouter><RoundTopic round={round({ pointId: 'id-a', status: 'ended', endedBy: 'user-id-2' } as Partial<ListeningRound>)} viewerId="user-id-1" topicPreview={null} /></MemoryRouter>);
    expect(screen.getByTestId('listening-round-topic')).toBeInTheDocument();
    expect(screen.getByTestId('point-card')).toBeInTheDocument();
    expect(roundOpen()).toBe(true);
  });

  it('says whether another call began: a new key does, the same one and one that only gained its start time do not', () => {
    expect(keepTopicsOpenFor('conv-z:')).toBe(true);
    expect(keepTopicsOpenFor('conv-z:')).toBe(false);
    expect(keepTopicsOpenFor('conv-z:2026-01-01T10:00:00Z')).toBe(false);
    expect(keepTopicsOpenFor('conv-z:2026-01-01T12:00:00Z')).toBe(true);
  });

  it('another call starts closed, while a panel key that only gained its start time keeps it', () => {
    act(() => keepTopicsOpenFor('conv-x:'));
    const r = render(<MemoryRouter><RoundTopic round={round({ pointId: 'id-a' })} viewerId="user-id-1" topicPreview={null} /></MemoryRouter>);
    fireEvent.click(screen.getByTestId('listening-topic-line'));
    expect(roundOpen()).toBe(true);
    act(() => keepTopicsOpenFor('conv-x:2026-01-01T10:00:00Z'));
    expect(roundOpen()).toBe(true);
    act(() => keepTopicsOpenFor('conv-y:2026-01-01T11:00:00Z'));
    expect(roundOpen()).toBe(false);
    r.unmount();
  });
});
