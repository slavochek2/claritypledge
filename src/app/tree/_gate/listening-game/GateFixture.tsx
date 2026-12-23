/**
 * @file GateFixture.tsx
 * @description P1725 / P955 deterministic visual QA fixture of the call screen (P1857: the real column, sheets and panels,
 * over fake people and a fake round; a live call is needed only for the chat, the transcript and the media).
 * Switch state via `?phase=`:
 *   cards-down (nobody asked yet) | drafting (choosing a point in the chat) | asked | incoming-request | number-needed |
 *   speaker-waiting (you answered) | listener-answer | active-round | verified-10 | ring-active | watcher-thread |
 *   host-watcher | others (a round you are not watching) | mobile-drawer (as active-round) | two-idle | before-yes (you have not opted in) | alone
 * `kind=dm`: a one-on-one call. `tiles=N` up to 90. `video=1`: pictures. `point=1` or `story=1`: what the round is about.
 * `unread=N`: N messages arrive. `recording=1`: the call is recorded. `transcribe=0`: transcribing is not offered; `transcribe=on`: you are transcribing.
 * `share=them` or `share=me`: a screen is shared.
 * P1862: `bars=1` rates everyone's connection, one of each kind in turn, and mutes every second person.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { EventRoomPrincipleOverlay } from '@/app/components/calls/EventRoomPrincipleOverlay';
import type { ScreenModel } from '@/app/components/calls/call-screen-model';
import { usePeopleWiring } from '@/app/components/calls/use-call-screen-actions';
import { useSidePanels } from '@/app/components/calls/use-record-panel';
import { RoomColumn } from '@/app/components/calls/room/RoomColumn';
import { RoomSide } from '@/app/components/calls/room/RoomSide';
import { SHEET_FRAME, joinLineVar } from '@/app/components/calls/room/room-style';
import { useRoomPanels, useRoomSheets } from '@/app/components/calls/room/use-room-sheets';
import { useSheetOver } from '@/app/components/calls/room/use-sheet-over';
import { DESKTOP_QUERY, useMediaQuery } from '@/app/hooks/use-media-query';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import { ListeningDraftPanel } from '@/app/pages/chat/call/ListeningDraftPanel';
import { ListeningGameContext } from '@/app/pages/chat/call/ListeningGameContext';
import { ListeningRoundThreadView } from '@/app/pages/chat/call/ListeningRoundThreadView';
import { AUTHOR_NAMES, FAKE_AUTHORS, FIXTURE_POINT_ID, MAX_TILES, buildFixtureChecks, buildFixtureGame, buildFixtureRound, makeFakeChat, makeTiles, viewerFor } from './fixture-data';
import { useFixtureContext, useFixtureWiring } from './use-fixture-call';
import { seedClarifyAvailability } from '@/app/pages/chat/use-clarify-availability';
import { cn } from '@/lib/utils';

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
    const timer = setTimeout(() => setArrived(unread), 800);
    return () => clearTimeout(timer);
  }, [unread]);
  return useMemo(() => (unread ? makeFakeChat(arrived) : undefined), [unread, arrived]);
}

/** Outside events a round and the game carry no event (and no host). */
function withoutEvent<T extends object | null>(value: T, isDm: boolean): T {
  return value && isDm ? { ...value, eventId: null, ...('hostId' in value ? { hostId: null } : {}) } : value;
}

function useFixtureGame(params: URLSearchParams, phase: string, isDm: boolean) {
  const withPoint = params.get('point') === '1';
  const withStory = params.get('story') === '1';
  const openRound = useMemo(() => withoutEvent(buildFixtureRound(phase, withPoint, withStory), isDm), [phase, withPoint, withStory, isDm]);
  const checks = useMemo(() => buildFixtureChecks(phase, openRound), [phase, openRound]);
  const base = useMemo(
    () => ({ ...withoutEvent(buildFixtureGame(phase, openRound, checks), isDm), draftPointId: withPoint ? FIXTURE_POINT_ID : null }),
    [phase, openRound, checks, withPoint, isDm],
  );
  return useFixtureInteractions(phase, base);
}

const TRANSCRIBE = { on: false, starting: false, start: () => undefined, askStart: () => undefined, tryAgain: () => undefined, stop: () => undefined };
const TRANSCRIBING = { ...TRANSCRIBE, on: true };
const transcribeOf = (param: string | null) => (param === '0' ? undefined : param === 'on' ? TRANSCRIBING : TRANSCRIBE);
const nothing = () => undefined;
const NOT_ASKED = { open: false, cancel: nothing, confirm: nothing };

/** What stands in the chat's place. */
function panelOf(game: ReturnType<typeof useFixtureWiring>, { viewerId, isDesktop, tiles }: { viewerId: string; isDesktop: boolean; tiles: ReturnType<typeof makeTiles> }) {
  // Where the round stands in a call: the chat's place on a desktop, a phone's own card (RoomColumn) or, for a watcher, a sheet.
  // P1857 D55, D72: your own request waits in the panel too; a request to you is a notice at the top (RoomNotices).
  const ownRound = game.round.rootId !== null;
  const watched = game.activeThreadId;
  const desktopPanelRound = ownRound && !(game.listening.openRound?.status === 'pending' && game.listening.openRound.partnerId === viewerId);
  const showsRound = game.listening.openRound !== null && (isDesktop ? desktopPanelRound || watched !== null : !ownRound && watched !== null);
  if (game.listening.drafting) return <ListeningDraftPanel conversationId="conv-id-1" userId={viewerId} game={game.listening} tiles={tiles} authorNames={AUTHOR_NAMES} onAsk={nothing} />;
  if (!showsRound) return null;
  return <ListeningRoundThreadView conversationId="conv-id-1" rootId="root-msg-1" viewerId={viewerId} authors={FAKE_AUTHORS} onBackToChat={() => game.setActiveThreadId(null)} closePanel={() => game.setActiveThreadId(null)} />;
}

