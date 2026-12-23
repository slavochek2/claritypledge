/**
 * @file p1725-ac-gaps.test.tsx
 * @description P1725 acceptance-criteria gaps (UAT round 2 + 3 wording): one asserting test per claim the code
 * implements. Each `it` names its spec line. Claims the code does not implement as worded are reported, not tested.
 */
import { MemoryRouter } from 'react-router-dom';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { getMyRoomStatus, joinEventRoom, setRoomOptIn } from '@/app/data/event-room-service';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSummary } from '@/app/data/chat-service';
import type { CallContextValue } from '@/app/contexts/call-context';
import type { CallTile } from '@/lib/calls/use-call';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import type { ListeningCheck, ListeningRound } from '@/app/data/call-listening-types';

const h = vi.hoisted(() => ({
  ctx: { value: null as unknown },
  desktop: { value: true },
  game: { value: null as unknown },
  endListeningRound: vi.fn(),
  updateListeningSlider: vi.fn(),
  startListeningRound: vi.fn(),
  getListeningDeclineReason: vi.fn(),
  getEventOptedInUserIds: vi.fn(),
  subscribed: { cb: null as ((s: string) => void) | null },
  toast: Object.assign(vi.fn(), { error: vi.fn() }),
}));
const pointsMock = vi.hoisted(() => ({
  getPoint: vi.fn(),
  getPositionCounts: vi.fn(),
  getMyPosition: vi.fn(),
  getPositionsForPoint: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/lib/calls/listening-bell', () => ({ primeListeningBell: vi.fn() }));
vi.mock('@/app/contexts/call-context', async (importActual) => ({
  ...(await importActual<typeof import('@/app/contexts/call-context')>()),
  useRoomCall: () => h.ctx.value as CallContextValue | null,
}));
vi.mock('@/app/hooks/use-media-query', async (importActual) => ({
  ...(await importActual<typeof import('@/app/hooks/use-media-query')>()),
  useMediaQuery: () => h.desktop.value,
}));
vi.mock('@/app/contexts/room-capture-context', () => ({
  useRoomCapture: () => ({ open: vi.fn(), stopping: false, phase: 'capturing', roomId: 'r1', conversationId: 'c1', barVisible: false }),
}));
vi.mock('@/app/pages/chat/use-clarify-availability', () => ({ useClarifyDraftAvailability: () => true }));
vi.mock('@/app/pages/chat/use-clarify-recording', () => ({ useClarifyRecording: () => ({ press: vi.fn(), pending: false }) }));
vi.mock('@/app/components/session/capture-level-meter', () => ({
  CaptureLevelMeter: () => <span data-testid="meter" />,
}));
vi.mock('@/app/pages/chat/ConversationPane', () => ({ ConversationPane: () => <div data-testid="conversation-stand-in" /> }));
vi.mock('@/app/pages/chat/ThreadPanel', () => ({
  ThreadPanel: ({ rootId }: { rootId: string }) => <div data-testid="thread-stand-in" data-root={rootId} />,
}));
vi.mock('@/app/pages/chat/ChatTranscribe', () => ({ ChatTranscribeAction: () => null }));
vi.mock('@/lib/calls/call-notify', () => ({ notifyPermission: () => 'granted', askNotifications: vi.fn() }));
vi.mock('@/app/hooks/use-listening-game', () => ({ useListeningGame: () => h.game.value }));
vi.mock('@/lib/supabase', () => {
  const channel: Record<string, unknown> = {};
  channel.on = () => channel;
  channel.subscribe = (cb: (s: string) => void) => { h.subscribed.cb = cb; cb('SUBSCRIBED'); return channel; };
  const query: Record<string, unknown> = {};
  query.select = () => query;
  query.eq = () => query;
  query.maybeSingle = () => Promise.resolve({ data: { host_id: 'u9' } });
  return { supabase: { channel: () => channel, removeChannel: vi.fn(), from: () => query, rpc: () => Promise.resolve({ data: null, error: null }) } };
});
vi.mock('@/app/data/event-room-service', () => ({
  getMyRoomStatus: vi.fn().mockResolvedValue({ id: 'm1' }),
  joinEventRoom: vi.fn().mockResolvedValue({ id: 'm1' }),
  setRoomOptIn: vi.fn().mockResolvedValue(undefined),
  setRoomRating: vi.fn().mockResolvedValue(undefined),
  tryRoomRoster: vi.fn().mockResolvedValue([]),
}));
vi.mock('@/app/data/call-listening-game', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/data/call-listening-game')>()),
  endListeningRound: h.endListeningRound,
  updateListeningSlider: h.updateListeningSlider,
  startListeningRound: h.startListeningRound,
  getListeningDeclineReason: h.getListeningDeclineReason,
  getEventOptedInUserIds: h.getEventOptedInUserIds,
  listEligibleRoundTopics: vi.fn().mockResolvedValue({ topics: [], failed: false }),
}));
vi.mock('@/app/data/points-service', () => ({ pointsService: pointsMock }));
vi.mock('@/app/components/feed/feed-point-card', () => ({
  FeedPointCard: ({ point }: { point: { statement: string } }) => <div data-testid="feed-point-card">{point.statement}</div>,
}));

import { CallTileView } from '@/app/components/calls/call-tile';
import { buildTileListeningProps } from '@/app/components/calls/call-stage-listening';
import { remindableRound } from '@/app/components/calls/room/remind-roles';
import { useRoomAsk } from '@/app/components/calls/use-room-ask';
import { TranscribePill } from '@/app/components/calls/room/RoomAskPair';
import { ListeningDraftPanel } from '@/app/pages/chat/call/ListeningDraftPanel';
import { CallStage } from '@/app/components/calls/CallStage';
import { CallScreen } from '@/app/components/calls/CallScreen';
import { CallTranscribePill } from '@/app/components/calls/CallTranscribePill';
import { useListeningActions } from '@/app/hooks/use-listening-actions';
import { useListeningRoster } from '@/app/hooks/use-listening-roster';
import { applyRoundSideEffects } from '@/app/hooks/use-listening-round-events';
import { clearCallNotices, useCallNotices } from '@/app/components/calls/room/call-notices';
import { ListeningRoundThreadView } from '@/app/pages/chat/call/ListeningRoundThreadView';
import { ListeningGameContext } from '@/app/pages/chat/call/ListeningGameContext';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';
import { fakeCall, fakeCtx } from './helpers/p1711-call-fakes';

beforeEach(() => {
  pointsMock.getPoint.mockResolvedValue({ statement: 'Point pt1' });
  pointsMock.getPositionCounts.mockResolvedValue({ agree: 1, disagree: 0 });
  pointsMock.getMyPosition.mockResolvedValue(null);
  pointsMock.getPositionsForPoint.mockResolvedValue([]);
  h.getEventOptedInUserIds.mockResolvedValue(new Set(['u1', 'u2']));
  h.desktop.value = true;
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  h.ctx.value = null;
  h.game.value = null;
});

const AUTHORS: Record<string, ChatAuthor> = {
  u1: { id: 'u1', name: 'Elif', slug: 'elif', avatarUrl: null, avatarColor: null, hasPledged: true },
  u2: { id: 'u2', name: 'Tessa', slug: 'tessa', avatarUrl: null, avatarColor: null, hasPledged: true },
  u3: { id: 'u3', name: 'Oskar', slug: 'oskar', avatarUrl: null, avatarColor: null, hasPledged: true },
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
    speakerAnswered: true, listenerAnswered: false, speakerRating: null, listenerRating: null, verifiedUnderstanding: null,
    ratingGap: null, revealedAt: null, createdAt: '2026-12-02T10:00:00Z',
    ...overrides,
  };
}

