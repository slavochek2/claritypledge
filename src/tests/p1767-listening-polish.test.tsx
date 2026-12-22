import { StrictMode } from 'react';
/**
 * P1767: listening round polish. The number moves nothing, one possible listener is picked, idle cards hide during a
 * round, End round lives in the header, and the 10/10 view ends without asking.
 */
import { PostRevealLiveSliders } from '@/app/pages/chat/call/ListeningRoundSections';
import { cleanup, fireEvent, render, renderHook, screen, waitFor, within, act } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildTileListeningProps } from '@/app/components/calls/call-stage-listening';
import { remindableRound } from '@/app/components/calls/room/remind-roles';
import { RoomAskPair } from '@/app/components/calls/room/RoomAskPair';
import { QUIET_ATTR, makeFillKeeper } from '@/app/components/calls/room/one-filled';
import { useRoomAsk } from '@/app/components/calls/use-room-ask';
import { CallTileView } from '@/app/components/calls/call-tile';
import { useCallListeningWiring } from '@/app/components/calls/use-call-listening-wiring';
import { useRestorePanelAfterRound } from '@/app/components/calls/use-round-panel';
import { recallCallPanel, rememberCallPanel } from '@/app/components/calls/call-panel-memory';
import type { ScreenModel } from '@/app/components/calls/call-screen-model';
import { FreeModeSuccess } from '@/app/components/partners/free-mode-success';
import { ComprehensionRatingCard } from '@/app/components/shared/comprehension-rating-card';
import { soleOtherInCall } from '@/app/hooks/listening-partners';
import { useListeningGame, type ListeningGameState } from '@/app/hooks/use-listening-game';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { ListeningGameContext } from '@/app/pages/chat/call/ListeningGameContext';
import { forgetRoundTopics } from '@/app/pages/chat/call/round-topics';
import { ListeningDraftPanel } from '@/app/pages/chat/call/ListeningDraftPanel';
import { PointListeningResult } from '@/app/pages/chat/call/PointListeningResult';
import { ListeningRoundThreadView } from '@/app/pages/chat/call/ListeningRoundThreadView';
import type { CallContextValue } from '@/app/contexts/call-context';
import type { CallTile } from '@/lib/calls/use-call';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import type { ListeningCheck, ListeningRound } from '@/app/data/call-listening-types';

const h = vi.hoisted(() => ({ optedIn: new Set<string>(), ask: vi.fn() }));
const topicsHere = vi.hoisted(() => ({ list: [] as { kind: string; id: string; label: string }[] }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn(), functions: { invoke: vi.fn() } } }));
vi.mock('@/lib/calls/listening-bell', () => ({ primeListeningBell: vi.fn() }));
// D64: both reads answer, empty (the bare supabase mock above has no `from`, which now reads as a failed list).
vi.mock('@/app/data/call-listening-game', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/data/call-listening-game')>()),
  listEligibleRoundTopics: vi.fn(async () => ({ topics: topicsHere.list, failed: false })),
  listCanvasRoundPoints: vi.fn().mockResolvedValue({ topics: [], hasMore: false }),
}));
vi.mock('@/app/hooks/use-listening-roster', () => ({
  useListeningRoster: () => ({ selfOptedIn: true, isHost: false, hostId: null, optedInIds: h.optedIn, rosterLoaded: true, selfRoomMemberId: null, optInFromCall: vi.fn(), setOptInChoice: vi.fn() }),
}));
vi.mock('@/app/hooks/use-listening-actions', () => ({ useListeningActions: () => ({ askToListen: h.ask }) }));
vi.mock('@/app/hooks/use-listening-sync', () => ({
  useRingFeedback: () => ({ ringingUserId: null, seenRingSeq: { current: 0 }, triggerRingFeedback: vi.fn() }),
  useListeningRefs: () => ({}),
  useListeningLoader: () => ({ loadState: vi.fn(), flushPendingSlider: vi.fn() }),
  useListeningRealtimeSync: () => undefined,
}));

afterEach(() => { cleanup(); vi.clearAllMocks(); topicsHere.list = []; forgetRoundTopics(); h.ask.mockResolvedValue(true); });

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

const tile = (identity: string): CallTile => ({ identity, name: identity.toUpperCase(), isLocal: identity === 'u1', isSpeaking: false, micMuted: false, video: null });

const wire = (ids: string[]) => renderHook(() => useCallListeningWiring({
  ctx: { call: { tiles: ids.map(tile), status: 'in-call' } } as unknown as CallContextValue,
  model: { conversationId: 'conv1', chat: { event: { id: 'ev1' } } } as unknown as ScreenModel,
  isEventCall: true, isDesktop: true, userId: 'u1', authors: AUTHORS, chatOpen: false, setChatOpen: vi.fn(), panelKey: 'k1',
}));


function Panel({ game, viewerId = 'u1' }: { game: ListeningGameState; viewerId?: string }) {
  return (
    <ListeningGameContext.Provider value={{ game, openThreadInCall: vi.fn(), startFromPoint: vi.fn() }}>
      <ListeningRoundThreadView conversationId="conv1" rootId="root1" viewerId={viewerId} authors={AUTHORS} onBackToChat={vi.fn()} />
    </ListeningGameContext.Provider>
  );
}

const gameFor = (round: ListeningRound, check: ListeningCheck, overrides: Partial<ListeningGameState> = {}) => makeGame({
  openRound: round, activeRound: round.status === 'active' ? round : null, rounds: [round],
  checksByRound: new Map([['r1', [check]]]), successShownFor: null, noteSuccessShown: vi.fn(), ...overrides,
} as Partial<ListeningGameState>);