const RATINGS = ['poor', 'excellent', 'good', 'lost'] as const;

/** The side panel's frame. A watcher's round on a phone is the round sheet, which tells the stage how far it reaches over it
 *  (P1857 round 7, D102), as the call's own sheet does. */
function useFixtureSheet(phase: string, isDesktop: boolean, open: boolean) {
  const ref = useRef<HTMLElement>(null);
  const watching = phase === 'watcher-thread' || phase === 'host-watcher';
  useSheetOver(ref, !isDesktop && watching && open);
  return { ref, className: isDesktop ? SHEET_FRAME.desktop : watching ? SHEET_FRAME.phoneRound : phase === 'drafting' ? SHEET_FRAME.phoneAboveTray : SHEET_FRAME.phone };
}

export function GateFixture() {
  const [params] = useSearchParams();
  const phase = params.get('phase') ?? 'active-round';
  const isDm = params.get('kind') === 'dm';
  const withVideo = params.get('video') === '1';
  const tileCount = phase === 'alone' ? 1 : isDm ? 2 : Math.max(1, Math.min(MAX_TILES, Number(params.get('tiles') ?? '6')));
  const isDesktop = useMediaQuery(DESKTOP_QUERY);
  const root = useRef<HTMLDivElement>(null);
  const viewerId = viewerFor(phase);
  const withBars = params.get('bars') === '1';
  // ?clarify=1: the server has said Clarify drafting is on, so a phone's card shows Clarify beside the ask (D20 at 320 px).
  useState(() => { if (params.get('clarify') === '1') seedClarifyAvailability(true); });
  const tiles = useMemo(() => {
    const made = makeTiles(tileCount, viewerId, 'user-id-2', withVideo);
    return withBars ? made.map((t, i) => ({ ...t, quality: RATINGS[i % RATINGS.length], micMuted: i % 2 === 1 })) : made;
  }, [tileCount, viewerId, withVideo, withBars]);
  const ctx = useFixtureContext(tiles, params.get('recording') === '1', (params.get('share') ?? undefined) as 'me' | 'them' | undefined);
  const listening = useFixtureGame(params, phase, isDm);
  const game = useFixtureWiring(listening, viewerId, tiles, phase === 'watcher-thread' || phase === 'host-watcher');
  const { people, record } = useSidePanels(isDesktop, usePeopleWiring(tiles, true, FAKE_AUTHORS, root), root);
  const panels = useRoomPanels({ sheets: useRoomSheets(true, root), people, record, ask: game.ask, isDesktop, root });
  const chat = useArrivingChat(Number(params.get('unread') ?? '0'));
  const model: ScreenModel = { mode: isDm ? 'direct' : 'group', conversationId: 'conv-id-1', name: isDm ? 'Test Listener' : 'Event Meeting', status: '04:12', direct: isDm, message: null, chat } as unknown as ScreenModel;

  const panel = panelOf(game, { viewerId, isDesktop, tiles });
  const sheet = useFixtureSheet(phase, isDesktop, panel !== null && !panels.covering);
  const sideGame = useMemo(() => ({ ...game, round: { ...game.round, rootId: null }, listening: { ...game.listening, drafting: false } }), [game]);

  return (
    <ListeningGameContext.Provider value={game.listeningCtxValue}>
      <div ref={root} data-testid="p1725-gate-fixture" data-phase={phase} className={cn('fixed inset-0 flex overflow-hidden bg-neutral-900 text-white', joinLineVar(params.get('other') === '1', isDesktop))}>
        <RoomColumn
          ctx={ctx} model={model} userId={viewerId} authors={FAKE_AUTHORS} game={game}
          tr={{ transcribe: transcribeOf(params.get('transcribe')), otherName: params.get('other') === '1' ? 'Test Listener' : null, onJoin: params.get('other') === '1' ? nothing : undefined, onAction: nothing, question: NOT_ASKED }}
          panels={panels} isDesktop={isDesktop} inCall panelOpen={panel !== null || panels.covering} topHeader="pt-2"
          chat={{ press: nothing, shown: false, roundAway: panels.covering, choiceShown: game.listening.drafting && !panels.covering }} minimise={nothing} pillGone={false} onEnd={nothing} onMirror={nothing}
          onReturnToRound={() => { panels.uncover(); game.round.unfold(); }} goToChat={nothing}
        />
        {panel && !panels.covering && (
          <aside ref={sheet.ref} data-testid={isDesktop ? 'call-chat-panel' : 'call-mobile-drawer'} className={sheet.className}>{panel}</aside>
        )}
        {/* The fixture has no chat panel (chatProps is empty) and draws the point-or-story choice itself (panelOf), so its
            RoomSide is told no choice is open and no round is yours: P1857 D46, D69 keep the chat panel mounted then, which needs
            real props. */}
        <RoomSide ctx={ctx} model={model} userId={viewerId} authors={FAKE_AUTHORS} game={sideGame} transcribe={TRANSCRIBE} panels={panels} isDesktop={isDesktop} chatOpen={false} chatProps={{} as never} />
        <EventRoomPrincipleOverlay
          open={game.principleOpen} eventId={null} chatConversationId="conv-id-1" selfOptedIn={game.listening.selfOptedIn} optedInIds={game.listening.optedInIds}
          rosterLoaded callName={model.name} onClose={() => game.setPrincipleOpen(false)} onSelectChoice={game.ask.choosePrinciple}
        />
      </div>
    </ListeningGameContext.Provider>
  );
}
