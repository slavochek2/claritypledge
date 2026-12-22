/**
 * P1725 review 28: per-room roundsLoaded, panel restore re-seeding, end-question focus, confirmation buttons, tile icons and name row.
 */
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useRestorePanelAfterRound } from '@/app/components/calls/use-round-panel';
import { OptInMark } from '@/app/components/calls/call-tile-principle';
import { CallTileView } from '@/app/components/calls/call-tile';
import type { CallTileListeningProps } from '@/app/components/calls/call-stage-listening';
import { ListeningRoundThreadView } from '@/app/pages/chat/call/ListeningRoundThreadView';
import { EndRoundButton, EndRoundQuestion } from '@/app/pages/chat/call/ListeningEndRound';
import { ListeningGameContext } from '@/app/pages/chat/call/ListeningGameContext';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { useListeningGame, type ListeningGameState } from '@/app/hooks/use-listening-game';
import type { CallTile } from '@/lib/calls/use-call';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import type { ListeningCheck, ListeningRound } from '@/app/data/call-listening-types';

const h = vi.hoisted(() => ({ loaded: { current: null as null | (() => void) } }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn(), functions: { invoke: vi.fn() } } }));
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
    cancelRound: noop(), ring: noop(), submitRating: noop(), queueSliderValue: vi.fn(), commitSliderValue: noop(),
    endRound: noop(), askEndRound: vi.fn(), dismissEndAsk: vi.fn(), refresh: noop(),
    ...overrides,
  } as unknown as ListeningGameState;
}

function Stateful({ round, check1, viewerId }: { round: ListeningRound; check1: ListeningCheck; viewerId: string }) {
  const [asked, setAsked] = useState<string | null>(null);
  const game = makeGame({
    openRound: round, activeRound: round, rounds: [round], checksByRound: new Map([['r1', [check1]]]),
    endAskedFor: asked, askEndRound: (id: string) => setAsked(id), dismissEndAsk: () => setAsked(null),
  } as Partial<ListeningGameState>);
  return (
    <ListeningGameContext.Provider value={{ game, openThreadInCall: vi.fn(), startFromPoint: vi.fn() }}>
      <ListeningRoundThreadView conversationId="conv1" rootId="root1" viewerId={viewerId} authors={AUTHORS} onBackToChat={vi.fn()} />
    </ListeningGameContext.Provider>
  );
}

describe('roundsLoaded per room', () => {
  type Props = { conversationId: string; inCall: boolean };
  const input = ({ conversationId, inCall }: Props) => ({ conversationId, eventId: 'ev1', inCall, userId: 'u1', userName: 'Elif', authorNames: {} });

  it('Review 28: leaving the room (disabled) unloads it, and coming back to the same room waits for its own load', () => {
    const { result, rerender } = renderHook((p: Props) => useListeningGame(input(p)), { initialProps: { conversationId: 'convA', inCall: true } });
    act(() => h.loaded.current?.());
    expect(result.current.roundsLoaded).toBe(true);
    rerender({ conversationId: 'convA', inCall: false });
    expect(result.current.roundsLoaded).toBe(false);
    rerender({ conversationId: 'convA', inCall: true });
    expect(result.current.roundsLoaded).toBe(false);
    act(() => h.loaded.current?.());
    expect(result.current.roundsLoaded).toBe(true);
  });

  it('Review 28: a late load for room A does not overwrite room B that already loaded', () => {
    const { result, rerender } = renderHook((p: Props) => useListeningGame(input(p)), { initialProps: { conversationId: 'convA', inCall: true } });
    const lateForA = h.loaded.current!;
    rerender({ conversationId: 'convB', inCall: true });
    act(() => h.loaded.current?.());
    expect(result.current.roundsLoaded).toBe(true);
    act(() => lateForA());
    expect(result.current.roundsLoaded).toBe(true);
  });

  it('Review 28: no render ever shows a room as loaded before that room\'s own load, across an A to B switch', () => {
    const seen: { room: string; loaded: boolean }[] = [];
    const { rerender } = renderHook((p: Props) => {
      const game = useListeningGame(input(p));
      seen.push({ room: p.conversationId, loaded: game.roundsLoaded });
      return game;
    }, { initialProps: { conversationId: 'convA', inCall: true } });
    act(() => h.loaded.current?.());
    expect(seen.some((s) => s.room === 'convA' && s.loaded)).toBe(true);
    rerender({ conversationId: 'convB', inCall: true });
    expect(seen.filter((s) => s.room === 'convB').length).toBeGreaterThan(0);
    expect(seen.filter((s) => s.room === 'convB' && s.loaded)).toHaveLength(0);
    act(() => h.loaded.current?.());
    expect(seen[seen.length - 1]).toEqual({ room: 'convB', loaded: true });
  });
});

