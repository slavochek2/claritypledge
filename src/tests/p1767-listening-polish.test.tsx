import { StrictMode } from 'react';
/**
 * P1767: listening round polish. The number moves nothing, one possible listener is picked, idle cards hide during a
 * round, End round lives in the header, and the 10/10 view ends without asking.
 */
import { PostRevealLiveSliders } from '@/app/pages/chat/call/ListeningRoundSections';
import { cleanup, fireEvent, render, renderHook, screen, within, act } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildTileListeningProps } from '@/app/components/calls/call-stage-listening';
import { CallTileView } from '@/app/components/calls/call-tile';
import { useCallListeningWiring, useRestorePanelAfterRound } from '@/app/components/calls/use-call-listening-wiring';
import { recallCallPanel, rememberCallPanel } from '@/app/components/calls/call-panel-memory';
import type { ScreenModel } from '@/app/components/calls/call-screen-model';
import { FreeModeSuccess } from '@/app/components/partners/free-mode-success';
import { ComprehensionRatingCard } from '@/app/components/shared/comprehension-rating-card';
import { soleOptedInOther } from '@/app/hooks/listening-partners';
import { useListeningGame, type ListeningGameState } from '@/app/hooks/use-listening-game';
import { ListeningGameContext } from '@/app/pages/chat/call/ListeningGameContext';
import { ListeningDraftPanel } from '@/app/pages/chat/call/ListeningDraftPanel';
import { PointListeningResult } from '@/app/pages/chat/call/PointListeningResult';
import { ListeningRoundThreadView } from '@/app/pages/chat/call/ListeningRoundThreadView';
import type { CallContextValue } from '@/app/contexts/call-context';
import type { CallTile } from '@/lib/calls/use-call';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import type { ListeningCheck, ListeningRound } from '@/app/data/call-listening-types';

const h = vi.hoisted(() => ({ optedIn: new Set<string>() }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn(), functions: { invoke: vi.fn() } } }));
vi.mock('@/lib/calls/listening-bell', () => ({ primeListeningBell: vi.fn() }));
vi.mock('@/app/hooks/use-listening-roster', () => ({
  useListeningRoster: () => ({ selfOptedIn: true, isHost: false, hostId: null, optedInIds: h.optedIn, rosterLoaded: true, selfRoomMemberId: null, optInFromCall: vi.fn(), setOptInChoice: vi.fn() }),
}));
vi.mock('@/app/hooks/use-listening-actions', () => ({ useListeningActions: () => ({}) }));
vi.mock('@/app/hooks/use-listening-sync', () => ({
  useRingFeedback: () => ({ ringingUserId: null, seenRingSeq: { current: 0 }, triggerRingFeedback: vi.fn() }),
  useListeningRefs: () => ({}),
  useListeningLoader: () => ({ loadState: vi.fn(), flushPendingSlider: vi.fn() }),
  useListeningRealtimeSync: () => undefined,
}));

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
const tileProps = (id: string, game: ListeningGameState, viewer = 'u1', participantIds: string[] = ['u1', 'u2']) =>
  buildTileListeningProps(tile(id), game, viewer, {}, false, { participantIds });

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

const HEADER_END = () => within(screen.getByTestId('listening-panel-header')).queryByTestId('listening-end-round-button');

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

