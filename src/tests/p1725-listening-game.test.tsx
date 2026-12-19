/**
 * @file p1725-listening-game.test.tsx
 * @description Unit & component tests for P1725 (2026-12-02 redesign):
 * - RoleCard 2-state matte-black `II` strap (showStrap, onStrapDown tap/drag, compact mode)
 * - CallTileView (UAT round 2): own idle card "Pull up to speak", strap-only cancel, Listener pull-up /
 *   Not now, opted-out invisibility, partner highlight, tile actions (principle, bell, notice)
 * - ListeningRoundThreadView mini-/live reuse (ComprehensionRatingCard, JourneyToUnderstanding,
 *   SliderTrack, call FreeModeSuccess at 10/10 with slider still accessible, read-only Watcher view,
 *   no Event room / redundant banner, top-right End/Cancel)
 * - EventRoomPrincipleOverlay (reused CertificateFrame, Opt in / Opt out without 0-10 rating step,
 *   incoming request banner, Escape close)
 * - Pure mergers, coherent round+check reveal check, opt-in Realtime patch, HiddenTabDeferredError
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import { RoleCard, getRoleCardSide } from '@/app/prototypes/events/prep/RoleCards';
import { ROLE_CARDS } from '@/app/prototypes/events/prep/listening-game';
import { CallTileView } from '@/app/components/calls/call-tile';
import { EventRoomPrincipleOverlay } from '@/app/components/calls/EventRoomPrincipleOverlay';
import { ListeningRoundThreadView } from '@/app/pages/chat/call/ListeningRoundThreadView';
import { PendingView } from '@/app/pages/chat/call/ListeningRoundSections';
import { RequestNotice } from '@/app/components/calls/room/RequestNotice';
import { ListeningDraftPanel } from '@/app/pages/chat/call/ListeningDraftPanel';
import { PointListeningResult } from '@/app/pages/chat/call/PointListeningResult';
import { ListeningGameContext } from '@/app/pages/chat/call/ListeningGameContext';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import type { CallTile } from '@/lib/calls/use-call';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import { listeningRoundPreviewText } from '@/app/data/call-listening-preview';
import {
  getParticipantCardSide,
  isRoundCheckRevealed,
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

const sonner = vi.hoisted(() => {
  const toast = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() });
  return { toast };
});
vi.mock('sonner', () => ({ toast: sonner.toast, Toaster: () => null }));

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
    badgeAgreedAt: null,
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

vi.mock('@/app/pages/chat/call/round-topics', async (importActual) => ({
  ...(await importActual<typeof import('@/app/pages/chat/call/round-topics')>()),
  useRoundTopics: () => ({ topics: [], loading: false, failed: false, retry: vi.fn() }),
}));
vi.mock('@/app/pages/chat/call/use-canvas-draft-topics', () => ({
  useCanvasDraftTopics: (_c: string, game: { selectDraftTopic: (t: unknown) => void }) => ({ selected: null, pick: game.selectDraftTopic, picker: undefined, needsPosition: false, notePositionSet: vi.fn() }),
}));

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
    draftCanvasId: null,
    askToListen: vi.fn().mockResolvedValue(true),
    declineFormOpen: false,
    ringingUserId: null,
    busyAction: null,
    openDraft: vi.fn(),
    cancelDraft: vi.fn(),
    selectDraftPartner: vi.fn(),
    selectDraftTopic: vi.fn(),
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
    endAskedFor: null,
    roundsLoaded: true,
    askEndRound: () => {},
    dismissEndAsk: () => {},
    successShownFor: null,
    noteSuccessShown: () => {},
    optInFromCall: vi.fn().mockResolvedValue(true),
    setOptInChoice: vi.fn().mockResolvedValue(true),
    refresh: noop,
    ...overrides,
  };
}

/** P1857 D72: the request to you is a notice of its own; its game is the few things it reads. */
function noticeGame(over: { selfOptedIn?: boolean; accept?: () => void; decline?: () => void } = {}) {
  return {
    listening: { busyAction: null, selfOptedIn: over.selfOptedIn ?? true, rosterLoaded: true },
    authorNames: { u1: 'Elif', u2: 'Tessa' },
    ask: { acceptRequest: over.accept ?? vi.fn(), declineRequest: over.decline ?? vi.fn() },
  } as never;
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
  it('shows nothing on opted-out tile (no card, no label, no dimming, no mark; the bell still shows when ringing)', () => {
    const { container } = render(
      <CallTileView
        tile={makeTile('u4', 'Noor')}
        speakingLabel="Speaking"
        mutedLabel="Muted"
        listening={{ optedIn: false, optIn: 'undecided', isSelf: false, cardSide: null, isRinging: true, onReviewPrinciple: null, notice: null }}
      />,
    );
    // P1857 D10, D11: no card on the picture, and another person who has not opted in has no mark after the name.
    expect(screen.queryByTestId('tile-role-card')).not.toBeInTheDocument();
    expect(screen.queryByTestId('tile-opted-in')).not.toBeInTheDocument();
    expect(screen.queryByTestId('tile-review-principle')).not.toBeInTheDocument();
    expect(screen.getByTestId('tile-ringing-badge')).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/opt/i);
  });

  // P1857 D11: the mark after the name. Others show a check once opted in; your own is always a button that opens the principle.
  it('your own mark is a button that opens the principle; another opted-in person\'s mark is inert', () => {
    const onReviewPrinciple = vi.fn();
    render(
      <>
        <CallTileView
          tile={makeTile('u1', 'Elif', { isLocal: true })}
          speakingLabel="Speaking"
          mutedLabel="Muted"
          listening={{ optedIn: true, optIn: 'in', isSelf: true, cardSide: null, isRinging: false, onReviewPrinciple, notice: null }}
        />
        <CallTileView
          tile={makeTile('u2', 'Tessa')}
          speakingLabel="Speaking"
          mutedLabel="Muted"
          listening={{ optedIn: true, optIn: 'in', isSelf: false, cardSide: null, isRinging: false, onReviewPrinciple: null, notice: null }}
        />
      </>,
    );
    const own = screen.getByTestId('tile-review-principle');
    expect(own.tagName).toBe('BUTTON');
    fireEvent.click(own);
    expect(onReviewPrinciple).toHaveBeenCalledTimes(1);
    const other = screen.getByTestId('tile-opted-in');
    expect(other.tagName).not.toBe('BUTTON');
    expect(other).toHaveAttribute('aria-label', LISTENING_GAME_UI.optedInMark);
  });

  // P1857 D8, D72: the person asked answers in a small notice of its own: Accept to listen, or Not now, one tap each, no text field.
  it('incoming request: the notice has Accept to listen and Not now in one tap each, and no text field (D72)', () => {
    const accept = vi.fn();
    const decline = vi.fn();
    render(<RequestNotice round={makeRound({ status: 'pending', acceptedAt: null })} game={noticeGame({ accept, decline })} userId="u2" quiet={false} />);
    expect(screen.getByTestId('listening-request-notice')).toHaveTextContent(LISTENING_GAME_UI.incomingAsk('Elif'));
    expect(screen.queryByRole('button', { name: /^decline$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('listening-accept'));
    expect(accept).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('listening-not-now'));
    expect(decline).toHaveBeenCalledTimes(1);
  });

  // P1857 D65, D72: in the panel the person asked has no Accept (only the notice opens the round); Not now stays.
  it('incoming request in the panel: waiting line and Not now, no Accept (D65, D72)', () => {
    const onNotNow = vi.fn();
    render(<PendingView round={makeRound({ status: 'pending', acceptedAt: null })} viewerId="u2" busy={null} nameOf={(id) => AUTHORS[id]?.name ?? id} onCancel={vi.fn()} onNotNow={onNotNow} topic={null} />);
    expect(screen.queryByTestId('listening-accept')).not.toBeInTheDocument();
    expect(screen.getByTestId('listening-pending-partner')).toHaveTextContent(LISTENING_GAME_UI.waitingAsListenerOutsideCall('Elif'));
    fireEvent.click(screen.getByTestId('listening-not-now'));
    expect(onNotNow).toHaveBeenCalledTimes(1);
  });

  // P1857 D7, D10: the Speaker's card appears when the request is sent and has no strap; Cancel is a button in the
  // waiting card (the pending test below).
  it('a Speaker\'s card stands in the corner from the ask, with no strap and no Cancel on the picture', () => {
    render(
      <CallTileView
        tile={makeTile('u1', 'Elif', { isLocal: true })}
        speakingLabel="Speaking"
        mutedLabel="Muted"
        listening={{ optedIn: true, optIn: 'in', isSelf: true, cardSide: 'speaker', isRinging: false, onReviewPrinciple: vi.fn(), notice: null }}
      />,
    );
    expect(screen.getByTestId('tile-role-card')).toBeInTheDocument();
    expect(screen.queryByTestId('role-card-strap')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^cancel$/i })).not.toBeInTheDocument();
  });

  // P1857 D82 replaces the "Who should listen?" sheet: in a group the choice asks who first, lists everyone else, says who sees
  // the principle on accepting, and Send asks the pick.
  it('D82: the choice lists everyone else, says who sees the principle on accepting, and Send asks the pick', () => {
    const onAsk = vi.fn();
    const tiles = [makeTile('u1', 'Elif', { isLocal: true }), makeTile('u2', 'Tessa'), makeTile('u4', 'Noor')];
    const names = { u1: 'Elif', u2: 'Tessa', u4: 'Noor' };
    const open = (game: ListeningGameState) => <ListeningDraftPanel conversationId="conv1" userId="u1" game={game} tiles={tiles} authorNames={names} onAsk={onAsk} />;
    const none = makeGame({ drafting: true, draftPartnerId: null, optedInIds: new Set(['u1', 'u2']) });
    const view = render(open(none));
    expect(screen.queryByTestId('listening-partner-chip-u1')).not.toBeInTheDocument();
    expect(screen.getByTestId('listening-partner-chip-u2')).toBeInTheDocument();
    expect(screen.getByTestId('listening-partner-chip-u4')).toBeInTheDocument();
    expect(screen.queryByTestId('listening-draft-ask')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('listening-partner-chip-u4'));
    expect(none.selectDraftPartner).toHaveBeenCalledWith('u4');
    view.rerender(open(makeGame({ drafting: true, draftPartnerId: 'u4', optedInIds: new Set(['u1', 'u2']) })));
    expect(screen.getByTestId('listening-partner-sees-principle')).toHaveTextContent(LISTENING_GAME_UI.seesPrincipleOnAccept);
    fireEvent.click(screen.getByTestId('listening-draft-ask'));
    expect(onAsk).toHaveBeenCalledWith('u4', expect.anything());
  });

  // P1857 D11: your own mark opens the principle also before you opted in; a notice line shows on a tile for a moment.
  it('tile actions: the mark opens the principle before opting in, and a notice line shows', () => {
    const onReviewPrinciple = vi.fn();
    render(
      <>
        <CallTileView
          tile={makeTile('u4', 'Noor', { isLocal: true })}
          speakingLabel="Speaking"
          mutedLabel="Muted"
          listening={{ optedIn: false, optIn: 'undecided', isSelf: true, cardSide: null, isRinging: false, onReviewPrinciple, notice: null }}
        />
        <CallTileView
          tile={makeTile('u3', 'Oskar')}
          speakingLabel="Speaking"
          mutedLabel="Muted"
          listening={{ optedIn: true, optIn: 'in', isSelf: false, cardSide: null, isRinging: false, onReviewPrinciple: null, notice: LISTENING_GAME_UI.sayWhyOutLoud }}
        />
      </>,
    );
    const mark = screen.getByTestId('tile-review-principle');
    expect(mark).toHaveAttribute('aria-label', LISTENING_GAME_UI.notOptedInMarkMine);
    fireEvent.click(mark);
    expect(onReviewPrinciple).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('tile-notice')).toHaveTextContent(LISTENING_GAME_UI.sayWhyOutLoud);
  });
});