describe('useRestorePanelAfterRound re-seeds when unloaded', () => {
  const setup = (initial: { loaded: boolean; inRound: boolean; other: boolean }, before: boolean | null) => {
    const setChatOpen = vi.fn();
    const setActiveThreadId = vi.fn();
    const beforeRound = { current: before };
    const hook = renderHook(
      ({ loaded, inRound, other }) => useRestorePanelAfterRound(inRound, beforeRound, setChatOpen, setActiveThreadId, loaded, other),
      { initialProps: initial },
    );
    return { setChatOpen, setActiveThreadId, beforeRound, hook };
  };

  it('Review 28: a room switch while a round was open does not count the new room\'s load as that round ending', () => {
    const { setChatOpen, setActiveThreadId, beforeRound, hook } = setup({ loaded: true, inRound: true, other: false }, false);
    hook.rerender({ loaded: false, inRound: false, other: false });
    beforeRound.current = null;
    hook.rerender({ loaded: true, inRound: false, other: false });
    expect(setActiveThreadId).not.toHaveBeenCalled();
    expect(setChatOpen).not.toHaveBeenCalled();
  });

  it('Review 28: after an unload the next read is a first read again, so a panel on another round is closed', () => {
    const { setChatOpen, setActiveThreadId, beforeRound, hook } = setup({ loaded: true, inRound: false, other: false }, null);
    hook.rerender({ loaded: false, inRound: false, other: false });
    beforeRound.current = true;
    hook.rerender({ loaded: true, inRound: true, other: true });
    expect(setActiveThreadId).toHaveBeenCalledWith(null);
    expect(setChatOpen).toHaveBeenCalledWith(true);
  });
});

describe('end question focus', () => {
  // Changed (P1767, P1857 D53): at 10/10 End round keeps its place at the bottom edge and ends without asking.
  it('Review 28, P1767: at 10/10 the one End round is at the bottom edge and ends at once', () => {
    render(<Stateful round={makeRound({ speakerSlider: 10, listenerSlider: 10 })} check1={makeCheck({ speakerRating: 10, listenerRating: 10 })} viewerId="u1" />);
    expect(screen.getAllByRole('button', { name: LISTENING_GAME_UI.endRound })).toHaveLength(1);
    fireEvent.click(within(screen.getByTestId('listening-round-footer')).getByRole('button', { name: LISTENING_GAME_UI.endRound }));
    expect(screen.queryByTestId('listening-end-confirm')).toBeNull();
  });

  it('Review 28: a Listener at 10 with the partner reaching 10 while the question is open keeps the question and focus on Keep going', () => {
    const below = makeRound({ speakerSlider: 5, listenerSlider: 10 });
    const check = makeCheck({ speakerRating: 5, listenerRating: 10 });
    const { rerender } = render(<Stateful round={below} check1={check} viewerId="u2" />);
    expect(screen.getByRole('slider')).toBeInTheDocument();
    const end = within(screen.getByTestId('listening-round-footer')).getByTestId('listening-end-round-button');
    end.focus();
    fireEvent.click(end);
    expect(document.activeElement).toBe(screen.getByTestId('listening-end-confirm-no'));
    rerender(<Stateful round={{ ...below, speakerSlider: 10 }} check1={check} viewerId="u2" />);
    expect(screen.getByTestId('listening-verified-10')).toBeInTheDocument();
    expect(screen.getByTestId('listening-end-confirm')).toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByTestId('listening-end-confirm-no'));
    expect(document.activeElement).not.toBe(document.body);
  });
});

