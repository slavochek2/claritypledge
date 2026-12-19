/**
 * @file p1725-review-fixes.test.tsx
 * @description P1725 UAT round 2, fixes from the end-of-build review (Gemini + Codex):
 * - an opted-in person keeps a way to the principle (and so to opting out) from their own tile, in a round too
 * - a point round's chat line hides only once its point card carries the round's result
 * - a Listener outside the expanded call is told where the card is
 * - "Say why out loud" follows a decline that landed, never a failed one
 * - the topic picker: loading line, Escape closes it (and goes no further), focus returns to its button
 * - the round's point card makes no request from a hidden tab, holds its place while loading, keeps a late owner
 *   position, reads again for a new point; the owner row is your partner's, or the Speaker's for a watcher
 * - the draft lists partner chips when someone may be on another stage page; the sheet makes the draft inert;
 *   empty Submit asks for a number; a waiting Speaker can cancel before the reveal
 */
import { StrictMode } from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, renderHook, act } from '@testing-library/react';
import { CallTileView } from '@/app/components/calls/call-tile';
import { buildTileListeningProps } from '@/app/components/calls/call-stage-listening';
import { useSayWhyAfterOwnDecline } from '@/app/components/calls/use-call-listening-wiring';
import { ListeningRoundLineRow } from '@/app/pages/chat/call/ListeningRoundLineRow';
import { PointListeningSummariesContext } from '@/app/pages/chat/call/ListeningGameContext';
import { PendingView } from '@/app/pages/chat/call/ListeningRoundSections';
import { RequestNotice } from '@/app/components/calls/room/RequestNotice';
import { ListeningTopicPicker } from '@/app/pages/chat/call/ListeningTopicPicker';
import { ListeningRoundPointCard } from '@/app/pages/chat/call/ListeningRoundPointCard';
import { forgetAllPointReads } from '@/app/pages/chat/call/listening-round-point-kept';
import { ListeningDraftPanel } from '@/app/pages/chat/call/ListeningDraftPanel';
import { ActivePreRevealSection } from '@/app/pages/chat/call/ListeningRoundSections';
import { roundPointOwnerId } from '@/app/pages/chat/call/listening-round-point-owner';
import { gated, readRoundPoint } from '@/app/pages/chat/call/listening-round-point-read';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import type { CallTile } from '@/lib/calls/use-call';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import type { ListeningCheck, ListeningRound, PointListeningSummary } from '@/app/data/call-listening-types';

const pointsMock = vi.hoisted(() => ({
  getPoint: vi.fn(),
  getPositionCounts: vi.fn(),
  getMyPosition: vi.fn(),
  getPositionsForPoint: vi.fn(),
}));
vi.mock('@/app/data/points-service', () => ({ pointsService: pointsMock }));
// P1772: the owner row is read in one batched, people-filtered request; answered here from the same per-point mock.
vi.mock('@/app/data/live-point-positions-service', async () => (await import('./helpers/p1772-live-positions-adapter')).liveAdapter(() => pointsMock.getPositionsForPoint));
import { livePointPositions } from '@/app/data/live-point-positions';
import { afterEach as p1772AfterEach } from 'vitest';
p1772AfterEach(() => livePointPositions.resetForTests());
vi.mock('@/app/components/feed/feed-point-card', () => ({
  FeedPointCard: ({ point, owner }: { point: { statement: string }; owner?: { name: string; position: string } }) => (
    <div data-testid="feed-point-card">{point.statement}{owner ? ` · ${owner.name}: ${owner.position}` : ''}</div>
  ),
}));

const topicsMock = vi.hoisted(() => ({ listEligibleRoundTopics: vi.fn() }));
vi.mock('@/app/data/call-listening-game', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/data/call-listening-game')>()),
  listEligibleRoundTopics: topicsMock.listEligibleRoundTopics,
}));

beforeEach(() => {
  forgetAllPointReads();
  topicsMock.listEligibleRoundTopics.mockResolvedValue({ topics: [], failed: false });
  pointsMock.getPoint.mockReturnValue(new Promise(() => undefined));
  pointsMock.getPositionCounts.mockResolvedValue({ agree: 1, disagree: 0 });
  pointsMock.getMyPosition.mockResolvedValue(null);
  pointsMock.getPositionsForPoint.mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
});

const AUTHORS: Record<string, ChatAuthor> = {
  u1: { id: 'u1', name: 'Elif', slug: 'elif', avatarUrl: null, avatarColor: null, hasPledged: true },
  u2: { id: 'u2', name: 'Tessa', slug: 'tessa', avatarUrl: null, avatarColor: null, hasPledged: true },
};

function makeTile(id: string, name: string, overrides: Partial<CallTile> = {}): CallTile {
  return { identity: id, name, isLocal: false, isSpeaking: false, micMuted: false, video: null, ...overrides };
}