// P1857 D53: End round's one place is the panel's bottom edge, not its header.
const FOOTER_END = () => {
  const footer = screen.queryByTestId('listening-round-footer');
  return footer && (within(footer).queryByTestId('listening-end-round-button') ?? within(footer).queryByTestId('listening-end-round-main'));
};

// P1857 D69: the ask stands in the slot beside Clarify.
const ASK_SLOT = { kind: 'ask', onAsk: vi.fn(), optedIn: true, busy: false } as const;

describe('P1767 item 1: the number moves nothing', () => {
  const Card = ({ scale }: { scale?: 'slider' }) => (
    <ComprehensionRatingCard question="How well?" onSelect={vi.fn()} emptySubmitHint="Pick a number first" {...(scale ? { scale } : {})} />
  );

  it('P1776 (founder): no number row; the number shows in the thumb, and the hint covers the end labels without moving anything', () => {
    render(<Card scale="slider" />);
    expect(screen.queryByTestId('rating-number-row')).toBeNull();
    expect(screen.queryByTestId('slider-thumb-value')).toBeNull();
    const labels = within(screen.getByTestId('rating-label-row')).getByText('Not at all').parentElement!;
    fireEvent.click(screen.getByRole('button', { name: /submit/i }));
    expect(within(screen.getByTestId('rating-label-row')).getByTestId('rating-empty-hint')).toBeInTheDocument();
    expect(screen.getAllByTestId('rating-empty-hint')).toHaveLength(1);
    // The labels keep their place (and height) under the hint.
    expect(labels.className).toContain('opacity-0');
    fireEvent.keyDown(screen.getByRole('slider'), { key: 'ArrowRight' });
    expect(screen.getByTestId('slider-thumb-value')).toHaveTextContent(/^6$/);
    expect(screen.getByRole('slider').getAttribute('aria-valuenow')).toBe('6');
    expect(screen.queryByTestId('rating-empty-hint')).toBeNull();
    expect(labels.className).not.toContain('opacity-0');
  });

  it('P1776: while a finger holds the thumb the number also shows above it, and goes when it lets go', () => {
    render(<Card scale="slider" />);
    const slider = screen.getByRole('slider');
    Object.defineProperty(slider, 'getBoundingClientRect', { value: () => ({ left: 0, width: 100, top: 0, height: 10, right: 100, bottom: 10 }) });
    expect(screen.queryByTestId('slider-drag-value')).toBeNull();
    fireEvent.pointerDown(slider, { clientX: 80 });
    expect(screen.getByTestId('slider-drag-value')).toHaveTextContent(/^8$/);
    expect(screen.getByTestId('slider-thumb-value')).toHaveTextContent(/^8$/);
    fireEvent.pointerUp(document);
    expect(screen.queryByTestId('slider-drag-value')).toBeNull();
    expect(screen.getByTestId('slider-thumb-value')).toHaveTextContent(/^8$/);
  });

  it('P1776: a mouse drag shows no bubble (the pointer leaves the number in the thumb readable)', () => {
    render(<Card scale="slider" />);
    const slider = screen.getByRole('slider');
    Object.defineProperty(slider, 'getBoundingClientRect', { value: () => ({ left: 0, width: 100, top: 0, height: 10, right: 100, bottom: 10 }) });
    fireEvent.pointerDown(slider, { clientX: 40, pointerType: 'mouse' });
    expect(screen.getByTestId('slider-thumb-value')).toHaveTextContent(/^4$/);
    expect(screen.queryByTestId('slider-drag-value')).toBeNull();
  });

  it('P1776: a right-click picks nothing', () => {
    render(<Card scale="slider" />);
    const slider = screen.getByRole('slider');
    Object.defineProperty(slider, 'getBoundingClientRect', { value: () => ({ left: 0, width: 100, top: 0, height: 10, right: 100, bottom: 10 }) });
    fireEvent.pointerDown(slider, { clientX: 50, button: 2 });
    expect(screen.queryByTestId('slider-thumb-value')).toBeNull();
    expect(screen.queryByTestId('slider-drag-value')).toBeNull();
  });

  it('P1776: a touch the phone cancels also takes the number above the thumb away', () => {
    render(<Card scale="slider" />);
    const slider = screen.getByRole('slider');
    Object.defineProperty(slider, 'getBoundingClientRect', { value: () => ({ left: 0, width: 100, top: 0, height: 10, right: 100, bottom: 10 }) });
    fireEvent.pointerDown(slider, { clientX: 30 });
    expect(screen.getByTestId('slider-drag-value')).toHaveTextContent(/^3$/);
    fireEvent.pointerCancel(document);
    expect(screen.queryByTestId('slider-drag-value')).toBeNull();
  });

  it('the 0-10 buttons have no number row and no thumb', () => {
    render(<Card />);
    expect(screen.queryByTestId('rating-number-row')).toBeNull();
    expect(screen.queryByTestId('slider-thumb-value')).toBeNull();
  });
});

const draft = (game: ListeningGameState, ids = ['u1', 'u2', 'u3']) =>
  <ListeningDraftPanel conversationId="conv1" userId="u1" tiles={ids.map(tile)} authorNames={{ u2: 'Tessa', u3: 'Hana' }} game={game} onAsk={vi.fn()} />;

