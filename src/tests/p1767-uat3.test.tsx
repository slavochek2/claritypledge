/**
 * P1767 third live test (founder): nothing else flashes before a round, the point keeps its shape while it loads, the
 * list of points is there when it opens, and a cancelled request leaves no "Message deleted".
 */
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { conversationCopy } from '@/app/pages/chat/conversation-derived';
import { ListeningRoundPointCard } from '@/app/pages/chat/call/ListeningRoundPointCard';
import { forgetAllPointReads } from '@/app/pages/chat/call/listening-round-point-kept';
import { ListeningTopicPicker } from '@/app/pages/chat/call/ListeningTopicPicker';
import { RoundJourneyCard } from '@/app/pages/chat/call/RoundJourney';
import { forgetRoundTopics, keptTopicText, usePreloadRoundTopics, useRoundTopics } from '@/app/pages/chat/call/round-topics';
import { isKnownRoundRoot, markRoundRoot } from '@/app/pages/chat/call/known-round-roots';
import { ListeningRoundLineRow } from '@/app/pages/chat/call/ListeningRoundLineRow';
import { callRoleCardSide } from '@/app/components/calls/call-stage-listening';
import { applyRoundSideEffects } from '@/app/hooks/use-listening-round-events';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';
import type { ChatSummary } from '@/app/data/chat-service';
import type { ListeningCheck, ListeningRound } from '@/app/data/call-listening-types';

const h = vi.hoisted(() => ({ topics: vi.fn(), roomy: true }));
vi.mock('@/app/data/call-listening-game', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/data/call-listening-game')>()),
  listEligibleRoundTopics: h.topics,
}));
vi.mock('@/app/hooks/use-media-query', () => ({ useMediaQuery: () => h.roomy }));
const points = vi.hoisted(() => ({ getPoint: vi.fn(), getPositionCounts: vi.fn(), getMyPosition: vi.fn(), getPositionsForPoint: vi.fn() }));
vi.mock('@/app/data/points-service', () => ({ pointsService: points }));
// P1772: the owner row is read in one batched, people-filtered request; answered here from the same per-point mock.
vi.mock('@/app/data/live-point-positions-service', async () => (await import('./helpers/p1772-live-positions-adapter')).liveAdapter(() => points.getPositionsForPoint));
import { livePointPositions } from '@/app/data/live-point-positions';
import { afterEach as p1772AfterEach } from 'vitest';
p1772AfterEach(() => livePointPositions.resetForTests());
const card = vi.hoisted(() => ({ props: null as Record<string, unknown> | null }));
vi.mock('@/app/components/feed/feed-point-card', () => ({
  FeedPointCard: (p: Record<string, unknown>) => { card.props = p; return <div data-testid="feed-point-card">{(p.point as { statement: string }).statement}</div>; },
}));

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  forgetRoundTopics();
  forgetAllPointReads();
  h.roomy = true;
  h.topics.mockReset().mockResolvedValue({ topics: [{ kind: 'point', id: 'p1', label: 'Meetings need a goal' }], failed: false });
  points.getPoint.mockReset().mockResolvedValue({ id: 'p1', statement: 'Meetings need a goal' });
  points.getPositionCounts.mockReset().mockResolvedValue({});
  points.getMyPosition.mockReset().mockResolvedValue(null);
  points.getPositionsForPoint.mockReset().mockResolvedValue([]);
});
afterEach(() => { cleanup(); });

