/**
 * P1725 review 29: roundsLoaded counts visits, panel follows its key, end-question focus after a remount, confirmation column, name reserve.
 */
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useCallListeningWiring } from '@/app/components/calls/use-call-listening-wiring';
import { clearCallPanelMemory, recallCallPanel, rememberCallPanel } from '@/app/components/calls/call-panel-memory';
import type { CallContextValue } from '@/app/contexts/call-context';
import type { ScreenModel } from '@/app/components/calls/call-screen-model';
import { CallTileView } from '@/app/components/calls/call-tile';
import type { CallTileListeningProps } from '@/app/components/calls/call-stage-listening';
import { ListeningRoundThreadView } from '@/app/pages/chat/call/ListeningRoundThreadView';
import { EndRoundQuestion } from '@/app/pages/chat/call/ListeningEndRound';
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

afterEach(() => { cleanup(); clearCallPanelMemory(); vi.clearAllMocks(); });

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


describe('roundsLoaded counts visits', () => {
  type Props = { conversationId: string; inCall: boolean };
  const input = ({ conversationId, inCall }: Props) => ({ conversationId, eventId: 'ev1', inCall, userId: 'u1', userName: 'Elif', authorNames: {} });

  it('Review 29: A, B, back to A: the first visit\'s late load does not mark the second visit loaded', () => {
    const { result, rerender } = renderHook((p: Props) => useListeningGame(input(p)), { initialProps: { conversationId: 'convA', inCall: true } });
    const firstVisit = h.loaded.current!;
    act(() => firstVisit());
    expect(result.current.roundsLoaded).toBe(true);
    rerender({ conversationId: 'convB', inCall: true });
    rerender({ conversationId: 'convA', inCall: true });
    expect(result.current.roundsLoaded).toBe(false);
    act(() => firstVisit());
    expect(result.current.roundsLoaded).toBe(false);
    act(() => h.loaded.current?.());
    expect(result.current.roundsLoaded).toBe(true);
  });
});

describe('call panel follows its key', () => {
  const ctx = { call: { tiles: [], status: 'connected' } } as unknown as CallContextValue;
  const model = { conversationId: 'conv1', chat: null } as unknown as ScreenModel;
  const harness = (initialKey: string, setChatOpenSpy = vi.fn()) => {
    const hook = renderHook(({ panelKey }: { panelKey: string }) => {
      const [chatOpen, setChatOpen] = useState(true);
      const wrapped = (o: boolean) => { setChatOpenSpy(o); setChatOpen(o); };
      const wiring = useCallListeningWiring({ ctx, model, isEventCall: false, isDesktop: true, userId: 'u1', chatOpen, setChatOpen: wrapped, panelKey });
      return { wiring, chatOpen };
    }, { initialProps: { panelKey: initialKey } });
    return { hook, setChatOpenSpy };
  };

  it('Review 29: a key that only gained its start time is the same call, so the open panel and thread stay', () => {
    rememberCallPanel('c1:', { chatOpen: true, activeThreadId: 't1', beforeRound: null });
    const { hook, setChatOpenSpy } = harness('c1:');
    expect(hook.result.current.wiring.activeThreadId).toBe('t1');
    hook.rerender({ panelKey: 'c1:2026-01-01T00:00:00Z' });
    expect(setChatOpenSpy).not.toHaveBeenCalled();
    expect(hook.result.current.chatOpen).toBe(true);
    expect(hook.result.current.wiring.activeThreadId).toBe('t1');
  });

  it('Review 29: a different call with no memory keeps the panel open (P1711) but drops the old call\'s round thread', () => {
    // Review 29: P1711 keeps an open chat panel open across a change of chat; only the old call's thread goes.
    rememberCallPanel('c1:t1', { chatOpen: true, activeThreadId: 't1', beforeRound: null });
    const { hook, setChatOpenSpy } = harness('c1:t1');
    hook.rerender({ panelKey: 'c2:t2' });
    expect(setChatOpenSpy).not.toHaveBeenCalled();
    expect(hook.result.current.chatOpen).toBe(true);
    expect(hook.result.current.wiring.activeThreadId).toBeNull();
  });

  it('Review 29: a key with a remembered panel takes it, and the remembered entry is not overwritten by the old state', () => {
    rememberCallPanel('c1:t1', { chatOpen: false, activeThreadId: 'old', beforeRound: null });
    const { hook } = harness('c1:t1');
    // Seed after the first render: rememberCallPanel prunes the same chat's other entries, so seed a different chat.
    rememberCallPanel('c2:t2', { chatOpen: true, activeThreadId: 'remembered', beforeRound: true });
    hook.rerender({ panelKey: 'c2:t2' });
    expect(hook.result.current.chatOpen).toBe(true);
    expect(hook.result.current.wiring.activeThreadId).toBe('remembered');
    expect(recallCallPanel('c2:t2')).toEqual({ chatOpen: true, activeThreadId: 'remembered', beforeRound: true });
  });
});