describe('confirmation buttons', () => {
  const asking = () => render(<EndRoundQuestion busy={false} onDismiss={vi.fn()} onConfirm={vi.fn()} />);

  it('Review 28: End round comes before Keep going in the DOM, and the labels are the copy', () => {
    asking();
    const yes = screen.getByTestId('listening-end-confirm-yes');
    const no = screen.getByTestId('listening-end-confirm-no');
    expect(yes).toHaveTextContent(LISTENING_GAME_UI.endRound);
    expect(no).toHaveTextContent(LISTENING_GAME_UI.keepGoing);
    expect(yes.compareDocumentPosition(no) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('Review 28, D68, D112: Keep going is the ghost variant (no border); the idle End round is a blue text button, filled only at 10/10', () => {
    const { unmount } = asking();
    const no = screen.getByTestId('listening-end-confirm-no');
    expect(no.className).toContain('hover:bg-accent');
    expect(no.classList.contains('border')).toBe(false);
    unmount();
    // D68, D112: small blue text, at least 40 px to tap, no border and no fill.
    const view = render(<EndRoundButton asking={false} busy={false} onClick={vi.fn()} />);
    const idle = screen.getByTestId('listening-end-round-button');
    expect(idle.classList.contains('border')).toBe(false);
    expect(idle.className).toContain('text-blue-700');
    expect(idle.className).not.toContain('text-muted-foreground');
    expect(idle.className).toContain('h-10');
    expect(idle.className).not.toContain('bg-blue-600');
    view.unmount();
    // At 10/10 it is the filled button.
    render(<EndRoundButton asking={false} busy={false} main onClick={vi.fn()} />);
    const main = screen.getByTestId('listening-end-round-main');
    expect(main.className).toContain('bg-blue-600');
    expect(main.className).not.toContain('text-blue-700');
  });
});

// P1857 D11: the principle button became the opt-in mark after the name: one icon, a check once opted in, a cross before.
describe('opt-in mark icons', () => {
  it('Review 28: opted in shows one check icon, hidden from assistive tech', () => {
    render(<OptInMark optedIn onClick={vi.fn()} />);
    const svgs = screen.getByTestId('tile-review-principle').querySelectorAll('svg');
    expect(svgs).toHaveLength(1);
    expect(svgs[0]?.getAttribute('aria-hidden')).toBe('true');
    expect(svgs[0]?.getAttribute('class')).toContain('lucide-check');
  });

  // Changed by P1857 round 2, D21: words, with no icon (was a cross); round 3, D40: the word is "Undecided" (was "Opt in").
  // Round 8, D106: an icon again (a question mark). Round 11, D121: your own picture reads "Undecided" too.
  it('Review 28, P1857 D121: not opted in shows "Undecided" with a question mark, hidden from assistive tech', () => {
    render(<OptInMark optedIn={false} onClick={vi.fn()} />);
    const mark = screen.getByTestId('tile-review-principle');
    const svgs = mark.querySelectorAll('svg');
    expect(svgs).toHaveLength(1);
    expect(svgs[0]?.getAttribute('aria-hidden')).toBe('true');
    expect(svgs[0]?.getAttribute('class')).toContain('lucide-circle-help');
    expect(mark).toHaveTextContent(LISTENING_GAME_UI.undecidedMark);
  });
});

// P1857 D13: the role card stands in the picture's bottom-right corner on a desktop, so the name row stops short of it.
describe('tile name row', () => {
  it('Review 28: the name row stops short of the corner card (class-level: jsdom cannot lay out)', () => {
    const tile: CallTile = { identity: 'u2', name: 'Tessa', isLocal: false, isSpeaking: false, micMuted: false, video: null };
    const listening = { optedIn: true, isSelf: false, cardSide: 'speaker', isRinging: false, onReviewPrinciple: null, notice: null } as CallTileListeningProps;
    render(<CallTileView tile={tile} speakingLabel="Speaking now" mutedLabel="Muted" listening={listening} />);
    expect(screen.getByTestId('tile-role-card')).toBeInTheDocument();
    const row = screen.getByTestId('call-tile-name').closest('span.absolute') as HTMLElement;
    expect(row.className).toContain('max-w-[calc(44%-1rem)]');
  });
});
