/**
 * P1772 items 1-3: the draft's picked topic (full card for a public point, one line otherwise, Change and Remove under it, focus),
 * and the chat card's owner row (the message's sender for a public point; "No position" named from the message; no row on a failed read).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';

const live = vi.hoisted(() => ({ rows: vi.fn() }));
vi.mock('@/app/data/live-point-positions-service', () => ({
  // The store's one read, built from the rows the test serves.
  readLivePoints: async (ids: string[], viewer: string) => {
    const rows = (await live.rows(ids, viewer)) as Array<{ pointId: string; userId: string; position: string | null }>;
    return new Map(ids.map((p) => [p, { counts: {}, mine: null, rows: rows.filter((r) => r.pointId === p) }]));
  },
  subscribeToPositions: (_ids: readonly string[], on: { state: (s: 'joined') => void }) => {
    const t = setTimeout(() => on.state('joined'), 0);
    return () => clearTimeout(t);
  },
}));
const card = vi.hoisted(() => ({ owner: undefined as unknown }));
vi.mock('@/app/components/feed/feed-point-card', () => ({
  FeedPointCard: (p: { owner?: { name: string; position: string | null }; point: { statement: string } }) => {
    card.owner = p.owner;
    return <div data-testid="feed-point-card">{p.point.statement}{p.owner ? ` · ${p.owner.name}: ${p.owner.position ?? 'No position'}` : ''}</div>;
  },
}));
vi.mock('@/app/pages/chat/call/ListeningRoundPointCard', () => ({
  ListeningRoundPointCard: ({ pointId }: { pointId: string }) => <div data-testid="round-card">{pointId}</div>,
}));
vi.mock('@/app/pages/chat/call/ListeningRoundStoryCard', () => ({
  ListeningRoundStoryCard: ({ storyId }: { storyId: string }) => <div data-testid="round-story-card">{storyId}</div>,
}));
vi.mock('@/app/pages/chat/call/ListeningGameContext', () => ({
  useListeningGameContext: () => null,
  usePointListeningSummaries: () => ({ summaries: [], onOpenRoundThread: undefined }),
}));
vi.mock('@/app/pages/chat/call/PointListeningResult', () => ({ PointListeningResult: () => null }));
vi.mock('@/app/data/chat-ui-helpers', async (orig) => ({ ...(await orig<object>()), loadAttachment: vi.fn() }));

import { ListeningTopicPicker } from '@/app/pages/chat/call/ListeningTopicPicker';
import { AttachmentCard } from '@/app/pages/chat/AttachmentCard';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';
import { loadAttachment } from '@/app/data/chat-ui-helpers';
import { livePointPositions } from '@/app/data/live-point-positions';

let onScreen = true;
beforeEach(() => {
  live.rows.mockReset();
  card.owner = undefined;
  onScreen = true;
  // A card on screen is reported as such the moment it is observed (the shared setup's stub never reports).
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private cb: (e: Array<{ isIntersecting: boolean }>) => void) {}
    observe() { this.cb([{ isIntersecting: onScreen }]); }
    disconnect() {}
    unobserve() {}
  });
});
afterEach(() => {
  cleanup();
  livePointPositions.resetForTests();
});

describe('the picked topic in a draft (item 1)', () => {
  const pick = (selected: Parameters<typeof ListeningTopicPicker>[0]['selected'], onSelect = vi.fn()) => (
    <ListeningTopicPicker topics={[{ kind: 'point', id: 'p9', label: 'Another', visibility: 'public' }]} loading={false} selected={selected} viewerId="u1" partnerId="u2" onSelect={onSelect} />
  );
  it('a public point is its full card, with Change and Remove below it', () => {
    render(pick({ kind: 'point', id: 'p1', label: 'Meetings need a goal', visibility: 'public' }));
    expect(screen.getByTestId('round-card').textContent).toBe('p1');
    expect(screen.getByRole('button', { name: 'Change' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove' })).toBeTruthy();
    expect(screen.queryByTestId('listening-topic-line')).toBeNull();
  });
  // Founder UAT 2026-12-04 made a private point its full card; the founder's UAT 1 of P1778 (2026-12-07) made a story its full card too.
  it('a story and a private point are each their full card, with the same two buttons', () => {
    const v = render(pick({ kind: 'story', id: 's1', label: 'A story' }));
    expect(screen.getByTestId('round-story-card').textContent).toBe('s1');
    expect(screen.queryByTestId('listening-topic-line')).toBeNull();
    expect(screen.queryByTestId('round-card')).toBeNull();
    expect(screen.getByRole('button', { name: 'Change' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove' })).toBeTruthy();
    v.unmount();
    render(pick({ kind: 'point', id: 'p2', label: 'Private one', visibility: 'private' }));
    expect(screen.getByTestId('round-card').textContent).toBe('p2');
    expect(screen.queryByTestId('listening-topic-line')).toBeNull();
    expect(screen.getByRole('button', { name: 'Remove' })).toBeTruthy();
  });
  it('Change then closing the list keeps the point, focus back on Change; picking replaces it', () => {
    const onSelect = vi.fn();
    render(pick({ kind: 'point', id: 'p1', label: 'x', visibility: 'public' }, onSelect));
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close search' }));
    expect(onSelect).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Change' }));
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    fireEvent.click(screen.getByTestId('listening-topic-point-p9'));
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'p9' }));
  });
  // P1857 D55: the list is always open, so Remove goes back to it with focus on "Nothing specific".
  it('Remove takes it off and puts focus on "Nothing specific"', () => {
    let selected: Parameters<typeof ListeningTopicPicker>[0]['selected'] = { kind: 'point', id: 'p1', label: 'x', visibility: 'public' };
    const onSelect = vi.fn((t) => { selected = t; });
    const v = render(pick(selected, onSelect));
    fireEvent.click(screen.getByTestId('listening-topic-remove'));
    expect(onSelect).toHaveBeenCalledWith(null);
    v.rerender(pick(selected, onSelect));
    expect(document.activeElement).toBe(screen.getByTestId('listening-topic-none'));
  });
});

describe('a public point in the chat (items 2-3)', () => {
  const authors = { 'u-sender': { id: 'u-sender', name: 'Sam Example', slug: null, avatarUrl: null, avatarColor: null, hasPledged: false } };
  const wrap = (children: ReactNode) => <ChatContext.Provider value={{ authors, chats: [] } as unknown as ChatContextValue}>{children}</ChatContext.Provider>;
  beforeEach(() => {
    vi.mocked(loadAttachment).mockResolvedValue({ kind: 'point', point: { id: 'p1', statement: 'Shared point', visibility: 'public', positionCounts: {}, totalPositions: 0 } } as never);
  });
  it('shows the sender\'s position', async () => {
    live.rows.mockResolvedValue([{ id: 'r1', pointId: 'p1', userId: 'u-sender', userName: 'Sam Example', position: 'agree', userHasPledged: false }]);
    render(wrap(<AttachmentCard kind="point" id="p1" viewerId="me" sharedBy="u-sender" />));
    await waitFor(() => expect(screen.getByTestId('feed-point-card').textContent).toBe('Shared point · Sam Example: agree'));
    // One read of every position on the point, for this viewer (counts, own vote and the sender's row from one snapshot).
    expect(live.rows).toHaveBeenCalledWith(['p1'], 'me');
  });
  it('names a sender with no position from the message, with "No position"', async () => {
    live.rows.mockResolvedValue([]);
    render(wrap(<AttachmentCard kind="point" id="p1" viewerId="me" sharedBy="u-sender" />));
    await waitFor(() => expect(screen.getByTestId('feed-point-card').textContent).toBe('Shared point · Sam Example: No position'));
  });
  it('a failed read leaves the row out and does not say "No position"', async () => {
    live.rows.mockRejectedValue(new Error('down'));
    render(wrap(<AttachmentCard kind="point" id="p1" viewerId="me" sharedBy="u-sender" />));
    await act(async () => { await new Promise((r) => setTimeout(r, 80)); });
    expect(screen.getByTestId('feed-point-card').textContent).toBe('Shared point');
  });
  it('a card off screen reads nothing', async () => {
    onScreen = false;
    live.rows.mockResolvedValue([]);
    render(wrap(<AttachmentCard kind="point" id="p1" viewerId="me" sharedBy="u-sender" />));
    await screen.findByTestId('feed-point-card');
    // Past the 300 ms channel delay and its join, so a subscription made by mistake would have read by now.
    await act(async () => { await new Promise((r) => setTimeout(r, 700)); });
    expect(live.rows).not.toHaveBeenCalled();
  });
  it('a quoted (compact) card has no row and reads nothing', async () => {
    render(wrap(<AttachmentCard kind="point" id="p1" viewerId="me" compact />));
    await screen.findByTestId('feed-point-card');
    await act(async () => { await new Promise((r) => setTimeout(r, 700)); });
    expect(card.owner).toBeUndefined();
    expect(live.rows).not.toHaveBeenCalled();
  });
});
