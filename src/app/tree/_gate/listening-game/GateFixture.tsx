/**
 * @file GateFixture.tsx
 * @description P1725 (2026-12-02 redesign) / P955 deterministic visual QA fixture.
 * Synthetic fake identities (user-id-1..6). Switch state via `?phase=`:
 *   cards-down | drafting | incoming-request | active-round | verified-10 | ring-active | mobile-drawer | watcher-thread
 * P1767: speaker-waiting (accepted, not answered) | listener-answer | host-watcher | two-idle (a draft that really opens).
 * P1776: `kind=dm` is a one-on-one call. It is the meeting room stage in every phase (D4): two equal tiles, the same
 * principle button and cards as the event fixture. `before-yes`: you have not said yes yet. `video=1` gives both tiles video.
 * P1862: `bars=1` rates everyone's connection, one of each kind in turn, mutes every second person, and draws the call's notices.
 * `tiles` goes to 90 (the paged meeting). `point=1`: the round is about a point. `unread=N`: N messages arrive.
 */
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChevronDown } from 'lucide-react';
import { CallStage } from '@/app/components/calls/CallStage';
import { CallNotices } from '@/app/components/calls/CallNotices';
import { CallControls } from '@/app/components/calls/CallControls';
import { EventRoomPrincipleOverlay } from '@/app/components/calls/EventRoomPrincipleOverlay';
import type { CallContextValue } from '@/app/contexts/call-context';
import { ListeningRoundThreadView } from '@/app/pages/chat/call/ListeningRoundThreadView';
import { ListeningDraftPanel } from '@/app/pages/chat/call/ListeningDraftPanel';
import { CallTranscribePill } from '@/app/components/calls/CallTranscribePill';
import { ListeningGameContext } from '@/app/pages/chat/call/ListeningGameContext';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import { AUTHOR_NAMES, FAKE_AUTHORS, FIXTURE_POINT_ID, MAX_TILES, buildFixtureChecks, buildFixtureGame, buildFixtureRound, makeFakeCall, makeFakeChat, makeTiles, viewerFor } from './fixture-data';

/** P1767: the draft and the end question really open and close, so their pictures and measurements are real. */
function useFixtureInteractions(phase: string, base: ListeningGameState): ListeningGameState {
  const [draft, setDraft] = useState<{ partnerId: string | null } | null>(null);
  const [endAskedFor, setEndAskedFor] = useState<string | null>(null);
  const [ended, setEnded] = useState(false);
  const [successShownFor, setSuccessShownFor] = useState<string | null>(null);
  return useMemo(() => {
    const interactive: ListeningGameState = {
      ...base,
      endAskedFor,
      askEndRound: setEndAskedFor,
      dismissEndAsk: () => setEndAskedFor(null),
      endRound: async () => setEnded(true),
      successShownFor,
      noteSuccessShown: setSuccessShownFor,
    };
    if (ended) return { ...interactive, openRound: null, activeRound: null, rounds: [], checksByRound: new Map() };
    if (phase !== 'two-idle') return interactive;
    return {
      ...interactive,
      drafting: draft !== null,
      draftPartnerId: draft?.partnerId ?? null,
      openDraft: (opts) => setDraft({ partnerId: opts?.partnerId ?? null }),
      selectDraftPartner: (partnerId) => setDraft({ partnerId }),
      cancelDraft: () => setDraft(null),
    };
  }, [base, phase, draft, endAskedFor, ended, successShownFor]);
}

/** Nothing unread at first, then `unread` messages at once, as when they arrive during the call. */
function useArrivingChat(unread: number) {
  const [arrived, setArrived] = useState(0);
  useEffect(() => {
    if (!unread) return;
    const timer = setTimeout(() => setArrived(unread), 500);
    return () => clearTimeout(timer);
  }, [unread]);
  return useMemo(() => (unread ? makeFakeChat(arrived) : undefined), [unread, arrived]);
}

const RATINGS = ['poor', 'excellent', 'good', 'lost'] as const;

