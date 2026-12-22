/**
 * P1725 review 27: slider echo window, End round on the value row, focus to the opener, panel restore on a different round,
 * per-room roundsLoaded, offer answers reach the Join line, Clarify last drafts, tile labels.
 */
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRestorePanelAfterRound } from '@/app/components/calls/use-round-panel';
import { OptInMark } from '@/app/components/calls/call-tile-principle';
import { CallTileView } from '@/app/components/calls/call-tile';
import { ListeningRoundThreadView } from '@/app/pages/chat/call/ListeningRoundThreadView';
import { PostRevealLiveSliders } from '@/app/pages/chat/call/ListeningRoundSections';
import { ListeningGameContext } from '@/app/pages/chat/call/ListeningGameContext';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { readOffer, resetOfferReads, subscribeOfferAnswers } from '@/app/pages/chat/call/call-offer-reads';
import { useListeningGame, type ListeningGameState } from '@/app/hooks/use-listening-game';
import type { CallTile } from '@/lib/calls/use-call';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import type { ChatSummary } from '@/app/data/chat-service';
import type { ListeningCheck, ListeningRound } from '@/app/data/call-listening-types';
import type { ClarifyDraft, ClarifyDraftPoint } from '@/app/data/clarify-service';
import type { ClarifyTopic, ClarifyTopicSet } from '@/app/data/clarify-topics-service';
import type { ClarifyTopicsControl } from '@/app/pages/chat/use-clarify-topics';

const h = vi.hoisted(() => ({
  offered: vi.fn(),
  ios: vi.fn(),
  live: vi.fn(),
  loaded: { current: null as null | (() => void) },
  callCtx: { value: null as unknown },
  capture: { value: { phase: 'idle', conversationId: null as string | null, eventId: null as string | null, roomId: null as string | null, startCapture: vi.fn() } },
}));
vi.mock('@/app/data/chat-calls', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/data/chat-calls')>()),
  callOffered: h.offered,
}));
vi.mock('@/lib/device/is-ios', () => ({ isIOSDevice: h.ios }));
vi.mock('@/app/contexts/call-context', async (importActual) => ({
  ...(await importActual<typeof import('@/app/contexts/call-context')>()),
  useRoomCall: () => h.callCtx.value,
}));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn(), functions: { invoke: vi.fn() } } }));
vi.mock('@/auth', () => ({ useAuth: () => ({ user: { id: 'u1', name: 'Ada', email: 'ada@example.com' }, sessionChecked: true }) }));
vi.mock('@/app/contexts/room-capture-context', () => ({ useRoomCapture: () => h.capture.value }));
vi.mock('@/app/data/chat-live-transcription', () => ({ getChatLiveTranscription: h.live, hasTranscribedInChat: vi.fn() }));
vi.mock('@/app/data/room-transcription-state', () => ({ getChatTranscriptionProcessing: vi.fn().mockResolvedValue([]) }));
vi.mock('@/app/pages/chat/ConversationHeader', () => ({ ConversationHeader: ({ callControl }: { callControl?: unknown }) => <div data-testid="header">{callControl as never}</div> }));
vi.mock('@/app/pages/chat/call/CallControl', () => ({ CallControl: () => <button data-testid="chat-call-control">Join call</button> }));
vi.mock('@/app/pages/chat/use-my-round-threads', () => ({ useMyRoundThreads: () => [] }));
vi.mock('@/app/pages/chat/use-chat-points', () => ({ useChatPoints: () => ({ status: 'loading', rows: [] }) }));
vi.mock('@/app/pages/chat/chat-hooks', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/app/pages/chat/chat-hooks')>()), useChatNavigate: () => vi.fn() }));
// useListeningGame: the network-backed sub-hooks are stand-ins; the loader hands back its onLoaded so a test can finish a load.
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
    useListeningLoader: (args: { onLoaded: () => void }) => { h.loaded.current = args.onLoaded; return loader; },
    useListeningRealtimeSync: () => undefined,
  };
});