describe('P1767: founder notes on the draft and the tiles', () => {
  // P1857 D5, D7: the listener is a pressed chip, and there is no question or number in the draft: Request to listen is the next step.
  it('the picked listener has no "Listener: name" line; the pressed chip names them and Request to listen follows', async () => {
    render(draft(makeGame({ drafting: true, draftPartnerId: 'u2' })));
    const chip = await screen.findByTestId('listening-partner-chip-u2');
    expect(chip).toHaveTextContent('Tessa');
    expect(chip.getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByText(/Listener:/)).toBeNull();
    expect(screen.queryByTestId('listening-draft-choose-hint')).toBeNull();
    expect(screen.getByTestId('listening-draft-ask')).toBeInTheDocument();
  });

  // P1857 D55, D63: there is no "Add a point or story" button; the topic list is open and has no "Nothing specific" row.
  it('D63, D64: no "Nothing specific" row and no button to add a topic; with nothing to list, the empty sentence', async () => {
    render(draft(makeGame({ drafting: true, draftPartnerId: 'u2' }), ['u1', 'u2']));
    expect(await screen.findByText(LISTENING_GAME_UI.noTopicsYet)).toBeInTheDocument();
    expect(screen.queryByTestId('listening-topic-none')).toBeNull();
    expect(screen.queryByTestId('listening-topic-open')).toBeNull();
    expect(screen.queryByTestId('listening-topic-search')).toBeNull();
  });

  // P1857 D5, D10: tiles are not tapped to pick; the chips stand out blue when picked and step back otherwise.
  it('the chips are outlined until somebody is picked, the pick is light blue (D82), and a pick who left leaves none pressed', async () => {
    const pressed = () => ['u2', 'u3'].map((id) => screen.getByTestId(`listening-partner-chip-${id}`).getAttribute('aria-pressed'));
    const none = render(draft(makeGame({ drafting: true, draftPartnerId: null })));
    expect(pressed()).toEqual(['false', 'false']);
    expect(screen.getByTestId('listening-partner-chip-u2').className).toContain('border-blue-300');
    expect(screen.queryByTestId('listening-topic-choice')).toBeNull(); // P1857 D55: the list stands only once a listener is picked
    none.unmount();
    const picked = render(draft(makeGame({ drafting: true, draftPartnerId: 'u2' })));
    expect(pressed()).toEqual(['true', 'false']);
    // D82: the picked person is light blue, so Send is the one filled button.
    expect(screen.getByTestId('listening-partner-chip-u2').className).toContain('bg-blue-100');
    expect(screen.getByTestId('listening-partner-chip-u2').className).not.toContain('bg-blue-600');
    expect(screen.getByTestId('listening-partner-chip-u3').className).not.toContain('bg-blue-100');
    picked.unmount();
    render(draft(makeGame({ drafting: true, draftPartnerId: 'u9' })));
    expect(pressed()).toEqual(['false', 'false']);
    await waitFor(() => expect(screen.queryByTestId('listening-topic-choice')).toBeNull());
  });

  // P1857 D5: a chip always picks its person; there is nothing to take back, because a draft needs a listener to go on.
  it('pressing another chip switches the pick; pressing the picked one keeps it', () => {
    const game = makeGame({ drafting: true, draftPartnerId: 'u2' });
    render(draft(game));
    fireEvent.click(screen.getByTestId('listening-partner-chip-u3'));
    expect(game.selectDraftPartner).toHaveBeenLastCalledWith('u3');
    fireEvent.click(screen.getByTestId('listening-partner-chip-u2'));
    expect(game.selectDraftPartner).toHaveBeenLastCalledWith('u2');
  });

  // P1857 D4, D11, D19: Request to listen is blue; the mark is blue once opted in. D110: beside another filled button it
  // arrives blue-bordered, and that is decided when it appears, not by a passing "quiet".
  it('D110: "Request to listen" and the opt-in mark are blue', () => {
    const ask = render(<RoomAskPair slot={ASK_SLOT} transcribe={null} onClarify={vi.fn()} />);
    expect(screen.getByTestId('call-request-to-listen').className).toContain('bg-blue-600');
    ask.unmount();
    const other = document.createElement('button');
    other.className = 'bg-blue-600';
    other.textContent = 'Other';
    document.body.appendChild(other);
    const keeper = makeFillKeeper(document.body);
    keeper.settle();
    const beside = render(<RoomAskPair slot={ASK_SLOT} transcribe={null} onClarify={vi.fn()} />);
    keeper.settle();
    expect(screen.getByTestId('call-request-to-listen')).toHaveAttribute(QUIET_ATTR);
    beside.unmount();
    keeper.clear();
    other.remove();
    const own = buildTileListeningProps('u1', makeGame({ optedInIds: new Set(['u1', 'u2']) }), 'u1', { onReviewPrinciple: vi.fn() });
    render(<CallTileView tile={tile('u1')} speakingLabel="Speaking" mutedLabel="Muted" listening={own} />);
    expect(screen.getByTestId('tile-review-principle').innerHTML).toContain('bg-blue-600');
  });
});