describe('P1767: founder notes on the draft and the tiles', () => {
  it('the picked listener has no "Listener: name" line; the question names them', async () => {
    render(<ListeningDraftPanel conversationId="conv1" userId="u1" tiles={['u1', 'u2', 'u3'].map(tile)} authorNames={{ u2: 'Tessa' }} game={makeGame({ drafting: true, draftPartnerId: 'u2' })} />);
    expect(await screen.findByTestId('listening-draft-rating')).toHaveTextContent('Tessa');
    expect(screen.queryByText(/Listener:/)).toBeNull();
    expect(screen.queryByTestId('listening-draft-choose-hint')).toBeNull();
  });

  it('"Add a point or story" is blue-bordered (it is optional) and centred', async () => {
    render(<ListeningDraftPanel conversationId="conv1" userId="u1" tiles={['u1', 'u2'].map(tile)} authorNames={{ u2: 'Tessa' }} game={makeGame({ drafting: true, draftPartnerId: 'u2' })} />);
    const add = await screen.findByTestId('listening-topic-open');
    expect(add.className).not.toContain('bg-blue-600');
    expect(add.className).toContain('border-blue');
    expect(add.className).toContain('mx-auto');
  });

  it('"Select as listener" stands out until somebody is picked, then steps back, and the pick says so', () => {
    const at = (draftPartnerId: string | null, id: string) => buildTileListeningProps(tile(id), makeGame({ drafting: true, draftPartnerId, optedInIds: new Set(['u1', 'u2', 'u3']) }), 'u1', {}, false, { participantIds: ['u1', 'u2', 'u3'] });
    const show = (picked: string | null, id: string) => render(<CallTileView tile={tile(id)} speakingLabel="Speaking" mutedLabel="Muted" listening={at(picked, id)} />);
    const a = show(null, 'u3');
    expect(screen.getByRole('button', { name: /^Select as listener: / }).className).toContain('ring-4');
    expect(screen.getByTestId('tile-select-partner-badge').className).toContain('ring-white');
    expect(screen.getByTestId('tile-choose-dim')).toBeInTheDocument();
    a.unmount();
    const b = show('u2', 'u3');
    expect(screen.getByTestId('tile-select-partner-badge')).toHaveTextContent('Select as listener');
    expect(screen.getByTestId('tile-select-partner-badge').className).not.toContain('ring-white');
    expect(screen.getByTestId('tile-select-partner-badge').className).toContain('bg-blue-950');
    expect(screen.queryByTestId('tile-choose-dim')).toBeNull();
    b.unmount();
    const gone = show('u9', 'u3'); // the picked person left or opted out: choosing again
    expect(screen.getByTestId('tile-choose-dim')).toBeInTheDocument();
    gone.unmount();
    show('u2', 'u2');
    expect(screen.getByRole('button', { name: /^Selected as listener: / })).toBeInTheDocument();
    expect(screen.getByTestId('tile-select-partner-badge')).toHaveTextContent('Selected as listener');
  });

  it('tapping the picked listener takes the pick back; tapping someone else switches', () => {
    const game = makeGame({ drafting: true, draftPartnerId: 'u2', optedInIds: new Set(['u1', 'u2', 'u3']) });
    tileProps('u2', game, 'u1', ['u1', 'u2', 'u3'])!.onSelectPartner!();
    expect(game.selectDraftPartner).toHaveBeenLastCalledWith(null);
    tileProps('u3', game, 'u1', ['u1', 'u2', 'u3'])!.onSelectPartner!();
    expect(game.selectDraftPartner).toHaveBeenLastCalledWith('u3');
  });

  it('"Request to listen" and "Principle ✓" are blue', () => {
    const own = buildTileListeningProps(tile('u1'), makeGame({ optedInIds: new Set(['u1', 'u2']) }), 'u1', {}, false, { participantIds: ['u1', 'u2'], onReviewPrinciple: vi.fn() });
    render(<CallTileView tile={tile('u1')} speakingLabel="Speaking" mutedLabel="Muted" listening={own} />);
    expect(screen.getByTestId('tile-pull-up-cue').className).toContain('bg-blue-600');
    expect(screen.getByTestId('tile-review-principle').className).toContain('bg-blue-900');
  });
});