import { ConversationTop } from '@/app/pages/chat/MyRounds';
import { LIVE_SESSION_JOIN } from '@/app/components/session/capture-copy';
import { ClarifyDraftsView } from '@/app/pages/chat/ClarifyDrafts';
import { useTopicsOpen } from '@/app/pages/chat/use-topics-open';

beforeEach(() => {
  resetOfferReads();
  h.offered.mockReset().mockResolvedValue(true);
  h.ios.mockReset().mockReturnValue(false);
  h.live.mockReset().mockResolvedValue({ roomId: 'r9', roomCode: 'ZZZ999', starterName: 'Bo', recordingCount: 1, iAmRecording: false });
  h.callCtx.value = null;
  h.capture.value = { phase: 'idle', conversationId: null, eventId: null, roomId: null, startCapture: vi.fn() };
});
afterEach(() => { vi.useRealTimers(); cleanup(); vi.clearAllMocks(); });

const AUTHORS: Record<string, ChatAuthor> = {
  u1: { id: 'u1', name: 'Elif', slug: 'elif', avatarUrl: null, avatarColor: null, hasPledged: true },
  u2: { id: 'u2', name: 'Tessa', slug: 'tessa', avatarUrl: null, avatarColor: null, hasPledged: true },
  u3: { id: 'u3', name: 'Hana', slug: 'hana', avatarUrl: null, avatarColor: null, hasPledged: true },
};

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

const nameOf = (id: string) => AUTHORS[id]?.name ?? 'P';

describe('own slider echo window', () => {
  const ui = (r: ListeningRound) => (
    <PostRevealLiveSliders round={r} check1={makeCheck()} viewerId="u2" nameOf={nameOf} onQueueSlider={vi.fn()} onCommitSlider={vi.fn()} />
  );
  const now = () => screen.getByRole('slider').getAttribute('aria-valuenow');
  const key = (k: string) => fireEvent.keyDown(screen.getByRole('slider'), { key: k });

  it('Review 27: after the window the server value wins, even when the acknowledgment never changed the number', () => {
    vi.useFakeTimers();
    const round = makeRound({ status: 'active', speakerSlider: 5, listenerSlider: 6 });
    const { rerender } = render(ui(round));
    key('ArrowRight');
    key('ArrowLeft');
    expect(now()).toBe('6');
    rerender(ui({ ...round, listenerSlider: 4 }));
    expect(now()).toBe('6');
    act(() => { vi.advanceTimersByTime(4100); });
    expect(now()).toBe('4');
  });

  it('Review 27: a save that never lands lets the slider fall back to the server value after the window', () => {
    vi.useFakeTimers();
    render(ui(makeRound({ status: 'active', speakerSlider: 5, listenerSlider: 6 })));
    key('ArrowRight');
    key('ArrowRight');
    expect(now()).toBe('8');
    act(() => { vi.advanceTimersByTime(4100); });
    expect(now()).toBe('6');
  });

  it('Review 27: an echo of 7 is ignored, 8 is accepted, then a later 4 follows at once', () => {
    vi.useFakeTimers();
    const round = makeRound({ status: 'active', speakerSlider: 5, listenerSlider: 6 });
    const { rerender } = render(ui(round));
    key('ArrowRight');
    key('ArrowRight');
    rerender(ui({ ...round, listenerSlider: 7 }));
    expect(now()).toBe('8');
    rerender(ui({ ...round, listenerSlider: 8 }));
    expect(now()).toBe('8');
    rerender(ui({ ...round, listenerSlider: 4 }));
    expect(now()).toBe('4');
  });
});