describe('P1725 ListeningRoundThreadView mini-/live reuse & Watcher read-only', () => {
  it('lets the Listener end before the numbers are shown (asks first) and submits their rating cleanly', () => {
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
    // P1857 D8: either person can end the round at any time after the yes, also before the numbers are shown; it asks first.
    fireEvent.click(screen.getByTestId('listening-end-round-button'));
    expect(screen.getByTestId('listening-end-confirm')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('listening-end-confirm-no'));
    expect(screen.queryByTestId('listening-end-confirm')).not.toBeInTheDocument();
    // No redundant Event room or "Elif started a listening round" banner
    expect(screen.queryByText(/Event room/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/started a listening round/i)).not.toBeInTheDocument();

    // Changed (UAT 3): the 0-10 answer is a slider, as at the round's live step (starts unset at the middle).
    const scale = screen.getByRole('slider');
    fireEvent.keyDown(scale, { key: 'ArrowRight' });
    fireEvent.keyDown(scale, { key: 'ArrowRight' });
    expect(screen.queryByRole('button', { name: 'Rate 7' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: LISTENING_GAME_UI.submitRating }));
    expect(submitRating).toHaveBeenCalledWith('r1', 7);
  });

  // Changed (UAT round 2): one /live free-mode journey card (start numbers black, live row blue), only your own
  // slider, and at 10 & 10 the success view with Adjust (Adjust brings the slider back); End round is in the header (P1767).
  it('pair view: one journey card, only your own slider; at 10/10 success with End round and Adjust', () => {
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
    // The success view carries the journey (P1857 D9), and the panel's own journey steps aside: one journey on screen.
    expect(screen.getAllByTestId('listening-journey-section')).toHaveLength(1);
    expect(screen.getByTestId('listening-verified-10')).toContainElement(screen.getByTestId('listening-journey-section'));
    expect(screen.getByTestId('listening-good-news')).toBeInTheDocument();
    expect(screen.queryByTestId('listening-live-sliders')).not.toBeInTheDocument();
    // Changed (P1767, P1857 D53): the one End round is at the panel's bottom edge and ends at once.
    const end = screen.getByRole('button', { name: LISTENING_GAME_UI.endRound });
    expect(screen.getByTestId('listening-round-footer')).toContainElement(end);
    fireEvent.click(end);
    expect(screen.queryByTestId('listening-end-confirm')).not.toBeInTheDocument();
    expect(endRound).toHaveBeenCalledWith('r1');
  });

  // Changed (UAT 3): the Listener who has answered may end, from a visible control under their slider, after confirming.
  it('pair view below 10/10: only your own slider, the live row carries the partner\'s value, a visible End that asks first', () => {
    const endRound = vi.fn().mockResolvedValue(undefined);
    const round = makeRound({ status: 'active', speakerSlider: 7, listenerSlider: 6 });
    const check1 = makeCheck({ speakerRating: 8, listenerRating: 4, verifiedUnderstanding: 4, ratingGap: 4, revealedAt: '2026-12-02T10:01:00Z' });
    const game = makeGame({ openRound: round, activeRound: round, rounds: [round], checksByRound: new Map([['r1', [check1]]]), endRound });
    render(
      <ListeningGameContext.Provider value={{ game, openThreadInCall: vi.fn(), startFromPoint: vi.fn() }}>
        <ListeningRoundThreadView conversationId="conv1" rootId="root1" viewerId="u2" authors={AUTHORS} onBackToChat={vi.fn()} />
      </ListeningGameContext.Provider>,
    );
    expect(screen.getAllByRole('slider')).toHaveLength(1);
    // P1857 D9: one line per person by name, yours last; the number now is on the line and in its accessible name.
    const live = screen.getAllByTestId('journey-row').map((r) => r.getAttribute('aria-label'));
    expect(live).toEqual(['Elif: started at 8, now 7 out of 10', 'You: started at 4, now 6 out of 10']);
    expect(screen.getAllByTestId('listening-end-round-button')).toHaveLength(1);
    fireEvent.click(screen.getByTestId('listening-end-round-button'));
    expect(endRound).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('listening-end-confirm-yes'));
    expect(endRound).toHaveBeenCalledWith('r1');
  });

  // Changed (UAT round 2): watchers see the same journey card (live row from the server), no slider, no round buttons.
  it('watcher view: the same journey card with live values, no slider and no round buttons', () => {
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
    // P1857 D9: a watcher sees one line per person, by name, with the live numbers.
    const live = screen.getAllByTestId('journey-row').map((r) => r.getAttribute('aria-label'));
    expect(live).toEqual(['Elif: started at 8, now 9 out of 10', 'Tessa: started at 4, now 7 out of 10']);
    expect(screen.queryByRole('slider')).not.toBeInTheDocument();
    expect(screen.queryByTestId('listening-end-round-button')).not.toBeInTheDocument();
  });

  // New (UAT round 2): waiting states. The waiting Speaker has a visible Cancel under the line; the asked Listener has
  // a small Not now that declines with the fixed reason (no text field, no Accept button in the panel).
  it('pending: Speaker gets Cancel under the waiting line; the Listener gets Not now (fixed reason), no text field', () => {
    const cancelRound = vi.fn().mockResolvedValue(undefined);
    const decline = vi.fn().mockResolvedValue(undefined);
    const round = makeRound({ status: 'pending', acceptedAt: null });
    const game = makeGame({ openRound: round, rounds: [round], cancelRound, decline });
    const view = render(
      <ListeningGameContext.Provider value={{ game, openThreadInCall: vi.fn(), startFromPoint: vi.fn() }}>
        <ListeningRoundThreadView conversationId="conv1" rootId="root1" viewerId="u1" authors={AUTHORS} onBackToChat={vi.fn()} />
      </ListeningGameContext.Provider>,
    );
    fireEvent.click(screen.getByTestId('listening-waiting-cancel'));
    expect(cancelRound).toHaveBeenCalledWith('r1');
    view.unmount();
    render(
      <ListeningGameContext.Provider value={{ game, openThreadInCall: vi.fn(), startFromPoint: vi.fn() }}>
        <ListeningRoundThreadView conversationId="conv1" rootId="root1" viewerId="u2" authors={AUTHORS} onBackToChat={vi.fn()} />
      </ListeningGameContext.Provider>,
    );
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByTestId('listening-waiting-cancel')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('listening-not-now'));
    expect(decline).toHaveBeenCalledWith('r1', LISTENING_GAME_UI.notNowReason);
  });

  // New (UAT round 2, P955): Submit is always enabled; pressing it with no number asks for one and sends nothing.
  it('Submit without a number says "Pick a number first" and submits nothing', () => {
    const submitRating = vi.fn().mockResolvedValue(undefined);
    const round = makeRound({ status: 'active' });
    const check1 = makeCheck({ speakerAnswered: true, listenerAnswered: false, revealedAt: null });
    const game = makeGame({ openRound: round, activeRound: round, rounds: [round], checksByRound: new Map([['r1', [check1]]]), submitRating });
    render(
      <ListeningGameContext.Provider value={{ game, openThreadInCall: vi.fn(), startFromPoint: vi.fn() }}>
        <ListeningRoundThreadView conversationId="conv1" rootId="root1" viewerId="u2" authors={AUTHORS} onBackToChat={vi.fn()} />
      </ListeningGameContext.Provider>,
    );
    const submit = screen.getByRole('button', { name: LISTENING_GAME_UI.submitRating });
    expect(submit).not.toBeDisabled();
    fireEvent.click(submit);
    expect(screen.getByTestId('rating-empty-hint')).toHaveTextContent(LISTENING_GAME_UI.pickNumberFirst);
    expect(submitRating).not.toHaveBeenCalled();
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

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    // P1772 (founder): a saved choice returns you to the call with a toast. (Before P1772 the overlay stayed open.)
    onClose.mockClear();
    fireEvent.click(screen.getByTestId('principle-opt-in-yes'));
    await waitFor(() => expect(onSelectChoice).toHaveBeenCalledWith(true));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(sonner.toast.success).toHaveBeenCalledWith(LISTENING_GAME_UI.optedInToast);
  });

  it('P1772: a save that finishes after the overlay was dismissed does not close or toast', async () => {
    const onClose = vi.fn();
    let finish: (v: boolean) => void = () => {};
    const onSelectChoice = vi.fn(() => new Promise<boolean>((r) => { finish = r; }));
    sonner.toast.success.mockClear();
    const v = render(<EventRoomPrincipleOverlay open eventId="ev1" selfOptedIn={false} onClose={onClose} onSelectChoice={onSelectChoice} />);
    fireEvent.click(screen.getByTestId('principle-opt-in-yes'));
    v.unmount();
    finish(true);
    await new Promise((r) => setTimeout(r, 0));
    expect(onClose).not.toHaveBeenCalled();
    expect(sonner.toast.success).not.toHaveBeenCalled();
  });

  it('P1772: opting out also returns to the call; a failed save stays open with its error', async () => {
    const onClose = vi.fn();
    sonner.toast.mockClear(); sonner.toast.success.mockClear();
    const onSelectChoice = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    render(<EventRoomPrincipleOverlay open eventId="ev1" selfOptedIn onClose={onClose} onSelectChoice={onSelectChoice} />);
    fireEvent.click(screen.getByTestId('principle-opt-in-no'));
    await waitFor(() => expect(screen.getByText(/Could not save your choice/)).toBeInTheDocument());
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('principle-opt-in-no'));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onSelectChoice).toHaveBeenLastCalledWith(false);
    expect(sonner.toast).toHaveBeenCalledWith(LISTENING_GAME_UI.optedOutToast);
    expect(sonner.toast.success).not.toHaveBeenCalledWith(LISTENING_GAME_UI.optedOutToast);
  });
});

