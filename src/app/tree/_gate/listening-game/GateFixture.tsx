/**
 * @file GateFixture.tsx
 * @description P1725 / P955 deterministic render fixture for the Listening Game inside an event call.
 * Uses strictly synthetic fake identities (user-id-1..6). Switch state via `?phase=`:
 *   cards-down | active-round | paused-round | ring-active | mobile-drawer | watcher-thread
 */
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CallStage } from '@/app/components/calls/CallStage';
import { ListeningRoundBar } from '@/app/components/calls/ListeningRoundBar';
import { ListeningRoundThreadView } from '@/app/pages/chat/call/ListeningRoundThreadView';
import { ListeningGameContext } from '@/app/pages/chat/call/ListeningGameContext';
import type { CallTile, UseCall } from '@/lib/calls/use-call';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import type { ListeningCheck, ListeningRound } from '@/app/data/call-listening-game';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';

const FAKE_AUTHORS: Record<string, ChatAuthor> = {
  'user-id-1': { id: 'user-id-1', name: 'Test Speaker', slug: 'test-speaker', avatarUrl: null, avatarColor: null, hasPledged: true },
  'user-id-2': { id: 'user-id-2', name: 'Test Listener', slug: 'test-listener', avatarUrl: null, avatarColor: null, hasPledged: true },
  'user-id-3': { id: 'user-id-3', name: 'Test Member', slug: 'test-member', avatarUrl: null, avatarColor: null, hasPledged: true },
  'user-id-4': { id: 'user-id-4', name: 'Test Guest', slug: 'test-guest', avatarUrl: null, avatarColor: null, hasPledged: false },
  'user-id-5': { id: 'user-id-5', name: 'Test Observer A', slug: 'test-obs-a', avatarUrl: null, avatarColor: null, hasPledged: false },
  'user-id-6': { id: 'user-id-6', name: 'Test Observer B', slug: 'test-obs-b', avatarUrl: null, avatarColor: null, hasPledged: true },
};

const AUTHOR_NAMES = Object.fromEntries(Object.entries(FAKE_AUTHORS).map(([k, v]) => [k, v.name]));

function makeTiles(count: number, speakingId?: string): CallTile[] {
  return Object.keys(FAKE_AUTHORS)
    .slice(0, count)
    .map((id, idx) => ({
      identity: id,
      name: FAKE_AUTHORS[id]?.name ?? id,
      isLocal: idx === 0,
      isSpeaking: id === speakingId,
      micMuted: idx === 3,
      video: null,
    }));
}

function makeFakeCall(tiles: CallTile[]): UseCall {
  const noop = async () => {};
  return {
    status: 'in-call',
    failure: null,
    muted: false,
    cameraOn: false,
    cameraPending: false,
    cameraError: false,
    cameraSendFailed: false,
    micLost: false,
    audioBlocked: false,
    tiles,
    join: noop,
    leave: noop,
    endedByServer: noop,
    toggleMute: noop,
    toggleCamera: noop,
    reacquireMic: noop,
    startAudio: noop,
  };
}

function buildFixtureRound(phase: string): ListeningRound | null {
  if (phase === 'cards-down') return null;
  return {
    id: 'round-id-1',
    callId: 'call-id-1',
    conversationId: 'conv-id-1',
    eventId: 'event-id-1',
    threadRootId: 'root-msg-1',
    pointId: 'point-id-1',
    starterId: 'user-id-1',
    partnerId: 'user-id-2',
    speakerId: 'user-id-1',
    listenerId: 'user-id-2',
    speakerCard: 'speaker',
    listenerCard: 'listener',
    status: 'active',
    declineReason: null,
    paused: phase === 'paused-round',
    pausedBy: phase === 'paused-round' ? 'user-id-3' : null,
    pausedAt: phase === 'paused-round' ? '2026-01-01T12:00:00Z' : null,
    currentCheckIndex: 2,
    lastRingBy: phase === 'ring-active' ? 'user-id-4' : null,
    lastRingAt: phase === 'ring-active' ? '2026-01-01T12:01:00Z' : null,
    ringSeq: phase === 'ring-active' ? 1 : 0,
    endedBy: null,
    endReason: null,
    createdAt: '2026-01-01T12:00:00Z',
    acceptedAt: '2026-01-01T12:00:10Z',
    endedAt: null,
  };
}

