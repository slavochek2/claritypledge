/**
 * @file p1725-review-fixes.test.tsx
 * @description P1725 UAT round 2, fixes from the end-of-build review (Gemini + Codex):
 * - an opted-in person keeps a way to the principle (and so to opting out) from their own idle tile
 * - a point round's chat line hides only once its point card carries the round's result
 * - a Listener outside the expanded call is told where the card is
 * - "Say why out loud" follows a decline that landed, never a failed one
 * - the topic picker: loading line, Escape closes it (and goes no further), focus returns to its button
 * - the round's point card makes no request from a hidden tab and holds its place while loading
 * - the draft lists partner chips when someone may be on another stage page; empty Submit asks for a number
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, renderHook, act } from '@testing-library/react';
import { CallTileView } from '@/app/components/calls/call-tile';
import { buildTileListeningProps } from '@/app/components/calls/call-stage-listening';
import { useSayWhyAfterOwnDecline } from '@/app/components/calls/use-call-listening-wiring';
import { ListeningRoundLineRow } from '@/app/pages/chat/call/ListeningRoundLineRow';
import { PointListeningSummariesContext } from '@/app/pages/chat/call/ListeningGameContext';
import { PendingSection } from '@/app/pages/chat/call/ListeningRoundSections';
import { ListeningTopicPicker } from '@/app/pages/chat/call/ListeningTopicPicker';
import { ListeningRoundPointCard } from '@/app/pages/chat/call/ListeningRoundPointCard';
import { ListeningDraftPanel } from '@/app/pages/chat/call/ListeningDraftPanel';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import type { CallTile } from '@/lib/calls/use-call';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import type { ListeningRound, PointListeningSummary } from '@/app/data/call-listening-types';

const pointsMock = vi.hoisted(() => ({
  getPointWithUserPosition: vi.fn(),
  getPositionsForPoint: vi.fn(),
}));
vi.mock('@/app/data/points-service', () => ({ pointsService: pointsMock }));

const topicsMock = vi.hoisted(() => ({ listEligibleRoundTopics: vi.fn() }));
vi.mock('@/app/data/call-listening-game', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/data/call-listening-game')>()),
  listEligibleRoundTopics: topicsMock.listEligibleRoundTopics,
}));

beforeEach(() => {
  topicsMock.listEligibleRoundTopics.mockResolvedValue([]);
  pointsMock.getPointWithUserPosition.mockReturnValue(new Promise(() => undefined));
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
    ...overrides,
  };
}

function makeGame(overrides: Partial<ListeningGameState> = {}): ListeningGameState {
  return {
    enabled: true,
    optedInIds: new Set(['u1', 'u2']),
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

describe('P1725 review fixes — principle stays reachable when opted in', () => {
  it('own idle opted-in tile offers the principle as an icon; not while a round is open', () => {
    const onReviewPrinciple = vi.fn();
    const self = makeTile('u1', 'Elif', { isLocal: true });
    const extras = { participantIds: ['u1', 'u2'], onReviewPrinciple };
    const idle = buildTileListeningProps(self, makeGame(), 'u1', {}, false, extras);
    expect(idle?.onReviewPrinciple).toBe(onReviewPrinciple);
    const busy = buildTileListeningProps(self, makeGame({ openRound: makeRound() }), 'u1', {}, false, extras);
    expect(busy?.onReviewPrinciple).toBeNull();
    const other = buildTileListeningProps(makeTile('u2', 'Tessa'), makeGame(), 'u1', {}, false, extras);
    expect(other?.onReviewPrinciple).toBeNull();

    render(<CallTileView tile={self} speakingLabel="Speaking" mutedLabel="Muted" listening={idle!} />);
    expect(screen.getByTestId('tile-pull-up-cue')).toBeInTheDocument();
    expect(screen.queryByTestId('tile-review-principle')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('tile-review-principle-icon'));
    expect(onReviewPrinciple).toHaveBeenCalledTimes(1);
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

describe('P1725 review fixes — a Listener outside the expanded call', () => {
  it('is told to open the call, not to pull a card that is not on screen', () => {
    const props = { round: makeRound(), viewerId: 'u2', busy: null, nameOf: (id: string) => AUTHORS[id]?.name ?? id, onCancel: vi.fn(), onNotNow: vi.fn() };
    const view = render(<PendingSection {...props} inCall={false} />);
    expect(screen.getByTestId('listening-pending-partner')).toHaveTextContent(LISTENING_GAME_UI.waitingAsListenerOutsideCall('Elif'));
    view.unmount();
    render(<PendingSection {...props} />);
    expect(screen.getByTestId('listening-pending-partner')).toHaveTextContent(LISTENING_GAME_UI.waitingAsListener('Elif'));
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
  it('says it is loading, closes on Escape without the key going further, and returns focus to its button', () => {
    const outer = vi.fn();
    render(
      // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- a test listener standing in for the call panel
      <div onKeyDown={outer}>
        <ListeningTopicPicker topics={[]} loading selected={null} onSelect={vi.fn()} />
      </div>,
    );
    fireEvent.click(screen.getByTestId('listening-topic-open'));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByTestId('listening-topic-loading')).toHaveTextContent(LISTENING_GAME_UI.loadingTopics);
    fireEvent.keyDown(screen.getByTestId('listening-topic-search'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(outer).not.toHaveBeenCalled();
    expect(screen.getByTestId('listening-topic-open')).toHaveFocus();
  });
});

describe('P1725 review fixes — the round point card', () => {
  it('makes no request from a hidden tab, then loads when the tab is shown, holding its place meanwhile', async () => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    render(<ListeningRoundPointCard pointId="pt1" viewerId="u3" ownerId="u1" fallbackText={null} />);
    expect(pointsMock.getPointWithUserPosition).not.toHaveBeenCalled();
    expect(pointsMock.getPositionsForPoint).not.toHaveBeenCalled();
    expect(screen.getByTestId('listening-round-point-loading')).toBeInTheDocument();
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(pointsMock.getPointWithUserPosition).toHaveBeenCalledWith('pt1', 'u3'));
    expect(pointsMock.getPositionsForPoint).toHaveBeenCalledWith('pt1');
  });

  it('a failed read leaves no empty box', async () => {
    pointsMock.getPointWithUserPosition.mockRejectedValue(new Error('offline'));
    render(<ListeningRoundPointCard pointId="pt1" viewerId="u3" ownerId={null} fallbackText={null} />);
    await waitFor(() => expect(screen.queryByTestId('listening-round-point-loading')).not.toBeInTheDocument());
  });
});

describe('P1725 review fixes — the draft panel', () => {
  const tiles = ['u1', 'u2', 'u5', 'u6', 'u7'].map((id) => makeTile(id, id.toUpperCase()));

  it('lists partner chips when more people are in the call than one stage page shows', async () => {
    const game = makeGame({ drafting: true, optedInIds: new Set(['u1', 'u2']) });
    render(<ListeningDraftPanel conversationId="conv1" userId="u1" game={game} tiles={tiles} authorNames={{ u2: 'Tessa' }} />);
    expect(await screen.findByTestId('listening-partner-chip-u2')).toBeInTheDocument();
  });

  it('no chips when everyone fits on one page and there are few candidates', async () => {
    const game = makeGame({ drafting: true, optedInIds: new Set(['u1', 'u2']) });
    render(<ListeningDraftPanel conversationId="conv1" userId="u1" game={game} tiles={tiles.slice(0, 3)} authorNames={{ u2: 'Tessa' }} />);
    await waitFor(() => expect(topicsMock.listEligibleRoundTopics).toHaveBeenCalled());
    expect(screen.queryByTestId('listening-draft-partners')).not.toBeInTheDocument();
  });

  it('the Speaker\'s Submit without a number asks for one and starts nothing', async () => {
    const submitDraftStart = vi.fn().mockResolvedValue(undefined);
    const game = makeGame({ drafting: true, draftPartnerId: 'u2', submitDraftStart });
    render(<ListeningDraftPanel conversationId="conv1" userId="u1" game={game} tiles={tiles.slice(0, 2)} authorNames={{ u2: 'Tessa' }} />);
    fireEvent.click(await screen.findByRole('button', { name: LISTENING_GAME_UI.submitRating }));
    expect(screen.getByTestId('rating-empty-hint')).toHaveTextContent(LISTENING_GAME_UI.pickNumberFirst);
    expect(submitDraftStart).not.toHaveBeenCalled();
  });
});