describe('End round on the slider card and focus', () => {
  function Stateful({ round, check1, viewerId, isHost = false }: { round: ListeningRound; check1: ListeningCheck; viewerId: string; isHost?: boolean }) {
    const [asked, setAsked] = useState<string | null>(null);
    const game = makeGame({
      isHost, openRound: round, activeRound: round, rounds: [round], checksByRound: new Map([['r1', [check1]]]),
      endAskedFor: asked, askEndRound: (id: string) => setAsked(id), dismissEndAsk: () => setAsked(null),
    } as Partial<ListeningGameState>);
    return (
      <ListeningGameContext.Provider value={{ game, openThreadInCall: vi.fn(), startFromPoint: vi.fn() }}>
        <ListeningRoundThreadView conversationId="conv1" rootId="root1" viewerId={viewerId} authors={AUTHORS} onBackToChat={vi.fn()} />
      </ListeningGameContext.Provider>
    );
  }

  // Changed (P1767, P1857 D53): End round is at the bottom edge; its question lies over the content, so the slider stays in place.
  it('Review 27: End round sits at the bottom edge, its question leaves the slider in place, and Keep going closes it', () => {
    render(<Stateful round={makeRound({ status: 'active', speakerSlider: 5, listenerSlider: 6 })} check1={makeCheck()} viewerId="u2" />);
    const end = within(screen.getByTestId('listening-round-footer')).getByTestId('listening-end-round-button');
    expect(screen.getAllByTestId('listening-end-round-button')).toHaveLength(1);
    end.focus();
    fireEvent.click(end);
    expect(screen.getByTestId('listening-live-sliders').closest('[inert]')).not.toBeNull();
    expect(screen.getByTestId('listening-end-confirm').closest('[inert]')).toBeNull();
    expect(within(screen.getByTestId('listening-live-sliders')).getAllByRole('slider', { hidden: true })).toHaveLength(1);
    expect(document.activeElement).toBe(screen.getByTestId('listening-end-confirm-no'));
    fireEvent.click(screen.getByTestId('listening-end-confirm-no'));
    expect(screen.getByRole('slider').closest('[inert]')).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId('listening-end-round-button'));
  });

  it('Review 27: the question opened on the accepted wait hands focus back to End round', () => {
    const check1 = makeCheck({ speakerAnswered: true, listenerAnswered: false, revealedAt: null });
    render(<Stateful round={makeRound({ status: 'active' })} check1={check1} viewerId="u1" />);
    const end = screen.getByTestId('listening-end-round-button');
    end.focus();
    fireEvent.click(end);
    expect(document.activeElement).toBe(screen.getByTestId('listening-end-confirm-no'));
    fireEvent.click(screen.getByTestId('listening-end-confirm-no'));
    expect(document.activeElement).toBe(screen.getByTestId('listening-end-round-button'));
  });
});

describe('useRestorePanelAfterRound with another round', () => {
  const setup = (initial: { loaded: boolean; other: boolean }) => {
    const setChatOpen = vi.fn();
    const setActiveThreadId = vi.fn();
    const beforeRound = { current: false as boolean | null };
    const hook = renderHook(
      ({ loaded, other }) => useRestorePanelAfterRound(true, beforeRound, setChatOpen, setActiveThreadId, loaded, other),
      { initialProps: initial },
    );
    return { setChatOpen, setActiveThreadId, beforeRound, hook };
  };

  it('Review 27: on the first read, a panel still showing a round that is not the open one is closed and the memory cleared', () => {
    const { setChatOpen, setActiveThreadId, beforeRound, hook } = setup({ loaded: false, other: true });
    expect(setChatOpen).not.toHaveBeenCalled();
    hook.rerender({ loaded: true, other: true });
    expect(setActiveThreadId).toHaveBeenCalledWith(null);
    expect(setChatOpen).toHaveBeenCalledWith(false);
    expect(beforeRound.current).toBeNull();
  });

  it('Review 27: when the panel shows the open round (or none) on the first read, nothing is touched', () => {
    const { setChatOpen, setActiveThreadId, hook } = setup({ loaded: false, other: false });
    hook.rerender({ loaded: true, other: false });
    expect(setChatOpen).not.toHaveBeenCalled();
    expect(setActiveThreadId).not.toHaveBeenCalled();
  });

  it('Review 27: only the first read is judged, a later other-round panel is left alone', () => {
    const { setChatOpen, setActiveThreadId, hook } = setup({ loaded: true, other: false });
    hook.rerender({ loaded: true, other: true });
    expect(setChatOpen).not.toHaveBeenCalled();
    expect(setActiveThreadId).not.toHaveBeenCalled();
  });
});

