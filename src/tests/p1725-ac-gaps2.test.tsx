/**
 * @file p1725-ac-gaps2.test.tsx
 * @description P1725 acceptance-criteria gaps, second batch (UAT round 2 + 3 wording). One asserting test per claim built.
 */
import { MemoryRouter } from 'react-router-dom';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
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
  toast: Object.assign(vi.fn(), { error: vi.fn() }),
  capture: { value: { open: vi.fn(), stopping: false, phase: 'capturing', roomId: 'r1', conversationId: 'c1', eventId: null as string | null, barVisible: false, endMyCapture: vi.fn() } },
  listTopics: vi.fn(),
  playBell: vi.fn(),
}));
const pointsMock = vi.hoisted(() => ({
  getPoint: vi.fn(),
  getPositionCounts: vi.fn(),
  getMyPosition: vi.fn(),
  getPositionsForPoint: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/lib/calls/listening-bell', () => ({ primeListeningBell: vi.fn(), playListeningBell: h.playBell }));
vi.mock('@/app/contexts/call-context', async (importActual) => ({
  ...(await importActual<typeof import('@/app/contexts/call-context')>()),
  useRoomCall: () => h.ctx.value as CallContextValue | null,
}));
vi.mock('@/app/hooks/use-media-query', async (importActual) => ({
  ...(await importActual<typeof import('@/app/hooks/use-media-query')>()),
  useMediaQuery: () => h.desktop.value,
}));
vi.mock('@/app/contexts/room-capture-context', () => ({ useRoomCapture: () => h.capture.value }));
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
  channel.subscribe = (cb: (s: string) => void) => { cb('SUBSCRIBED'); return channel; };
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
  listEligibleRoundTopics: h.listTopics,
}));
vi.mock('@/app/data/points-service', () => ({ pointsService: pointsMock }));
vi.mock('@/app/components/feed/feed-point-card', () => ({
  FeedPointCard: ({ point }: { point: { statement: string } }) => <div data-testid="feed-point-card">{point.statement}</div>,
}));

import { CallStage } from '@/app/components/calls/CallStage';
import { CallScreen } from '@/app/components/calls/CallScreen';
import { ListeningRoundThreadView } from '@/app/pages/chat/call/ListeningRoundThreadView';
import { ListeningGameContext } from '@/app/pages/chat/call/ListeningGameContext';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';
import { fakeCall, fakeCtx } from './helpers/p1711-call-fakes';
import { ListeningDraftPanel } from '@/app/pages/chat/call/ListeningDraftPanel';
import { RoundJourneyCard } from '@/app/pages/chat/call/RoundJourney';
import { useRingFeedback } from '@/app/hooks/use-listening-sync';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';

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


const eventChat = { conversationId: 'conv-ev', kind: 'event', unreadCount: 0, event: { id: 'ev1', title: 'Fishbowl' } } as unknown as ChatSummary;
const threeTiles = [makeTile('u1', 'Elif', { isLocal: true }), makeTile('u2', 'Tessa'), makeTile('u3', 'Oskar')];
function openScreen(game: ListeningGameState, tiles: CallTile[] = threeTiles) {
  h.game.value = game;
  h.ctx.value = fakeCtx({ conversationId: 'conv-ev', screenOpen: true, call: fakeCall({ status: 'in-call', tiles: tiles as never }) });
  const chat = { chats: [eventChat], goToChat: vi.fn(), userId: 'u1', authors: AUTHORS } as unknown as ChatContextValue;
  return render(
    <ChatContext.Provider value={chat}>
      <MemoryRouter><CallScreen /></MemoryRouter>
    </ChatContext.Provider>,
  );
}