function makeRound(overrides: Partial<ListeningRound> = {}): ListeningRound {
  return {
    id: 'r1', callId: 'c1', conversationId: 'conv1', eventId: 'ev1', threadRootId: 'root1', pointId: 'pt1', storyId: null,
    starterId: 'u1', partnerId: 'u2', speakerId: 'u1', listenerId: 'u2', speakerCard: 'speaker', listenerCard: 'listener',
    status: 'pending', currentCheckIndex: 1, speakerSlider: null, listenerSlider: null, verified10At: null, lastRingBy: null,
    lastRingAt: null, stateVersion: 1, ringSeq: 0, endedBy: null, endReason: null, createdAt: '2026-12-02T10:00:00Z',
    acceptedAt: null, endedAt: null,
    badgeAgreedAt: null,
    ...overrides,
  };
}

function makeGame(overrides: Partial<ListeningGameState> = {}): ListeningGameState {
  return {
    enabled: true,
    optedInIds: new Set(['u1', 'u2']),
    // P1857 D40: the opt-in words wait for the list of answers; this game models one that has loaded.
    rosterLoaded: true,
    openRound: null,
    activeRound: null,
    rounds: [],
    checksByRound: new Map(),
    drafting: false,
    draftPartnerId: null,
    draftPointId: null,
    draftStoryId: null,
    ringingUserId: null,
    busyAction: null,
    openDraft: vi.fn(),
    cancelDraft: vi.fn(),
    selectDraftPartner: vi.fn(),
    selectDraftTopic: vi.fn(),
    submitDraftStart: vi.fn().mockResolvedValue(undefined),
    accept: vi.fn().mockResolvedValue(undefined),
    decline: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  } as unknown as ListeningGameState;
}

const lineBody = JSON.stringify({ round_id: 'r1', starter_id: 'u1', partner_id: 'u2', point_id: 'pt1' });

function summary(roundId: string): PointListeningSummary {
  return {
    roundId, threadRootId: 'root1', pointId: 'pt1', status: 'ended', speakerId: 'u1', listenerId: 'u2', checks: [],
    lastVerified: null, speakerSlider: 8, listenerSlider: 7, verified10At: null,
  };
}

// P1857 D11: the principle button became the mark after the name. Your own is always a button, whatever the round is doing.
describe('P1725 review fixes — principle stays reachable when opted in', () => {
  const self = makeTile('u2', 'Tessa', { isLocal: true });
  const onReviewPrinciple = vi.fn();
  const extras = { onReviewPrinciple };

  it('your own mark is a button idle, in a round, drafting and asked (opting out is the Listener\'s way out before answering); never on someone else\'s tile', () => {
    expect(buildTileListeningProps('u2', makeGame(), 'u2', extras)?.onReviewPrinciple).toBe(onReviewPrinciple);
    const active = makeRound({ status: 'active' });
    expect(buildTileListeningProps('u2', makeGame({ openRound: active, activeRound: active }), 'u2', extras)?.onReviewPrinciple).toBe(onReviewPrinciple);
    expect(buildTileListeningProps('u2', makeGame({ drafting: true }), 'u2', extras)?.onReviewPrinciple).toBe(onReviewPrinciple);
    expect(buildTileListeningProps('u2', makeGame({ openRound: makeRound({ status: 'pending' }) }), 'u2', extras)?.onReviewPrinciple).toBe(onReviewPrinciple);
    expect(buildTileListeningProps('u1', makeGame(), 'u2', extras)?.onReviewPrinciple).toBeNull();
  });

  // One labelled button after the name for everyone, whether the tile is idle, wears a role card or is small in the strip.
  it('renders as one labelled button on the idle tile, on a tile with a role card, and on the small strip tile', () => {
    const idle = buildTileListeningProps('u2', makeGame(), 'u2', extras)!;
    const view = render(<CallTileView tile={self} speakingLabel="Speaking" mutedLabel="Muted" listening={idle} />);
    expect(screen.getAllByTestId('tile-review-principle')).toHaveLength(1);
    expect(screen.getByTestId('tile-review-principle')).toHaveAttribute('data-opted-in', 'true');
    expect(screen.getByRole('button', { name: LISTENING_GAME_UI.optedInMarkMine })).toBe(screen.getByTestId('tile-review-principle'));
    fireEvent.click(screen.getByTestId('tile-review-principle'));
    expect(onReviewPrinciple).toHaveBeenCalledTimes(1);
    view.unmount();

    const active = makeRound({ status: 'active' });
    const game = makeGame({ openRound: active, activeRound: active });
    const props = buildTileListeningProps('u2', game, 'u2', extras)!;
    const withCard = render(<CallTileView tile={self} speakingLabel="Speaking" mutedLabel="Muted" listening={props} />);
    expect(screen.getAllByTestId('tile-review-principle')).toHaveLength(1);
    expect(screen.getByTestId('tile-role-card')).toBeInTheDocument();
    withCard.unmount();
    // D61: in the strip too the mark stands in the picture's top-left corner (the bell's badge took the right), so the name keeps its width.
    const strip = render(<CallTileView tile={self} speakingLabel="Speaking" mutedLabel="Muted" listening={props} small />);
    expect(screen.getAllByTestId('tile-review-principle')).toHaveLength(1);
    expect(screen.getByTestId('tile-opt-in-corner')).toContainElement(screen.getByTestId('tile-review-principle'));
    expect(screen.getByTestId('tile-opt-in-corner').className).toContain('left-1');
    expect(screen.getByTestId('tile-opt-in-corner').className).not.toContain('right-1');
    strip.unmount();
    // A Speaker waiting on their own request still has it.
    const pendingMine = makeRound({ status: 'pending', speakerId: 'u2', listenerId: 'u1', partnerId: 'u1', starterId: 'u2' });
    expect(buildTileListeningProps('u2', makeGame({ openRound: pendingMine }), 'u2', extras)?.onReviewPrinciple).toBe(onReviewPrinciple);
  });
});

