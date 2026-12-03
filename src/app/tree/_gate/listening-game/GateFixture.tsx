/**
 * @file GateFixture.tsx
 * @description P1725 (2026-12-02 redesign) / P955 deterministic visual QA fixture.
 * Synthetic fake identities (user-id-1..6). Switch state via `?phase=`:
 *   cards-down | drafting | incoming-request | active-round | verified-10 | ring-active | mobile-drawer | watcher-thread
 */
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChevronDown } from 'lucide-react';
import { CallStage } from '@/app/components/calls/CallStage';
import { CallControls } from '@/app/components/calls/CallControls';
import type { CallContextValue } from '@/app/contexts/call-context';
import { ListeningRoundThreadView } from '@/app/pages/chat/call/ListeningRoundThreadView';
import { ListeningDraftPanel } from '@/app/pages/chat/call/ListeningDraftPanel';
import { CallTranscribePill } from '@/app/components/calls/CallTranscribePill';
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
  // AC 242: the zero-scroll check runs up to 9 tiles.
  'user-id-7': { id: 'user-id-7', name: 'Test Observer C', slug: 'test-obs-c', avatarUrl: null, avatarColor: null, hasPledged: false },
  'user-id-8': { id: 'user-id-8', name: 'Test Observer D', slug: 'test-obs-d', avatarUrl: null, avatarColor: null, hasPledged: true },
  'user-id-9': { id: 'user-id-9', name: 'Test Observer E', slug: 'test-obs-e', avatarUrl: null, avatarColor: null, hasPledged: false },
};

const AUTHOR_NAMES = Object.fromEntries(Object.entries(FAKE_AUTHORS).map(([k, v]) => [k, v.name]));