describe('P1767 item 2: one possible listener is picked', () => {
  it('counts people in this call, each once, never yourself', () => {
    const opted = new Set(['u1', 'u2', 'u9']);
    expect(soleOptedInOther(opted, 'u1', ['u1', 'u2', 'u2', 'u3'])).toBe('u2');
    expect(soleOptedInOther(opted, 'u1', ['u1', 'u2', 'u9'])).toBeNull();
    expect(soleOptedInOther(opted, 'u1', ['u1', 'u3'])).toBeNull();
  });

  it('the strap picks the only other opted-in person, and picks nobody when there are two', () => {
    const game = makeGame({ optedInIds: new Set(['u1', 'u2', 'u3']) });
    tileProps('u1', game, 'u1', ['u1', 'u2'])!.onSlideUp!();
    expect(game.openDraft).toHaveBeenCalledWith({ partnerId: 'u2' });
    vi.mocked(game.openDraft).mockClear();
    tileProps('u1', game, 'u1', ['u1', 'u2', 'u3'])!.onSlideUp!();
    expect(game.openDraft).toHaveBeenCalledWith();
  });

  const hook = (onOpenDraftPanel = vi.fn()) => ({
    onOpenDraftPanel,
    ...renderHook(() => useListeningGame({ conversationId: 'c', eventId: 'ev1', inCall: true, userId: 'u1', userName: 'Elif', authorNames: {}, onOpenDraftPanel })),
  });

  it('a point card picks the only other opted-in person in the call and opens the panel on it', () => {
    h.optedIn = new Set(['u1', 'u2', 'u9']);
    const { result, onOpenDraftPanel } = hook();
    act(() => result.current.startFromPoint('p1', ['u1', 'u2', 'u3']));
    expect(result.current.draftPartnerId).toBe('u2');
    expect(result.current.draftPointId).toBe('p1');
    expect(onOpenDraftPanel).toHaveBeenCalledTimes(1);
  });

  it('a point card with two possible listeners picks nobody', () => {
    h.optedIn = new Set(['u1', 'u2', 'u3']);
    const { result, onOpenDraftPanel } = hook();
    act(() => result.current.startFromPoint('p1', ['u1', 'u2', 'u3']));
    expect(result.current.draftPartnerId).toBeNull();
    expect(onOpenDraftPanel).not.toHaveBeenCalled();
  });

  it('a point started from an open draft keeps the listener already picked', () => {
    h.optedIn = new Set(['u1', 'u2']);
    const { result } = hook();
    act(() => result.current.openDraft({ partnerId: 'u7' }));
    act(() => result.current.startFromPoint('p1', ['u1', 'u2']));
    expect(result.current.draftPartnerId).toBe('u7');
    expect(result.current.draftPointId).toBe('p1');
  });

  it('the picked sole person\'s tile is no button and has no chip; a third opted-in person brings the picker back', () => {
    const game = makeGame({ optedInIds: new Set(['u1', 'u2']), drafting: true, draftPartnerId: 'u2' });
    expect(tileProps('u2', game)).toMatchObject({ canSelectAsPartner: false, isSelectedPartner: false });
    const three = makeGame({ optedInIds: new Set(['u1', 'u2', 'u3']), drafting: true, draftPartnerId: 'u2' });
    expect(tileProps('u2', three, 'u1', ['u1', 'u2', 'u3'])).toMatchObject({ canSelectAsPartner: true, isSelectedPartner: true });
    expect(tileProps('u3', three, 'u1', ['u1', 'u2', 'u3'])).toMatchObject({ canSelectAsPartner: true, isSelectedPartner: false });
  });
});

describe('P1767 item 3: idle cards hide while a round runs', () => {
  const opted = new Set(['u1', 'u2', 'u3']);
  const show = (id: string, game: ListeningGameState, viewer: string) =>
    render(<CallTileView tile={tile(id)} speakingLabel="Speaking" mutedLabel="Muted" listening={tileProps(id, game, viewer, ['u1', 'u2', 'u3'])} />);

  it('someone outside the round: no card, also on their own screen, where the bell and Principle stay', () => {
    const round = makeRound();
    const game = makeGame({ optedInIds: opted, openRound: round, activeRound: round });
    const others = show('u3', game, 'u1');
    expect(others.container.querySelector('[data-card-state]')).toHaveAttribute('data-card-state', 'none');
    expect(screen.queryByTestId('tile-card-down')).toBeNull();
    others.unmount();
    const own = tileProps('u3', game, 'u3', ['u1', 'u2', 'u3'])!;
    expect(own).toMatchObject({ hasCard: true, hideIdleCard: true });
    expect(own.ringAction).not.toBeNull();
    const mine = show('u3', game, 'u3');
    expect(mine.container.querySelector('[data-card-state]')).toHaveAttribute('data-card-state', 'none');
    expect(screen.queryByTestId('tile-card-down')).toBeNull();
    expect(screen.getByTestId('tile-ring')).toBeInTheDocument();
  });

  it('the pair keep their cards', () => {
    const round = makeRound();
    const game = makeGame({ optedInIds: opted, openRound: round, activeRound: round });
    show('u1', game, 'u3');
    expect(screen.getByTestId('role-card-speaker')).toBeInTheDocument();
    cleanup();
    show('u2', game, 'u3');
    expect(screen.getByTestId('role-card-listener')).toBeInTheDocument();
  });

  it('a pending request hides nothing, and cards are back when the round is over', () => {
    const pending = makeRound({ status: 'pending' });
    const a = show('u3', makeGame({ optedInIds: opted, openRound: pending, activeRound: null }), 'u1');
    expect(a.container.querySelector('[data-card-state]')).toHaveAttribute('data-card-state', 'down');
    expect(screen.getByTestId('tile-card-down')).toBeInTheDocument();
    a.unmount();
    const b = show('u3', makeGame({ optedInIds: opted }), 'u1');
    expect(b.container.querySelector('[data-card-state]')).toHaveAttribute('data-card-state', 'down');
    expect(screen.getByTestId('tile-card-down')).toBeInTheDocument();
  });
});