describe('P1725 review fixes — a point round shows once in chat, and never vanishes', () => {
  const renderLine = (summaries: Record<string, PointListeningSummary[]> | null) =>
    render(
      <PointListeningSummariesContext.Provider value={summaries ? { summariesByPoint: summaries } : null}>
        <ListeningRoundLineRow id="m1" body={lineBody} authorId="u1" authors={AUTHORS} createdAt="2026-12-02T10:00:00Z" onOpen={vi.fn()} />
      </PointListeningSummariesContext.Provider>,
    );

  it('hides once the point card carries this round', () => {
    renderLine({ pt1: [summary('r1')] });
    expect(screen.queryByTestId('listening-round-line')).not.toBeInTheDocument();
  });

  it('stays while the point card has no result for it (pending, declined, another round, or no summaries)', () => {
    renderLine({ pt1: [summary('r-other')] });
    expect(screen.getByTestId('listening-round-line')).toBeInTheDocument();
    cleanup();
    renderLine(null);
    expect(screen.getByTestId('listening-round-line')).toBeInTheDocument();
  });
});

// P1857 D8, D72: accepting happens in the call's request notice; the panel's view of the request (the chat, outside the call) has no Accept.
describe('P1725 review fixes — a Listener outside the expanded call', () => {
  it('is told to open the call, with nothing to accept there; in the call the notice has Accept to listen', () => {
    const props = { round: makeRound(), viewerId: 'u2', busy: null, nameOf: (id: string) => AUTHORS[id]?.name ?? id, onCancel: vi.fn(), onNotNow: vi.fn(), topic: null };
    const view = render(<PendingView {...props} />);
    expect(screen.getByTestId('listening-pending-partner')).toHaveTextContent(LISTENING_GAME_UI.waitingAsListenerOutsideCall('Elif'));
    expect(screen.queryByTestId('listening-accept')).not.toBeInTheDocument();
    expect(screen.getByTestId('listening-not-now')).toBeInTheDocument();
    view.unmount();
    const game = { listening: { busyAction: null, selfOptedIn: true, rosterLoaded: true }, authorNames: { u1: 'Elif' }, ask: { acceptRequest: vi.fn(), declineRequest: vi.fn() } } as never;
    render(<RequestNotice round={makeRound()} game={game} userId="u2" quiet={false} />);
    expect(screen.getByTestId('listening-request-notice')).toHaveTextContent(LISTENING_GAME_UI.incomingAsk('Elif'));
    expect(screen.getByTestId('listening-accept')).toBeInTheDocument();
  });
});

describe('P1725 review fixes — "Say why out loud" follows a decline that landed', () => {
  it('shows on pending → declined for your own request; not for a failed decline, nor for someone else', () => {
    const show = vi.fn();
    const pending = makeRound({ status: 'pending' });
    const { rerender } = renderHook(({ rounds }) => useSayWhyAfterOwnDecline(rounds, 'u2', show), { initialProps: { rounds: [pending] } });
    rerender({ rounds: [{ ...pending }] }); // a failed decline: still pending
    expect(show).not.toHaveBeenCalled();
    rerender({ rounds: [{ ...pending, status: 'declined' }] });
    expect(show).toHaveBeenCalledWith('u2', LISTENING_GAME_UI.sayWhyOutLoud);

    const other = vi.fn();
    const hook2 = renderHook(({ rounds }) => useSayWhyAfterOwnDecline(rounds, 'u1', other), { initialProps: { rounds: [pending] } });
    hook2.rerender({ rounds: [{ ...pending, status: 'declined' }] });
    expect(other).not.toHaveBeenCalled();
  });

  it('a round already declined when first seen shows nothing', () => {
    const show = vi.fn();
    renderHook(() => useSayWhyAfterOwnDecline([makeRound({ status: 'declined' })], 'u2', show));
    expect(show).not.toHaveBeenCalled();
  });
});