describe('the list of points and stories', () => {
  it('is read before the first draft, and the draft shows it at once while reading it again', async () => {
    renderHook(() => usePreloadRoundTopics('c', 'u1', true));
    await waitFor(() => expect(keptTopicText('u1', 'point', 'p1')).toBe('Meetings need a goal'));
    h.topics.mockReturnValue(new Promise(() => undefined));
    const { result } = renderHook(() => useRoundTopics('c', 'u1'));
    expect(result.current).toMatchObject({ topics: [{ kind: 'point', id: 'p1', label: 'Meetings need a goal' }], loading: false, failed: false });
    expect(h.topics).toHaveBeenCalledTimes(2);
  });
  it('is not read ahead before the person has opted in, and never for somebody else', async () => {
    renderHook(() => usePreloadRoundTopics('c', 'u1', false));
    expect(h.topics).not.toHaveBeenCalled();
    renderHook(() => usePreloadRoundTopics('c', 'u1', true));
    await waitFor(() => expect(keptTopicText('u1', 'point', 'p1')).not.toBeNull());
    h.topics.mockReturnValue(new Promise(() => undefined));
    expect(renderHook(() => useRoundTopics('c', 'u2')).result.current).toMatchObject({ topics: [], loading: true, failed: false });
    expect(renderHook(() => useRoundTopics('c2', 'u1')).result.current.loading).toBe(true);
  });
  it('a failed second read keeps the list; a failed first one ends the wait', async () => {
    renderHook(() => usePreloadRoundTopics('c', 'u1', true));
    await waitFor(() => expect(keptTopicText('u1', 'point', 'p1')).not.toBeNull());
    h.topics.mockRejectedValue(new Error('offline'));
    const again = renderHook(() => useRoundTopics('c', 'u1'));
    await act(async () => { await Promise.resolve(); });
    expect(again.result.current.topics).toHaveLength(1);
    const first = renderHook(() => useRoundTopics('c9', 'u1'));
    // D64: a failed first read ends the wait and says so, with something to press.
    await waitFor(() => expect(first.result.current).toMatchObject({ topics: [], loading: false, failed: true }));
  });
});

describe('the point card', () => {
  const author = { id: 'u2', name: 'Tessa Example', slug: null, avatarUrl: null, avatarColor: null, hasPledged: false };
  const tree = (text: string | null) => (
    <ChatContext.Provider value={{ authors: { u2: author } } as unknown as ChatContextValue}>
      <ListeningRoundPointCard pointId="p1" viewerId="u1" ownerId="u2" fallbackText={text} />
    </ChatContext.Provider>
  );
  it('has its own frame, the words and whose point it is while it loads', async () => {
    points.getPoint.mockReturnValue(new Promise(() => undefined));
    render(tree('Meetings need a goal'));
    const box = screen.getByTestId('listening-topic-preview');
    expect(box.querySelector('article')).not.toBeNull();
    expect(box.textContent).toContain('Meetings need a goal');
    expect(box.textContent).toContain('Tessa Example');
    expect(box.getAttribute('aria-busy')).toBe('true');
  });
  it('then shows only the position to take, and names a person with no position', async () => {
    render(tree(null));
    await screen.findByTestId('feed-point-card');
    expect(card.props).toMatchObject({ decideOnly: true, spread: false, owner: { id: 'u2', name: 'Tessa Example', position: null } });
  });
  it('is there at once the second time, and a changed position drops what was kept', async () => {
    const v = render(tree(null));
    await screen.findByTestId('feed-point-card');
    v.unmount();
    points.getPoint.mockReturnValue(new Promise(() => undefined));
    const again = render(tree(null));
    expect(screen.getByTestId('feed-point-card')).toBeTruthy();
    (card.props!.onPositionSaved as () => void)();
    again.unmount();
    render(tree('Meetings need a goal'));
    expect(screen.queryByTestId('feed-point-card')).toBeNull();
  });
  it('the picked point is the same card, with Change and Remove', async () => {
    const onSelect = vi.fn();
    // P1772 item 1: a public point shows its full card at any window size; a private point too (founder UAT 2026-12-04); a story keeps one line.
    const picker = (visibility: 'public' | 'private' = 'public') => <ListeningTopicPicker topics={[]} loading={false} selected={{ kind: 'point', id: 'p1', label: 'Meetings need a goal', visibility }} viewerId="u1" partnerId="u2" onSelect={onSelect} />;
    const v = render(picker());
    await screen.findByTestId('feed-point-card');
    expect(screen.getByRole('button', { name: 'Change' })).toBeTruthy();
    fireEvent.click(screen.getByTestId('listening-topic-remove'));
    expect(onSelect).toHaveBeenCalledWith(null);
    v.unmount();
    h.roomy = false;
    points.getPoint.mockClear();
    render(picker('private'));
    // Founder UAT 2026-12-04: a private point is its full card too (before: one line, no read).
    await screen.findByTestId('feed-point-card');
    expect(points.getPoint).toHaveBeenCalledWith('p1');
  });
});