describe('end question dismissal after a remount', () => {
  it('Review 29: question opened mid-round, partner reaches 10, Keep going puts focus on the 10/10 End round', () => {
    const below = makeRound({ speakerSlider: 5, listenerSlider: 10 });
    const check = makeCheck({ speakerRating: 5, listenerRating: 10 });
    const { rerender } = render(<Stateful round={below} check1={check} viewerId="u2" />);
    const end = within(screen.getByTestId('listening-round-footer')).getByTestId('listening-end-round-button');
    end.focus();
    fireEvent.click(end);
    rerender(<Stateful round={{ ...below, speakerSlider: 10 }} check1={check} viewerId="u2" />);
    expect(screen.getByTestId('listening-end-confirm')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('listening-end-confirm-no'));
    expect(screen.queryByTestId('listening-end-confirm')).not.toBeInTheDocument();
    const successEnd = within(screen.getByTestId('listening-round-footer')).getByTestId('listening-end-round-main');
    expect(document.activeElement).toBe(successEnd);
    expect(document.activeElement).not.toBe(document.body);
  });
});

describe('confirmation buttons are one column', () => {
  it('Review 29: End round sits first in a flex-col container with no row layout at any width', () => {
    render(<EndRoundQuestion busy={false} onDismiss={vi.fn()} onConfirm={vi.fn()} />);
    const yes = screen.getByTestId('listening-end-confirm-yes');
    const box = yes.parentElement!;
    expect(box.classList.contains('flex-col')).toBe(true);
    expect(box.className).not.toContain('sm:flex-row-reverse');
    expect(box.className).not.toContain('sm:flex-row');
    expect(box.firstElementChild).toBe(yes);
    expect(yes).toHaveTextContent(LISTENING_GAME_UI.endRound);
  });
});

// P1857 D13: the name row keeps its full width until a role card stands in the corner, then stops short of it. A phone's
// card sits beside the picture (card="none"), so the name never has to give way there.
describe('tile name row reserve', () => {
  const tile: CallTile = { identity: 'u2', name: 'Tessa', isLocal: false, isSpeaking: false, micMuted: false, video: null };
  const rowOf = (cardSide: CallTileListeningProps['cardSide'], card: 'corner' | 'none' = 'corner') => {
    const listening = { optedIn: true, isSelf: false, cardSide, isRinging: false, onReviewPrinciple: null, notice: null } as CallTileListeningProps;
    render(<CallTileView tile={tile} speakingLabel="Speaking now" mutedLabel="Muted" listening={listening} card={card} />);
    return screen.getByTestId('call-tile-name').closest('span.absolute') as HTMLElement;
  };

  it('Review 29: the row takes the width outside a round and stops at 44% (P1857 D51: one card for everyone) beside a corner card (class-level: jsdom cannot lay out)', () => {
    const idle = rowOf(null);
    expect(idle.className).toContain('max-w-[calc(100%-0.75rem)]');
    expect(idle.className).not.toContain('max-w-[calc(44%-1rem)]');
    cleanup();
    const round = rowOf('speaker');
    expect(round.className).toContain('max-w-[calc(44%-1rem)]');
    cleanup();
    const beside = rowOf('speaker', 'none');
    expect(beside.className).toContain('max-w-[calc(100%-0.75rem)]');
  });
});