describe('P1767 item 2: one possible listener is picked', () => {
  // P1857 D6: anyone in the call can be asked, so the one possible listener is the one other person here.
  it('counts people in this call, each once, never yourself', () => {
    expect(soleOtherInCall('u1', ['u1', 'u2', 'u2'])).toBe('u2');
    expect(soleOtherInCall('u1', ['u1', 'u2', 'u3'])).toBeNull();
    expect(soleOtherInCall('u1', ['u1'])).toBeNull();
  });

  it('D82: Request to listen opens the choice for the only other person, and with two others for nobody; it asks nobody', async () => {
    const askToListen = vi.fn().mockResolvedValue(true);
    const openDraft = vi.fn();
    const game = makeGame({ optedInIds: new Set(['u1', 'u2', 'u3']), askToListen, openDraft } as never);
    const run = (ids: string[]) => renderHook(() => useRoomAsk({ listening: game, userId: 'u1', participantIds: ids, authorNames: {}, principleOpen: false, setPrincipleOpen: vi.fn() }));
    const one = run(['u1', 'u2']);
    await act(async () => { one.result.current.requestToListen(); });
    expect(openDraft).toHaveBeenLastCalledWith({ partnerId: 'u2' });
    const two = run(['u1', 'u2', 'u3']);
    await act(async () => { two.result.current.requestToListen(); });
    expect(openDraft).toHaveBeenLastCalledWith({ partnerId: null });
    expect(askToListen).not.toHaveBeenCalled();
  });

  const hook = (onOpenDraftPanel = vi.fn()) => ({
    onOpenDraftPanel,
    ...renderHook(() => useListeningGame({ conversationId: 'c', eventId: 'ev1', inCall: true, userId: 'u1', userName: 'Elif', authorNames: {}, onOpenDraftPanel })),
  });

  it('a point card asks the only other person in the call at once, with the point', async () => {
    h.optedIn = new Set(['u1', 'u2', 'u9']);
    const { result } = wire(['u1', 'u2']);
    await act(async () => { result.current.listeningCtxValue.startFromPoint('p1'); });
    expect(h.ask).toHaveBeenCalledWith('u2', { pointId: 'p1' });
  });

  it('D82: a point card with two possible listeners asks nobody and opens the choice with the point picked', async () => {
    h.optedIn = new Set(['u1', 'u2', 'u3']);
    const { result } = wire(['u1', 'u2', 'u3']);
    await act(async () => { result.current.listeningCtxValue.startFromPoint('p1'); });
    expect(h.ask).not.toHaveBeenCalled();
    expect(result.current.listening.drafting).toBe(true);
    expect(result.current.listening.draftPointId).toBe('p1');
    expect(result.current.listening.draftPartnerId).toBeNull();
  });

  it('choosing a point in an open draft keeps the listener already picked', () => {
    h.optedIn = new Set(['u1', 'u2']);
    const { result } = hook();
    act(() => result.current.openDraft({ partnerId: 'u7' }));
    act(() => result.current.selectDraftTopic('p1', null));
    expect(result.current.draftPartnerId).toBe('u7');
    expect(result.current.draftPointId).toBe('p1');
  });

  it('with one other person there are no chips and that person is picked; a third person brings the chips back', async () => {
    const selectDraftPartner = vi.fn();
    const one = render(draft(makeGame({ drafting: true, draftPartnerId: null, selectDraftPartner }), ['u1', 'u2']));
    await waitFor(() => expect(selectDraftPartner).toHaveBeenCalledWith('u2'));
    expect(screen.queryByTestId('listening-draft-partners')).toBeNull();
    one.unmount();
    render(draft(makeGame({ drafting: true, draftPartnerId: 'u2' }), ['u1', 'u2', 'u3']));
    expect(screen.getByTestId('listening-partner-chip-u2').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('listening-partner-chip-u3').getAttribute('aria-pressed')).toBe('false');
  });
});

// P1857 D3, D7, D10: no idle cards at all. The Speaker's card stands from the ask, both cards after the yes, and everyone
// else's tile has none; on their own screen the mark stays and the bell is the pill under the pair.
describe('P1767 item 3: cards belong to the pair', () => {
  const opted = new Set(['u1', 'u2', 'u3']);
  const show = (id: string, game: ListeningGameState, viewer: string) =>
    render(<CallTileView tile={tile(id)} speakingLabel="Speaking" mutedLabel="Muted" listening={buildTileListeningProps(id, game, viewer, { onReviewPrinciple: vi.fn() })} />);

  // P1857 round 7, D99: the reminder is anyone's while the round runs ("Remind roles"), no longer a watcher's bell.
  it('someone outside the round: no card, also on their own screen, where the mark stays, and they can remind', () => {
    const round = makeRound();
    const game = makeGame({ optedInIds: opted, openRound: round, activeRound: round });
    const others = show('u3', game, 'u1');
    expect(others.container.querySelector('[data-card-state]')).toHaveAttribute('data-card-state', 'none');
    expect(screen.queryByTestId('tile-role-card')).toBeNull();
    others.unmount();
    const mine = show('u3', game, 'u3');
    expect(mine.container.querySelector('[data-card-state]')).toHaveAttribute('data-card-state', 'none');
    expect(screen.queryByTestId('tile-role-card')).toBeNull();
    expect(screen.getByTestId('tile-review-principle')).toBeInTheDocument();
    expect(remindableRound(game)).toBe(round);
  });

  it('the pair keep their cards', () => {
    const round = makeRound();
    const game = makeGame({ optedInIds: opted, openRound: round, activeRound: round });
    show('u1', game, 'u3');
    expect(screen.getByTestId('tile-role-card')).toBeInTheDocument();
    expect(screen.getByTestId('call-tile')).toHaveAttribute('data-card-state', 'speaker');
    cleanup();
    show('u2', game, 'u3');
    expect(screen.getByTestId('call-tile')).toHaveAttribute('data-card-state', 'listener');
  });

  // P1857 D56: changed from "a pending request gives the Speaker the card": no card while a request only waits.
  it('a pending request gives nobody a card (P1857 D56), and cards are gone when the round is over', () => {
    const pending = makeRound({ status: 'pending' });
    const game = makeGame({ optedInIds: opted, openRound: pending, activeRound: null });
    const speaker = show('u1', game, 'u1');
    expect(speaker.container.querySelector('[data-card-state]')).toHaveAttribute('data-card-state', 'none');
    speaker.unmount();
    const asked = show('u2', game, 'u1');
    expect(asked.container.querySelector('[data-card-state]')).toHaveAttribute('data-card-state', 'none');
    asked.unmount();
    const over = show('u1', makeGame({ optedInIds: opted }), 'u1');
    expect(over.container.querySelector('[data-card-state]')).toHaveAttribute('data-card-state', 'none');
  });
});