function buildFixtureChecks(phase: string, activeRound: ListeningRound | null): ListeningCheck[] {
  if (!activeRound) return [];
  return [
    {
      id: 'check-1',
      roundId: 'round-id-1',
      conversationId: 'conv-id-1',
      checkIndex: 1,
      askedBy: 'user-id-2',
      speakerId: 'user-id-1',
      listenerId: 'user-id-2',
      speakerAnswered: true,
      listenerAnswered: true,
      speakerRating: 8,
      listenerRating: 3,
      verifiedUnderstanding: 3,
      ratingGap: 5,
      revealedAt: '2026-01-01T12:02:00Z',
      createdAt: '2026-01-01T12:00:10Z',
    },
    {
      id: 'check-2',
      roundId: 'round-id-1',
      conversationId: 'conv-id-1',
      checkIndex: 2,
      askedBy: 'user-id-1',
      speakerId: 'user-id-1',
      listenerId: 'user-id-2',
      speakerAnswered: phase === 'watcher-thread',
      listenerAnswered: false,
      speakerRating: null,
      listenerRating: null,
      verifiedUnderstanding: null,
      ratingGap: null,
      revealedAt: null,
      createdAt: '2026-01-01T12:03:00Z',
    },
  ];
}

function buildFixtureGame(phase: string, activeRound: ListeningRound | null, checks: ListeningCheck[]): ListeningGameState {
  const noop = async () => {};
  return {
    enabled: true,
    eventId: 'event-id-1',
    hostId: 'user-id-5',
    isHost: false,
    optedInIds: new Set(['user-id-1', 'user-id-2', 'user-id-3', 'user-id-6']),
    selfOptedIn: true,
    rosterLoaded: true,
    selfRoomMemberId: 'member-1',
    openRound: activeRound,
    activeRound,
    rounds: activeRound ? [activeRound] : [],
    checksByRound: new Map(activeRound ? [[activeRound.id, checks]] : []),
    draftRole: null,
    pendingPointId: null,
    ringingUserId: phase === 'ring-active' ? 'user-id-4' : null,
    busyAction: null,
    tapOwnCardDown: () => {},
    cancelDraft: () => {},
    startFromPoint: () => {},
    pickPartner: noop,
    accept: noop,
    decline: noop,
    cancelPending: noop,
    flipOwnCard: noop,
    togglePause: noop,
    ring: noop,
    submitRating: noop,
    askAgain: noop,
    endRound: noop,
    endOnLeave: noop,
    optInFromCall: async () => true,
    refresh: noop,
  };
}

export function GateFixture() {
  const [params] = useSearchParams();
  const phase = params.get('phase') ?? 'active-round';
  const [drawerOpen, setDrawerOpen] = useState(phase === 'mobile-drawer' || phase === 'watcher-thread');

  useEffect(() => {
    setDrawerOpen(phase === 'mobile-drawer' || phase === 'watcher-thread');
  }, [phase]);
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add('call-screen-open');
    return () => root.classList.remove('call-screen-open');
  }, []);

  const tiles = useMemo(
    () => makeTiles(phase === 'cards-down' ? 4 : 6, phase === 'active-round' ? 'user-id-2' : undefined),
    [phase],
  );
  const call = useMemo(() => makeFakeCall(tiles), [tiles]);
  const activeRound = useMemo(() => buildFixtureRound(phase), [phase]);
  const checks = useMemo(() => buildFixtureChecks(phase, activeRound), [phase, activeRound]);
  const game = useMemo(() => buildFixtureGame(phase, activeRound, checks), [phase, activeRound, checks]);
  const viewerId = phase === 'watcher-thread' ? 'user-id-3' : 'user-id-1';
  const pinnedIds = activeRound ? [activeRound.speakerId, activeRound.listenerId] : undefined;

  return (
    <ListeningGameContext.Provider value={{ game, openThreadInCall: () => setDrawerOpen(true) }}>
      <div className="fixed inset-0 z-50 flex flex-col bg-neutral-900 text-white" data-testid="p1725-gate-fixture" data-phase={phase}>
        <ListeningRoundBar
          game={game}
          tiles={tiles}
          userId={viewerId}
          authorNames={AUTHOR_NAMES}
          onOpenRoundThread={() => setDrawerOpen((v) => !v)}
          onOpenOptIn={() => {}}
        />
        <div className={drawerOpen ? 'relative shrink-0' : 'relative min-h-0 flex-1'}>
          <CallStage
            model={{ mode: 'group', conversationId: 'conv-id-1', chat: undefined, name: 'Test Listening Meeting', direct: false, status: '04:12', message: null }}
            call={call}
            preview={null}
            onOk={() => {}}
            pinnedParticipantIds={pinnedIds}
            listening={game}
            userId={viewerId}
            compactStage={drawerOpen && Boolean(activeRound)}
          />
        </div>
        {drawerOpen && activeRound && (
          <div data-testid="call-mobile-drawer" className="flex min-h-0 flex-1 flex-col border-t border-white/15 bg-background text-foreground">
            <ListeningRoundThreadView conversationId="conv-id-1" rootId="root-msg-1" viewerId={viewerId} authors={FAKE_AUTHORS} />
          </div>
        )}
      </div>
    </ListeningGameContext.Provider>
  );
}