describe('P1725 AC gaps 2: the panel (AC 251, 247, 236)', () => {
  // AC 251: the pinned return bar (chat view, round open) shows the text and click opens the round thread.
  // Changed by P1857 round 2, D26 (approved 2026-12-17): the bar reads "Listening round · <state>" on both tabs; your
  // own request has no bar, since it stands above the tray (D22). Was: "Waiting…" / "Active round" words.
  // P1857 D55: your own waiting request now lives in the panel, so its bar says "Listening round · waiting"; D56: a request TO you has no bar.
  it('the pinned return bar shows over the plain chat and clicking it opens the round thread', async () => {
    const { CallChatPanel } = await import('@/app/components/calls/CallChatPanel');
    const round = makeRound({ status: 'pending', threadRootId: 'root-xyz', acceptedAt: null });
    const onOpenRoundThread = vi.fn();
    const bar = LISTENING_GAME_UI.roundBar;
    const cases = [
      ['pending', 'u1', bar(LISTENING_GAME_UI.roundBarWaiting)], ['active', 'u1', bar(LISTENING_GAME_UI.ratingNeeded) /* D73 */],
      ['pending', 'u2', null], ['pending', 'u9', bar(LISTENING_GAME_UI.roundBarWaiting)], ['active', 'u9', bar('Ada and Ben')],
    ] as const;
    for (const [status, viewer, says] of cases) {
      for (const tab of ['chat', 'mirror'] as const) {
        const r = { ...round, status };
        const view = render(
          <CallChatPanel model={{ mode: 'group', conversationId: 'conv-ev', chat: eventChat, name: 'Room', direct: false, status: '', message: null } as never}
            callCount={1} mirror={null} tab={tab} onTab={vi.fn()} transcribe={null} isEventCall userId={viewer} listening={makeGame({ openRound: r, rounds: [r] })} tiles={threeTiles}
            authorNames={{ u1: 'Ada Lovelace', u2: 'Ben Okri' }} activeThreadId={null} onOpenRoundThread={onOpenRoundThread} onCloseThread={vi.fn()} onClose={vi.fn()} />,
        );
        if (says === null) {
          expect(screen.queryByTestId('call-return-to-round')).not.toBeInTheDocument();
        } else {
          const el = await screen.findByTestId('call-return-to-round');
          expect(el).toHaveTextContent(says);
          fireEvent.click(el);
          expect(onOpenRoundThread).toHaveBeenLastCalledWith('root-xyz');
        }
        view.unmount();
      }
    }
    // Control: no open round, no bar.
    render(
      <CallChatPanel model={{ mode: 'group', conversationId: 'conv-ev', chat: eventChat, name: 'Room', direct: false, status: '', message: null } as never}
        callCount={1} mirror={null} tab="chat" onTab={vi.fn()} transcribe={null} isEventCall userId="u1" listening={makeGame()} tiles={threeTiles}
        authorNames={{}} activeThreadId={null} onOpenRoundThread={vi.fn()} onCloseThread={vi.fn()} onClose={vi.fn()} />,
    );
    expect(await screen.findByTestId('conversation-stand-in')).toBeInTheDocument();
    expect(screen.queryByTestId('call-return-to-round')).not.toBeInTheDocument();
  });

  // AC 251: the round panel surface carries bg-slate-50/80 (the spec said /70).
  it('the round panel surface carries the bg-slate-50/80 tint class', () => {
    const round = makeRound({ status: 'active' });
    renderThread(makeGame({ openRound: round, activeRound: round, rounds: [round] }), 'u1');
    expect(screen.getByTestId('listening-round-thread').className).toContain('bg-slate-50/80');
  });

  // AC 247: the round panel carries no explain-back prompt, in an active or a revealed round.
  it('an active and a revealed round show no explain-back text', () => {
    expect(Object.keys(LISTENING_GAME_UI).filter((k) => /explain/i.test(k))).toEqual([]);
    const active = makeRound({ status: 'active' });
    const revealedCheck = makeCheck({ listenerAnswered: true, speakerRating: 8, listenerRating: 4, verifiedUnderstanding: 4, ratingGap: 4, revealedAt: '2026-12-02T10:01:00Z' });
    const cases: ListeningGameState[] = [
      makeGame({ openRound: active, activeRound: active, rounds: [active] }),
      makeGame({ openRound: active, activeRound: active, rounds: [active], checksByRound: new Map([['r1', [revealedCheck]]]) }),
    ];
    for (const game of cases) {
      for (const viewer of ['u1', 'u2', 'u3']) {
        const view = renderThread(game, viewer);
        expect(view.container.textContent).not.toMatch(/explain/i);
        view.unmount();
      }
    }
  });

  // AC 236: the point/story picker has a search input that filters the list.
  it('the topic picker search input filters the points and stories', async () => {
    h.listTopics.mockResolvedValue({ topics: [
      { kind: 'point', id: 'p1', label: 'Remote work is better' },
      { kind: 'story', id: 's1', label: 'My trip to Lisbon' },
    ], failed: false });
    const game = makeGame({ drafting: true, draftPartnerId: 'u2' });
    render(<ListeningDraftPanel conversationId="conv1" userId="u1" game={game} tiles={threeTiles} authorNames={{ u2: 'Tessa' }} onAsk={vi.fn()} />);
    // P1857 D55: the topic list is always open; there is no button to open it.
    expect(screen.queryByTestId('listening-topic-open')).not.toBeInTheDocument();
    expect(await screen.findByTestId('listening-topic-point-p1')).toBeInTheDocument();
    expect(screen.getByTestId('listening-topic-story-s1')).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('listening-topic-search'), { target: { value: 'lisbon' } });
    expect(screen.queryByTestId('listening-topic-point-p1')).not.toBeInTheDocument();
    expect(screen.getByTestId('listening-topic-story-s1')).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('listening-topic-search'), { target: { value: 'zzz' } });
    expect(screen.getByText(LISTENING_GAME_UI.noTopicsFound)).toBeInTheDocument();
  });
});