describe('P1725 review fixes — topic picker', () => {
  // P1857 D55: the list is always open (no button), and on the first list Escape is not swallowed; Change's list is the one Escape closes.
  it('says it is loading in the open list, and Escape on the first list is not swallowed', () => {
    const outer = vi.fn();
    render(
      // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- a test listener standing in for the call panel
      <div onKeyDown={outer}>
        <ListeningTopicPicker topics={[]} loading selected={null} viewerId="u1" partnerId="u2" onSelect={vi.fn()} />
      </div>,
    );
    expect(screen.queryByTestId('listening-topic-open')).not.toBeInTheDocument();
    expect(screen.getByTestId('listening-topic-sheet')).toBeInTheDocument();
    expect(screen.getByTestId('listening-topic-loading')).toHaveTextContent(LISTENING_GAME_UI.loadingTopics);
    fireEvent.keyDown(screen.getByTestId('listening-topic-search'), { key: 'Escape' });
    expect(outer).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('listening-topic-sheet')).toBeInTheDocument();
  });

  it('Change reopens the list; Escape closes only that list, without the key going further, and returns focus to Change', () => {
    const outer = vi.fn();
    render(
      // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- a test listener standing in for the call panel
      <div onKeyDown={outer}>
        <ListeningTopicPicker topics={[]} loading selected={{ kind: 'story', id: 's1', label: 'A story' }} viewerId="u1" partnerId="u2" onSelect={vi.fn()} />
      </div>,
    );
    expect(screen.queryByTestId('listening-topic-sheet')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('listening-topic-change'));
    expect(screen.getByTestId('listening-topic-sheet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: LISTENING_GAME_UI.closeSearch })).toBeInTheDocument();
    fireEvent.keyDown(screen.getByTestId('listening-topic-search'), { key: 'Escape' });
    expect(screen.queryByTestId('listening-topic-sheet')).not.toBeInTheDocument();
    expect(outer).not.toHaveBeenCalled();
    expect(screen.getByTestId('listening-topic-change')).toHaveFocus();
  });
});

describe('P1725 review fixes — the round point card', () => {
  const setVisibility = (state: 'hidden' | 'visible') => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  };

  it('makes no request from a hidden tab, then loads when the tab is shown, holding its place meanwhile', async () => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    render(<ListeningRoundPointCard pointId="pt1" viewerId="u3" ownerId="u1" fallbackText={null} />);
    expect(pointsMock.getPoint).not.toHaveBeenCalled();
    expect(pointsMock.getPositionsForPoint).not.toHaveBeenCalled();
    expect(screen.getByTestId('listening-round-point-loading')).toBeInTheDocument();
    setVisibility('visible');
    await waitFor(() => expect(pointsMock.getPoint).toHaveBeenCalledWith('pt1'));
  });

  it('a tab hidden between reads makes no further request until it is shown again', async () => {
    let releasePoint: (p: unknown) => void = () => undefined;
    pointsMock.getPoint.mockImplementation(() => new Promise((r) => { releasePoint = r; }));
    render(<ListeningRoundPointCard pointId="pt1" viewerId="u3" ownerId="u1" fallbackText={null} />);
    await waitFor(() => expect(pointsMock.getPoint).toHaveBeenCalledTimes(1));
    setVisibility('hidden');
    await act(async () => { releasePoint({ statement: 'Point pt1' }); });
    expect(pointsMock.getPositionCounts).not.toHaveBeenCalled();
    expect(pointsMock.getMyPosition).not.toHaveBeenCalled();
    setVisibility('visible');
    await waitFor(() => expect(pointsMock.getPositionsForPoint).toHaveBeenCalledWith('pt1'));
    expect(pointsMock.getMyPosition).toHaveBeenCalledWith('pt1', 'u3');
    expect(pointsMock.getPoint).toHaveBeenCalledTimes(1);
  });

  it('a failed read leaves no empty box', async () => {
    pointsMock.getPoint.mockRejectedValue(new Error('offline'));
    render(<ListeningRoundPointCard pointId="pt1" viewerId="u3" ownerId={null} fallbackText={null} />);
    await waitFor(() => expect(screen.queryByTestId('listening-round-point-loading')).not.toBeInTheDocument());
  });

  it('keeps the owner position when it arrives last, and reads again for a new point', async () => {
    let releaseOwner: (rows: unknown[]) => void = () => undefined;
    pointsMock.getPoint.mockImplementation((id: string) => Promise.resolve({ statement: `Point ${id}` }));
    pointsMock.getPositionsForPoint.mockImplementation(() => new Promise((r) => { releaseOwner = r; }));
    const { rerender } = render(<ListeningRoundPointCard pointId="pt1" viewerId="u3" ownerId="u1" fallbackText={null} />);
    await waitFor(() => expect(pointsMock.getPositionsForPoint).toHaveBeenCalled());
    await act(async () => {
      releaseOwner([{ userId: 'u1', userName: 'Elif', userAvatarUrl: null, userAvatarColor: null, userHasPledged: true, position: 'agree' }]);
    });
    expect(await screen.findByTestId('feed-point-card')).toHaveTextContent('Point pt1 · Elif: agree');
    pointsMock.getPositionsForPoint.mockResolvedValue([]);
    rerender(<ListeningRoundPointCard pointId="pt2" viewerId="u3" ownerId="u1" fallbackText={null} />);
    expect(await screen.findByText('Point pt2')).toBeInTheDocument();
    expect(pointsMock.getPoint).toHaveBeenCalledWith('pt2');
  });

  it('an earlier read finishing last never overwrites the current point (A, then B, then A again)', async () => {
    // Each read is held at its last request (your position), so the abandoned A read is past every visibility wait.
    let n = 0;
    pointsMock.getPoint.mockImplementation((id: string) => Promise.resolve({ statement: `${id} read ${++n}` }));
    const held: ((v: unknown) => void)[] = [];
    pointsMock.getMyPosition.mockImplementation(() => new Promise((r) => { held.push(r); }));
    const { rerender } = render(<ListeningRoundPointCard pointId="pt1" viewerId="u3" ownerId={null} fallbackText={null} />);
    await waitFor(() => expect(held.length).toBe(1));
    rerender(<ListeningRoundPointCard pointId="pt2" viewerId="u3" ownerId={null} fallbackText={null} />);
    await waitFor(() => expect(held.length).toBe(2));
    rerender(<ListeningRoundPointCard pointId="pt1" viewerId="u3" ownerId={null} fallbackText={null} />);
    await waitFor(() => expect(held.length).toBe(3));
    await act(async () => { held[2]!(null); });
    expect(await screen.findByTestId('feed-point-card')).toHaveTextContent('pt1 read 3');
    await act(async () => { held[0]!(null); held[1]!(null); });
    expect(screen.getByTestId('feed-point-card')).toHaveTextContent('pt1 read 3');
  });

  it('coming back to a point while another is still loading reads it again', async () => {
    let n = 0;
    pointsMock.getPoint.mockImplementation((id: string) => (id === 'pt2' ? new Promise(() => undefined) : Promise.resolve({ statement: `${id} read ${++n}` })));
    const { rerender } = render(<ListeningRoundPointCard pointId="pt1" viewerId="u3" ownerId={null} fallbackText={null} />);
    expect(await screen.findByTestId('feed-point-card')).toHaveTextContent('pt1 read 1');
    rerender(<ListeningRoundPointCard pointId="pt2" viewerId="u3" ownerId={null} fallbackText={null} />);
    await waitFor(() => expect(pointsMock.getPoint).toHaveBeenCalledWith('pt2'));
    rerender(<ListeningRoundPointCard pointId="pt1" viewerId="u3" ownerId={null} fallbackText={null} />);
    // The earlier read stays on screen while it reads again, then the fresh one replaces it.
    expect(screen.getByTestId('feed-point-card')).toHaveTextContent('pt1 read 1');
    await waitFor(() => expect(screen.getByTestId('feed-point-card')).toHaveTextContent('pt1 read 2'));
  });

  it('a point whose read failed reads again when you come back to it', async () => {
    pointsMock.getPoint.mockImplementation((id: string) =>
      id === 'pt2' ? new Promise(() => undefined) : Promise.reject(new Error('offline')));
    const { rerender } = render(<ListeningRoundPointCard pointId="pt1" viewerId="u3" ownerId={null} fallbackText={null} />);
    await waitFor(() => expect(screen.queryByTestId('listening-round-point-loading')).not.toBeInTheDocument());
    rerender(<ListeningRoundPointCard pointId="pt2" viewerId="u3" ownerId={null} fallbackText={null} />);
    await waitFor(() => expect(pointsMock.getPoint).toHaveBeenCalledWith('pt2'));
    let releaseRetry: ((p: unknown) => void) | null = null;
    pointsMock.getPoint.mockImplementation((id: string) =>
      id === 'pt2' ? new Promise(() => undefined) : new Promise((r) => { releaseRetry = r; }));
    rerender(<ListeningRoundPointCard pointId="pt1" viewerId="u3" ownerId={null} fallbackText={null} />);
    // While it reads again it holds its place, rather than showing nothing.
    expect(screen.getByTestId('listening-round-point-loading')).toBeInTheDocument();
    await waitFor(() => expect(releaseRetry).not.toBeNull());
    await act(async () => { releaseRetry!({ statement: 'recovered' }); });
    expect(await screen.findByText('recovered')).toBeInTheDocument();
  });

  it('a retry that fails again leaves no box, and a point read after the other one finished is fresh', async () => {
    let n = 0;
    pointsMock.getPoint.mockImplementation((id: string) => (id === 'pt2' ? Promise.resolve({ statement: 'pt2' }) : Promise.reject(new Error(`offline ${++n}`))));
    const { rerender } = render(<ListeningRoundPointCard pointId="pt1" viewerId="u3" ownerId={null} fallbackText={null} />);
    await waitFor(() => expect(screen.queryByTestId('listening-round-point-loading')).not.toBeInTheDocument());
    rerender(<ListeningRoundPointCard pointId="pt2" viewerId="u3" ownerId={null} fallbackText={null} />);
    expect(await screen.findByText('pt2')).toBeInTheDocument();
    rerender(<ListeningRoundPointCard pointId="pt1" viewerId="u3" ownerId={null} fallbackText={null} />);
    expect(screen.getByTestId('listening-round-point-loading')).toBeInTheDocument();
    await waitFor(() => expect(n).toBe(2));
    await waitFor(() => expect(screen.queryByTestId('listening-round-point-loading')).not.toBeInTheDocument());
    expect(screen.queryByTestId('feed-point-card')).not.toBeInTheDocument();
  });

  it('StrictMode mounts the card twice but reads the point once', async () => {
    pointsMock.getPoint.mockResolvedValue({ statement: 'Point pt1' });
    render(<StrictMode><ListeningRoundPointCard pointId="pt1" viewerId="u3" ownerId={null} fallbackText={null} /></StrictMode>);
    expect(await screen.findByText('Point pt1')).toBeInTheDocument();
    expect(pointsMock.getPoint).toHaveBeenCalledTimes(1);
  });

  it('a tab hidden right after the read starts makes no request', async () => {
    render(<ListeningRoundPointCard pointId="pt1" viewerId="u3" ownerId={null} fallbackText={null} />);
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    await act(async () => { await Promise.resolve(); });
    expect(pointsMock.getPoint).not.toHaveBeenCalled();
    setVisibility('visible');
    await waitFor(() => expect(pointsMock.getPoint).toHaveBeenCalledTimes(1));
  });

  it('closing the card while a request is out makes no further request', async () => {
    let releaseCounts: (c: unknown) => void = () => undefined;
    pointsMock.getPoint.mockResolvedValue({ statement: 'Point pt1' });
    pointsMock.getPositionCounts.mockImplementation(() => new Promise((r) => { releaseCounts = r; }));
    const view = render(<ListeningRoundPointCard pointId="pt1" viewerId="u3" ownerId="u1" fallbackText={null} />);
    await waitFor(() => expect(pointsMock.getPositionCounts).toHaveBeenCalledTimes(1));
    // P1772: the owner row is read by the live store at open, in parallel with the point; closing makes no request after it.
    const ownerReads = pointsMock.getPositionsForPoint.mock.calls.length;
    view.unmount();
    await act(async () => { releaseCounts({ agree: 1 }); });
    expect(pointsMock.getMyPosition).not.toHaveBeenCalled();
    expect(pointsMock.getPositionsForPoint).toHaveBeenCalledTimes(ownerReads);
  });

  it('closing the card while the tab is hidden mid-way makes no further request when it is shown again', async () => {
    let releasePoint: (p: unknown) => void = () => undefined;
    pointsMock.getPoint.mockImplementation(() => new Promise((r) => { releasePoint = r; }));
    const view = render(<ListeningRoundPointCard pointId="pt1" viewerId="u3" ownerId="u1" fallbackText={null} />);
    await waitFor(() => expect(pointsMock.getPoint).toHaveBeenCalledTimes(1));
    setVisibility('hidden');
    await act(async () => { releasePoint({ statement: 'Point pt1' }); });
    // P1772: the owner row is read by the live store at open, in parallel with the point; closing makes no request after it.
    const ownerReads = pointsMock.getPositionsForPoint.mock.calls.length;
    view.unmount();
    setVisibility('visible');
    await act(async () => { await Promise.resolve(); });
    expect(pointsMock.getPositionCounts).not.toHaveBeenCalled();
    expect(pointsMock.getMyPosition).not.toHaveBeenCalled();
    expect(pointsMock.getPositionsForPoint).toHaveBeenCalledTimes(ownerReads);
  });

  it('a failed position-count read still shows the point', async () => {
    pointsMock.getPoint.mockResolvedValue({ statement: 'Point pt1' });
    pointsMock.getPositionCounts.mockRejectedValue(new Error('flaky'));
    render(<ListeningRoundPointCard pointId="pt1" viewerId="u3" ownerId={null} fallbackText={null} />);
    expect(await screen.findByTestId('feed-point-card')).toHaveTextContent('Point pt1');
  });

  it('a read abandoned while a gate waits rejects and makes no further request, at every step', async () => {
    const steps = ['getPoint', 'getPositionCounts', 'getMyPosition', 'getPositionsForPoint'] as const;
    for (let hideAfter = 0; hideAfter < steps.length - 1; hideAfter++) {
      Object.values(pointsMock).forEach((m) => m.mockReset());
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
      const hide = () => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      const values: Record<(typeof steps)[number], unknown> = { getPoint: { statement: 'p' }, getPositionCounts: { agree: 1 }, getMyPosition: null, getPositionsForPoint: [] };
      steps.forEach((name, i) => pointsMock[name].mockImplementation(() => { if (i === hideAfter) hide(); return Promise.resolve(values[name]); }));
      const ctrl = new AbortController();
      const read = readRoundPoint('pt1', 'u3', 'u1', ctrl.signal);
      await waitFor(() => expect(pointsMock[steps[hideAfter]!]).toHaveBeenCalled());
      await Promise.resolve();
      ctrl.abort();
      await expect(read).rejects.toMatchObject({ name: 'AbortError' });
      for (const later of steps.slice(hideAfter + 1)) expect(pointsMock[later]).not.toHaveBeenCalled();
    }
  });

  it('a read abandoned before its first request, or while any request is out, rejects and makes no later request', async () => {
    const steps = ['getPoint', 'getPositionCounts', 'getMyPosition', 'getPositionsForPoint'] as const;
    // Waiting at the very first gate: the tab is hidden from the start.
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    const first = new AbortController();
    const waiting = readRoundPoint('pt1', 'u3', 'u1', first.signal);
    await Promise.resolve();
    first.abort();
    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
    steps.forEach((name) => expect(pointsMock[name]).not.toHaveBeenCalled());
    // Abandoned while each request is out.
    for (let held = 0; held < steps.length; held++) {
      Object.values(pointsMock).forEach((m) => m.mockReset());
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
      const values: Record<(typeof steps)[number], unknown> = { getPoint: { statement: 'p' }, getPositionCounts: { agree: 1 }, getMyPosition: null, getPositionsForPoint: [] };
      let release: () => void = () => undefined;
      steps.forEach((name, i) => pointsMock[name].mockImplementation(() =>
        i === held ? new Promise((r) => { release = () => r(values[name]); }) : Promise.resolve(values[name])));
      const ctrl = new AbortController();
      const read = readRoundPoint('pt1', 'u3', 'u1', ctrl.signal);
      await waitFor(() => expect(pointsMock[steps[held]!]).toHaveBeenCalled());
      ctrl.abort();
      release();
      await expect(read).rejects.toMatchObject({ name: 'AbortError' });
      for (const later of steps.slice(held + 1)) expect(pointsMock[later]).not.toHaveBeenCalled();
    }
  });

  it('without an owner row, a read abandoned during its last request (your position) rejects', async () => {
    let release: () => void = () => undefined;
    pointsMock.getPoint.mockResolvedValue({ statement: 'p' });
    pointsMock.getMyPosition.mockImplementation(() => new Promise((r) => { release = () => r(null); }));
    const ctrl = new AbortController();
    const read = readRoundPoint('pt1', 'u3', null, ctrl.signal);
    await waitFor(() => expect(pointsMock.getMyPosition).toHaveBeenCalled());
    ctrl.abort();
    release();
    await expect(read).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('a missing point abandoned while its request is out rejects too', async () => {
    let release: () => void = () => undefined;
    pointsMock.getPoint.mockImplementation(() => new Promise((r) => { release = () => r(null); }));
    const ctrl = new AbortController();
    const read = readRoundPoint('pt1', 'u3', 'u1', ctrl.signal);
    await waitFor(() => expect(pointsMock.getPoint).toHaveBeenCalled());
    ctrl.abort();
    release();
    await expect(read).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('the gate on its own: rejects before calling when abandoned while waiting, and after the call when abandoned during it', async () => {
    const call = vi.fn(() => Promise.resolve('ok'));
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    const waitCtrl = new AbortController();
    const waiting = gated(waitCtrl.signal, call);
    await Promise.resolve();
    waitCtrl.abort();
    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
    expect(call).not.toHaveBeenCalled();
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    let release: () => void = () => undefined;
    const slow = vi.fn(() => new Promise<string>((r) => { release = () => r('late'); }));
    const outCtrl = new AbortController();
    const out = gated(outCtrl.signal, slow);
    await waitFor(() => expect(slow).toHaveBeenCalledTimes(1));
    outCtrl.abort();
    release();
    await expect(out).rejects.toMatchObject({ name: 'AbortError' });
    await expect(gated(new AbortController().signal, call)).resolves.toBe('ok');
  });

  it('owner row: your partner when you are in the pair, the Speaker for a watcher', () => {
    const round = makeRound();
    expect(roundPointOwnerId(round, 'u1')).toBe('u2');
    expect(roundPointOwnerId(round, 'u2')).toBe('u1');
    expect(roundPointOwnerId(round, 'u9')).toBe('u1');
  });
});

// Changed (P1767): the accepted wait has no Cancel of its own; End round in the header ends it.
describe('P1725 review fixes — the Speaker waiting for the Listener\'s answer', () => {
  it('pre-reveal waiting card has no Cancel', () => {
    // P1857 D7: both give a number after the yes; the one who answered first waits, told only that they answered.
    const check1 = { speakerAnswered: true, listenerAnswered: false, speakerRating: null, listenerRating: null } as ListeningCheck;
    render(
      <ActivePreRevealSection round={makeRound({ status: 'active' })} check1={check1} viewerId="u1" busy={null} nameOf={(id) => id} onSubmitRating={vi.fn()} topic={<p>the point</p>} />,
    );
    // D67: the point or story is part of the top (RoundInfo), the waiting line with it.
    expect(screen.getByText('the point')).toBeInTheDocument();
    expect(screen.getByTestId('listening-waiting-reveal')).toBeInTheDocument();
    expect(screen.getByTestId('listening-answered-hidden')).toHaveTextContent(LISTENING_GAME_UI.answeredHidden);
    expect(screen.queryByTestId('listening-waiting-cancel')).not.toBeInTheDocument();
  });
});

describe('P1725 review fixes — the draft panel', () => {
  const tiles = ['u1', 'u2', 'u5', 'u6', 'u7'].map((id) => makeTile(id, id.toUpperCase()));

  it('lists partner chips when more people are in the call than one stage page shows', async () => {
    const game = makeGame({ drafting: true, optedInIds: new Set(['u1', 'u2']) });
    render(<ListeningDraftPanel conversationId="conv1" userId="u1" game={game} tiles={tiles} authorNames={{ u2: 'Tessa' }} onAsk={vi.fn()} />);
    expect(await screen.findByTestId('listening-partner-chip-u2')).toBeInTheDocument();
  });

  // P1857 D5, D10: tiles can no longer be tapped to pick a listener, so with two or more others the chips always show; with
  // one other person there is nobody to choose.
  it('lists the chips with two others in the call, and none with one other (that person is picked)', async () => {
    const game = makeGame({ drafting: true, optedInIds: new Set(['u1', 'u2']) });
    const two = render(<ListeningDraftPanel conversationId="conv1" userId="u1" game={game} tiles={tiles.slice(0, 3)} authorNames={{ u2: 'Tessa' }} onAsk={vi.fn()} />);
    expect(await screen.findByTestId('listening-partner-chip-u2')).toBeInTheDocument();
    expect(screen.getByTestId('listening-partner-chip-u5')).toBeInTheDocument();
    two.unmount();
    render(<ListeningDraftPanel conversationId="conv1" userId="u1" game={game} tiles={tiles.slice(0, 2)} authorNames={{ u2: 'Tessa' }} onAsk={vi.fn()} />);
    await waitFor(() => expect(game.selectDraftPartner).toHaveBeenCalledWith('u2'));
    expect(screen.queryByTestId('listening-draft-partners')).not.toBeInTheDocument();
  });

  // P1857 D55: the list is always open; Send steps aside only while the search field has focus, and D82: on every phone layout (to 1023 px).
  it('the list is open in place: the header stays usable, and the ask steps aside only while the search has focus, on a phone', async () => {
    const game = makeGame({ drafting: true, draftPartnerId: 'u2' });
    render(<ListeningDraftPanel conversationId="conv1" userId="u1" game={game} tiles={tiles.slice(0, 2)} authorNames={{ u2: 'Tessa' }} onAsk={vi.fn()} />);
    const actions = await screen.findByTestId('listening-draft-actions');
    expect(screen.queryByTestId('listening-topic-open')).not.toBeInTheDocument();
    expect(screen.getByTestId('listening-topic-sheet').className).not.toContain('absolute');
    expect(screen.getByTestId('listening-panel-header').closest('[inert]')).toBeNull();
    expect(actions.className).not.toContain('max-lg:hidden');
    fireEvent.focus(screen.getByTestId('listening-topic-search'));
    expect(actions.className).toContain('max-lg:hidden');
    fireEvent.blur(screen.getByTestId('listening-topic-search'));
    expect(actions.className).not.toContain('max-lg:hidden');
  });

  it("puts Send back when the phone's keyboard closes while the search still has the focus (Android's Back)", async () => {
    const viewport = Object.assign(new EventTarget(), { height: window.innerHeight, scale: 1, offsetTop: 0 });
    vi.stubGlobal('visualViewport', viewport);
    const keyboard = (px: number) => act(() => { viewport.height = window.innerHeight - px; viewport.dispatchEvent(new Event('resize')); });
    const game = makeGame({ drafting: true, draftPartnerId: 'u2' });
    render(<ListeningDraftPanel conversationId="conv1" userId="u1" game={game} tiles={tiles.slice(0, 2)} authorNames={{ u2: 'Tessa' }} onAsk={vi.fn()} />);
    const actions = await screen.findByTestId('listening-draft-actions');
    act(() => screen.getByTestId('listening-topic-search').focus());
    keyboard(300);
    expect(actions.className).toContain('max-lg:hidden');
    keyboard(0);
    expect(actions.className).not.toContain('max-lg:hidden');
    vi.unstubAllGlobals();
  });

  // P1857 D7: asking carries no number, so there is nothing to pick first: Request to listen sends the ask at once.
  it('Request to listen sends the ask at once, with the point chosen and no number', async () => {
    const onAsk = vi.fn();
    const game = makeGame({ drafting: true, draftPartnerId: 'u2', draftPointId: 'pt1' });
    render(<ListeningDraftPanel conversationId="conv1" userId="u1" game={game} tiles={tiles.slice(0, 2)} authorNames={{ u2: 'Tessa' }} onAsk={onAsk} />);
    fireEvent.click(await screen.findByTestId('listening-draft-ask'));
    expect(screen.queryByTestId('rating-empty-hint')).not.toBeInTheDocument();
    expect(onAsk).toHaveBeenCalledTimes(1);
    expect(onAsk).toHaveBeenCalledWith('u2', expect.objectContaining({ pointId: 'pt1', storyId: null }));
  });
});