describe('nothing flashes on the way into a round', () => {
  it('a round opened by the call or from its chat line is known as one', () => {
    expect(isKnownRoundRoot('r-1')).toBe(false);
    markRoundRoot('r-1');
    markRoundRoot(null);
    expect(isKnownRoundRoot('r-1')).toBe(true);
    const onOpen = vi.fn(() => expect(isKnownRoundRoot('r-2')).toBe(true));
    render(<ul><ListeningRoundLineRow id="r-2" body={null} authorId="u1" authors={{}} createdAt="2026-12-04T00:00:00Z" onOpen={onOpen} /></ul>);
    fireEvent.click(screen.getByTestId('listening-round-line-open'));
    expect(onOpen).toHaveBeenCalledOnce();
  });
  // P1857 D39 (founder) reverses "somebody else's only clears it": a request to you, or two other people's round, leaves
  // a point or story you are choosing as it is; the round you accept clears it as it opens.
  it('your own new request opens its round and clears the draft together; somebody else\'s leaves it', () => {
    const run = (over: Partial<ListeningRound>, userId: string, prevStatus?: ListeningRound['status']) => {
      const clearDraft = vi.fn();
      const onOpenThread = vi.fn();
      applyRoundSideEffects({
        incoming: { id: 'r1', status: 'pending', starterId: 'u1', speakerId: 'u1', listenerId: 'u2', partnerId: 'u2', threadRootId: 'root', ...over } as ListeningRound,
        prevStatus, userId, authorNames: {}, onOpenThread, clearDraft, closeDeclineForm: vi.fn(), clearPendingSlider: vi.fn(),
      });
      return [clearDraft.mock.calls.length, onOpenThread.mock.calls.length];
    };
    expect(run({}, 'u1')).toEqual([1, 1]);
    expect(run({}, 'u1', 'pending')).toEqual([1, 0]);
    expect(run({}, 'u2')).toEqual([0, 0]);
    expect(run({}, 'u3')).toEqual([0, 0]);
    expect(run({ status: 'cancelled', endedBy: 'u1' }, 'u2', 'pending')).toEqual([0, 0]);
    expect(run({ status: 'active' }, 'u3', 'pending')).toEqual([0, 0]);
    expect(run({ status: 'active' }, 'u2', 'pending')).toEqual([1, 1]);
    expect(keptTopicText('u2', 'point', 'p1')).toBeNull();
  });
});

describe('the journey', () => {
  // P1857 D9: "Shared understanding" large first, then one line for each person (it was the lines first, the outcome under them).
  it('shows the shared understanding first, then one line for each person', () => {
    render(<RoundJourneyCard viewer="speaker" speakerName="Slava" listenerName="Tessa" check1={{ speakerRating: 5, listenerRating: 7 } as ListeningCheck} liveBelief={7} liveConfidence={7} />);
    const [row] = screen.getAllByTestId('journey-row');
    expect(screen.getByTestId('listening-shared-understanding').compareDocumentPosition(row!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // P1783: each row's accessible name carries its numbers.
    expect(screen.getAllByTestId('journey-row').map((r) => r.getAttribute('aria-label'))).toEqual(['Tessa: started at 7, now 7 out of 10', 'You: started at 5, now 7 out of 10']);
  });
});

describe('the chat', () => {
  const event = { kind: 'event', event: { title: 'Why do rollout kickoffs fail' } } as unknown as ChatSummary;
  it('an event chat asks for a message to the participants, others as before', () => {
    expect(conversationCopy(event).placeholder).toBe('Message participants');
    expect(conversationCopy({ kind: 'group', org: { name: 'Team' } } as unknown as ChatSummary).placeholder).toBe('Message Team');
  });
});

describe('the cards in a call', () => {
  it('the Listener\'s card gives the Speaker the next step; the Speaker\'s card is unchanged', () => {
    // P1857 D51: each role's own job on the call's cards.
    expect(callRoleCardSide('listener').job).toEqual(['Explain back what they mean.', 'Ask open questions.']);
    expect(callRoleCardSide('speaker').job).toEqual(["Share what's missing.", 'Ask questions to test understanding.']);
  });
});