describe('roundsLoaded is per room', () => {
  it('Review 27: a room switch starts unloaded again, and a late answer for the old room does not count', () => {
    const { result, rerender } = renderHook(
      ({ conversationId }) => useListeningGame({ conversationId, eventId: 'ev1', inCall: true, userId: 'u1', userName: 'Elif', authorNames: {} }),
      { initialProps: { conversationId: 'convA' } },
    );
    expect(result.current.roundsLoaded).toBe(false);
    act(() => h.loaded.current?.());
    expect(result.current.roundsLoaded).toBe(true);
    const lateForA = h.loaded.current!;
    rerender({ conversationId: 'convB' });
    expect(result.current.roundsLoaded).toBe(false);
    act(() => lateForA());
    expect(result.current.roundsLoaded).toBe(false);
    act(() => h.loaded.current?.());
    expect(result.current.roundsLoaded).toBe(true);
  });
});

describe('offer answers reach their listeners', () => {
  it('Review 27: a subscribed listener hears one resolved read, none after unsubscribe, and a reset drops listeners', async () => {
    const listener = vi.fn();
    const off = subscribeOfferAnswers(listener);
    await act(async () => { await readOffer('cA', 'acct1'); });
    expect(listener).toHaveBeenCalledTimes(1);
    off();
    await act(async () => { await readOffer('cB', 'acct1'); });
    expect(listener).toHaveBeenCalledTimes(1);
    const second = vi.fn();
    subscribeOfferAnswers(second);
    resetOfferReads();
    await act(async () => { await readOffer('cC', 'acct1'); });
    expect(second).not.toHaveBeenCalled();
  });

  it('Review 27: while a call runs, the line\'s Join leaves when the header\'s answer arrives, with no remount', async () => {
    const chat = { conversationId: 'c1', kind: 'event', event: { id: 'e1' } } as unknown as ChatSummary;
    h.callCtx.value = { conversationId: null, account: 'acct1', running: new Map([['c1', { people: 2 }]]), call: { status: 'idle', tiles: [] }, start: vi.fn() };
    render(<MemoryRouter><ConversationTop summary={chat} blocked={false} actions={{} as never} /></MemoryRouter>);
    await act(async () => { await Promise.resolve(); });
    await screen.findByTestId('chat-live-session');
    expect(screen.getByRole('button', { name: LIVE_SESSION_JOIN })).toBeInTheDocument();
    await act(async () => { await readOffer('c1', 'acct1'); });
    await waitFor(() => expect(screen.queryByRole('button', { name: LIVE_SESSION_JOIN })).toBeNull());
  });
});

