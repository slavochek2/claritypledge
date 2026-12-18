/**
 * P1725 live UAT round 3 (founder, 2026-12-02): the round, the draft and the tile.
 * - the call panel is remembered per call and restored when the round closes
 * - the draft panel opens at once and the listener is chosen in it; topic and the ask follow, the ask at the bottom
 * - a request to listen opens no panel; the tile carries the speaking mark and the opt-in mark, the request has Not now
 * - ending a round asks first, from the panel's own button
 */
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  callPanelKey,
  clearCallPanelMemory,
  recallCallPanel,
  rememberCallPanel,
} from '@/app/components/calls/call-panel-memory';
import { useRestorePanelAfterRound } from '@/app/components/calls/use-round-panel';
import type { CallTileListeningProps } from '@/app/components/calls/call-stage-listening';
import { CallTileView } from '@/app/components/calls/call-tile';
import { applyRoundSideEffects } from '@/app/hooks/use-listening-round-events';
import { useListeningGame } from '@/app/hooks/use-listening-game';
import { ListeningDraftPanel } from '@/app/pages/chat/call/ListeningDraftPanel';
import { RequestNotice } from '@/app/components/calls/room/RequestNotice';
import { ListeningRoundThreadView } from '@/app/pages/chat/call/ListeningRoundThreadView';
import { ListeningGameContext } from '@/app/pages/chat/call/ListeningGameContext';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import type { CallTile } from '@/lib/calls/use-call';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import type { ListeningCheck, ListeningRound } from '@/app/data/call-listening-types';

const h = vi.hoisted(() => ({ topics: vi.fn() }));
vi.mock('@/app/data/call-listening-game', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/data/call-listening-game')>()),
  listEligibleRoundTopics: h.topics,
  listCanvasRoundPoints: vi.fn().mockResolvedValue({ topics: [], hasMore: false }), // D64: the canvas read answers, empty
}));
// useListeningGame: only the draft logic is under test, so the network-backed sub-hooks are stable stand-ins.
vi.mock('@/lib/calls/listening-bell', () => ({ primeListeningBell: vi.fn() }));
vi.mock('@/app/hooks/use-listening-roster', () => {
  const roster = { selfOptedIn: true, isHost: false, hostId: null, optedInIds: new Set<string>(), rosterLoaded: true, selfRoomMemberId: null, optInFromCall: vi.fn(), setOptInChoice: vi.fn() };
  return { useListeningRoster: () => roster };
});
vi.mock('@/app/hooks/use-listening-actions', () => ({ useListeningActions: () => ({}) }));
vi.mock('@/app/hooks/use-listening-sync', () => {
  const ring = { ringingUserId: null, seenRingSeq: { current: 0 }, triggerRingFeedback: vi.fn() };
  const refs = {};
  const loader = { loadState: vi.fn(), flushPendingSlider: vi.fn() };
  return {
    useRingFeedback: () => ring,
    useListeningRefs: () => refs,
    useListeningLoader: () => loader,
    useListeningRealtimeSync: () => undefined,
  };
});