describe('P1767 item 4: End round lives in the header', () => {
  const unrevealed = makeCheck({ listenerAnswered: false, revealedAt: null });
  it.each([
    ['Speaker waiting for the answer', 'u1', false, unrevealed, {}, true],
    ['Listener who has not answered', 'u2', false, unrevealed, {}, false],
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
    expect(HEADER_END() !== null).toBe(shown);
    expect(screen.queryAllByRole('button', { name: 'End round' })).toHaveLength(shown ? 1 : 0);
  });

  it.each([['Speaker', 'u1'], ['Listener', 'u2']])('%s at 10/10: one End round, in the success view, the main button', (_label, viewerId) => {
    render(<Panel viewerId={viewerId} game={gameFor(makeRound({ speakerSlider: 10, listenerSlider: 10 }), makeCheck())} />);
    expect(HEADER_END()).toBeNull();
    const all = screen.getAllByRole('button', { name: 'End round' });
    expect(all).toHaveLength(1);
    expect(screen.getByTestId('listening-verified-10')).toContainElement(all[0]!);
    expect(all[0]!.className).toContain('bg-blue-600');
  });

  it('the 10/10 view offers only End round, which cannot be pressed twice', () => {
    const game = gameFor(makeRound({ speakerSlider: 10, listenerSlider: 10 }), makeCheck());
    render(<Panel game={{ ...game, busyAction: 'end' } as ListeningGameState} />);
    expect(screen.getByTestId('listening-end-round-main')).toBeDisabled();
    expect(within(screen.getByTestId('listening-verified-10')).getAllByRole('button')).toHaveLength(1);
  });

  it('a phone held sideways: one End round, filled, in the header, and it ends at once', () => {
    const original = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q === '(max-height: 500px)', media: q, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
    try {
      const game = gameFor(makeRound({ speakerSlider: 10, listenerSlider: 10 }), makeCheck());
      render(<Panel game={game} />);
      expect(screen.queryByTestId('listening-end-round-main')).toBeNull();
      expect(screen.getAllByRole('button', { name: 'End round' })).toEqual([HEADER_END()]);
      expect(HEADER_END()!.className).toContain('bg-blue-600');
      fireEvent.click(HEADER_END()!);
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
    fireEvent.click(HEADER_END()!);
    const onWindow = vi.fn((e: KeyboardEvent) => e.defaultPrevented);
    window.addEventListener('keydown', onWindow);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    window.removeEventListener('keydown', onWindow);
    expect(onWindow).toHaveReturnedWith(true);
    expect(screen.queryByTestId('listening-end-confirm')).toBeNull();
  });

  it('pressing the header button again while the question is open closes it and ends nothing', () => {
    const game = gameFor(makeRound({ speakerSlider: 6, listenerSlider: 5 }), makeCheck());
    render(<Panel game={game} />);
    fireEvent.click(HEADER_END()!);
    expect(HEADER_END()).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(HEADER_END()!);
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

describe('P1767: the point gives way to the good news', () => {
  it('the point shows during the round and not at 10/10', () => {
    const base = { check1: makeCheck(), viewerId: 'u1', nameOf: (id: string) => id, onQueueSlider: vi.fn(), onCommitSlider: vi.fn(), ending: false, topic: <p>the point</p> };
    const view = render(<PostRevealLiveSliders {...base} round={makeRound({ speakerSlider: 7, listenerSlider: 8 })} />);
    expect(screen.getByText('the point')).toBeInTheDocument();
    view.unmount();
    render(<PostRevealLiveSliders {...base} round={makeRound({ speakerSlider: 10, listenerSlider: 10 })} />);
    expect(screen.getByTestId('listening-verified-10')).toBeInTheDocument();
    expect(screen.queryByText('the point')).toBeNull();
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

  it('the strap ends at once only for the round whose 10/10 view is on screen', () => {
    const shown = gameFor(ten, makeCheck(), { successShownFor: 'r1' } as Partial<ListeningGameState>);
    tileProps('u1', shown)!.onSlideDown!();
    expect(shown.endRound).toHaveBeenCalledWith('r1');
    expect(shown.askEndRound).not.toHaveBeenCalled();
    for (const successShownFor of [null, 'other-round']) {
      const asks = gameFor(ten, makeCheck(), { successShownFor } as Partial<ListeningGameState>);
      tileProps('u1', asks)!.onSlideDown!();
      expect(asks.endRound).not.toHaveBeenCalled();
      expect(asks.askEndRound).toHaveBeenCalledWith('r1');
    }
  });

  it('a host watching a 10/10 is asked, and reports nothing', () => {
    const noteSuccessShown = vi.fn();
    const game = gameFor(ten, makeCheck(), { isHost: true, noteSuccessShown } as Partial<ListeningGameState>);
    render(<Panel game={game} viewerId="u3" />);
    fireEvent.click(HEADER_END()!);
    expect(screen.getByTestId('listening-end-confirm')).toBeInTheDocument();
    expect(game.endRound).not.toHaveBeenCalled();
    expect(noteSuccessShown).not.toHaveBeenCalledWith('r1');
  });

  it('back below 10/10 it asks again', () => {
    const game = gameFor(ten, makeCheck());
    const view = render(<Panel game={game} />);
    view.rerender(<Panel game={gameFor({ ...ten, listenerSlider: 9 }, makeCheck())} />);
    fireEvent.click(HEADER_END()!);
    expect(screen.getByTestId('listening-end-confirm')).toBeInTheDocument();
  });
});

describe('P1767 review: the two problems found', () => {
  const ten = makeRound({ speakerSlider: 10, listenerSlider: 10 });
  const nine = makeRound({ speakerSlider: 10, listenerSlider: 9 });

  it('a 10/10 arriving under an open question is not reported, so the strap does not end the round; answering it is', () => {
    const noteSuccessShown = vi.fn();
    const o = { noteSuccessShown } as Partial<ListeningGameState>;
    const view = render(<Panel game={gameFor(nine, makeCheck(), o)} />);
    fireEvent.click(HEADER_END()!);
    view.rerender(<Panel game={gameFor(ten, makeCheck(), o)} />);
    expect(screen.getByTestId('listening-end-confirm')).toBeInTheDocument();
    expect(screen.getByTestId('listening-verified-10')).toBeInTheDocument();
    expect(noteSuccessShown).not.toHaveBeenCalledWith('r1');
    fireEvent.click(screen.getByTestId('listening-end-confirm-no'));
    expect(noteSuccessShown).toHaveBeenLastCalledWith('r1');
  });

  it('the same with a question opened by the strap', () => {
    const noteSuccessShown = vi.fn();
    render(<Panel game={gameFor(ten, makeCheck(), { noteSuccessShown, endAskedFor: 'r1' } as Partial<ListeningGameState>)} />);
    expect(screen.getByTestId('listening-end-confirm')).toBeInTheDocument();
    expect(noteSuccessShown).not.toHaveBeenCalledWith('r1');
  });

  const Draft = ({ opted, partner = 'u2' }: { opted: string[]; partner?: string }) => (
    <ListeningDraftPanel conversationId="conv1" userId="u1" tiles={[tile('u1'), tile('u2'), tile('u3')]} authorNames={{ u2: 'Tessa', u3: 'Hana' }}
      game={makeGame({ drafting: true, draftPartnerId: partner, optedInIds: new Set(opted) })} />
  );
  const searching = () => screen.queryByTestId('listening-topic-sheet') !== null;

  it('the listener leaving while the point list is open frees the panel, and the next listener gets a working form', async () => {
    const view = render(<Draft opted={['u1', 'u2', 'u3']} />);
    await act(async () => { fireEvent.click(screen.getByTestId('listening-topic-open')); });
    expect(searching()).toBe(true);
    await act(async () => { view.rerender(<Draft opted={['u1', 'u3']} />); });
    expect(searching()).toBe(false);
    await act(async () => { view.rerender(<Draft opted={['u1', 'u3']} partner="u3" />); });
    expect(searching()).toBe(false);
    expect(screen.getByTestId('listening-draft-rating').className).not.toContain('max-md:hidden');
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

  const wire = (ids: string[]) => renderHook(() => useCallListeningWiring({
    ctx: { call: { tiles: ids.map(tile), status: 'in-call' } } as unknown as CallContextValue,
    model: { conversationId: 'conv1', chat: { event: { id: 'ev1' } } } as unknown as ScreenModel,
    isEventCall: true, userId: 'u1', authors: AUTHORS, chatOpen: false, setChatOpen: vi.fn(), panelKey: 'k1',
  }));

  it('P1775: in a DM or group call, Publish keeps the person in the call: the Mirror closes and the call\'s chat shows', () => {
    const closeMirror = vi.fn();
    const setChatOpen = vi.fn();
    const { result } = renderHook(() => useCallListeningWiring({
      ctx: { call: { tiles: ['u1', 'u2'].map(tile), status: 'in-call' } } as unknown as CallContextValue,
      model: { conversationId: 'conv-dm', chat: {} } as unknown as ScreenModel,
      isEventCall: false, userId: 'u1', authors: AUTHORS, chatOpen: false, setChatOpen, panelKey: 'k-dm', closeMirror,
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
      isEventCall: false, userId: 'u1', authors: AUTHORS, chatOpen: true, setChatOpen: vi.fn(), panelKey: 'k-mem', closeMirror: vi.fn(),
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
      isEventCall: false, userId: 'u1', authors: AUTHORS, chatOpen: false, setChatOpen: vi.fn(), panelKey: 'k-status', closeMirror: vi.fn(),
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
      isEventCall: false, userId: 'u1', authors: AUTHORS, chatOpen: false, setChatOpen: vi.fn(), panelKey: 'k-strict', closeMirror: vi.fn(),
    }), { wrapper: StrictMode });
    let handled = false;
    act(() => { handled = result.current.listeningCtxValue.onPublishedInCall!({ conversationId: 'conv-dm', threadRootId: null }); });
    expect(handled).toBe(true);
  });

  it('P1775: a call that is ending hands the publish to the chat page (no in-call handler)', () => {
    const { result } = renderHook(() => useCallListeningWiring({
      ctx: { call: { tiles: ['u1', 'u2'].map(tile), status: 'leaving' } } as unknown as CallContextValue,
      model: { conversationId: 'conv-dm', chat: {} } as unknown as ScreenModel,
      isEventCall: false, userId: 'u1', authors: AUTHORS, chatOpen: false, setChatOpen: vi.fn(), panelKey: 'k-leaving',
    }));
    expect(result.current.listeningCtxValue.onPublishedInCall).toBeUndefined();
  });

  it('P1775: an event call still keeps the person in the call after Publish', () => {
    const { result } = wire(['u1', 'u2']);
    expect(result.current.listeningCtxValue.onPublishedInCall).toBeTypeOf('function');
  });

  it('starting from a point card, through the call\'s own wiring, picks the only person here who opted in', () => {
    h.optedIn = new Set(['u1', 'u2', 'u9']);
    const { result } = wire(['u1', 'u2', 'u3']);
    act(() => result.current.listeningCtxValue.startFromPoint('pt1'));
    expect(result.current.listening.draftPartnerId).toBe('u2');
    expect(result.current.listening.draftPointId).toBe('pt1');
  });

  it('control: two opted in here, nobody is picked', () => {
    h.optedIn = new Set(['u1', 'u2', 'u3']);
    const { result } = wire(['u1', 'u2', 'u3']);
    act(() => result.current.listeningCtxValue.startFromPoint('pt1'));
    expect(result.current.listening.drafting).toBe(true);
    expect(result.current.listening.draftPartnerId).toBeNull();
  });

  it('the picked person opting out mid-draft: nobody else is picked', () => {
    h.optedIn = new Set(['u1', 'u2']);
    const { result, rerender } = wire(['u1', 'u2', 'u3']);
    act(() => result.current.listeningCtxValue.startFromPoint('pt1'));
    expect(result.current.listening.draftPartnerId).toBe('u2');
    h.optedIn = new Set(['u1', 'u3']);
    rerender();
    // As after a hand-made pick today: the pick is kept as it was, and the panel says who is missing.
    expect(result.current.listening.draftPartnerId).toBe('u2');
    render(<ListeningDraftPanel conversationId="conv1" userId="u1" tiles={['u1', 'u2', 'u3'].map(tile)} authorNames={{ u2: 'Tessa', u3: 'Hana' }} game={makeGame({ ...result.current.listening, optedInIds: h.optedIn })} />);
    expect(screen.getByTestId('listening-draft-choose-hint')).toBeInTheDocument();
    expect(screen.queryByTestId('listening-draft-rating')).toBeNull();
  });

  it('the point card\'s own button, through the call\'s wiring, opens the draft on the point with the listener picked', () => {
    h.optedIn = new Set(['u1', 'u2']);
    const { result } = wire(['u1', 'u2', 'u3']);
    const card = render(<PointListeningResult pointId="pt1" summaries={[]} canStartRound onStartRound={() => result.current.listeningCtxValue.startFromPoint('pt1')} />);
    fireEvent.click(screen.getByTestId('point-start-listening-pt1'));
    card.unmount();
    expect(result.current.listening).toMatchObject({ drafting: true, draftPartnerId: 'u2', draftPointId: 'pt1' });
    render(<ListeningDraftPanel conversationId="conv1" userId="u1" tiles={['u1', 'u2', 'u3'].map(tile)} authorNames={{ u2: 'Tessa' }} game={makeGame({ ...result.current.listening, optedInIds: h.optedIn })} />);
    expect(screen.getByTestId('listening-draft-rating')).toBeInTheDocument();
    expect(screen.queryByTestId('listening-draft-partners')).toBeNull();
  });

  it('the Speaker\'s draft sends the number picked, once', () => {
    const submitDraftStart = vi.fn().mockResolvedValue(undefined);
    render(<ListeningDraftPanel conversationId="conv1" userId="u1" tiles={['u1', 'u2'].map(tile)} authorNames={{ u2: 'Tessa' }} game={makeGame({ drafting: true, draftPartnerId: 'u2', submitDraftStart })} />);
    const submit = within(screen.getByTestId('listening-draft-rating')).getByRole('button', { name: /submit/i });
    fireEvent.click(submit);
    expect(submitDraftStart).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole('slider'), { key: 'ArrowRight' });
    fireEvent.click(submit);
    expect(submitDraftStart).toHaveBeenCalledTimes(1);
    expect(submitDraftStart).toHaveBeenCalledWith(6);
  });

  it('the strap pulled while the question is open over a fresh 10/10 ends nothing and keeps the question', () => {
    const endRound = vi.fn().mockResolvedValue(undefined);
    const live = { current: null as ListeningGameState | null };
    function Call({ round }: { round: ListeningRound }) {
      const [shown, setShown] = useState<string | null>(null);
      const [asked, setAsked] = useState<string | null>(null);
      const game = gameFor(round, makeCheck(), { successShownFor: shown, noteSuccessShown: setShown, endAskedFor: asked, askEndRound: setAsked, dismissEndAsk: () => setAsked(null), endRound } as Partial<ListeningGameState>);
      live.current = game;
      return <Panel game={game} />;
    }
    const pull = () => act(() => tileProps('u1', live.current!)!.onSlideDown!());
    const view = render(<Call round={makeRound({ speakerSlider: 10, listenerSlider: 9 })} />);
    fireEvent.click(HEADER_END()!);
    view.rerender(<Call round={makeRound({ speakerSlider: 10, listenerSlider: 10 })} />);
    pull();
    expect(endRound).not.toHaveBeenCalled();
    expect(screen.getByTestId('listening-end-confirm')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('listening-end-confirm-no'));
    pull();
    expect(endRound).toHaveBeenCalledWith('r1');
  });
});
