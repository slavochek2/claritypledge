/**
 * P1725 review 26: remount restore, End round asks, tile principle name, End focus, one Join, one Clarify list, slider echoes.
 */
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRestorePanelAfterRound } from '@/app/components/calls/use-round-panel';
import { OptInMark } from '@/app/components/calls/call-tile-principle';
import { ListeningRoundThreadView } from '@/app/pages/chat/call/ListeningRoundThreadView';
import { createSliderSaver } from '@/app/hooks/slider-saver';
import { PostRevealLiveSliders } from '@/app/pages/chat/call/ListeningRoundSections';
import { ListeningGameContext } from '@/app/pages/chat/call/ListeningGameContext';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import type { ChatSummary } from '@/app/data/chat-service';
import type { ListeningCheck, ListeningRound } from '@/app/data/call-listening-types';
import type { ClarifyDraft } from '@/app/data/clarify-service';
import type { ClarifyTopic, ClarifyTopicSet } from '@/app/data/clarify-topics-service';
import type { ClarifyTopicsControl } from '@/app/pages/chat/use-clarify-topics';

const h = vi.hoisted(() => ({
  offer: vi.fn(),
  ios: vi.fn(),
  live: vi.fn(),
  callCtx: { value: null as unknown },
  capture: { value: { phase: 'idle', conversationId: null as string | null, eventId: null as string | null, roomId: null as string | null, startCapture: vi.fn() } },
}));
vi.mock('@/app/pages/chat/call/call-offer-reads', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/pages/chat/call/call-offer-reads')>()),
  cachedOffer: h.offer,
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

import { ConversationTop } from '@/app/pages/chat/MyRounds';
import { LIVE_SESSION_JOIN } from '@/app/components/session/capture-copy';
import { ClarifyDraftsView } from '@/app/pages/chat/ClarifyDrafts';
import { useTopicsOpen } from '@/app/pages/chat/use-topics-open';

beforeEach(() => {
  h.offer.mockReset().mockReturnValue(true);
  h.ios.mockReset().mockReturnValue(false);
  h.live.mockReset().mockResolvedValue({ roomId: 'r9', roomCode: 'ZZZ999', starterName: 'Bo', recordingCount: 1, iAmRecording: false });
  h.callCtx.value = null;
  h.capture.value = { phase: 'idle', conversationId: null, eventId: null, roomId: null, startCapture: vi.fn() };
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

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
    cancelRound: noop(), ring: noop(), submitRating: noop(),
    endRound: noop(), askEndRound: vi.fn(), dismissEndAsk: vi.fn(), refresh: noop(),
    ...overrides,
  } as unknown as ListeningGameState;
}

describe('useRestorePanelAfterRound remount', () => {
  const setup = (before: boolean | null, initial: { inRound: boolean; loaded: boolean }) => {
    const setChatOpen = vi.fn();
    const setActiveThreadId = vi.fn();
    const beforeRound = { current: before };
    const hook = renderHook(
      ({ inRound, loaded }) => useRestorePanelAfterRound(inRound, beforeRound, setChatOpen, setActiveThreadId, loaded),
      { initialProps: initial },
    );
    return { setChatOpen, setActiveThreadId, beforeRound, hook };
  };

  it('Review 26: a remount decides nothing before the rounds are read, then closes the panel the round had opened', () => {
    const { setChatOpen, setActiveThreadId, beforeRound, hook } = setup(false, { inRound: false, loaded: false });
    expect(setChatOpen).not.toHaveBeenCalled();
    expect(setActiveThreadId).not.toHaveBeenCalled();
    hook.rerender({ inRound: false, loaded: true });
    expect(setChatOpen).toHaveBeenCalledWith(false);
    expect(setActiveThreadId).toHaveBeenCalledWith(null);
    expect(beforeRound.current).toBeNull();
  });

  it('Review 26: a remount while the round is still open leaves the panel alone', () => {
    const { setChatOpen, setActiveThreadId, beforeRound, hook } = setup(false, { inRound: false, loaded: false });
    hook.rerender({ inRound: true, loaded: true });
    expect(setChatOpen).not.toHaveBeenCalled();
    expect(setActiveThreadId).not.toHaveBeenCalled();
    expect(beforeRound.current).toBe(false);
  });

  it('Review 26: a fresh mount with no panel remembered does nothing', () => {
    const { setChatOpen, setActiveThreadId, hook } = setup(null, { inRound: false, loaded: true });
    hook.rerender({ inRound: false, loaded: true });
    expect(setChatOpen).not.toHaveBeenCalled();
    expect(setActiveThreadId).not.toHaveBeenCalled();
  });
});

describe('unrevealed active round', () => {
  const renderRound = (viewerId: string, isHost: boolean) => {
    const round = makeRound({ status: 'active' });
    const check1 = makeCheck({ speakerAnswered: true, listenerAnswered: false, revealedAt: null });
    const game = makeGame({ isHost, openRound: round, activeRound: round, rounds: [round], checksByRound: new Map([['r1', [check1]]]) });
    render(
      <ListeningGameContext.Provider value={{ game, openThreadInCall: vi.fn(), startFromPoint: vi.fn() }}>
        <ListeningRoundThreadView conversationId="conv1" rootId="root1" viewerId={viewerId} authors={AUTHORS} onBackToChat={vi.fn()} />
      </ListeningGameContext.Provider>,
    );
    return game;
  };

  // Changed (P1767): the accepted wait's one way out is End round in the header; it still asks first.
  it('Review 26: the waiting Speaker\'s End round asks first, and only the yes ends the round', () => {
    const game = renderRound('u1', false);
    expect(screen.queryByTestId('listening-waiting-cancel')).toBeNull();
    fireEvent.click(screen.getByTestId('listening-end-round-button'));
    expect(game.cancelRound).not.toHaveBeenCalled();
    expect(game.endRound).not.toHaveBeenCalled();
    expect(screen.getByTestId('listening-end-confirm')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('listening-end-confirm-yes'));
    expect(game.endRound).toHaveBeenCalledWith('r1');
  });

  it('Review 26: a host outside the pair sees exactly one End round, at the bottom edge (P1857 D53)', () => {
    renderRound('u3', true);
    const buttons = screen.getAllByTestId('listening-end-round-button');
    expect(buttons).toHaveLength(1);
    expect(within(screen.getByTestId('listening-round-footer')).getByTestId('listening-end-round-button')).toBe(buttons[0]);
  });
});

// P1857 D11: the principle button on the tile became the opt-in mark after the name; yours is always a button.
describe('OptInMark', () => {
  it('Review 26: your own mark is a button named for opted in, and says you can opt out', () => {
    const onClick = vi.fn();
    render(<OptInMark optedIn onClick={onClick} />);
    fireEvent.click(screen.getByRole('button', { name: LISTENING_GAME_UI.optedInMarkMine }));
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('Review 26: your own mark is a button also before opting in, named so', () => {
    const onClick = vi.fn();
    render(<OptInMark optedIn={false} onClick={onClick} />);
    fireEvent.click(screen.getByRole('button', { name: LISTENING_GAME_UI.notOptedInMarkMine }));
    expect(onClick).toHaveBeenCalledOnce();
  });
});

describe('End round focus', () => {
  function Host() {
    const [asked, setAsked] = useState<string | null>(null);
    const round = makeRound({ status: 'active' });
    const game = makeGame({
      openRound: round, activeRound: round, rounds: [round], checksByRound: new Map([['r1', [makeCheck()]]]),
      endAskedFor: asked, askEndRound: (id: string) => setAsked(id), dismissEndAsk: () => setAsked(null),
    } as Partial<ListeningGameState>);
    return (
      <>
        <button type="button" data-testid="outside" onClick={() => setAsked('r1')}>outside</button>
        <ListeningGameContext.Provider value={{ game, openThreadInCall: vi.fn(), startFromPoint: vi.fn() }}>
          <ListeningRoundThreadView conversationId="conv1" rootId="root1" viewerId="u1" authors={AUTHORS} onBackToChat={vi.fn()} />
        </ListeningGameContext.Provider>
      </>
    );
  }

  it('Review 26: focus goes to Keep going when the question opens and back to End round when it closes', () => {
    render(<Host />);
    const end = screen.getByTestId('listening-end-round-button');
    end.focus();
    fireEvent.click(end);
    expect(document.activeElement).toBe(screen.getByTestId('listening-end-confirm-no'));
    fireEvent.click(screen.getByTestId('listening-end-confirm-no'));
    expect(document.activeElement).toBe(screen.getByTestId('listening-end-round-button'));
  });

  it('Review 26: a question opened while focus is outside the panel does not take focus', () => {
    render(<Host />);
    const outside = screen.getByTestId('outside');
    outside.focus();
    fireEvent.click(outside);
    expect(screen.getByTestId('listening-end-confirm')).toBeInTheDocument();
    expect(document.activeElement).toBe(outside);
  });
});

describe('ChatTranscribe Join while a call runs', () => {
  const chat = { conversationId: 'c1', kind: 'event', event: { id: 'e1' } } as unknown as ChatSummary;
  const running = () => ({ conversationId: null, account: 'acct1', running: new Map([['c1', { people: 2 }]]), call: { status: 'idle', tiles: [] }, start: vi.fn() });
  async function top() {
    render(<MemoryRouter><ConversationTop summary={chat} blocked={false} actions={{} as never} /></MemoryRouter>);
    await act(async () => { await Promise.resolve(); });
    await screen.findByTestId('chat-live-session');
  }

  it('Review 26: the line\'s Join is hidden only when the header offers the call and this is not iOS', async () => {
    h.callCtx.value = running();
    h.offer.mockReturnValue(true);
    await top();
    expect(screen.queryByRole('button', { name: LIVE_SESSION_JOIN })).toBeNull();
  });

  it('Review 26: when the call is not offered here the line keeps its Join', async () => {
    h.callCtx.value = running();
    h.offer.mockReturnValue(false);
    await top();
    expect(screen.getByRole('button', { name: LIVE_SESSION_JOIN })).toBeInTheDocument();
  });

  it('Review 26: on iOS the line keeps its Join', async () => {
    h.callCtx.value = running();
    h.offer.mockReturnValue(true);
    h.ios.mockReturnValue(true);
    await top();
    expect(screen.getByRole('button', { name: LIVE_SESSION_JOIN })).toBeInTheDocument();
  });
});

describe('Clarify one list across places', () => {
  const refused = (id: string): ClarifyDraft => ({
    id, state: 'refused', point: null, suggestions: ['Should listeners end a round?', 'Second idea'], errorCode: null, cited: [],
    createdAt: '2026-11-10T10:00:00Z', refineTargetId: null, sourceKind: 'dm', published: [],
  });
  const done = (id: string): ClarifyDraft => ({ ...refused(id), state: 'done', suggestions: [], createdAt: '2026-11-10T11:00:00Z' });
  const topic = (id: string): ClarifyTopic => ({ id, label: `Label ${id}`, quote: null, anchorMinute: null, run: 1, draftId: null, draftState: null });
  const set: ClarifyTopicSet = {
    id: 'set1', pressDraftId: 'press', scope: 'chat', createdAt: '2026-11-10T10:00:00Z', partialMinutes: null, partialMessages: null,
    moreRuns: 0, moreState: 'idle', topics: [topic('t1'), topic('t2'), topic('t3')],
  };
  const control: ClarifyTopicsControl = {
    set, loaded: true, readState: 'ready', readNow: vi.fn(() => true), pending: null, pick: vi.fn(), retry: vi.fn(), showMore: vi.fn(), more: 'idle', moreResult: null,
  };
  const actions = { onPick: vi.fn(), onRetry: vi.fn(), onAnother: vi.fn(), onChanged: vi.fn() };

  function Thread() {
    const topicsOpen = useTopicsOpen(set.id);
    const early = refused('early');
    const late = done('late');
    const all = [early, late];
    const common = { all, loaded: true, failed: false, name: 'Mirror', userId: 'user-id-1234', mentionedId: null, onMention: () => undefined, actions, onReload: () => undefined, topics: control, topicsOpen };
    return (
      <>
        <div data-testid="place-first"><ClarifyDraftsView {...common} drafts={[early]} first last={false} /></div>
        <div data-testid="place-last"><ClarifyDraftsView {...common} drafts={[late]} first={false} last /></div>
      </>
    );
  }

  it('Review 26: opening the list at the end of the thread hides an earlier refusal\'s suggestions', () => {
    render(<Thread />);
    const first = screen.getByTestId('place-first');
    expect(within(first).getAllByTestId('clarify-suggestion').length).toBeGreaterThan(0);
    expect(screen.queryByTestId('clarify-topic-list')).toBeNull();
    fireEvent.click(within(screen.getByTestId('place-last')).getByTestId('clarify-another'));
    expect(screen.getByTestId('clarify-topic-list')).toBeInTheDocument();
    expect(within(first).queryAllByTestId('clarify-suggestion')).toHaveLength(0);
  });
});

describe('own slider echoes', () => {
  // Changed (P1950): the server's own answer to your save ends the wait, not a number that happens to match.
  it('Review 26: an echo of an earlier value does not pull the slider back, a later server change does', async () => {
    const round = makeRound({ status: 'active', speakerSlider: 5, listenerSlider: 6 });
    const check1 = makeCheck();
    let answer = (_r: ListeningRound) => {};
    const saver = createSliderSaver({ send: () => new Promise((resolve) => { answer = resolve; }), onSaved: vi.fn(), onRefused: vi.fn(), inCall: true });
    const ui = (r: ListeningRound) => (
      <PostRevealLiveSliders round={r} check1={check1} viewerId="u2" nameOf={(id) => AUTHORS[id]?.name ?? 'P'} slider={saver} />
    );
    const { rerender } = render(ui(round));
    const slider = () => screen.getByRole('slider');
    expect(slider().getAttribute('aria-valuenow')).toBe('6');
    fireEvent.keyDown(slider(), { key: 'ArrowRight' });
    fireEvent.keyDown(slider(), { key: 'ArrowRight' });
    act(() => saver.save());
    expect(slider().getAttribute('aria-valuenow')).toBe('8');
    rerender(ui({ ...round, listenerSlider: 7 }));
    expect(slider().getAttribute('aria-valuenow')).toBe('8');
    rerender(ui({ ...round, listenerSlider: 8 }));
    await act(async () => { answer({ ...round, listenerSlider: 8 }); });
    expect(slider().getAttribute('aria-valuenow')).toBe('8');
    rerender(ui({ ...round, listenerSlider: 4 }));
    expect(slider().getAttribute('aria-valuenow')).toBe('4');
  });
});