function makeGame(overrides: Partial<ListeningGameState> = {}): ListeningGameState {
  const noop = () => vi.fn().mockResolvedValue(undefined);
  return {
    enabled: true, eventId: 'ev1', hostId: 'u9', isHost: false, optedInIds: new Set(['u1', 'u2', 'u3']), selfOptedIn: true,
    rosterLoaded: true, selfRoomMemberId: 'm1', openRound: null, activeRound: null, rounds: [], checksByRound: new Map(),
    drafting: false, draftPartnerId: null, draftPointId: null, draftStoryId: null, declineFormOpen: false, ringingUserId: null,
    busyAction: null, endAskedFor: null, roundsLoaded: true, openDraft: vi.fn(), cancelDraft: vi.fn(), selectDraftPartner: vi.fn(),
    selectDraftTopic: vi.fn(), submitDraftStart: noop(), startFromPoint: vi.fn(), accept: noop(), decline: noop(),
    cancelRound: noop(), ring: noop(), submitRating: noop(), queueSliderValue: vi.fn(), commitSliderValue: noop(),
    endRound: noop(), endOnLeave: noop(), askEndRound: vi.fn(), dismissEndAsk: vi.fn(), refresh: noop(),
    optInFromCall: vi.fn(), setOptInChoice: vi.fn(),
    ...overrides,
  } as unknown as ListeningGameState;
}

const renderThread = (game: ListeningGameState, viewerId: string) =>
  render(
    <ListeningGameContext.Provider value={{ game, openThreadInCall: vi.fn(), startFromPoint: vi.fn() }}>
      <ListeningRoundThreadView conversationId="conv1" rootId="root1" viewerId={viewerId} authors={AUTHORS} onBackToChat={vi.fn()} />
    </ListeningGameContext.Provider>,
  );