describe('Clarify last drafts', () => {
  const refused = (id: string, createdAt: string): ClarifyDraft => ({
    id, state: 'refused', point: null, suggestions: ['Should listeners end a round?', 'Second idea'], errorCode: null, cited: [],
    createdAt, refineTargetId: null, sourceKind: 'dm', published: [],
  });
  const topic = (id: string): ClarifyTopic => ({ id, label: `Label ${id}`, quote: null, anchorMinute: null, run: 1, draftId: null, draftState: null });
  const set: ClarifyTopicSet = {
    id: 'set1', pressDraftId: 'press', scope: 'chat', createdAt: '2026-11-10T10:00:00Z', partialMinutes: null, partialMessages: null,
    moreRuns: 0, moreState: 'idle', topics: [topic('t1'), topic('t2'), topic('t3')],
  };
  const control: ClarifyTopicsControl = {
    set, loaded: true, readState: 'ready', readNow: vi.fn(() => true), pending: null, pick: vi.fn(), retry: vi.fn(), showMore: vi.fn(), more: 'idle', moreResult: null,
  };
  const actions = { onPick: vi.fn(), onRetry: vi.fn(), onAnother: vi.fn(), onChanged: vi.fn() };

  function Thread({ withLast, lastKind = 'refused' }: { withLast: boolean; lastKind?: 'refused' | 'publishable' }) {
    const topicsOpen = useTopicsOpen(set.id);
    const early = refused('early', '2026-11-10T10:00:00Z');
    const late = refused('late', '2026-11-10T11:00:00Z');
    const card: ClarifyDraft = { ...refused('card', '2026-11-10T10:30:00Z'), state: 'done', suggestions: [], point: { id: 'pt', statement: 'A point', ownerPosition: 'agree' as unknown as ClarifyDraftPoint['ownerPosition'] } };
    const thinking: ClarifyDraft = { ...late, id: 'thinking', state: 'running', suggestions: [] };
    const lastPlace = lastKind === 'refused' ? [late] : [card, thinking];
    const common = { all: lastKind === 'refused' ? [early, late] : [early, card, thinking], loaded: true, failed: false, name: 'Mirror', userId: 'user-id-1234', mentionedId: null, onMention: () => undefined, actions, onReload: () => undefined, topics: control, topicsOpen };
    return (
      <>
        <button type="button" data-testid="open-list" onClick={() => topicsOpen[1]()}>open</button>
        <div data-testid="place-first"><ClarifyDraftsView {...common} drafts={[early]} first last={false} lastDrafts={withLast ? lastPlace : undefined} /></div>
        <div data-testid="place-last"><ClarifyDraftsView {...common} drafts={lastPlace} first={false} last /></div>
      </>
    );
  }

  it('Review 27: an open list that no row at the last place carries draws nothing, so the earlier refusal keeps its suggestions', () => {
    render(<Thread withLast />);
    fireEvent.click(screen.getByTestId('open-list'));
    expect(screen.queryByTestId('clarify-topic-list')).toBeNull();
    expect(within(screen.getByTestId('place-first')).getAllByTestId('clarify-suggestion').length).toBeGreaterThan(0);
  });

  it('Review 27: when the last place carries the Publish row, the earlier view judges the list from those drafts and hides its suggestions', () => {
    render(<Thread withLast lastKind="publishable" />);
    fireEvent.click(screen.getByTestId('open-list'));
    expect(screen.getByTestId('clarify-topic-list')).toBeInTheDocument();
    expect(within(screen.getByTestId('place-first')).queryAllByTestId('clarify-suggestion')).toHaveLength(0);
  });
});

describe('call tile labels', () => {
  // P1857 D11: the label is the mark's own accessible name, opted in or not. Changed by round 2, D21, then by round 3,
  // D40 (founder: "undecided, and then opted in or opted out"): the mark shows its word, and its name starts with it.
  // Round 11, D121: your own reads "Undecided", as everyone's (it replaced round 8's "Opt in?").
  it('Review 27, P1857 D121: your own mark is named by its label and shows its word: "Opted in" with the check, or "Undecided"', () => {
    for (const [optedIn, label] of [[true, LISTENING_GAME_UI.optedInMarkMine], [false, LISTENING_GAME_UI.notOptedInMarkMine]] as const) {
      const { unmount } = render(<OptInMark optedIn={optedIn} onClick={vi.fn()} />);
      const button = screen.getByRole('button', { name: label });
      expect(button.getAttribute('aria-label')).toBe(label);
      const word = optedIn ? LISTENING_GAME_UI.optedInMark : LISTENING_GAME_UI.undecidedMark;
      expect(button.textContent).toBe(word);
      expect(label.startsWith(word)).toBe(true);
      button.querySelectorAll('svg').forEach((svg) => expect(svg.getAttribute('aria-hidden')).toBe('true'));
      unmount();
    }
  });

  it('Review 27: a speaking tile outside a round carries the speaking label as its text', () => {
    const tile: CallTile = { identity: 'u2', name: 'Tessa', isLocal: false, isSpeaking: true, micMuted: false, video: null };
    render(<CallTileView tile={tile} speakingLabel="Speaking now" mutedLabel="Muted" />);
    expect(screen.getByTestId('call-tile-speaking')).toHaveTextContent('Speaking now');
  });
});