beforeEach(() => { h.topics.mockResolvedValue({ topics: [], failed: false }); clearCallPanelMemory(); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const AUTHORS: Record<string, ChatAuthor> = {
  u1: { id: 'u1', name: 'Elif', slug: 'elif', avatarUrl: null, avatarColor: null, hasPledged: true },
  u2: { id: 'u2', name: 'Tessa', slug: 'tessa', avatarUrl: null, avatarColor: null, hasPledged: true },
  u4: { id: 'u4', name: 'Noor', slug: 'noor', avatarUrl: null, avatarColor: null, hasPledged: true },
};

function makeTile(id: string, name: string, overrides: Partial<CallTile> = {}): CallTile {
  return { identity: id, name, isLocal: false, isSpeaking: false, micMuted: false, video: null, ...overrides };
}

function makeRound(overrides: Partial<ListeningRound> = {}): ListeningRound {
  return {
    id: 'r1', callId: 'c1', conversationId: 'conv1', eventId: 'ev1', threadRootId: 'root1', pointId: null, storyId: null,
    starterId: 'u1', partnerId: 'u2', speakerId: 'u1', listenerId: 'u2', speakerCard: 'speaker', listenerCard: 'listener',
    status: 'active', currentCheckIndex: 1, speakerSlider: null, listenerSlider: null, verified10At: null, lastRingBy: null,
    lastRingAt: null, stateVersion: 1, ringSeq: 0, endedBy: null, endReason: null, createdAt: '2026-12-02T10:00:00Z',
    acceptedAt: '2026-12-02T10:00:05Z', endedAt: null,
    badgeAgreedAt: null,
    ...overrides,
  };
}

function makeCheck(overrides: Partial<ListeningCheck> = {}): ListeningCheck {
  return {
    id: 'chk1', roundId: 'r1', conversationId: 'conv1', checkIndex: 1, askedBy: 'u1', speakerId: 'u1', listenerId: 'u2',
    speakerAnswered: true, listenerAnswered: true, speakerRating: 8, listenerRating: 4, verifiedUnderstanding: 4, ratingGap: 4,
    revealedAt: '2026-12-02T10:01:00Z', createdAt: '2026-12-02T10:00:00Z',
    ...overrides,
  };
}

function makeGame(overrides: Partial<ListeningGameState> = {}): ListeningGameState {
  const noop = () => vi.fn().mockResolvedValue(undefined);
  return {
    enabled: true, eventId: 'ev1', hostId: 'u3', isHost: false, optedInIds: new Set(['u1', 'u2']), selfOptedIn: true,
    rosterLoaded: true, selfRoomMemberId: 'm1', openRound: null, activeRound: null, rounds: [], checksByRound: new Map(),
    drafting: false, draftPartnerId: null, draftPointId: null, draftStoryId: null, declineFormOpen: false, ringingUserId: null,
    busyAction: null, endAskedFor: null, roundsLoaded: true, openDraft: vi.fn(), cancelDraft: vi.fn(), selectDraftPartner: vi.fn(),
    selectDraftTopic: vi.fn(), submitDraftStart: noop(), startFromPoint: vi.fn(), accept: noop(), decline: noop(),
    cancelRound: noop(), ring: noop(), submitRating: noop(), queueSliderValue: vi.fn(), commitSliderValue: noop(),
    endRound: noop(), askEndRound: vi.fn(), dismissEndAsk: vi.fn(), refresh: noop(),
    ...overrides,
  } as unknown as ListeningGameState;
}

const baseListening = (o: Partial<CallTileListeningProps> = {}): CallTileListeningProps => ({
  optedIn: true, optIn: o.optedIn === false ? 'undecided' : 'in', isSelf: false, cardSide: null, isRinging: false, onReviewPrinciple: null, notice: null, ...o,
});
const renderTile = (tile: CallTile, listening: CallTileListeningProps) =>
  render(<CallTileView tile={tile} speakingLabel="Speaking" mutedLabel="Muted" listening={listening} />);

describe('call panel memory', () => {
  it('UAT 3: the panel is remembered per call key, a newer call of the same chat replaces the older one, other chats are kept, and it can be cleared', () => {
    const a1 = callPanelKey('convA', 't1');
    const a2 = callPanelKey('convA', 't2');
    const b1 = callPanelKey('convB', 't1');
    const sA = { chatOpen: true, activeThreadId: 'root1', beforeRound: false };
    const sB = { chatOpen: false, activeThreadId: null, beforeRound: null };
    expect(recallCallPanel(a1)).toBeNull();
    rememberCallPanel(a1, sA);
    rememberCallPanel(b1, sB);
    expect(recallCallPanel(a1)).toEqual(sA);
    expect(recallCallPanel(b1)).toEqual(sB);
    rememberCallPanel(a2, sB);
    expect(recallCallPanel(a1)).toBeNull();
    expect(recallCallPanel(a2)).toEqual(sB);
    expect(recallCallPanel(b1)).toEqual(sB);
    clearCallPanelMemory();
    expect(recallCallPanel(a2)).toBeNull();
    expect(recallCallPanel(b1)).toBeNull();
  });
});

describe('useRestorePanelAfterRound', () => {
  const setup = (before: boolean | null) => {
    const setChatOpen = vi.fn();
    const setActiveThreadId = vi.fn();
    const beforeRound = { current: before };
    const hook = renderHook(({ inRound }) => useRestorePanelAfterRound(inRound, beforeRound, setChatOpen, setActiveThreadId), {
      initialProps: { inRound: true },
    });
    return { setChatOpen, setActiveThreadId, beforeRound, hook };
  };

  it('UAT 3: when the round ends and the panel was closed before it, it closes again and leaves the thread', () => {
    const { setChatOpen, setActiveThreadId, beforeRound, hook } = setup(false);
    expect(setChatOpen).not.toHaveBeenCalled();
    hook.rerender({ inRound: false });
    expect(setChatOpen).toHaveBeenCalledWith(false);
    expect(setActiveThreadId).toHaveBeenCalledWith(null);
    expect(beforeRound.current).toBeNull();
  });

  it('UAT 3: when the panel was open before the round, ending it puts the chat back open', () => {
    const { setChatOpen, hook } = setup(true);
    hook.rerender({ inRound: false });
    expect(setChatOpen).toHaveBeenCalledWith(true);
  });

  it('UAT 3: a panel the round never opened (beforeRound null) is left alone', () => {
    const { setChatOpen, setActiveThreadId, hook } = setup(null);
    hook.rerender({ inRound: false });
    expect(setChatOpen).not.toHaveBeenCalled();
    expect(setActiveThreadId).not.toHaveBeenCalled();
  });
});

describe('draft panel opening', () => {
  const draftHook = (onOpenDraftPanel: () => void) =>
    renderHook(() => useListeningGame({
      conversationId: 'conv1', eventId: 'ev1', inCall: true, userId: 'u1', userName: 'Elif', authorNames: {}, onOpenDraftPanel,
    }));

  // P1857 D5, D10: nobody taps a picture to pick the listener any more; the listener is chosen in the panel, so the panel opens
  // at once, and picking or clearing the listener does not open it again.
  it('UAT 3: opening a draft opens the panel at once; choosing or clearing the listener does not open it again', () => {
    const onOpen = vi.fn();
    const { result } = draftHook(onOpen);
    act(() => result.current.openDraft());
    expect(result.current.drafting).toBe(true);
    expect(onOpen).toHaveBeenCalledTimes(1);
    act(() => result.current.selectDraftPartner('u2'));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(result.current.draftPartnerId).toBe('u2');
    act(() => result.current.selectDraftPartner(null));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(result.current.draftPartnerId).toBeNull();
  });
});

describe('round side effects', () => {
  const effects = (incoming: ListeningRound, prevStatus: ListeningRound['status'] | undefined, userId: string) => {
    const onOpenThread = vi.fn();
    applyRoundSideEffects({
      incoming, prevStatus, userId, authorNames: {}, onOpenThread,
      clearDraft: vi.fn(), closeDeclineForm: vi.fn(), clearPendingSlider: vi.fn(),
    });
    return onOpenThread;
  };

  // P1857 D55: only the LISTENER's panel is opened by the round becoming active; the starter's panel already shows the thread.
  it('UAT 3, D55: an incoming request to listen opens no thread; the round becoming active opens it for the listener only', () => {
    expect(effects(makeRound({ status: 'pending', acceptedAt: null }), undefined, 'u2')).not.toHaveBeenCalled();
    expect(effects(makeRound({ status: 'active' }), 'pending', 'u2')).toHaveBeenCalledWith('root1', 'active'); // round 2, D22: the status goes with it
    expect(effects(makeRound({ status: 'active' }), 'pending', 'u1')).not.toHaveBeenCalled(); // the starter's panel already shows it
    expect(effects(makeRound({ status: 'active' }), 'pending', 'u4')).not.toHaveBeenCalled();
  });
});

describe('draft panel', () => {
  const tiles = [makeTile('u1', 'Elif', { isLocal: true }), makeTile('u2', 'Tessa'), makeTile('u4', 'Noor')];
  const panel = (game: ListeningGameState) =>
    render(<ListeningDraftPanel conversationId="conv1" userId="u1" game={game} tiles={tiles} authorNames={{}} onAsk={vi.fn()} />);

  it('UAT 3: with no listener picked there are the chips, and no topic picker and no ask', async () => {
    panel(makeGame({ drafting: true, draftPartnerId: null }));
    expect(await screen.findByTestId('listening-draft-partners')).toBeTruthy();
    expect(screen.queryByTestId('listening-topic-choice')).toBeNull(); // P1857 D55: the list stands only once a listener is picked
    expect(screen.queryByText(LISTENING_GAME_UI.addTopic)).toBeNull();
    expect(screen.queryByTestId('listening-draft-ask')).toBeNull();
    expect(screen.queryByTestId('listening-draft-rating')).toBeNull();
  });

  // P1857 D7: the number is not part of asking, so the bottom holds the Request to listen button, not a slider.
  // P1857 D55, D63: the topic list is always open (nothing is picked, no opener button), and the button says "Send request".
  it('UAT 3, D55: with a listener picked the open topic list shows and Send request sits at the bottom, with no rating', async () => {
    panel(makeGame({ drafting: true, draftPartnerId: 'u2' }));
    // D63, D64: no "Nothing specific" row; with no points or stories the empty sentence stands and there is no search.
    expect(await screen.findByText(LISTENING_GAME_UI.noTopicsYet)).toBeInTheDocument();
    expect(screen.queryByTestId('listening-topic-none')).toBeNull();
    expect(screen.queryByTestId('listening-topic-open')).toBeNull();
    expect(screen.queryByTestId('listening-topic-search')).toBeNull();
    const footer = screen.getByTestId('listening-draft-actions');
    expect(footer.querySelector('[role="slider"]')).toBeNull();
    expect(screen.queryByTestId('listening-draft-rating')).toBeNull();
    expect(footer.querySelector('[data-testid="listening-draft-ask"]')).toHaveTextContent(LISTENING_GAME_UI.sendRequest);
    const body = footer.parentElement!;
    expect(body.lastElementChild).toBe(footer);
  });
});

describe('call tile', () => {
  const speaker = makeTile('u2', 'Tessa', { isSpeaking: true });

  // P1857 D14: the speaking mark is the ring on the picture; the name carries the label for assistive tech, in a round or not.
  it('UAT 3: a speaking tile has the ring and the speaking label, with a round open or not', () => {
    const view = renderTile(speaker, baseListening());
    expect(screen.getByTestId('call-tile').getAttribute('data-speaking')).toBe('true');
    expect(screen.getByTestId('call-tile').className).toContain('ring-2');
    expect(screen.getByTestId('call-tile-speaking').textContent).toBe('Speaking');
    view.unmount();
    renderTile(speaker, baseListening({ cardSide: 'listener' }));
    expect(screen.getByTestId('call-tile').getAttribute('data-speaking')).toBe('true');
    expect(screen.getByTestId('call-tile-speaking').textContent).toBe('Speaking');
  });

  // P1857 D5, D10: tiles are no longer tapped to pick the listener; the chips in the draft panel say who is picked.
  it('UAT 3: a partner chip is not pressed until that person is the selected listener', () => {
    const chip = (draftPartnerId: string | null) => render(
      <ListeningDraftPanel conversationId="conv1" userId="u1" game={makeGame({ drafting: true, draftPartnerId })} tiles={[makeTile('u1', 'Elif', { isLocal: true }), makeTile('u2', 'Tessa'), makeTile('u4', 'Noor')]} authorNames={{}} onAsk={vi.fn()} />,
    );
    const view = chip(null);
    expect(screen.getByTestId('listening-partner-chip-u2').getAttribute('aria-pressed')).toBe('false');
    view.unmount();
    chip('u2');
    expect(screen.getByTestId('listening-partner-chip-u2').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('listening-partner-chip-u4').getAttribute('aria-pressed')).toBe('false');
  });

  // P1857 D8, D72: the request notice has Accept to listen and, after it, Not now. It names who asked.
  it('UAT 3: on an incoming request Not now sits after Accept to listen, and the notice names the asker (D72)', () => {
    render(<RequestNotice round={makeRound({ status: 'pending', acceptedAt: null })} game={{ listening: { busyAction: null, selfOptedIn: true, rosterLoaded: true }, authorNames: { u1: 'Elif' }, ask: { acceptRequest: vi.fn(), declineRequest: vi.fn() } } as never} userId="u2" quiet={false} />);
    const accept = screen.getByTestId('listening-accept');
    const notNow = screen.getByTestId('listening-not-now');
    expect(accept.compareDocumentPosition(notNow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByTestId('listening-request-notice').textContent).toContain('Elif');
  });

  // P1857 D11: the principle button became the mark after the name, named for where you stand.
  it('UAT 3: the mark says you have not opted in before opting in, and that you opted in after', () => {
    const view = renderTile(makeTile('u2', 'Tessa', { isLocal: true }), baseListening({ isSelf: true, optedIn: false, onReviewPrinciple: vi.fn() }));
    const before = screen.getByTestId('tile-review-principle');
    expect(before.getAttribute('aria-label')).toBe(LISTENING_GAME_UI.notOptedInMarkMine);
    expect(before.hasAttribute('data-opted-in')).toBe(false);
    view.unmount();
    renderTile(makeTile('u2', 'Tessa', { isLocal: true }), baseListening({ isSelf: true, optedIn: true, onReviewPrinciple: vi.fn() }));
    const after = screen.getByTestId('tile-review-principle');
    expect(after.getAttribute('aria-label')).toBe(LISTENING_GAME_UI.optedInMarkMine);
    expect(after.getAttribute('data-opted-in')).toBe('true');
  });
});

// P1857 D8, D10: no strap; either person ends from the round's header button, which asks first.
describe('ending asks first', () => {
  it('UAT 3: the Listener pressing End round in the header is asked, and nothing ends before the yes', () => {
    const round = makeRound({ speakerSlider: 8, listenerSlider: 5 });
    const game = makeGame({ openRound: round, activeRound: round, rounds: [round], checksByRound: new Map([['r1', [makeCheck()]]]) });
    render(
      <ListeningGameContext.Provider value={{ game, openThreadInCall: vi.fn(), startFromPoint: vi.fn() }}>
        <ListeningRoundThreadView conversationId="conv1" rootId="root1" viewerId="u2" authors={AUTHORS} onBackToChat={vi.fn()} />
      </ListeningGameContext.Provider>,
    );
    expect(screen.queryByTestId('listening-end-confirm')).toBeNull();
    fireEvent.click(screen.getByTestId('listening-end-round-button'));
    expect(screen.getByTestId('listening-end-confirm')).toBeTruthy();
    expect(game.endRound).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('listening-end-confirm-yes'));
    expect(game.endRound).toHaveBeenCalledWith('r1');
  });
});

describe('round panel end confirmation', () => {
  const mount = (viewerId: string, game: ListeningGameState) =>
    render(
      <ListeningGameContext.Provider value={{ game, openThreadInCall: vi.fn(), startFromPoint: vi.fn() }}>
        <ListeningRoundThreadView conversationId="conv1" rootId="root1" viewerId={viewerId} authors={AUTHORS} onBackToChat={vi.fn()} />
      </ListeningGameContext.Provider>,
    );
  const live = (o: Partial<ListeningGameState> = {}) => {
    const round = makeRound();
    return makeGame({ openRound: round, activeRound: round, rounds: [round], checksByRound: new Map([['r1', [makeCheck()]]]), ...o });
  };

  it('UAT 3: when the strap asked to end, the panel shows the confirmation at once; Keep going dismisses it', () => {
    const game = live({ endAskedFor: 'r1' });
    mount('u1', game);
    expect(screen.getByTestId('listening-end-confirm')).toBeTruthy();
    fireEvent.click(screen.getByTestId('listening-end-confirm-no'));
    expect(game.dismissEndAsk).toHaveBeenCalledTimes(1);
    expect(game.endRound).not.toHaveBeenCalled();
  });

  it('UAT 3: confirming the end ends exactly that round', () => {
    const game = live({ endAskedFor: 'r1' });
    mount('u1', game);
    fireEvent.click(screen.getByTestId('listening-end-confirm-yes'));
    expect(game.endRound).toHaveBeenCalledWith('r1');
  });

  it('UAT 3: with no ask pending the confirmation is absent', () => {
    mount('u1', live({ endAskedFor: null }));
    expect(screen.queryByTestId('listening-end-confirm')).toBeNull();
  });

  it('UAT 3: a host watching sees the End round button on an active round; a non-host watcher does not', () => {
    const view = mount('u4', live({ isHost: true }));
    expect(screen.getByTestId('listening-end-round-button')).toBeTruthy();
    view.unmount();
    mount('u4', live({ isHost: false }));
    expect(screen.queryByTestId('listening-end-round-button')).toBeNull();
  });
});