function makeTiles(count: number, localId: string, speakingId?: string): CallTile[] {
  return Object.keys(FAKE_AUTHORS)
    .slice(0, count)
    .map((id, idx) => ({
      identity: id,
      name: FAKE_AUTHORS[id]?.name ?? id,
      isLocal: id === localId,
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
  if (phase === 'cards-down' || phase === 'drafting') return null;
  const isPending = phase === 'incoming-request';
  const is10 = phase === 'verified-10';
  return {
    id: 'round-id-1',
    callId: 'call-id-1',
    conversationId: 'conv-id-1',
    eventId: 'event-id-1',
    threadRootId: 'root-msg-1',
    pointId: null,
    storyId: null,
    starterId: 'user-id-1',
    partnerId: 'user-id-2',
    speakerId: 'user-id-1',
    listenerId: 'user-id-2',
    speakerCard: 'speaker',
    listenerCard: 'listener',
    status: isPending ? 'pending' : 'active',
    currentCheckIndex: 1,
    speakerSlider: isPending ? null : is10 ? 10 : 8,
    listenerSlider: isPending ? null : is10 ? 10 : 5,
    verified10At: is10 ? '2026-01-01T12:04:00Z' : null,
    lastRingBy: phase === 'ring-active' ? 'user-id-4' : null,
    lastRingAt: phase === 'ring-active' ? '2026-01-01T12:01:00Z' : null,
    stateVersion: 2,
    ringSeq: phase === 'ring-active' ? 1 : 0,
    endedBy: null,
    endReason: null,
    createdAt: '2026-01-01T12:00:00Z',
    acceptedAt: isPending ? null : '2026-01-01T12:00:10Z',
    endedAt: null,
  };
}

function buildFixtureChecks(phase: string, openRound: ListeningRound | null): ListeningCheck[] {
  if (!openRound) return [];
  const isPending = phase === 'incoming-request';
  return [
    {
      id: 'check-1',
      roundId: 'round-id-1',
      conversationId: 'conv-id-1',
      checkIndex: 1,
      askedBy: 'user-id-1',
      speakerId: 'user-id-1',
      listenerId: 'user-id-2',
      speakerAnswered: true,
      listenerAnswered: !isPending,
      speakerRating: isPending ? null : 8,
      listenerRating: isPending ? null : 4,
      verifiedUnderstanding: isPending ? null : 4,
      ratingGap: isPending ? null : 4,
      revealedAt: isPending ? null : '2026-01-01T12:02:00Z',
      createdAt: '2026-01-01T12:00:00Z',
    },
  ];
}

function buildFixtureGame(phase: string, openRound: ListeningRound | null, checks: ListeningCheck[]): ListeningGameState {
  const noop = async () => {};
  const activeRound = openRound?.status === 'active' ? openRound : null;
  return {
    enabled: true,
    eventId: 'event-id-1',
    hostId: 'user-id-5',
    isHost: false,
    optedInIds: new Set(['user-id-1', 'user-id-2', 'user-id-3', 'user-id-6']),
    selfOptedIn: true,
    rosterLoaded: true,
    selfRoomMemberId: 'member-1',
    openRound,
    activeRound,
    rounds: openRound ? [openRound] : [],
    checksByRound: openRound ? new Map([[openRound.id, checks]]) : new Map(),
    drafting: phase === 'drafting',
    draftPartnerId: phase === 'drafting' ? 'user-id-2' : null,
    draftPointId: null,
    draftStoryId: null,
    declineFormOpen: false,
    ringingUserId: phase === 'ring-active' ? 'user-id-4' : null,
    busyAction: null,
    openDraft: () => {},
    cancelDraft: () => {},
    selectDraftPartner: () => {},
    selectDraftTopic: () => {},
    submitDraftStart: noop,
    startFromPoint: () => {},
    openDeclineForm: () => {},
    closeDeclineForm: () => {},
    accept: noop,
    decline: noop,
    cancelRound: noop,
    ring: noop,
    submitRating: noop,
    queueSliderValue: () => {},
    commitSliderValue: noop,
    endRound: noop,
    endOnLeave: noop,
    endAskedFor: null,
    roundsLoaded: true,
    askEndRound: () => {},
    dismissEndAsk: () => {},
    optInFromCall: async () => true,
    setOptInChoice: async () => true,
    refresh: noop,
  };
}

export function GateFixture() {
  const [params] = useSearchParams();
  const phase = params.get('phase') ?? 'active-round';
  const tileCount = Number(params.get('tiles') ?? '6');
  const showTranscribe = params.get('transcribe') !== '0';
  const [isDesktop, setIsDesktop] = useState(() => (typeof window !== 'undefined' ? window.innerWidth >= 1024 : true));

  useEffect(() => {
    const sync = () => setIsDesktop(window.innerWidth >= 1024);
    sync();
    window.addEventListener('resize', sync);
    return () => window.removeEventListener('resize', sync);
  }, []);

  const viewerId =
    phase === 'watcher-thread'
      ? 'user-id-3'
      : phase === 'incoming-request'
        ? 'user-id-2'
        : 'user-id-1';
  const tiles = useMemo(() => makeTiles(Math.max(1, Math.min(9, tileCount)), viewerId, 'user-id-2'), [tileCount, viewerId]);
  const fakeCall = useMemo(() => makeFakeCall(tiles), [tiles]);
  const openRound = useMemo(() => buildFixtureRound(phase), [phase]);
  const checks = useMemo(() => buildFixtureChecks(phase, openRound), [phase, openRound]);
  const game = useMemo(() => buildFixtureGame(phase, openRound, checks), [phase, openRound, checks]);

  // UAT 3: the requested Listener has no side panel (the call opens it only once the round is accepted); the fixture
  // draws what the call draws, so its pictures can be checked against that.
  const showSidePanel =
    phase === 'drafting' ||
    phase === 'active-round' ||
    phase === 'verified-10' ||
    phase === 'watcher-thread' ||
    phase === 'mobile-drawer';
  const mobileDrawer = !isDesktop && showSidePanel;
  const pinnedIds = game.activeRound ? [game.activeRound.speakerId, game.activeRound.listenerId] : undefined;

  const ctxVal = useMemo(
    () => ({
      game,
      openThreadInCall: () => {},
      startFromPoint: () => {},
      onPublishedInCall: () => {},
    }),
    [game],
  );
  const panelBody =
    phase === 'drafting' ? (
      <ListeningDraftPanel
        conversationId="conv-id-1"
        userId={viewerId}
        game={game}
        tiles={tiles}
        authorNames={AUTHOR_NAMES}
      />
    ) : (
      <ListeningRoundThreadView
        conversationId="conv-id-1"
        rootId="root-msg-1"
        viewerId={viewerId}
        authors={FAKE_AUTHORS}
        onBackToChat={() => {}}
      />
    );

  return (
    <ListeningGameContext.Provider value={ctxVal}>
      <div
        data-testid="p1725-gate-fixture"
        data-phase={phase}
        className="fixed inset-0 flex overflow-hidden bg-neutral-900 text-white"
      >
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <FixtureTopChrome showTranscribe={showTranscribe} />

          <main className={mobileDrawer ? 'relative shrink-0 overflow-hidden pt-14 [@media(max-height:500px)]:max-h-[42dvh]' : 'relative min-h-0 flex-1 overflow-hidden pt-14'}>
            <CallStage
              model={{ mode: 'group', conversationId: 'conv-id-1', name: 'Event Meeting', status: '04:12', direct: false, chat: undefined, message: null }}
              call={fakeCall}
              preview={null}
              onOk={() => {}}
              pinnedParticipantIds={pinnedIds}
              listening={game}
              userId={viewerId}
              authorNames={AUTHOR_NAMES}
              compactStage={mobileDrawer && Boolean(game.activeRound)}
              listeningExtras={{ onReviewPrinciple: () => {} }}
            />
          </main>

          {mobileDrawer && (
            <aside
              data-testid="call-mobile-drawer"
              className="flex min-h-0 flex-1 flex-col border-t bg-background text-foreground shadow-2xl"
            >
              {panelBody}
            </aside>
          )}

          {/* Real production CallControls bar so 320px/375px/1280px layout checks verify production overflow behavior */}
          <CallControls
            model={{ mode: 'group', conversationId: 'conv-id-1', name: 'Event Meeting', status: '04:12', direct: false, chat: undefined, message: null }}
            ctx={{ call: fakeCall, direct: { preview: null, cameraRefused: false, preMuted: false, preCameraOn: false, togglePreMute: () => {}, togglePreCamera: () => {}, accept: () => {}, decline: () => {}, closeOutgoing: () => {} } } as unknown as CallContextValue}
            chatOpen={showSidePanel}
            chatDot={false}
            onChat={() => {}}
            onEnd={() => {}}
            transcribe={showTranscribe ? { on: true, starting: false, start: () => {}, stop: () => {} } : null}
            listeningBar={{ hideTranscribeWhileOn: true }}
          />
        </div>

        {isDesktop && showSidePanel && (
          <aside
            data-testid="call-chat-panel"
            className="flex h-full w-[380px] shrink-0 flex-col border-l bg-background text-foreground"
          >
            {panelBody}
          </aside>
        )}
      </div>
    </ListeningGameContext.Provider>
  );
}

function FixtureTopChrome({ showTranscribe }: { showTranscribe: boolean }) {
  return (
    <div
      data-testid="call-floating-top-row"
      className="pointer-events-none absolute inset-x-0 top-0 z-30 flex items-center justify-between gap-2 px-2.5 pt-2 sm:px-3"
    >
      <button
        type="button"
        data-testid="call-minimise"
        className="pointer-events-auto flex h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-full bg-neutral-800/85 px-2.5 text-sm font-medium text-white shadow backdrop-blur sm:pr-4"
      >
        <ChevronDown className="h-5 w-5" aria-hidden="true" />
        <span className="hidden sm:inline">Minimise</span>
      </button>
      {showTranscribe && <CallTranscribePill onOpenRoom={() => {}} onStop={() => {}} />}
      <span aria-hidden="true" className="hidden w-24 shrink-0 sm:block" />
    </div>
  );
}