// P1857 D5, D6, D8, D10: the strap on the cards is gone. Asking is one tap on Request to listen, anyone in the call can be
// asked, and backing out is a Cancel button.
describe('P1725 AC gaps: asking and cancelling (AC 234)', () => {
  const askHook = (game: ListeningGameState, participantIds: string[], setPrincipleOpen = vi.fn()) =>
    renderHook(() => useRoomAsk({ listening: game, userId: 'u1', participantIds, authorNames: {}, principleOpen: false, setPrincipleOpen }));

  // AC 234, D5, D6, D82: with one other person in the call one tap opens the choice for them (Send asks); a press that names a
  // point asks them at once, opted in or not; alone there is nobody to ask.
  it('D82: Request to listen opens the choice for the only other person, a named press asks them at once, and alone nothing happens', async () => {
    const askToListen = vi.fn().mockResolvedValue(true);
    const openDraft = vi.fn();
    const game = makeGame({ optedInIds: new Set(['u1']), askToListen, openDraft } as never);
    const { result } = askHook(game, ['u1', 'u2']);
    await act(async () => { result.current.requestToListen(); });
    expect(askToListen).not.toHaveBeenCalled();
    expect(openDraft).toHaveBeenCalledWith({ partnerId: 'u2' });
    await act(async () => { result.current.requestToListen({ pointId: 'p1' }); });
    expect(askToListen).toHaveBeenCalledTimes(1);
    expect(askToListen).toHaveBeenCalledWith('u2', { pointId: 'p1' });
    // Control: alone in the call nothing is sent or opened.
    askToListen.mockClear();
    openDraft.mockClear();
    const alone = askHook(game, ['u1']);
    await act(async () => { alone.result.current.requestToListen(); alone.result.current.requestToListen({ pointId: 'p1' }); });
    expect(askToListen).not.toHaveBeenCalled();
    expect(openDraft).not.toHaveBeenCalled();
  });

  // AC 234, D6: the asker must have opted in; without it the tap opens the principle and sends nothing yet.
  it('Request to listen from someone who has not opted in opens the principle and sends nothing', async () => {
    const askToListen = vi.fn().mockResolvedValue(true);
    const setPrincipleOpen = vi.fn();
    const { result } = askHook(makeGame({ selfOptedIn: false, askToListen } as never), ['u1', 'u2'], setPrincipleOpen);
    await act(async () => { result.current.requestToListen(); });
    expect(setPrincipleOpen).toHaveBeenCalledWith(true);
    expect(askToListen).not.toHaveBeenCalled();
  });

  // AC 234, D8: Cancel closes the point draft, and cancels your own pending request.
  it('Cancel closes a draft, and calls cancelRound on your own pending request', () => {
    const drafting = makeGame({ drafting: true, draftPartnerId: 'u2' });
    const { unmount } = render(<ListeningDraftPanel conversationId="conv1" userId="u1" game={drafting} tiles={[makeTile('u1', 'Elif', { isLocal: true }), makeTile('u2', 'Tessa')]} authorNames={{}} onAsk={vi.fn()} />);
    fireEvent.click(screen.getByTestId('listening-panel-close'));
    expect(drafting.cancelDraft).toHaveBeenCalledTimes(1);
    unmount();

    const pendingRound = makeRound({ status: 'pending', acceptedAt: null });
    const pending = makeGame({ openRound: pendingRound, rounds: [pendingRound] });
    renderThread(pending, 'u1');
    fireEvent.click(screen.getByTestId('listening-waiting-cancel'));
    expect(pending.cancelRound).toHaveBeenCalledWith('r1');
  });
});