describe('P1725 PointListeningResult, parsers, coherent reveal, monotonic mergers & visibility', () => {
  // Changed (UAT round 2): the point card carries one compact line, "Listening round · {n}/10", n the lower final.
  it('shows the compact "Listening round · n/10" result on the point card', () => {
    const verified = makeCheck({ speakerRating: 8, listenerRating: 3, verifiedUnderstanding: 3, ratingGap: 5, revealedAt: '2026-12-02T10:01:00Z' });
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
            checks: [verified],
            lastVerified: verified,
            speakerSlider: 9,
            listenerSlider: 8,
            verified10At: null,
          },
        ]}
      />,
    );
    expect(screen.getByTestId('point-listening-result')).toHaveTextContent(`${LISTENING_GAME_UI.pointResultHeading} · 8/10`);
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
    // Changed (UAT round 2): the final numbers are the journey's live row (no separate read-only box); a legacy round
    // with no sliders falls back to its last revealed check.
    const live = within(screen.getByTestId('listening-journey-section')).getAllByTestId('journey-row').map((r) => r.getAttribute('aria-label')) // P1783: numbers are in the accessible name only;
    expect(live).toHaveLength(2);
    expect(live.every((t) => /now 9 out of 10$/.test(t ?? ''))).toBe(true);
    expect(screen.queryByRole('slider')).not.toBeInTheDocument();
  });

  // Changed (UAT round 2): the header is "Listening round" + X; X goes back to chat.
  it('keeps the header and its X (back to chat) when the listening round is missing', () => {
    const onBack = vi.fn();
    const game = makeGame({ rounds: [], openRound: null, activeRound: null });
    render(
      <ListeningGameContext.Provider value={{ game, openThreadInCall: vi.fn(), startFromPoint: vi.fn() }}>
        <ListeningRoundThreadView conversationId="conv1" rootId="missing-root" viewerId="u1" authors={AUTHORS} onBackToChat={onBack} />
      </ListeningGameContext.Provider>,
    );
    expect(screen.getByTestId('listening-panel-header')).toHaveTextContent(LISTENING_GAME_UI.roundThreadTitle);
    fireEvent.click(screen.getByTestId('listening-panel-close'));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
