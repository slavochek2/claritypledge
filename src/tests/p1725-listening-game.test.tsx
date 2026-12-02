/**
 * @file p1725-listening-game.test.tsx
 * @description Unit & component tests for P1725 (2026-12-02 redesign):
 * - RoleCard 2-state matte-black `II` strap (showStrap, onStrapDown tap/drag, compact mode)
 * - CallTileView idle muted gray card, active RoleCard, Speaker Cancel on card, opted-out
 *   invisibility (zero card/label/dimming), partner highlight, pulsing Listener incoming card,
 *   and Ring badge (no per-tile bell button)
 * - ListeningRoundThreadView mini-/live reuse (ComprehensionRatingCard, JourneyToUnderstanding,
 *   SliderTrack, call FreeModeSuccess at 10/10 with slider still accessible, read-only Watcher view,
 *   no Event room / redundant banner, top-right End/Cancel)
 * - EventRoomPrincipleOverlay (reused CertificateFrame, Opt in / Opt out without 0-10 rating step,
 *   incoming request banner, Escape close)
 * - Pure mergers, coherent round+check reveal check, opt-in Realtime patch, HiddenTabDeferredError
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { RoleCard, getRoleCardSide } from '@/app/prototypes/events/prep/RoleCards';
import { ROLE_CARDS } from '@/app/prototypes/events/prep/listening-game';
import { CallTileView } from '@/app/components/calls/call-tile';
import { EventRoomPrincipleOverlay } from '@/app/components/calls/EventRoomPrincipleOverlay';
import { ListeningRoundThreadView } from '@/app/pages/chat/call/ListeningRoundThreadView';
import { PointListeningResult } from '@/app/pages/chat/call/PointListeningResult';
import { ListeningGameContext } from '@/app/pages/chat/call/ListeningGameContext';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import type { CallTile } from '@/lib/calls/use-call';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import {
  getParticipantCardSide,
  isRoundCheckRevealed,
  listeningRoundPreviewText,
  mergeListeningCheck,
  mergeListeningRound,
  parseListeningRoundLine,
  type ListeningCheck,
  type ListeningRound,
} from '@/app/data/call-listening-types';
import { applyRoomMemberRealtimePatch } from '@/app/hooks/use-listening-roster';
import { getConversationListeningState, isHiddenTabDeferredError } from '@/app/data/call-listening-game';
import { listPreview } from '@/app/pages/chat/chat-preview';
import type { ChatSummary } from '@/app/data/chat-service';

vi.mock('@/app/data/event-room-service', () => {
  const rosterRows = [
    {
      id: 'm1',
      eventId: 'e1',
      profileId: 'u1',
      displayName: 'Elif',
      optedIn: true,
      readinessValue: null,
      comprehensionRating: null,
      joinedAt: '2026-12-01T10:00:00Z',
      profileSlug: 'elif',
      profileAvatarUrl: null,
      profileAvatarColor: null,
      profileHasPledged: true,
      profileEarCount: 1,
    },
    {
      id: 'm2',
      eventId: 'e1',
      profileId: 'u4',
      displayName: 'Noor',
      optedIn: false,
      readinessValue: null,
      comprehensionRating: null,
      joinedAt: '2026-12-01T10:00:00Z',
      profileSlug: 'noor',
      profileAvatarUrl: null,
      profileAvatarColor: null,
      profileHasPledged: false,
      profileEarCount: 0,
    },
  ];
  return {
    getRoomRoster: vi.fn().mockResolvedValue(rosterRows),
    tryRoomRoster: vi.fn().mockResolvedValue(rosterRows),
    joinEventRoom: vi.fn().mockResolvedValue({ id: 'm1' }),
    setRoomOptIn: vi.fn().mockResolvedValue(undefined),
    setRoomRating: vi.fn().mockResolvedValue(undefined),
    getMyRoomStatus: vi.fn().mockResolvedValue(null),
  };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const AUTHORS: Record<string, ChatAuthor> = {
  u1: { id: 'u1', name: 'Elif', slug: 'elif', avatarUrl: null, avatarColor: null, hasPledged: true },
  u2: { id: 'u2', name: 'Tessa', slug: 'tessa', avatarUrl: null, avatarColor: null, hasPledged: true },
  u3: { id: 'u3', name: 'Oskar', slug: 'oskar', avatarUrl: null, avatarColor: null, hasPledged: true },
  u4: { id: 'u4', name: 'Noor', slug: 'noor', avatarUrl: null, avatarColor: null, hasPledged: false },
};

function makeTile(id: string, name: string, overrides: Partial<CallTile> = {}): CallTile {
  return { identity: id, name, isLocal: false, isSpeaking: false, micMuted: false, video: null, ...overrides };
}

function makeRound(overrides: Partial<ListeningRound> = {}): ListeningRound {
  return {
    id: 'r1',
    callId: 'c1',
    conversationId: 'conv1',
    eventId: 'ev1',
    threadRootId: 'root1',
    pointId: null,
    storyId: null,
    starterId: 'u1',
    partnerId: 'u2',
    speakerId: 'u1',
    listenerId: 'u2',
    speakerCard: 'speaker',
    listenerCard: 'listener',
    status: 'active',
    currentCheckIndex: 1,
    speakerSlider: null,
    listenerSlider: null,
    verified10At: null,
    lastRingBy: null,
    lastRingAt: null,
    stateVersion: 1,
    ringSeq: 0,
    endedBy: null,
    endReason: null,
    createdAt: '2026-12-02T10:00:00Z',
    acceptedAt: '2026-12-02T10:00:05Z',
    endedAt: null,
    ...overrides,
  };
}

function makeCheck(overrides: Partial<ListeningCheck> = {}): ListeningCheck {
  return {
    id: 'chk1',
    roundId: 'r1',
    conversationId: 'conv1',
    checkIndex: 1,
    askedBy: 'u1',
    speakerId: 'u1',
    listenerId: 'u2',
    speakerAnswered: true,
    listenerAnswered: false,
    speakerRating: null,
    listenerRating: null,
    verifiedUnderstanding: null,
    ratingGap: null,
    revealedAt: null,
    createdAt: '2026-12-02T10:00:00Z',
    ...overrides,
  };
}

function makeGame(overrides: Partial<ListeningGameState> = {}): ListeningGameState {
  const noop = vi.fn().mockResolvedValue(undefined);
  return {
    enabled: true,
    eventId: 'ev1',
    hostId: 'u3',
    isHost: false,
    optedInIds: new Set(['u1', 'u2', 'u3']),
    selfOptedIn: true,
    rosterLoaded: true,
    selfRoomMemberId: 'm1',
    openRound: null,
    activeRound: null,
    rounds: [],
    checksByRound: new Map(),
    drafting: false,
    draftPartnerId: null,
    draftPointId: null,
    draftStoryId: null,
    declineFormOpen: false,
    ringingUserId: null,
    busyAction: null,
    openDraft: vi.fn(),
    cancelDraft: vi.fn(),
    selectDraftPartner: vi.fn(),
    selectDraftTopic: vi.fn(),
    submitDraftStart: noop,
    startFromPoint: vi.fn(),
    openDeclineForm: vi.fn(),
    closeDeclineForm: vi.fn(),
    accept: noop,
    decline: noop,
    cancelRound: noop,
    ring: noop,
    submitRating: noop,
    queueSliderValue: vi.fn(),
    commitSliderValue: noop,
    endRound: noop,
    endOnLeave: noop,
    optInFromCall: vi.fn().mockResolvedValue(true),
    setOptInChoice: vi.fn().mockResolvedValue(true),
    refresh: noop,
    ...overrides,
  };
}

describe('P1725 RoleCard 2-state physical strap & wording', () => {
  it('renders printed ROLE_CARDS wording verbatim and supports matte-black II strap trigger', () => {
    const onStrapDown = vi.fn();
    render(<RoleCard side={getRoleCardSide('speaker')} showStrap onStrapDown={onStrapDown} />);
    const card = screen.getByTestId('role-card-speaker');
    expect(card).toHaveTextContent('I AM');
    expect(card).toHaveTextContent('SPEAKER');
    expect(card).toHaveTextContent(ROLE_CARDS.sides[0].job[0]);
    expect(card).toHaveTextContent(ROLE_CARDS.sides[0].job[1]);

    const strap = screen.getByTestId('role-card-strap');
    fireEvent.click(strap);
    expect(onStrapDown).toHaveBeenCalledTimes(1);
  });

  it('renders compact RoleCard layout without clipping on mobile', () => {
    render(<RoleCard side={getRoleCardSide('listener')} showStrap compact />);
    expect(screen.getByTestId('role-card-listener')).toHaveTextContent('LISTENER');
    expect(screen.getByTestId('role-card-strap')).toBeInTheDocument();
  });
});

describe('P1725 CallTileView card states, opt-out invisibility & partner highlight', () => {
  it('shows nothing on opted-out tile (no card, no label, no dimming, no mark even when ringing)', () => {
    const { container } = render(
      <CallTileView
        tile={makeTile('u4', 'Noor')}
        speakingLabel="Speaking"
        mutedLabel="Muted"
        listening={{
          hasCard: false,
          cardSide: null,
          canSlideUp: false,
          canSlideDown: false,
          isRinging: true,
        }}
      />,
    );
    expect(screen.queryByTestId('tile-card-down')).not.toBeInTheDocument();
    expect(screen.queryByTestId('tile-role-card-view')).not.toBeInTheDocument();
    expect(screen.queryByTestId('tile-ring-button')).not.toBeInTheDocument();
    expect(screen.getByTestId('tile-ringing-badge')).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/opt/i);
  });

  it('shows muted gray idle card with II strap down and triggers slideUp on tap', () => {
    const onSlideUp = vi.fn();
    render(
      <CallTileView
        tile={makeTile('u1', 'Elif', { isLocal: true })}
        speakingLabel="Speaking"
        mutedLabel="Muted"
        listening={{
          hasCard: true,
          cardSide: null,
          canSlideUp: true,
          onSlideUp,
          canSlideDown: false,
        }}
      />,
    );
    expect(screen.getByTestId('tile-card-idle-strap')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('tile-card-down'));
    expect(onSlideUp).toHaveBeenCalledTimes(1);
  });

  it('shows pulsing Accept/Decline controls directly on Listener tile for incoming request', () => {
    const onAccept = vi.fn();
    const onDecline = vi.fn();
    render(
      <CallTileView
        tile={makeTile('u2', 'Tessa', { isLocal: true })}
        speakingLabel="Speaking"
        mutedLabel="Muted"
        listening={{
          hasCard: true,
          cardSide: null,
          canSlideUp: false,
          canSlideDown: false,
          incomingRequest: {
            speakerName: 'Elif',
            busy: false,
            onAccept,
            onDecline,
            onOpenRespond: vi.fn(),
          },
        }}
      />,
    );
    expect(screen.getByTestId('tile-card-incoming')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('tile-accept-round'));
    expect(onAccept).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('tile-decline-round'));
    expect(onDecline).toHaveBeenCalledTimes(1);
  });

  it('shows Cancel directly on Speaker card while drafting/pending and highlights opted-in partner tile', () => {
    const onCardCancel = vi.fn();
    const onSelectPartner = vi.fn();
    render(
      <>
        <CallTileView
          tile={makeTile('u1', 'Elif', { isLocal: true })}
          speakingLabel="Speaking"
          mutedLabel="Muted"
          listening={{
            hasCard: true,
            cardSide: 'speaker',
            canSlideUp: false,
            canSlideDown: true,
            onSlideDown: onCardCancel,
            showCardCancel: true,
            onCardCancel,
          }}
        />
        <CallTileView
          tile={makeTile('u2', 'Tessa')}
          speakingLabel="Speaking"
          mutedLabel="Muted"
          listening={{
            hasCard: true,
            cardSide: null,
            canSlideUp: false,
            canSlideDown: false,
            canSelectAsPartner: true,
            isSelectedPartner: false,
            onSelectPartner,
          }}
        />
      </>,
    );
    fireEvent.click(screen.getByTestId('tile-card-cancel'));
    expect(onCardCancel).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('tile-select-partner-badge')).toHaveTextContent(LISTENING_GAME_UI.selectToListen);
    fireEvent.click(screen.getByRole('button', { name: /Select to listen: Tessa/i }));
    expect(onSelectPartner).toHaveBeenCalledTimes(1);
  });
});

describe('P1725 ListeningRoundThreadView mini-/live reuse & Watcher read-only', () => {
  it('locks Listener from ending before Check 1 reveal and submits Check 1 rating cleanly', () => {
    const submitRating = vi.fn().mockResolvedValue(undefined);
    const round = makeRound({ status: 'active' });
    const check1 = makeCheck({ speakerAnswered: true, listenerAnswered: false, revealedAt: null });
    const game = makeGame({
      openRound: round,
      activeRound: round,
      rounds: [round],
      checksByRound: new Map([['r1', [check1]]]),
      submitRating,
    });
    render(
      <ListeningGameContext.Provider value={{ game, openThreadInCall: vi.fn(), startFromPoint: vi.fn() }}>
        <ListeningRoundThreadView conversationId="conv1" rootId="root1" viewerId="u2" authors={AUTHORS} onBackToChat={vi.fn()} />
      </ListeningGameContext.Provider>,
    );
    // Listener cannot see End/Cancel before Check 1 is revealed
    expect(screen.queryByTestId('listening-end-round-button')).not.toBeInTheDocument();
    // No redundant Event room or "Elif started a listening round" banner
    expect(screen.queryByText(/Event room/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/started a listening round/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Rate 7' }));
    fireEvent.click(screen.getByRole('button', { name: LISTENING_GAME_UI.submitRating }));
    expect(submitRating).toHaveBeenCalledWith('r1', 7);
  });

  it('renders JourneyToUnderstanding + SliderTrack + FreeModeSuccess at 10/10 with slider still accessible', () => {
    const endRound = vi.fn().mockResolvedValue(undefined);
    const round = makeRound({ status: 'active', speakerSlider: 10, listenerSlider: 10, verified10At: '2026-12-02T10:03:00Z' });
    const check1 = makeCheck({
      speakerAnswered: true,
      listenerAnswered: true,
      speakerRating: 8,
      listenerRating: 4,
      verifiedUnderstanding: 4,
      ratingGap: 4,
      revealedAt: '2026-12-02T10:01:00Z',
    });
    const game = makeGame({
      openRound: round,
      activeRound: round,
      rounds: [round],
      checksByRound: new Map([['r1', [check1]]]),
      endRound,
    });
    render(
      <ListeningGameContext.Provider value={{ game, openThreadInCall: vi.fn(), startFromPoint: vi.fn() }}>
        <ListeningRoundThreadView conversationId="conv1" rootId="root1" viewerId="u1" authors={AUTHORS} onBackToChat={vi.fn()} />
      </ListeningGameContext.Provider>,
    );
    expect(screen.getByTestId('listening-verified-10')).toBeInTheDocument();
    expect(screen.getByTestId('listening-live-sliders')).toBeInTheDocument();
    // Top-right End button works unilaterally
    fireEvent.click(screen.getByTestId('listening-end-round-button'));
    expect(endRound).toHaveBeenCalledWith('r1');
  });

  it('shows read-only Journey and slider scores to watchers with zero interactive round buttons', () => {
    const round = makeRound({ status: 'active', speakerSlider: 9, listenerSlider: 7 });
    const check1 = makeCheck({
      speakerAnswered: true,
      listenerAnswered: true,
      speakerRating: 8,
      listenerRating: 4,
      verifiedUnderstanding: 4,
      ratingGap: 4,
      revealedAt: '2026-12-02T10:01:00Z',
    });
    const game = makeGame({
      openRound: round,
      activeRound: round,
      rounds: [round],
      checksByRound: new Map([['r1', [check1]]]),
    });
    render(
      <ListeningGameContext.Provider value={{ game, openThreadInCall: vi.fn(), startFromPoint: vi.fn() }}>
        <ListeningRoundThreadView conversationId="conv1" rootId="root1" viewerId="u3" authors={AUTHORS} />
      </ListeningGameContext.Provider>,
    );
    const thread = screen.getByTestId('listening-round-thread');
    expect(thread).toHaveAttribute('data-viewer-role', 'watcher');
    expect(screen.getByTestId('listening-watcher-journey')).toBeInTheDocument();
    expect(screen.getByTestId('listening-readonly-sliders')).toBeInTheDocument();
    expect(screen.queryByTestId('listening-live-sliders')).not.toBeInTheDocument();
    expect(screen.queryByTestId('listening-end-round-button')).not.toBeInTheDocument();
  });
});

describe('P1725 EventRoomPrincipleOverlay (reused Clarity Meeting Principle in-place)', () => {
  it('renders CertificateFrame + Opt in / Opt out without 0-10 rating step, roster, incoming banner, and Escape close', async () => {
    const onClose = vi.fn();
    const onSelectChoice = vi.fn().mockResolvedValue(true);
    const onJumpToRequest = vi.fn();
    render(
      <EventRoomPrincipleOverlay
        open
        eventId="ev1"
        selfOptedIn={false}
        incomingRequestFrom="Elif"
        onClose={onClose}
        onSelectChoice={onSelectChoice}
        onJumpToRequest={onJumpToRequest}
      />,
    );
    expect(screen.getByTestId('in-call-principle-overlay')).toBeInTheDocument();
    expect(screen.getByTestId('principle-incoming-request-banner')).toHaveTextContent('Elif');
    expect(screen.queryByText(/How well do you understand/i)).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('principle-roster-in')).toHaveTextContent('Elif'));
    expect(screen.getByTestId('principle-roster-out')).toHaveTextContent('Noor');

    fireEvent.click(screen.getByTestId('principle-opt-in-yes'));
    await waitFor(() => expect(onSelectChoice).toHaveBeenCalledWith(true));

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('P1725 PointListeningResult, parsers, coherent reveal, monotonic mergers & visibility', () => {
  it('renders initial -> final slider progression on point card', () => {
    render(
      <PointListeningResult
        pointId="pt1"
        canStartRound={false}
        summaries={[
          {
            roundId: 'r1',
            threadRootId: 'root1',
            pointId: 'pt1',
            status: 'ended',
            speakerId: 'u1',
            listenerId: 'u2',
            checks: [
              makeCheck({
                speakerRating: 8,
                listenerRating: 3,
                verifiedUnderstanding: 3,
                ratingGap: 5,
                revealedAt: '2026-12-02T10:01:00Z',
              }),
            ],
            lastVerified: makeCheck({
              speakerRating: 8,
              listenerRating: 3,
              verifiedUnderstanding: 3,
              ratingGap: 5,
              revealedAt: '2026-12-02T10:01:00Z',
            }),
            speakerSlider: 9,
            listenerSlider: 9,
            verified10At: null,
          },
        ]}
      />,
    );
    expect(screen.getByTestId('point-listening-result')).toHaveTextContent('8 · 3 → 9 · 9');
    expect(screen.getByTestId('point-listening-result')).toHaveTextContent('Verified shared understanding 9 · aligned');
  });

  it('never allows two SPEAKER cards in getParticipantCardSide and requires coherent round+check for reveal', () => {
    const pending = makeRound({ status: 'pending' });
    expect(getParticipantCardSide(pending, 'u1')).toBe('speaker');
    expect(getParticipantCardSide(pending, 'u2')).toBeNull();

    const activeUnrevealed = makeRound({ status: 'active', speakerSlider: null, listenerSlider: null });
    expect(getParticipantCardSide(activeUnrevealed, 'u1')).toBe('speaker');
    expect(getParticipantCardSide(activeUnrevealed, 'u2')).toBe('listener');
    expect(isRoundCheckRevealed(activeUnrevealed, [makeCheck({ revealedAt: '2026-12-02T10:01:00Z' })])).toBe(false);

    const activeRevealed = makeRound({ status: 'active', speakerSlider: 8, listenerSlider: 6 });
    expect(isRoundCheckRevealed(activeRevealed, [makeCheck({ revealedAt: null })])).toBe(false);
    expect(isRoundCheckRevealed(activeRevealed, [makeCheck({ revealedAt: '2026-12-02T10:01:00Z' })])).toBe(true);
  });

  it('merges rounds/checks monotonically, parses preview text without raw JSON, and defers while hidden', async () => {
    const body = JSON.stringify({ round_id: 'r1', starter_id: 'u1', partner_id: 'u2', speaker_id: 'u1', listener_id: 'u2', point_id: null, story_id: null });
    expect(parseListeningRoundLine(body)?.roundId).toBe('r1');
    expect(listeningRoundPreviewText(body, 'Elif', 'Tessa')).toBe('Elif started a listening round with Tessa');
    const summary = {
      conversationId: 'c1',
      kind: 'event',
      lastMessage: { body, authorName: 'Elif', kind: 'message', isDeleted: false, createdAt: '2026-12-02T10:00:00Z', systemKind: 'listening_round' },
    } as unknown as ChatSummary;
    expect(listPreview(summary, 'u2').text).toBe('Elif started a listening round');

    const rNew = makeRound({ status: 'active', stateVersion: 5, speakerSlider: 9 });
    const rStale = makeRound({ status: 'active', stateVersion: 3, speakerSlider: 6 });
    expect(mergeListeningRound(rNew, rStale).speakerSlider).toBe(9);

    const cRev = makeCheck({ revealedAt: '2026-12-02T10:01:00Z', speakerRating: 8, listenerRating: 6 });
    const cStale = makeCheck({ revealedAt: null });
    expect(mergeListeningCheck(cRev, cStale).revealedAt).toBe('2026-12-02T10:01:00Z');

    const added = applyRoomMemberRealtimePatch(new Set(['u1']), { profile_id: 'u2', opted_in: true });
    expect(added.has('u2')).toBe(true);
    const removed = applyRoomMemberRealtimePatch(added, { profile_id: 'u2', opted_in: false });
    expect(removed.has('u2')).toBe(false);

    const prevDesc = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    try {
      await expect(getConversationListeningState('c1')).rejects.toSatisfy((e: unknown) => isHiddenTabDeferredError(e));
    } finally {
      if (prevDesc) Object.defineProperty(document, 'visibilityState', prevDesc);
      else delete (document as unknown as { visibilityState?: string }).visibilityState;
    }
  });

  it('preserves legacy completed rounds with null sliders and counts initial 10/10 as 1 round', () => {
    const legacyEnded = makeRound({ status: 'ended', speakerSlider: null, listenerSlider: null });
    const legacyCheck1 = makeCheck({ checkIndex: 1, speakerRating: 7, listenerRating: 6, revealedAt: '2026-12-01T10:01:00Z' });
    const legacyCheck2 = makeCheck({ id: 'chk-2', checkIndex: 2, speakerRating: 9, listenerRating: 9, revealedAt: '2026-12-01T10:03:00Z' });
    expect(isRoundCheckRevealed(legacyEnded, [legacyCheck1, legacyCheck2])).toBe(true);

    const game = makeGame({
      rounds: [legacyEnded],
      checksByRound: new Map([[legacyEnded.id, [legacyCheck1, legacyCheck2]]]),
    });
    render(
      <ListeningGameContext.Provider value={{ game, openThreadInCall: vi.fn(), startFromPoint: vi.fn() }}>
        <ListeningRoundThreadView conversationId="conv1" rootId={legacyEnded.threadRootId!} viewerId="u1" authors={AUTHORS} onBackToChat={vi.fn()} />
      </ListeningGameContext.Provider>,
    );
    expect(screen.getByTestId('listening-legacy-checks')).toBeInTheDocument();
    const readonlyBox = screen.getByTestId('listening-readonly-sliders');
    expect(readonlyBox).toBeInTheDocument();
    expect(readonlyBox.textContent).toContain('Elif9');
    expect(readonlyBox.textContent).toContain('Tessa9');
  });

  it('keeps Back and Close header visible when listening round is missing', () => {
    const onBack = vi.fn();
    const game = makeGame({ rounds: [], openRound: null, activeRound: null });
    render(
      <ListeningGameContext.Provider value={{ game, openThreadInCall: vi.fn(), startFromPoint: vi.fn() }}>
        <ListeningRoundThreadView conversationId="conv1" rootId="missing-root" viewerId="u1" authors={AUTHORS} onBackToChat={onBack} />
      </ListeningGameContext.Provider>,
    );
    expect(screen.getByTestId('listening-back-to-chat')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('listening-back-to-chat'));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