export function GateFixture() {
  const [params] = useSearchParams();
  const phase = params.get('phase') ?? 'active-round';
  const tileCount = Number(params.get('tiles') ?? '6');
  const showTranscribe = params.get('transcribe') !== '0';
  const dm = dmView(params);
  const { isDm, withVideo } = dm;
  const withBars = params.get('bars') === '1';
  const [principleOpen, setPrincipleOpen] = useState(false);
  const [isDesktop, setIsDesktop] = useState(() => (typeof window !== 'undefined' ? window.innerWidth >= 1024 : true));

  useEffect(() => {
    const sync = () => setIsDesktop(window.innerWidth >= 1024);
    sync();
    window.addEventListener('resize', sync);
    return () => window.removeEventListener('resize', sync);
  }, []);

  const viewerId = viewerFor(phase);
  const tiles = useMemo(
    () => {
      const made = makeTiles(isDm ? 2 : Math.max(1, Math.min(MAX_TILES, tileCount)), viewerId, 'user-id-2', withVideo);
      return withBars ? made.map((t, i) => ({ ...t, quality: RATINGS[i % RATINGS.length], micMuted: i % 2 === 1 })) : made;
    },
    [tileCount, viewerId, isDm, withVideo, withBars],
  );
  const fakeCall = useMemo(() => makeFakeCall(tiles), [tiles]);
  const withPoint = params.get('point') === '1';
  const chat = useArrivingChat(Number(params.get('unread') ?? '0'));
  const openRound = useMemo(() => withoutEvent(buildFixtureRound(phase, withPoint), isDm), [phase, withPoint, isDm]);
  const checks = useMemo(() => buildFixtureChecks(phase, openRound), [phase, openRound]);
  const base = useMemo(
    () => ({ ...withoutEvent(buildFixtureGame(phase, openRound, checks), isDm), draftPointId: withPoint ? FIXTURE_POINT_ID : null }),
    [phase, openRound, checks, withPoint, isDm],
  );
  const game = useFixtureInteractions(phase, base);

  // UAT 3: the requested Listener has no side panel (the call opens it only once the round is accepted); the fixture
  // draws what the call draws, so its pictures can be checked against that.
  const roundPanel = ['speaker-waiting', 'listener-answer', 'host-watcher', 'active-round', 'verified-10', 'watcher-thread', 'mobile-drawer'].includes(phase) && game.openRound !== null;
  const showSidePanel = roundPanel || (game.drafting && game.draftPartnerId !== null);
  const mobileDrawer = !isDesktop && showSidePanel;
  const pinnedIds = game.activeRound ? [game.activeRound.speakerId, game.activeRound.listenerId] : undefined;

  const ctxVal = useMemo(
    () => ({
      game,
      openThreadInCall: () => {},
      startFromPoint: () => {},
      onPublishedInCall: () => true,
    }),
    [game],
  );
  const panelBody =
    game.drafting ? (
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

          <main className={mobileDrawer ? `relative shrink-0 overflow-hidden pt-14 ${game.drafting ? 'max-h-[38dvh]' : '[@media(max-height:500px)]:max-h-[42dvh]'}` : 'relative min-h-0 flex-1 overflow-hidden pt-14'}>
            <CallStage
              model={{ ...dm.model, chat: undefined }}
              call={fakeCall}
              preview={null}
              onOk={() => {}}
              pinnedParticipantIds={pinnedIds}
              listening={game}
              userId={viewerId}
              authorNames={AUTHOR_NAMES}
              compactStage={mobileDrawer && Boolean(game.activeRound)}
              listeningExtras={{ onReviewPrinciple: () => setPrincipleOpen(true) }}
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

          {withBars && <CallNotices call={fakeCall} />}

          {/* Real production CallControls bar so 320px/375px/1280px layout checks verify production overflow behavior */}
          <CallControls
            model={{ ...dm.model, chat }}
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
        {isDm && <DmPrinciple open={principleOpen} game={game} onClose={() => setPrincipleOpen(false)} />}
      </div>
    </ListeningGameContext.Provider>
  );
}

/** P1776: `kind=dm` is a one-on-one call, drawn on the same meeting room stage as an event call (D4). */
function dmView(params: URLSearchParams) {
  const isDm = params.get('kind') === 'dm';
  const withVideo = params.get('video') === '1';
  const model = isDm
    ? { mode: 'direct' as const, conversationId: 'conv-id-1', name: 'Test Listener', status: '04:12', direct: true, message: null }
    : { mode: 'group' as const, conversationId: 'conv-id-1', name: 'Event Meeting', status: '04:12', direct: false, message: null };
  return { isDm, withVideo, model };
}

/** Outside events a round and the game carry no event (and no host). */
function withoutEvent<T extends object | null>(value: T, isDm: boolean): T {
  return value && isDm ? { ...value, eventId: null, ...('hostId' in value ? { hostId: null } : {}) } : value;
}

function DmPrinciple({ open, game, onClose }: { open: boolean; game: { selfOptedIn: boolean; optedInIds: ReadonlySet<string> }; onClose: () => void }) {
  return (
    <EventRoomPrincipleOverlay
      open={open}
      eventId={null}
      chatConversationId="conv-id-1"
      selfOptedIn={game.selfOptedIn}
      optedInIds={game.optedInIds}
      rosterLoaded
      callName="Test Listener"
      onClose={onClose}
      onSelectChoice={async () => true}
    />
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