describe('P1725 AC gaps: decline notices and ended notice (AC 235, 248)', () => {
  // AC 235 (as built): after Not now the Speaker is told with declinedNotice text, as a toast (not on the Speaker's tile).
  // D81: the words are said by NotNowNotice.tsx (p1857-round6-not-now.test.tsx), no longer by a toast from the round events.
  it('D81: the Speaker is told "{name}: not now" when the listener declines, by the notice and not a toast; the tile carries no such text', async () => {
    const clearDraft = vi.fn();
    applyRoundSideEffects({
      incoming: makeRound({ status: 'declined' }), prevStatus: 'pending', userId: 'u1', authorNames: { u2: 'Tessa' },
      clearDraft, closeDeclineForm: vi.fn(), clearPendingSlider: vi.fn(),
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(h.toast).not.toHaveBeenCalled();
    expect(clearDraft).toHaveBeenCalled();
    expect(LISTENING_GAME_UI.declinedNotice('Tessa', 'Not now')).toBe('Tessa: not now');
    const tile = buildTileListeningProps('u1', makeGame(), 'u1', {})!;
    render(<CallTileView tile={makeTile('u1', 'Elif', { isLocal: true })} speakingLabel="Speaking" mutedLabel="Muted" listening={tile} />);
    expect(screen.queryByText(/not now/i)).not.toBeInTheDocument();
  });

  // AC 248: the partner (not the one who ended) sees the ended notice naming who ended it.
  // P1857 D113: it is a call notice at the top, not a toast.
  it('D113: the partner sees "{name} ended the round" (a call notice on the transition, and the ended line in the panel); the ender gets none', () => {
    clearCallNotices();
    const said = () => renderHook(() => useCallNotices()).result.current.map((n) => n.text);
    const ended = makeRound({ status: 'ended', endedBy: 'u1', endedAt: '2026-12-02T10:05:00Z' });
    const args = { incoming: ended, prevStatus: 'active' as const, authorNames: { u1: 'Elif', u2: 'Tessa' }, clearDraft: vi.fn(), closeDeclineForm: vi.fn(), clearPendingSlider: vi.fn() };
    applyRoundSideEffects({ ...args, userId: 'u1' });
    expect(said()).toEqual([]);
    applyRoundSideEffects({ ...args, userId: 'u2' });
    expect(said()).toEqual(['Elif ended the round']);
    expect(h.toast).not.toHaveBeenCalled();

    const check = makeCheck({ listenerAnswered: true, speakerRating: 8, listenerRating: 4, verifiedUnderstanding: 4, ratingGap: 4, revealedAt: '2026-12-02T10:01:00Z' });
    renderThread(makeGame({ rounds: [ended], checksByRound: new Map([['r1', [check]]]) }), 'u2');
    expect(screen.getByTestId('listening-ended-notice')).toHaveTextContent('Elif ended the round');
  });
});

describe('P1725 AC gaps: bell and tile order (AC 237, 249)', () => {
  const activeRound = makeRound({ status: 'active' });
  const active = () => makeGame({ openRound: activeRound, activeRound, rounds: [activeRound] });

  // P1857 round 7, D99 replaced AC 237's watcher's bell: the reminder is "Remind roles" in the round's panel and on the line under
  // the top bar (p1857-round7-remind-roles.test.tsx), so the stage has no bell, for a watcher or for the pair.
  it('the stage has no bell, for a watcher or for the pair (D99)', () => {
    const stage = (userId: string) => render(
      <CallStage model={{ mode: 'group', conversationId: 'c1', chat: undefined, name: 'Room', direct: false, status: '', message: null }}
        call={fakeCall({ status: 'in-call', tiles: [makeTile('u1', 'Elif'), makeTile('u2', 'Tessa'), makeTile('u3', 'Oskar', { isLocal: true })] })}
        preview={null} onOk={vi.fn()} isDesktopOverride userId={userId} listening={active()} pinnedParticipantIds={['u1', 'u2']} />,
    );
    const view = stage('u3');
    expect(screen.queryByTestId('tile-ring')).not.toBeInTheDocument();
    view.unmount();
    stage('u1');
    expect(screen.queryByTestId('tile-ring')).not.toBeInTheDocument();
  });

  // AC 249, kept by D99: outside an active round nobody can remind (a pending round, and no round); while it runs anyone can.
  it('no one can remind while a round is only pending or when there is no round', () => {
    const pending = makeRound({ status: 'pending', acceptedAt: null });
    const games = [makeGame({ openRound: pending, rounds: [pending] }), makeGame()];
    for (const game of games) expect(remindableRound(game)).toBeNull();
    expect(remindableRound(active())).toBe(activeRound);
    render(
      <CallStage model={{ mode: 'group', conversationId: 'c1', chat: undefined, name: 'Room', direct: false, status: '', message: null }}
        call={fakeCall({ status: 'in-call', tiles: [makeTile('u1', 'Elif'), makeTile('u2', 'Tessa'), makeTile('u3', 'Oskar', { isLocal: true })] })}
        preview={null} onOk={vi.fn()} isDesktopOverride userId="u3" listening={games[0]!} pinnedParticipantIds={['u1', 'u2']} />,
    );
    expect(screen.queryByTestId('tile-ring')).not.toBeInTheDocument();
  });

  // AC 237: the local participant's tile renders first in the grid.
  it('the local tile is first in the group grid even when it is last in the call\'s tile list', () => {
    const tiles = [makeTile('u2', 'Tessa'), makeTile('u3', 'Oskar'), makeTile('u1', 'Elif', { isLocal: true })];
    render(<CallStage model={{ mode: 'group', conversationId: 'c1', chat: undefined, name: 'Room', direct: false, status: '', message: null }}
      call={fakeCall({ status: 'in-call', tiles })} preview={null} onOk={vi.fn()} isDesktopOverride userId="u1" />);
    const order = screen.getAllByTestId('call-tile').map((t) => t.getAttribute('data-identity'));
    expect(order).toEqual(['u1', 'u2', 'u3']);
  });
});

describe('P1725 AC gaps: call chrome (AC 238)', () => {
  // AC 238: no red dot, Clarify has no agent picture, Open room is an icon with no visible text label.
  it('the transcribe pill has no red dot, no Clarify (P1799: it is on the bar), and Open room is an icon-only button', () => {
    const { container } = render(<CallTranscribePill onOpenRoom={vi.fn()} onStop={vi.fn()} />);
    const pill = screen.getByTestId('call-transcribe-pill');
    expect(pill.querySelector('[class*="bg-red"], [class*="text-red"]')).toBeNull();
    expect(pill.textContent).not.toContain('🔴');
    // P1799 (founder 2026-12-10): Clarify left the pill for the bottom bar, so it stays visible when the labels shrink.
    expect(screen.queryByTestId('call-transcribe-clarify')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    const open = screen.getByTestId('call-transcribe-open-room');
    expect(open.querySelector('svg')).not.toBeNull();
    expect(open.textContent?.trim()).toBe('');
    expect(open.getAttribute('aria-label')).toBe(LISTENING_GAME_UI.openTranscriptRoom);
  });

  // AC 238, P1857 D16: Transcribe while the call is not transcribed, Clarify in the same place while it is.
  it('Transcribe shows while transcription is off, and Clarify takes its place while it is on', () => {
    const pill = (on: boolean) => render(<TranscribePill transcribe={{ on, starting: false, start: vi.fn(), askStart: vi.fn(), tryAgain: vi.fn(), stop: vi.fn() }} onClarify={vi.fn()} />);
    const off = pill(false);
    expect(screen.getByTestId('call-transcribe')).toBeInTheDocument();
    expect(screen.queryByTestId('call-clarify')).not.toBeInTheDocument();
    off.unmount();
    pill(true);
    expect(screen.queryByTestId('call-transcribe')).not.toBeInTheDocument();
    expect(screen.getByTestId('call-clarify')).toBeInTheDocument();
  });
});

describe('P1725 AC gaps: the round panel (AC 239, 252)', () => {
  // AC 239: a point-linked round renders the linked point card.
  it('a point-linked round shows the point card in the round panel', async () => {
    const round = makeRound({ status: 'pending', acceptedAt: null, pointId: 'pt1' });
    renderThread(makeGame({ openRound: round, rounds: [round] }), 'u1');
    expect(await screen.findByTestId('listening-round-point-card')).toHaveTextContent('Point pt1');
  });

  // AC 252: before the reveal the sealed number is never in the DOM for the speaker or a watcher.
  it('before the reveal the listener\'s submitted number is absent from the DOM for the speaker and for a watcher', () => {
    const round = makeRound({ status: 'active' });
    // The check row carries a number although it is not revealed (revealedAt null): the view must not print it.
    const check = makeCheck({ speakerAnswered: true, listenerAnswered: true, speakerRating: 3, listenerRating: 9, revealedAt: null });
    const game = makeGame({ openRound: round, activeRound: round, rounds: [round], checksByRound: new Map([['r1', [check]]]) });
    for (const viewer of ['u1', 'u3']) {
      const view = renderThread(game, viewer);
      expect(view.container.textContent).not.toMatch(/(?<!\d)9(?!\d)/);
      expect(view.container.innerHTML).not.toMatch(/(?<!\d)9 out of 10/); // P1783: nor in an accessible name
      view.unmount();
    }
    // Control: once revealed the same number is shown to a watcher.
    const revealedRound = makeRound({ status: 'active', speakerSlider: 3, listenerSlider: 9 });
    const revealed = makeCheck({ speakerAnswered: true, listenerAnswered: true, speakerRating: 3, listenerRating: 9, verifiedUnderstanding: 9, ratingGap: 6, revealedAt: '2026-12-02T10:01:00Z' });
    const view = renderThread(makeGame({ openRound: revealedRound, activeRound: revealedRound, rounds: [revealedRound], checksByRound: new Map([['r1', [revealed]]]) }), 'u3');
    // P1783: the journey shows dots, the number lives in the row's accessible name.
    expect(view.container.innerHTML).toMatch(/(?<!\d)9 out of 10/);
  });
});

describe('P1725 AC gaps: opting out and starting a round (AC 243, 244, 248)', () => {
  // AC 243: opting out removes your own card from your tile at once, from the roster hook's local state.
  it('setOptInChoice(false) drops your id from the roster at once, so your mark shows you have not opted in', async () => {
    const { result } = renderHook(() => useListeningRoster(true, 'ev1', 'u1', 'Elif'));
    await waitFor(() => expect(result.current.rosterLoaded).toBe(true));
    expect(result.current.selfOptedIn).toBe(true);
    // P1857 D11: your tile no longer has a card; its opt-in mark, a button after your name, follows your choice.
    const markOf = () => buildTileListeningProps('u1', makeGame({ optedInIds: result.current.optedInIds }), 'u1', { onReviewPrinciple: vi.fn() });
    expect(markOf()?.optedIn).toBe(true);
    const before = render(<CallTileView tile={makeTile('u1', 'Elif', { isLocal: true })} speakingLabel="Speaking" mutedLabel="Muted" listening={markOf()!} />);
    expect(screen.getByTestId('tile-review-principle').getAttribute('data-opted-in')).toBe('true');
    before.unmount();
    await act(async () => { await result.current.setOptInChoice(false); });
    expect(result.current.selfOptedIn).toBe(false);
    expect(markOf()?.optedIn).toBe(false);
    render(<CallTileView tile={makeTile('u1', 'Elif', { isLocal: true })} speakingLabel="Speaking" mutedLabel="Muted" listening={markOf()!} />);
    expect(screen.getByTestId('tile-review-principle').getAttribute('data-opted-in')).toBeNull();
  });

  // AC 243 (review round 34): "at once" means before the server answers; a refused opt-out puts the card back.
  it('opting out drops your card before the write answers', async () => {
    const write = vi.mocked(setRoomOptIn);
    let finish: (() => void) | undefined;
    write.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve({ id: 'm1' } as Awaited<ReturnType<typeof setRoomOptIn>>); }));
    const { result } = renderHook(() => useListeningRoster(true, 'ev1', 'u1', 'Elif'));
    await waitFor(() => expect(result.current.rosterLoaded).toBe(true));
    expect(result.current.selfOptedIn).toBe(true);
    let pending: Promise<boolean> | undefined;
    act(() => { pending = result.current.setOptInChoice(false); });
    await waitFor(() => expect(write).toHaveBeenCalled());
    expect(result.current.selfOptedIn).toBe(false);
    await act(async () => { finish?.(); await pending; });
    expect(result.current.selfOptedIn).toBe(false);
  });

  // Review round 35 (Codex): a reconnect reload that reads the old row while the opt-out is being written
  // must not leave your card up once the write succeeds.
  it('a reconnect during the opt-out write does not bring your card back after it succeeds', async () => {
    const write = vi.mocked(setRoomOptIn);
    let finish: (() => void) | undefined;
    write.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve({ id: 'm1' } as Awaited<ReturnType<typeof setRoomOptIn>>); }));
    const { result } = renderHook(() => useListeningRoster(true, 'ev1', 'u1', 'Elif'));
    await waitFor(() => expect(result.current.selfOptedIn).toBe(true));
    let pending: Promise<boolean> | undefined;
    act(() => { pending = result.current.setOptInChoice(false); });
    await waitFor(() => expect(write).toHaveBeenCalled());
    // The reconnect snapshot still reads the old membership (u1 opted in).
    await act(async () => { h.subscribed.cb?.('SUBSCRIBED'); });
    await waitFor(() => expect(h.getEventOptedInUserIds.mock.calls.length).toBeGreaterThan(1));
    await act(async () => { finish?.(); await pending; });
    expect(result.current.selfOptedIn).toBe(false);
  });

  // Review round 36 (Codex): the other order. The reconnect read starts during the write but its answer lands
  // after the write succeeded; that late answer still carries the old membership and must not win.
  it('a reconnect answer that lands after a successful opt-out does not bring your card back', async () => {
    const write = vi.mocked(setRoomOptIn);
    let finishWrite: (() => void) | undefined;
    write.mockImplementationOnce(() => new Promise((resolve) => { finishWrite = () => resolve({ id: 'm1' } as Awaited<ReturnType<typeof setRoomOptIn>>); }));
    const { result } = renderHook(() => useListeningRoster(true, 'ev1', 'u1', 'Elif'));
    await waitFor(() => expect(result.current.selfOptedIn).toBe(true));
    let finishRead: ((ids: Set<string>) => void) | undefined;
    h.getEventOptedInUserIds.mockImplementationOnce(() => new Promise((resolve) => { finishRead = resolve; }));
    let pending: Promise<boolean> | undefined;
    act(() => { pending = result.current.setOptInChoice(false); });
    await waitFor(() => expect(write).toHaveBeenCalled());
    await act(async () => { h.subscribed.cb?.('SUBSCRIBED'); });
    await waitFor(() => expect(finishRead).toBeDefined());
    await act(async () => { finishWrite?.(); await pending; });
    expect(result.current.selfOptedIn).toBe(false);
    await act(async () => { finishRead?.(new Set(['u1', 'u2'])); });
    expect(result.current.selfOptedIn).toBe(false);
    expect(result.current.optedInIds.has('u2')).toBe(true);
  });

  // Review round 37 (Gemini): a write still pending from the previous event must not touch the next event's roster.
  it('an opt-out still pending from the previous event leaves the next event roster alone', async () => {
    const write = vi.mocked(setRoomOptIn);
    let finishOut: (() => void) | undefined;
    write.mockImplementationOnce(() => new Promise((resolve) => { finishOut = () => resolve({ id: 'm1' } as Awaited<ReturnType<typeof setRoomOptIn>>); }));
    const { result, rerender } = renderHook(({ ev }) => useListeningRoster(true, ev, 'u1', 'Elif'), { initialProps: { ev: 'ev1' } });
    await waitFor(() => expect(result.current.selfOptedIn).toBe(true));
    let pending: Promise<boolean> | undefined;
    act(() => { pending = result.current.setOptInChoice(false); });
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    h.getEventOptedInUserIds.mockResolvedValueOnce(new Set(['u1', 'u3']));
    rerender({ ev: 'ev2' });
    await waitFor(() => expect(result.current.optedInIds.has('u3')).toBe(true));
    expect(result.current.selfOptedIn).toBe(true);
    await act(async () => { finishOut?.(); await pending; });
    expect(result.current.selfOptedIn).toBe(true);
    expect(result.current.optedInIds.has('u3')).toBe(true);
  });

  // Review round 38 (Gemini): switching straight from one event to another drops the old membership row, so an
  // opt-in in the new event joins that event instead of writing the previous event's row.
  it('after a switch to an event you have no row in, opting in joins that event, not the old row', async () => {
    const status = vi.mocked(getMyRoomStatus);
    const join = vi.mocked(joinEventRoom);
    status.mockImplementation(async (ev: string) => (ev === 'ev1' ? ({ id: 'm1' } as Awaited<ReturnType<typeof getMyRoomStatus>>) : null));
    join.mockResolvedValueOnce({ id: 'm2' } as Awaited<ReturnType<typeof joinEventRoom>>);
    try {
      const { result, rerender } = renderHook(({ ev }) => useListeningRoster(true, ev, 'u1', 'Elif'), { initialProps: { ev: 'ev1' } });
      await waitFor(() => expect(result.current.selfRoomMemberId).toBe('m1'));
      h.getEventOptedInUserIds.mockResolvedValueOnce(new Set(['u3']));
      rerender({ ev: 'ev2' });
      await waitFor(() => expect(result.current.optedInIds.has('u3')).toBe(true));
      expect(result.current.selfRoomMemberId).toBeNull();
      await act(async () => { await result.current.setOptInChoice(true); });
      expect(join).toHaveBeenCalledWith('ev2', 'Elif');
      expect(vi.mocked(setRoomOptIn)).toHaveBeenLastCalledWith('m2', true, null);
      expect(result.current.selfOptedIn).toBe(true);
    } finally {
      status.mockResolvedValue({ id: 'm1' } as Awaited<ReturnType<typeof getMyRoomStatus>>);
    }
  });

  // Review round 38 (Gemini): with no room row yet, the first opt-out still drops your card before the join answers.
  it('a first opt-out with no room row yet drops your card before the join answers', async () => {
    const status = vi.mocked(getMyRoomStatus);
    const join = vi.mocked(joinEventRoom);
    status.mockResolvedValue(null);
    let finishJoin: (() => void) | undefined;
    join.mockImplementationOnce(() => new Promise((resolve) => { finishJoin = () => resolve({ id: 'm1' } as Awaited<ReturnType<typeof joinEventRoom>>); }));
    try {
      const { result } = renderHook(() => useListeningRoster(true, 'ev1', 'u1', 'Elif'));
      await waitFor(() => expect(result.current.selfOptedIn).toBe(true));
      let pending: Promise<boolean> | undefined;
      act(() => { pending = result.current.setOptInChoice(false); });
      await waitFor(() => expect(join).toHaveBeenCalled());
      expect(result.current.selfOptedIn).toBe(false);
      await act(async () => { finishJoin?.(); await pending; });
      expect(result.current.selfOptedIn).toBe(false);
    } finally {
      status.mockResolvedValue({ id: 'm1' } as Awaited<ReturnType<typeof getMyRoomStatus>>);
    }
  });

  // Review rounds 37 and 38: your choices reach the server in the order you made them (a later one waits), so a
  // slow opt-out can never land after a later opt-in, and you end up with the card you chose last.
  it('a later choice is sent only after the earlier one finishes, in order', async () => {
    const write = vi.mocked(setRoomOptIn);
    let finishOut: (() => void) | undefined;
    write.mockImplementationOnce(() => new Promise((resolve) => { finishOut = () => resolve({ id: 'm1' } as Awaited<ReturnType<typeof setRoomOptIn>>); }));
    const { result } = renderHook(() => useListeningRoster(true, 'ev1', 'u1', 'Elif'));
    await waitFor(() => expect(result.current.selfOptedIn).toBe(true));
    let first: Promise<boolean> | undefined;
    let second: Promise<boolean> | undefined;
    act(() => { first = result.current.setOptInChoice(false); });
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    act(() => { second = result.current.setOptInChoice(true); });
    await act(async () => { await Promise.resolve(); });
    expect(write).toHaveBeenCalledTimes(1);
    await act(async () => { finishOut?.(); await first; await second; });
    expect(write.mock.calls.map((c) => c[1])).toEqual([false, true]);
    expect(result.current.selfOptedIn).toBe(true);
  });

  // Review round 38 (Codex): a refused opt-in leaves your card off, even if a reload showed it meanwhile.
  it('a refused opt-in leaves no card, even after a reload during the join', async () => {
    const status = vi.mocked(getMyRoomStatus);
    const join = vi.mocked(joinEventRoom);
    status.mockResolvedValue(null);
    h.getEventOptedInUserIds.mockResolvedValue(new Set(['u2']));
    let failJoin: (() => void) | undefined;
    join.mockImplementationOnce(() => new Promise((_resolve, reject) => { failJoin = () => reject(new Error('network')); }));
    try {
      const { result } = renderHook(() => useListeningRoster(true, 'ev1', 'u1', 'Elif'));
      await waitFor(() => expect(result.current.rosterLoaded).toBe(true));
      expect(result.current.selfOptedIn).toBe(false);
      let pending: Promise<boolean> | undefined;
      act(() => { pending = result.current.setOptInChoice(true); });
      await waitFor(() => expect(join).toHaveBeenCalled());
      await act(async () => { h.subscribed.cb?.('SUBSCRIBED'); });
      await waitFor(() => expect(result.current.selfOptedIn).toBe(true));
      let refused = false;
      await act(async () => { failJoin?.(); await pending?.catch(() => { refused = true; }); });
      expect(refused).toBe(true);
      expect(result.current.selfOptedIn).toBe(false);
    } finally {
      status.mockResolvedValue({ id: 'm1' } as Awaited<ReturnType<typeof getMyRoomStatus>>);
    }
  });

  it('a refused opt-out puts your card back', async () => {
    const write = vi.mocked(setRoomOptIn);
    write.mockRejectedValueOnce(new Error('network'));
    const { result } = renderHook(() => useListeningRoster(true, 'ev1', 'u1', 'Elif'));
    await waitFor(() => expect(result.current.selfOptedIn).toBe(true));
    let refused = false;
    await act(async () => { await result.current.setOptInChoice(false).catch(() => { refused = true; }); });
    expect(refused).toBe(true);
    expect(result.current.selfOptedIn).toBe(true);
  });

  const actionsOpts = (over: Record<string, unknown> = {}) => ({
    conversationId: 'conv1', userId: 'u2', isHost: false, rounds: [] as ListeningRound[], openRound: null, activeRound: null,
    checksByRound: new Map<string, ListeningCheck[]>(),
    draft: { draftPartnerId: 'u2', draftPointId: null, draftStoryId: null, clearDraft: vi.fn() },
    setRounds: vi.fn(), setChecksByRound: vi.fn(), setDeclineFormOpen: vi.fn(),
    prevRoundStatus: { current: new Map() }, pendingSliderRef: { current: null as { roundId: string; value: number } | null },
    lastFlushedSliderRef: { current: null }, sliderWriteSeqRef: { current: 0 }, onOpenThreadRef: { current: undefined },
    triggerRingFeedback: vi.fn(), loadState: vi.fn().mockResolvedValue(undefined),
    ...over,
  });

  // AC 244 (P1857 D7: asking sends no number): a refusal with "already open" clears the local draft and shows the roundAlreadyOpenNotice toast.
  it('starting a round refused with "already open" clears the draft and shows the already-open notice (not an error toast)', async () => {
    h.startListeningRound.mockRejectedValue(new Error('listening_game: a round is already open'));
    const opts = actionsOpts();
    const { result } = renderHook(() => useListeningActions(opts as never));
    await act(async () => { await result.current.askToListen('u2'); });
    expect(opts.draft.clearDraft).toHaveBeenCalledTimes(1);
    expect(h.toast).toHaveBeenCalledWith(LISTENING_GAME_UI.roundAlreadyOpenNotice());
    expect(h.toast.error).not.toHaveBeenCalled();
    expect(opts.loadState).toHaveBeenCalledTimes(1);
  });

  // AC 248: ending with a slider change pending sends that value with the end call itself (no lost final score).
  it('ending a revealed round with a pending slider value passes it as the final slider to the end call, with no separate write', async () => {
    const round = makeRound({ status: 'active', speakerSlider: 5, listenerSlider: 5 });
    const check = makeCheck({ listenerAnswered: true, speakerRating: 8, listenerRating: 4, revealedAt: '2026-12-02T10:01:00Z' });
    const updated = { ...round, status: 'ended' as const };
    h.endListeningRound.mockResolvedValue(updated);
    const opts = actionsOpts({ rounds: [round], openRound: round, activeRound: round, checksByRound: new Map([['r1', [check]]]) });
    opts.pendingSliderRef.current = { roundId: 'r1', value: 7 };
    const { result } = renderHook(() => useListeningActions(opts as never));
    await act(async () => { await result.current.endRound('r1'); });
    expect(h.endListeningRound).toHaveBeenCalledTimes(1);
    expect(h.endListeningRound).toHaveBeenCalledWith('r1', 'ended', 7);
    expect(h.updateListeningSlider).not.toHaveBeenCalled();
    expect(opts.pendingSliderRef.current).toBeNull();
    // A pending value for another round is not sent.
    opts.pendingSliderRef.current = { roundId: 'other', value: 2 };
    await act(async () => { await result.current.endRound('r1'); });
    expect(h.endListeningRound).toHaveBeenLastCalledWith('r1', 'ended', null);
  });
});