describe('P1725 AC gaps 2: call chrome (AC 250, 242)', () => {
  // AC 250: with transcription on in an event call the pill shows, the room capture bar does not, one Stop, no Pause.
  it('with transcription on the transcribe pill shows, the room capture bar does not, one Stop and no Pause', async () => {
    h.capture.value = { ...h.capture.value, phase: 'capturing', conversationId: 'conv-ev', eventId: 'ev1', barVisible: true };
    openScreen(makeGame());
    expect(await screen.findByTestId('call-transcribe-pill')).toBeInTheDocument();
    expect(screen.queryByTestId('room-capture-bar')).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: CALL_SCREEN_COPY.stopTranscribing })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /pause/i })).not.toBeInTheDocument();
    expect(screen.queryByTestId('call-transcribe')).not.toBeInTheDocument();
  });

  // AC 242: a big call shows one page of tiles (9 on desktop) and a way to reach the next page.
  it('with more people than one page holds only one page of tiles shows, with a next-page control', () => {
    const many = Array.from({ length: 12 }, (_, i) => makeTile(`p${i}`, `Person ${i}`, { isLocal: i === 0 }));
    render(<CallStage model={{ mode: 'group', conversationId: 'c1', chat: undefined, name: 'Room', direct: false, status: '', message: null }}
      call={fakeCall({ status: 'in-call', tiles: many })} preview={null} onOk={vi.fn()} isDesktopOverride userId="p0" />);
    expect(screen.getAllByTestId('call-tile')).toHaveLength(9);
    expect(screen.getByTestId('meeting-page-indicator')).toHaveTextContent('Page 1 of 2');
    fireEvent.click(screen.getByTestId('meeting-page-next'));
    expect(screen.getAllByTestId('call-tile')).toHaveLength(3);
    expect(screen.getByTestId('meeting-page-indicator')).toHaveTextContent('Page 2 of 2');
  });
});

describe('P1725 AC gaps 2: bell and journey (AC 249, 239)', () => {
  // AC 249: a ring already seen is not replayed; a higher ringSeq plays the bell again.
  it('the bell plays once per ringSeq: the same seq again is silent, a higher one rings', () => {
    const { result } = renderHook(() => useRingFeedback());
    const ringing = makeRound({ status: 'active', ringSeq: 1, lastRingBy: 'u1' });
    act(() => result.current.triggerRingFeedback(ringing, 'u2'));
    expect(h.playBell).toHaveBeenCalledTimes(1);
    act(() => result.current.triggerRingFeedback({ ...ringing }, 'u2'));
    expect(h.playBell).toHaveBeenCalledTimes(1);
    act(() => result.current.triggerRingFeedback({ ...ringing, ringSeq: 2 }, 'u2'));
    expect(h.playBell).toHaveBeenCalledTimes(2);
  });

  // AC 239, changed (founder, P1767 third live test): one line a person, black to the start, blue for the gain, hollow for a loss.
  it('the journey paints the start black, the gain blue and a loss hollow', () => {
    render(<RoundJourneyCard viewer="watcher" speakerName="Elif" listenerName="Tessa" check1={makeCheck({ speakerRating: 6, listenerRating: 7 })} liveBelief={8} liveConfidence={5} />);
    const rows = screen.getAllByTestId('journey-row');
    expect(rows).toHaveLength(2);
    // P1857 D9: the lines go by name (the viewer's own last); a watcher's order is not part of the claim.
    const rowOf = (name: string) => rows.find((r) => r.getAttribute('aria-label')?.startsWith(`${name}:`))!;
    const dots = (row: HTMLElement) => Array.from(row.querySelectorAll('[data-testid="journey-dots"] > span')).map((d) =>
      d.className.includes('border-foreground') ? 'lost' : d.className.includes('bg-blue-600') ? 'gain' : d.className.includes('bg-foreground') ? 'start' : 'empty');
    const want = (start: number, gain: number, lost: number) => [...Array(start).fill('start'), ...Array(gain).fill('gain'), ...Array(lost).fill('lost'), ...Array(10 - start - gain - lost).fill('empty')];
    expect(dots(rowOf('Tessa'))).toEqual(want(5, 0, 2));
    expect(dots(rowOf('Elif'))).toEqual(want(6, 2, 0));
  });
});