// Changed by P1857 D53: the bottom edge at every size, 10/10 and a phone held sideways included.
describe('P1767 item 4: End round has one place', () => {
  const unrevealed = makeCheck({ listenerAnswered: false, revealedAt: null });
  it.each([
    ['Speaker waiting for the answer', 'u1', false, unrevealed, {}, true],
    // P1857 D8: either person can end at any time after the yes.
    ['Listener who has not answered', 'u2', false, unrevealed, {}, true],
    ['Listener who is the host, not answered', 'u2', true, unrevealed, {}, true],
    ['Host watching, not answered', 'u3', true, unrevealed, {}, true],
    ['Watcher', 'u3', false, makeCheck(), {}, false],
    ['Speaker after the reveal', 'u1', false, makeCheck(), { speakerSlider: 6, listenerSlider: 5 }, true],
    ['Listener after the reveal', 'u2', false, makeCheck(), { speakerSlider: 6, listenerSlider: 5 }, true],
    ['Host watching after the reveal', 'u3', true, makeCheck(), { speakerSlider: 6, listenerSlider: 5 }, true],
    ['Host watching at 10/10', 'u3', true, makeCheck(), { speakerSlider: 10, listenerSlider: 10 }, true],
    ['Pending request', 'u1', true, unrevealed, { status: 'pending' }, false],
    ['Ended round', 'u1', true, makeCheck(), { status: 'ended' }, false],
  ] as const)('%s', (_label, viewerId, isHost, check, round, shown) => {
    render(<Panel viewerId={viewerId} game={gameFor(makeRound(round as Partial<ListeningRound>), check, { isHost })} />);
    expect(FOOTER_END() !== null).toBe(shown);
    expect(screen.queryAllByRole('button', { name: 'End round' })).toHaveLength(shown ? 1 : 0);
  });

  it.each([['Speaker', 'u1'], ['Listener', 'u2']])('%s at 10/10: one End round, at the bottom edge, the main button', (_label, viewerId) => {
    render(<Panel viewerId={viewerId} game={gameFor(makeRound({ speakerSlider: 10, listenerSlider: 10 }), makeCheck())} />);
    const all = screen.getAllByRole('button', { name: 'End round' });
    expect(all).toEqual([FOOTER_END()]);
    expect(screen.getByTestId('listening-verified-10')).not.toContainElement(all[0]!);
    expect(all[0]!.className).toContain('bg-blue-600');
  });

  it('the 10/10 view offers no action of its own, and End round cannot be pressed twice', () => {
    const game = gameFor(makeRound({ speakerSlider: 10, listenerSlider: 10 }), makeCheck());
    render(<Panel game={{ ...game, busyAction: 'end' } as ListeningGameState} />);
    expect(screen.getByTestId('listening-end-round-main')).toBeDisabled();
    // P1857 D9: the numbers inside it carry the (i) beside "Shared understanding"; End round is below it (D53).
    expect(within(screen.getByTestId('listening-verified-10')).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual([LISTENING_GAME_UI.sharedInfoLabel]);
  });

  it('a phone held sideways: one End round, filled, at the bottom edge, and it ends at once', () => {
    const original = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q === '(max-height: 500px)', media: q, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
    try {
      const game = gameFor(makeRound({ speakerSlider: 10, listenerSlider: 10 }), makeCheck());
      render(<Panel game={game} />);
      expect(screen.getAllByRole('button', { name: 'End round' })).toEqual([FOOTER_END()]);
      expect(FOOTER_END()!.className).toContain('bg-blue-600');
      fireEvent.click(FOOTER_END()!);
      expect(screen.queryByTestId('listening-end-confirm')).toBeNull();
      expect(game.endRound).toHaveBeenCalledWith('r1');
    } finally {
      window.matchMedia = original;
    }
  });

  it('a pending request keeps the Speaker\'s Cancel', () => {
    render(<Panel game={gameFor(makeRound({ status: 'pending' }), unrevealed)} />);
    expect(screen.getByTestId('listening-waiting-cancel')).toBeInTheDocument();
  });

  it('Escape closes the question and is marked handled, so the call does not minimise', () => {
    render(<Panel game={gameFor(makeRound({ speakerSlider: 6, listenerSlider: 5 }), makeCheck())} />);
    fireEvent.click(FOOTER_END()!);
    const onWindow = vi.fn((e: KeyboardEvent) => e.defaultPrevented);
    window.addEventListener('keydown', onWindow);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    window.removeEventListener('keydown', onWindow);
    expect(onWindow).toHaveReturnedWith(true);
    expect(screen.queryByTestId('listening-end-confirm')).toBeNull();
  });

  it('pressing End round again while the question is open closes it and ends nothing', () => {
    const game = gameFor(makeRound({ speakerSlider: 6, listenerSlider: 5 }), makeCheck());
    render(<Panel game={game} />);
    fireEvent.click(FOOTER_END()!);
    expect(FOOTER_END()).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(FOOTER_END()!);
    expect(screen.queryByTestId('listening-end-confirm')).toBeNull();
    expect(game.endRound).not.toHaveBeenCalled();
  });

  it('/live\'s success view keeps its button, and shows none without a handler', () => {
    const props = { partnerName: 'Tessa', isChecker: true, rounds: [], finalListenerConfidence: 10, finalSpeakerBelief: 10 };
    const a = render(<FreeModeSuccess {...props} onContinue={vi.fn()} continueLabel="Go on" />);
    expect(screen.getByRole('button', { name: 'Go on' })).toBeInTheDocument();
    a.unmount();
    render(<FreeModeSuccess {...props} onContinue={undefined} continueLabel="Go on" />);
    expect(screen.queryByRole('button', { name: 'Go on' })).toBeNull();
  });
});

describe('P1857 D124: the point shows during the round and goes at 10/10', () => {
  // Round 11, D124 (founder: "why there is both point and story"): it replaces the state table's "the good news and result, the
  // point or story", for everyone who sees the 10/10, and the point does not come back as the round ends in front of you.
  it('10/10: gone for the pair and a watcher, and still gone once it ends here; a round opened later says what it was about', () => {
    const base = { check1: makeCheck(), viewerId: 'u1', nameOf: (id: string) => id, onQueueSlider: vi.fn(), onCommitSlider: vi.fn(), topic: <p>the point</p> };
    const view = render(<PostRevealLiveSliders {...base} round={makeRound({ speakerSlider: 7, listenerSlider: 8 })} />);
    expect(screen.getByText('the point')).toBeInTheDocument();
    view.unmount();
    const ten = makeRound({ speakerSlider: 10, listenerSlider: 10 });
    for (const viewerId of ['u1', 'u2', 'u3']) {
      const v = render(<PostRevealLiveSliders {...base} viewerId={viewerId} round={ten} ran />);
      expect(screen.queryByText('the point'), viewerId).toBeNull();
      v.rerender(<PostRevealLiveSliders {...base} viewerId={viewerId} round={{ ...ten, status: 'ended' }} ran />);
      expect(screen.queryByText('the point'), `${viewerId}, ended here`).toBeNull();
      v.unmount();
    }
    const later = render(<PostRevealLiveSliders {...base} round={{ ...ten, status: 'ended' }} />);
    expect(screen.getByText('the point')).toBeInTheDocument();
    later.unmount();
    render(<PostRevealLiveSliders {...base} round={ten} />);
    expect(screen.getByTestId('listening-verified-10')).toBeInTheDocument();
    // P1776 (founder): a call counts no explain-back rounds, so no "Achieved in N rounds".
    expect(screen.getByTestId('listening-verified-10').textContent).not.toMatch(/Achieved in/);
  });
});

describe('P1767 item 5: no question after a 10/10', () => {
  const ten = makeRound({ speakerSlider: 10, listenerSlider: 10 });

  it('the panel reports the 10/10 view while it is on screen: shown, gone when the panel closes', () => {
    const noteSuccessShown = vi.fn();
    const view = render(<Panel game={gameFor(ten, makeCheck(), { noteSuccessShown } as Partial<ListeningGameState>)} />);
    expect(noteSuccessShown).toHaveBeenLastCalledWith('r1');
    view.unmount();
    noteSuccessShown.mockClear();
    const again = render(<Panel game={gameFor(ten, makeCheck(), { noteSuccessShown } as Partial<ListeningGameState>)} />);
    again.unmount();
    expect(noteSuccessShown).toHaveBeenLastCalledWith(null);
  });

  it('the success view\'s End round ends at once, with no question', () => {
    const game = gameFor(ten, makeCheck());
    render(<Panel game={game} />);
    fireEvent.click(screen.getByTestId('listening-end-round-main'));
    expect(game.endRound).toHaveBeenCalledWith('r1');
    expect(screen.queryByTestId('listening-end-confirm')).toBeNull();
  });

  it('a host watching a 10/10 is asked, and reports nothing', () => {
    const noteSuccessShown = vi.fn();
    const game = gameFor(ten, makeCheck(), { isHost: true, noteSuccessShown } as Partial<ListeningGameState>);
    render(<Panel game={game} viewerId="u3" />);
    fireEvent.click(FOOTER_END()!);
    expect(screen.getByTestId('listening-end-confirm')).toBeInTheDocument();
    expect(game.endRound).not.toHaveBeenCalled();
    expect(noteSuccessShown).not.toHaveBeenCalledWith('r1');
  });

  it('back below 10/10 it asks again', () => {
    const game = gameFor(ten, makeCheck());
    const view = render(<Panel game={game} />);
    view.rerender(<Panel game={gameFor({ ...ten, listenerSlider: 9 }, makeCheck())} />);
    fireEvent.click(FOOTER_END()!);
    expect(screen.getByTestId('listening-end-confirm')).toBeInTheDocument();
  });
});

describe('P1767 review: the two problems found', () => {
  const ten = makeRound({ speakerSlider: 10, listenerSlider: 10 });
  const nine = makeRound({ speakerSlider: 10, listenerSlider: 9 });

  it('a 10/10 arriving under an open question is not reported; answering it is', () => {
    const noteSuccessShown = vi.fn();
    const o = { noteSuccessShown } as Partial<ListeningGameState>;
    const view = render(<Panel game={gameFor(nine, makeCheck(), o)} />);
    fireEvent.click(FOOTER_END()!);
    view.rerender(<Panel game={gameFor(ten, makeCheck(), o)} />);
    expect(screen.getByTestId('listening-end-confirm')).toBeInTheDocument();
    expect(screen.getByTestId('listening-verified-10')).toBeInTheDocument();
    expect(noteSuccessShown).not.toHaveBeenCalledWith('r1');
    fireEvent.click(screen.getByTestId('listening-end-confirm-no'));
    expect(noteSuccessShown).toHaveBeenLastCalledWith('r1');
  });

  it('the same with a question already asked for by the game state', () => {
    const noteSuccessShown = vi.fn();
    render(<Panel game={gameFor(ten, makeCheck(), { noteSuccessShown, endAskedFor: 'r1' } as Partial<ListeningGameState>)} />);
    expect(screen.getByTestId('listening-end-confirm')).toBeInTheDocument();
    expect(noteSuccessShown).not.toHaveBeenCalledWith('r1');
  });

  const Draft = ({ ids, partner = 'u2' }: { ids: string[]; partner?: string }) => draft(makeGame({ drafting: true, draftPartnerId: partner }), ids);
  const searching = () => screen.queryByTestId('listening-topic-sheet') !== null;

  // P1857 D5, D55: who can be picked is who is in the call; the listener leaving frees the panel even while the search has the focus.
  it('the listener leaving while the search has the focus frees the panel, and the next listener gets a working form', async () => {
    // D64: with nothing to list there is no search field, so there is a point to search.
    topicsHere.list = [{ kind: 'point', id: 'p1', label: 'Remote work is better' }];
    const view = render(<Draft ids={['u1', 'u2', 'u3']} />);
    expect(searching()).toBe(true);
    await act(async () => { fireEvent.focus(await screen.findByTestId('listening-topic-search')); });
    expect(screen.getByTestId('listening-draft-actions').className).toContain('max-lg:hidden');
    await act(async () => { view.rerender(<Draft ids={['u1', 'u3']} />); });
    expect(searching()).toBe(false);
    await act(async () => { view.rerender(<Draft ids={['u1', 'u3']} partner="u3" />); });
    expect(searching()).toBe(true);
    expect(screen.getByTestId('listening-draft-actions').className).not.toContain('max-lg:hidden');
  });
});

describe('P1767 review: tests that were missing', () => {
  it('an empty Submit sends nothing; with a number it sends that number once', () => {
    const onSelect = vi.fn();
    render(<ComprehensionRatingCard question="How well?" onSelect={onSelect} emptySubmitHint="Pick a number first" scale="slider" />);
    fireEvent.click(screen.getByRole('button', { name: /submit/i }));
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole('slider'), { key: 'ArrowRight' });
    fireEvent.click(screen.getByRole('button', { name: /submit/i }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(6);
  });

  it('P1775: in a DM or group call, Publish keeps the person in the call: the Mirror closes and the call\'s chat shows', () => {
    const closeMirror = vi.fn();
    const setChatOpen = vi.fn();
    const { result } = renderHook(() => useCallListeningWiring({
      ctx: { call: { tiles: ['u1', 'u2'].map(tile), status: 'in-call' } } as unknown as CallContextValue,
      model: { conversationId: 'conv-dm', chat: {} } as unknown as ScreenModel,
      isEventCall: false, isDesktop: true, userId: 'u1', authors: AUTHORS, chatOpen: false, setChatOpen, panelKey: 'k-dm', closeMirror,
    }));
    expect(result.current.listeningCtxValue.onPublishedInCall).toBeTypeOf('function');
    act(() => result.current.listeningCtxValue.onPublishedInCall!({ conversationId: 'conv-dm', threadRootId: null }));
    expect(closeMirror).toHaveBeenCalledTimes(1);
    expect(setChatOpen).toHaveBeenCalledWith(true);
    expect(result.current.activeThreadId).toBeNull();
    act(() => result.current.listeningCtxValue.onPublishedInCall!({ conversationId: 'conv-dm', threadRootId: 'root-9' }));
    expect(result.current.activeThreadId, 'a card posted into a thread opens that thread').toBe('root-9');
    let handled = true;
    act(() => { handled = result.current.listeningCtxValue.onPublishedInCall!({ conversationId: 'conv-other', threadRootId: 'root-z' }); });
    expect(handled, 'a card in another chat is not handled in the call').toBe(false);
    expect(result.current.activeThreadId).toBe('root-9');
  });

  it('P1775 review: a round opened with the panel closed, then Publish: the panel is remembered as the person\'s, so a round ending after a remount leaves it open', () => {
    rememberCallPanel('k-mem', { chatOpen: true, activeThreadId: 'root1', beforeRound: false });
    const { result } = renderHook(() => useCallListeningWiring({
      ctx: { call: { tiles: ['u1', 'u2'].map(tile), status: 'in-call' } } as unknown as CallContextValue,
      model: { conversationId: 'conv-dm', chat: {} } as unknown as ScreenModel,
      isEventCall: false, isDesktop: true, userId: 'u1', authors: AUTHORS, chatOpen: true, setChatOpen: vi.fn(), panelKey: 'k-mem', closeMirror: vi.fn(),
    }));
    act(() => result.current.listeningCtxValue.onPublishedInCall!({ conversationId: 'conv-dm', threadRootId: 'root1' }));
    expect(recallCallPanel('k-mem')).toEqual({ chatOpen: true, activeThreadId: 'root1', beforeRound: null });
    const setChatOpen = vi.fn();
    const before = { current: recallCallPanel('k-mem')!.beforeRound };
    const after = renderHook(({ inRound }) => useRestorePanelAfterRound(inRound, before, setChatOpen, vi.fn()), { initialProps: { inRound: true } });
    after.rerender({ inRound: false });
    expect(setChatOpen, 'the round ending does not close the panel').not.toHaveBeenCalledWith(false);
  });

  it('P1775 review: the call offers its Publish handler while joining, in the call or reconnecting, and not once it is leaving, failed or over', () => {
    const props = (status: string) => ({
      ctx: { call: { tiles: ['u1', 'u2'].map(tile), status } } as unknown as CallContextValue,
      model: { conversationId: 'conv-dm', chat: {} } as unknown as ScreenModel,
      isEventCall: false, isDesktop: true, userId: 'u1', authors: AUTHORS, chatOpen: false, setChatOpen: vi.fn(), panelKey: 'k-status', closeMirror: vi.fn(),
    });
    const { result, rerender } = renderHook((p: ReturnType<typeof props>) => useCallListeningWiring(p), { initialProps: props('joining') });
    for (const status of ['joining', 'in-call', 'reconnecting']) {
      rerender(props(status));
      expect(result.current.listeningCtxValue.onPublishedInCall, status).toBeTypeOf('function');
    }
    for (const status of ['leaving', 'failed', 'idle']) {
      rerender(props(status));
      expect(result.current.listeningCtxValue.onPublishedInCall, status).toBeUndefined();
    }
  });

  it('P1775 review: under StrictMode a fresh call screen still keeps the person in the call after Publish', () => {
    const { result } = renderHook(() => useCallListeningWiring({
      ctx: { call: { tiles: ['u1', 'u2'].map(tile), status: 'in-call' } } as unknown as CallContextValue,
      model: { conversationId: 'conv-dm', chat: {} } as unknown as ScreenModel,
      isEventCall: false, isDesktop: true, userId: 'u1', authors: AUTHORS, chatOpen: false, setChatOpen: vi.fn(), panelKey: 'k-strict', closeMirror: vi.fn(),
    }), { wrapper: StrictMode });
    let handled = false;
    act(() => { handled = result.current.listeningCtxValue.onPublishedInCall!({ conversationId: 'conv-dm', threadRootId: null }); });
    expect(handled).toBe(true);
  });

  it('P1775: a call that is ending hands the publish to the chat page (no in-call handler)', () => {
    const { result } = renderHook(() => useCallListeningWiring({
      ctx: { call: { tiles: ['u1', 'u2'].map(tile), status: 'leaving' } } as unknown as CallContextValue,
      model: { conversationId: 'conv-dm', chat: {} } as unknown as ScreenModel,
      isEventCall: false, isDesktop: true, userId: 'u1', authors: AUTHORS, chatOpen: false, setChatOpen: vi.fn(), panelKey: 'k-leaving',
    }));
    expect(result.current.listeningCtxValue.onPublishedInCall).toBeUndefined();
  });

  it('P1775: an event call still keeps the person in the call after Publish', () => {
    const { result } = wire(['u1', 'u2']);
    expect(result.current.listeningCtxValue.onPublishedInCall).toBeTypeOf('function');
  });

  // P1857 D6: asking needs only the asker's yes, so the one other person is asked whether or not they opted in.
  it('starting from a point card, through the call\'s own wiring, asks the only other person here, opted in or not', async () => {
    h.optedIn = new Set(['u1']);
    const { result } = wire(['u1', 'u2']);
    await act(async () => { result.current.listeningCtxValue.startFromPoint('pt1'); });
    expect(h.ask).toHaveBeenCalledTimes(1);
    expect(h.ask).toHaveBeenCalledWith('u2', { pointId: 'pt1' });
  });

  it('D82 control: two others here, nobody is asked until one is chosen, and the choice then sends the point', async () => {
    h.optedIn = new Set(['u1', 'u2', 'u3']);
    const { result } = wire(['u1', 'u2', 'u3']);
    await act(async () => { result.current.listeningCtxValue.startFromPoint('pt1'); });
    expect(h.ask).not.toHaveBeenCalled();
    expect(result.current.listening.draftPointId).toBe('pt1');
    await act(async () => { result.current.ask.askPerson('u3', { pointId: result.current.listening.draftPointId }); });
    expect(h.ask).toHaveBeenCalledWith('u3', { pointId: 'pt1' });
  });

  it('the point card\'s own button, through the call\'s wiring, asks the other person about the point', async () => {
    h.optedIn = new Set(['u1', 'u2']);
    const { result } = wire(['u1', 'u2']);
    const card = render(<PointListeningResult pointId="pt1" summaries={[]} canStartRound onStartRound={() => result.current.listeningCtxValue.startFromPoint('pt1')} />);
    await act(async () => { fireEvent.click(screen.getByTestId('point-start-listening-pt1')); });
    card.unmount();
    expect(h.ask).toHaveBeenCalledWith('u2', { pointId: 'pt1' });
  });

  // P1857 D7: asking carries no number. The draft's one button sends the ask once, and is disabled while it is being sent.
  it('the draft sends the ask once, with no number, and cannot be pressed while it is sending', () => {
    const onAsk = vi.fn();
    const props = { conversationId: 'conv1', userId: 'u1', tiles: ['u1', 'u2'].map(tile), authorNames: { u2: 'Tessa' }, onAsk };
    const view = render(<ListeningDraftPanel {...props} game={makeGame({ drafting: true, draftPartnerId: 'u2' })} />);
    expect(screen.queryByRole('slider')).toBeNull();
    fireEvent.click(screen.getByTestId('listening-draft-ask'));
    expect(onAsk).toHaveBeenCalledTimes(1);
    expect(onAsk).toHaveBeenCalledWith('u2', expect.not.objectContaining({ speakerRating: expect.anything() }));
    view.unmount();
    render(<ListeningDraftPanel {...props} game={makeGame({ drafting: true, draftPartnerId: 'u2', busyAction: 'start' })} />);
    expect(screen.getByTestId('listening-draft-ask')).toBeDisabled();
  });
});