describe('P1725 AC gaps: Chat in the call bar (AC 251)', () => {
  const eventChat = { conversationId: 'conv-ev', kind: 'event', unreadCount: 0, event: { id: 'ev1', title: 'Fishbowl' } } as unknown as ChatSummary;
  const tiles = [makeTile('u1', 'Elif', { isLocal: true }), makeTile('u2', 'Tessa'), makeTile('u3', 'Oskar')];
  const open = (game: ListeningGameState) => {
    h.game.value = game;
    h.ctx.value = fakeCtx({ conversationId: 'conv-ev', screenOpen: true, call: fakeCall({ status: 'in-call', tiles: tiles as never }) });
    const chat = { chats: [eventChat], goToChat: vi.fn(), userId: 'u1', authors: AUTHORS } as unknown as ChatContextValue;
    return render(
      <ChatContext.Provider value={chat}>
        <MemoryRouter><CallScreen /></MemoryRouter>
      </ChatContext.Provider>,
    );
  };

  // AC 251, P1857 D12, D13: on a desktop your running round stands in the chat's place by itself; Chat shows the chat,
  // and the round has a way back. Round 2, D22 (approved 2026-12-17) took the pending case out: see the next test.
  it('on a desktop an active round stands in the chat\'s place, Chat shows the chat, and the bar brings the round back', async () => {
    const round = makeRound({ status: 'active', threadRootId: 'root-xyz', acceptedAt: '2026-12-02T10:00:05Z' });
    open(makeGame({ openRound: round, activeRound: round, rounds: [round] }));
    const thread = await screen.findByTestId('thread-stand-in');
    expect(thread.getAttribute('data-root')).toBe('root-xyz');
    fireEvent.click(await screen.findByTestId('call-chat'));
    expect(await screen.findByTestId('conversation-stand-in')).toBeInTheDocument();
    // P1857 D69: the round stays mounted, hidden, while the chat is shown (a slider not sent yet is still there on return).
    expect(screen.getByTestId('call-panel-round').className.split(/\s+/)).toContain('hidden');
    expect(screen.getByTestId('call-panel-round')).toContainElement(screen.getByTestId('thread-stand-in'));
    fireEvent.click(await screen.findByTestId('call-return-to-round'));
    await waitFor(() => expect(screen.getByTestId('call-panel-round').className.split(/\s+/)).not.toContain('hidden'));
    expect((await screen.findByTestId('thread-stand-in')).getAttribute('data-root')).toBe('root-xyz');
    expect(screen.queryByTestId('conversation-stand-in')).not.toBeInTheDocument();
  });

  // P1857 D55 (was round 2, D22): on a desktop your own waiting request lives in the side panel, which opens on it by
  // itself; it is not a card above the tray.
  it('on a desktop your own pending round opens the side panel on it, with no card above the tray', async () => {
    // A round id and root of its own: what a page has already opened by itself is remembered per round.
    const round = makeRound({ id: 'r-own-pending', status: 'pending', threadRootId: 'root-own-pending' });
    open(makeGame({ openRound: round, activeRound: null, rounds: [round] }));
    expect((await screen.findByTestId('thread-stand-in')).getAttribute('data-root')).toBe('root-own-pending');
    expect(screen.getByTestId('call-chat-panel')).toBeInTheDocument();
    expect(screen.queryByTestId('next-step')).not.toBeInTheDocument();
  });

  // AC 251, P1857 D4, D12: on a phone your round is the step card and Chat opens the chat over the call, not the round.
  it.each(['pending', 'active'] as const)('on a phone a %s round is the step card and Chat opens the chat over the call', async (status) => {
    h.desktop.value = false;
    const round = makeRound({ status, threadRootId: 'root-xyz', acceptedAt: status === 'active' ? '2026-12-02T10:00:05Z' : null });
    open(makeGame({ openRound: round, activeRound: status === 'active' ? round : null, rounds: [round] }));
    expect(await screen.findByTestId('next-step')).toHaveAttribute('data-step', 'round');
    expect(screen.queryByTestId('call-chat-panel')).not.toBeInTheDocument();
    fireEvent.click(await screen.findByTestId('call-chat'));
    expect(await screen.findByTestId('conversation-stand-in')).toBeInTheDocument();
    expect(screen.queryByTestId('thread-stand-in')).not.toBeInTheDocument();
  });

  // AC 251 (control): with no round Chat opens the plain chat, not a thread.
  it('with no round, Chat opens the plain chat', async () => {
    open(makeGame());
    fireEvent.click(await screen.findByTestId('call-chat'));
    expect(await screen.findByTestId('conversation-stand-in')).toBeInTheDocument();
    expect(screen.queryByTestId('thread-stand-in')).not.toBeInTheDocument();
  });
});
