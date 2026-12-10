/**
 * @file CallScreen.tsx
 * @description P1711 D24 + P1725 (2026-12-02 redesign): full-window call overlay.
 */
import { type ReactNode, type RefObject, Suspense, lazy, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { ChevronDown, PictureInPicture2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useRoomCall, type CallContextValue } from '@/app/contexts/call-context';
import { useRoomCapture } from '@/app/contexts/room-capture-context';
import { useOfflineStripShown } from '@/app/contexts/offline-status-context';
import { claimRoomBar } from '@/app/components/session/room-bar-owner';
import { LIVE_SESSION_JOIN, TRANSCRIBE_STARTING } from '@/app/components/session/capture-copy';
import { LiveSessionAnnouncer, LiveSessionText } from '@/app/components/session/LiveSessionText';
import { ChatContext } from '@/app/pages/chat/chat-state';
import { chatPath } from '@/app/pages/chat/chat-view-model';
import { useRecordingOff } from '@/app/pages/chat/use-chat-home';
import { DESKTOP_QUERY, useMediaQuery } from '@/app/hooks/use-media-query';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { CallStage } from './CallStage';
import { AfterLeaveActions } from './AfterLeaveActions';
import { CallPeopleButton } from './CallPeopleButton';
import { CallPeoplePanel } from './CallPeoplePanel';
import { chatControlOpen, chatOrBack, useBoundedCallLeave, usePeopleWiring, type PeopleWiring } from './use-call-screen-actions';
import { CallControls, type ListeningBarActions } from './CallControls';
import { CallNotices } from './CallNotices';
import { MeetingCallExtras, MeetingCallTitle, MeetingPeopleAction } from '@/app/pages/chat/meeting/MeetingCallExtras';
import { screenModel, type ScreenModel } from './call-screen-model';
import { useCallCount, useCallTranscribe } from './use-call-transcribe';
import { useNow, useWakeLock } from './call-ui-kit';
import { useFocusTrap } from './use-focus-trap';
import { useCallMirror, type CallMirror } from './use-call-mirror';
import { CALL_SCREEN_ATTR } from './call-screen-layer';
import { openFloatingWindow, useEndSharedWithFloatingWindow, useFloatingWindowAvailable } from './floating-window-store';
import { CallPartBoundary } from './call-part-boundary';
import { CallChatPanel } from './CallChatPanel';
import { CallTranscribePill } from './CallTranscribePill';
import { CallPrincipleOverlay } from './CallPrincipleOverlay';
import { gameCallKinds, hidesCallName, useCallGame } from './call-screen-game-layout';
import { useCallListeningWiring } from './use-call-listening-wiring';
import { callPanelKey, recallCallPanel } from './call-panel-memory';
import { ListeningGameContext } from '@/app/pages/chat/call/ListeningGameContext';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';

const ChatTranscribeAction = lazy(() => import('@/app/pages/chat/ChatTranscribe').then((m) => ({ default: m.ChatTranscribeAction })));

function LiveLine({ name, onJoin, starting = false }: { name: string; onJoin: (() => void) | undefined; starting?: boolean }) {
  return (
    <div className="mt-1 flex min-h-11 items-center justify-center gap-2 text-xs text-white/80" data-testid="call-live-session">
      <LiveSessionText name={name} />
      {onJoin && (
        <Button type="button" onClick={starting ? undefined : (e) => { e.currentTarget.focus(); onJoin(); }} aria-busy={starting || undefined} aria-disabled={starting || undefined} className="min-h-11 shrink-0 rounded-full px-4 aria-disabled:pointer-events-none aria-disabled:opacity-70">
          {starting ? TRANSCRIBE_STARTING : LIVE_SESSION_JOIN}
        </Button>
      )}
    </div>
  );
}

/** The top-left pills (Minimise, Pop out): one look, so the two cannot drift apart. */
const TOP_PILL = 'pointer-events-auto flex h-10 min-w-10 shrink-0 items-center justify-center gap-1 rounded-full bg-white/15 px-2 text-xs font-semibold text-white shadow backdrop-blur hover:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white sm:pr-3';

function MinimiseButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      data-testid="call-minimise"
      aria-label={CALL_SCREEN_COPY.minimise}
      title={CALL_SCREEN_COPY.minimise}
      onClick={onClick}
      className={TOP_PILL}
    >
      {/* P1725 UAT 3: no larger than the pill's Clarify (40px, text-xs; the 40px touch-target floor). */}
      <ChevronDown className="h-4 w-4" aria-hidden="true" />
      <span className="hidden sm:inline">{CALL_SCREEN_COPY.minimise}</span>
    </button>
  );
}

/** P1796: opens the floating call window; shown only once the window's code is loaded in a browser that offers it. */
function PopOutButton() {
  const available = useFloatingWindowAvailable();
  if (!available) return null;
  return (
    <button
      type="button"
      data-testid="call-pop-out"
      aria-label={CALL_SCREEN_COPY.popOut}
      title={CALL_SCREEN_COPY.popOut}
      onClick={openFloatingWindow}
      className={TOP_PILL}
    >
      <PictureInPicture2 className="h-4 w-4" aria-hidden="true" />
      <span className="hidden sm:inline">{CALL_SCREEN_COPY.popOut}</span>
    </button>
  );
}

/** No page scroll behind the screen, and the room bar is the screen's while it is open. */
function useNoPageScroll() {
  useLayoutEffect(() => claimRoomBar(), []);
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add('call-screen-open');
    return () => root.classList.remove('call-screen-open');
  }, []);
}

/** A route change minimises an open screen. One exception (P1820): the move that completes the opening itself. An
 * instant meeting opens its chat and its call together, and the router commits the move as a transition after the
 * screen has opened, so a move onto the call's own chat within OPENING_MOVE_MS of the screen opening keeps it open.
 * Any later move, or any other one, minimises as before. */
const OPENING_MOVE_MS = 1500;
function useMinimiseOnNavigation(ctx: CallContextValue | null) {
  const { pathname } = useLocation();
  const open = Boolean(ctx?.screenOpen);
  const prev = useRef({ pathname, open });
  const openedAt = useRef<number | null>(null);
  useEffect(() => {
    const was = prev.current;
    prev.current = { pathname, open };
    if (!open) openedAt.current = null;
    else if (!was.open) openedAt.current = Date.now();
    if (pathname === was.pathname) return;
    const opening = openedAt.current !== null && Date.now() - openedAt.current < OPENING_MOVE_MS;
    const ownChat = opening && !!ctx?.lastConversationId && pathname === chatPath(ctx.lastConversationId);
    openedAt.current = null;
    if (open && !ownChat) ctx?.setScreenOpen(false);
  }, [pathname, open, ctx]);
}

const SCREEN_TOP = {
  online: { screen: 'top-0', header: 'pt-[max(0.5rem,env(safe-area-inset-top))]' },
  offline: { screen: 'top-[calc(1.75rem+env(safe-area-inset-top))]', header: 'pt-2' },
} as const;

const MODAL_CARD = '[role="alertdialog"][aria-modal="true"]';

function StripBand() {
  return <div aria-hidden="true" data-testid="call-screen-band" className="absolute inset-x-0 bottom-full h-[calc(1.75rem+env(safe-area-inset-top))] bg-neutral-900" />;
}

function useEscapeMinimises(minimise: () => void, callMirror: CallMirror | null, chatOpen: boolean, principleOpen: boolean) {
  const mirror = useRef<(() => void) | null>(null);
  mirror.current = callMirror && chatOpen ? callMirror.close : null;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || principleOpen || document.querySelector(MODAL_CARD)) return;
      (mirror.current ?? minimise)();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [minimise, principleOpen]);
}

function CallScreenTopChrome({
  isEventCall, hideName, barVisible, topHeader, model, tr, minimise, people,
}: {
  isEventCall: boolean;
  /**
   * P1776 (founder, phone): the name-and-timer block goes while a round is open under the tiles (kept for screen readers);
   * the top row stays. It stays visible while the other person transcribes (it then holds the Join button) and while the call says
   * it is reconnecting.
   */
  hideName: boolean;
  barVisible: boolean;
  topHeader: string;
  model: ScreenModel;
  tr: ReturnType<typeof useCallTranscribe>;
  minimise: () => void;
  /** P1777 D2: the people button, in a call only. */
  people: ReactNode;
}) {
  const capture = useRoomCapture();
  if (!isEventCall) {
    // Review round 3: the blue bar this replaces could stop a transcript running in another chat, so the pill keeps that
    // Stop (it asks first like every Stop). This call's own transcript stops through the call's control as before.
    const { roomId, endMyCapture } = capture;
    const stopOther = roomId ? () => endMyCapture(roomId, { stop: true }) : undefined;
    // P1783 (founder, 2026-12-04): a one-on-one call carries the same transcription pill as a meeting call, not the page's
    // blue bar, laid out as the meeting's top row: Minimise on the left at the top, the pill beside it (right on a phone,
    // centred from sm). The name and the timer keep the middle of the screen below.
    return (
      <>
        {/* Review (Opus): one row that is always there, so Minimise never moves or loses focus and the name never jumps
            when the pill comes and goes. */}
        <div data-testid="call-direct-pill-row" className={`flex min-h-11 shrink-0 items-center justify-between gap-1 px-1.5 sm:gap-2 sm:px-3 ${topHeader}`}>
          <div className="flex shrink-0 gap-1" data-testid="call-minimise-column"><MinimiseButton onClick={minimise} /><PopOutButton /></div>
          <div className="flex min-w-0 flex-1 items-center justify-end sm:justify-center">
            {barVisible && <CallTranscribePill onOpenRoom={minimise} onStop={tr.transcribe?.on ? tr.transcribe.stop : stopOther} />}
          </div>
          <span aria-hidden="true" className="hidden w-24 shrink-0 sm:block" />
        </div>
        <header className={`grid shrink-0 grid-cols-[1fr_auto_1fr] items-start gap-2 px-2 ${hideName && !tr.otherName && model.status !== CALL_SCREEN_COPY.reconnecting ? 'sr-only' : ''}`} data-testid="call-name-block">
          <span aria-hidden="true" />
          <div className="min-w-0 max-w-[calc(100vw-8rem)] pt-1 text-center sm:max-w-md">
            <MeetingCallTitle name={model.name} conversationId={model.conversationId} chat={model.chat} />
            <p role="status" className="min-h-5 truncate text-sm tabular-nums text-white/75" data-testid="call-screen-status">{model.status}</p>
            <LiveSessionAnnouncer name={tr.otherName} />
            {tr.otherName && <LiveLine name={tr.otherName} onJoin={tr.transcribe?.start} starting={tr.transcribe?.starting} />}
          </div>
          <div className="flex justify-end" data-testid="call-people-column">{people}</div>
        </header>
      </>
    );
  }
  return (
    <>
      <LiveSessionAnnouncer name={tr.otherName} />
      <div
        data-testid="call-floating-top-row"
        className={`pointer-events-none absolute inset-x-0 top-0 z-30 flex items-center justify-between gap-2 px-2.5 sm:px-3 ${topHeader}`}
      >
        <div className="flex shrink-0 gap-1" data-testid="call-minimise-column">
          <MinimiseButton onClick={minimise} />
          <PopOutButton />
        </div>
        <div className="flex min-w-0 flex-1 items-center justify-end sm:justify-center">
          {barVisible && <CallTranscribePill onOpenRoom={minimise} onStop={tr.transcribe?.on ? tr.transcribe.stop : undefined} />}
          {!barVisible && tr.otherName && (
            <div className="pointer-events-auto rounded-full bg-neutral-800/90 px-3 py-0.5 shadow backdrop-blur">
              <LiveLine name={tr.otherName} onJoin={tr.transcribe?.start} starting={tr.transcribe?.starting} />
            </div>
          )}
        </div>
        <div className="flex shrink-0 justify-end sm:w-24" data-testid="call-people-column">{people}</div>
      </div>
    </>
  );
}

function CallScreenMainColumn({
  barVisible, topHeader, model, tr, minimise, isEventCall, inCall, ctx, userId,
  game, panel, mobileDrawer, panelProps, listeningBar, onChat, onEnd, goToChat, people, isDesktop,
}: {
  barVisible: boolean;
  topHeader: string;
  model: ScreenModel;
  tr: ReturnType<typeof useCallTranscribe>;
  minimise: () => void;
  isEventCall: boolean;
  inCall: boolean;
  ctx: CallContextValue;
  userId: string;
  game: ReturnType<typeof useCallListeningWiring>;
  panel: boolean;
  mobileDrawer: boolean;
  panelProps: Parameters<typeof CallChatPanel>[0];
  listeningBar: ListeningBarActions | null;
  onChat: () => void;
  onEnd: () => void;
  goToChat: (to: string, intent?: 'follow') => unknown;
  people: PeopleWiring;
  isDesktop: boolean;
}) {
  const mainPad = isEventCall ? 'pt-14' : '';
  // P1767: while drafting on a phone the tiles leave room for the number (two people stack, and pushed it under the bar).
  const mainClass = mobileDrawer
    ? `relative shrink-0 overflow-hidden ${game.listening.drafting ? 'max-h-[38dvh]' : '[@media(max-height:500px)]:max-h-[42dvh]'} ${mainPad}`
    : `relative min-h-0 flex-1 overflow-hidden ${mainPad}`;
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <CallScreenTopChrome isEventCall={isEventCall} hideName={hidesCallName(isEventCall, mobileDrawer)} barVisible={barVisible} topHeader={topHeader} model={model} tr={tr} minimise={minimise} people={inCall ? <CallPeopleButton count={people.list.length} open={people.open} onClick={people.toggle} /> : null} />
      <main className={mainClass}>
        <CallStage
          model={model}
          call={ctx.call}
          preview={ctx.direct.preview}
          onOk={ctx.dismiss}
          pinnedParticipantIds={game.pinnedIds}
          listening={game.listening.enabled ? game.listening : undefined}
          userId={userId}
          authorNames={game.authorNames}
          compactStage={mobileDrawer && Boolean(game.listening.activeRound)}
          afterLeave={<AfterLeaveActions ctx={ctx} model={model} goToChat={goToChat} />}
          listeningExtras={game.listening.enabled ? {
            onReviewPrinciple: () => game.setPrincipleOpen(true),
            notices: game.tileNotices,
            showNotice: game.showTileNotice,
          } : undefined}
        />
      </main>
      {/* P1777: hidden, never unmounted, under the list, so an open round keeps its state (its search, its score). */}
      {mobileDrawer && <div className={people.open ? 'hidden' : 'contents'}><CallChatPanel {...panelProps} mobileDrawer covered={people.open} /></div>}
      {/* P1777 D2: on a phone the list is a full-height drawer over the call, which goes on behind it. */}
      {people.open && !isDesktop && (
        <div className="absolute inset-0 z-40 flex flex-col bg-neutral-900">
          <CallPeoplePanel people={people.list} onClose={people.close} mobileDrawer action={<MeetingPeopleAction conversationId={model.conversationId} chat={model.chat} />} />
        </div>
      )}
      <div className="relative flex shrink-0 flex-col gap-1">
        <MeetingCallExtras active={inCall} conversationId={ctx.conversationId} chat={model.chat} />
        {(inCall || model.mode === 'ringing') && <CallNotices call={ctx.call} extra={ctx.direct.cameraRefused ? CALL_SCREEN_COPY.cameraRefused : null} />}
        <CallControls
          model={model}
          ctx={ctx}
          chatOpen={chatControlOpen(panel || mobileDrawer, people)}
          chatDot={(model.chat?.unreadCount ?? 0) > 0 || Boolean(game.openRoundThreadId)}
          onChat={onChat}
          onEnd={onEnd}
          transcribe={tr.transcribe ?? null}
          listeningBar={listeningBar}
        />
      </div>
    </div>
  );
}

/** Event calls: the room actions (bell, principle) live on the tiles; the bar keeps call controls only. */
/** UAT round 2: in an event call Stop lives on the transcribing banner, so the bar drops its Transcribe while that
 *  banner (and so its Stop) is on screen; with the banner hidden (an automatic pause) the bar keeps it. */
function buildListeningBarActions(isEventCall: boolean, bannerVisible: boolean): ListeningBarActions | null {
  return isEventCall ? { hideTranscribeWhileOn: bannerVisible } : null;
}

function buildChatToggleHandler(opts: {
  isDesktop: boolean;
  isEventCall: boolean;
  chatOpen: boolean;
  openRoundThreadId: string | null;
  conversationId: string;
  minimise: () => void;
  goToChat: (to: string, intent?: 'follow') => unknown;
  setActiveThreadId: (id: string | null) => void;
  setChatOpen: React.Dispatch<React.SetStateAction<boolean>>;
}) {
  const { isDesktop, isEventCall, chatOpen, openRoundThreadId, conversationId, minimise, goToChat, setActiveThreadId, setChatOpen } = opts;
  return () => {
    if (!isDesktop && !isEventCall) {
      minimise();
      goToChat(chatPath(conversationId), 'follow');
      return;
    }
    if (!chatOpen && openRoundThreadId) {
      setActiveThreadId(openRoundThreadId);
      setChatOpen(true);
      return;
    }
    setChatOpen((o) => !o);
  };
}

function ScreenSideOverlays({
  inCall, model, callCount, callStatus, onTranscribeAction, panel, panelProps, isEventCall, isGameCall, game, userId, people, isDesktop,
}: {
  inCall: boolean;
  model: ScreenModel;
  callCount: number;
  callStatus: CallContextValue['call']['status'];
  onTranscribeAction: ReturnType<typeof useCallTranscribe>['onAction'];
  panel: boolean;
  panelProps: Parameters<typeof CallChatPanel>[0];
  isEventCall: boolean;
  isGameCall: boolean;
  game: ReturnType<typeof useCallListeningWiring>;
  userId: string;
  people: PeopleWiring;
  isDesktop: boolean;
}) {
  // P1777 D2: the list takes the chat panel's place while open; the panel is only hidden, so a round keeps its state behind it.
  const peopleSide = inCall && isDesktop && people.open;
  return (
    <>
      {inCall && model.chat && callStatus !== 'leaving' && (
        <CallPartBoundary key={`${model.conversationId}:${callCount}`} part="chat-transcribe">
          <Suspense fallback={null}><ChatTranscribeAction chat={model.chat} onAction={onTranscribeAction} /></Suspense>
        </CallPartBoundary>
      )}
      {peopleSide && <CallPeoplePanel people={people.list} onClose={people.close} action={<MeetingPeopleAction conversationId={model.conversationId} chat={model.chat} />} />}
      {panel && <div className={peopleSide ? 'hidden' : 'contents'}><CallChatPanel {...panelProps} covered={peopleSide} /></div>}
      {isGameCall && <CallPrincipleOverlay isEventCall={isEventCall} model={model} game={game} userId={userId} />}
    </>
  );
}

/** UAT 3: minimising unmounts the screen; returning restores the side panel the person had, for this call. */
function useRecalledChatOpen(ctx: CallContextValue, conversationId: string) {
  const panelKey = callPanelKey(conversationId, ctx.running.get(conversationId)?.startedAt);
  const [chatOpen, setChatOpen] = useState(() => recallCallPanel(panelKey)?.chatOpen ?? false);
  const openPanel = useCallback(() => setChatOpen(true), []);
  return { panelKey, chatOpen, setChatOpen, openPanel };
}

/** Close the side panel and its round, and give focus back to the Chat control. */
function closeSidePanel(root: RefObject<HTMLDivElement | null>, setChatOpen: (open: boolean) => void, setActiveThreadId: (id: string | null) => void) {
  setChatOpen(false);
  setActiveThreadId(null);
  root.current?.querySelector<HTMLElement>('[data-testid="call-chat"]')?.focus();
}

function Screen({ ctx, model, userId, authors, goToChat }: {
  ctx: CallContextValue;
  model: ScreenModel;
  userId: string;
  authors?: Record<string, ChatAuthor>;
  goToChat: (to: string, intent?: 'follow') => unknown;
}) {
  useNoPageScroll();
  const isDesktop = useMediaQuery(DESKTOP_QUERY);
  const { panelKey, chatOpen, setChatOpen, openPanel } = useRecalledChatOpen(ctx, model.conversationId);
  const { barVisible } = useRoomCapture();
  const offline = useOfflineStripShown();
  const minimise = useCallback(() => ctx.setScreenOpen(false), [ctx]);
  const { inCall, isEventCall, isGameCall } = gameCallKinds(model);
  const mirror = useCallMirror({ isDesktop, chatOpen, openPanel, minimise, keepInCallOnMobile: isEventCall });
  const root = useRef<HTMLDivElement>(null);
  const [returnTo] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null));
  useFocusTrap(root, returnTo);
  const tr = useCallTranscribe(ctx, model, inCall);
  const callCount = useCallCount(ctx.call.status);
  const { game, mobileDrawer } = useCallGame({ ctx, model, inCall, isDesktop, isEventCall, isGameCall, userId, authors, chatOpen, setChatOpen, panelKey, mirror });
  useEscapeMinimises(minimise, mirror, chatOpen, game.principleOpen);

  const panel = inCall && chatOpen && isDesktop;
  const onChat = buildChatToggleHandler({
    isDesktop, isEventCall, chatOpen, openRoundThreadId: game.openRoundThreadId, conversationId: model.conversationId,
    minimise, goToChat, setActiveThreadId: game.setActiveThreadId, setChatOpen,
  });
  const people = usePeopleWiring(ctx.call.tiles, inCall, authors, root);
  const handleEnd = useEndSharedWithFloatingWindow(useBoundedCallLeave(ctx, model.conversationId, game.listening, true));
  const top = offline ? SCREEN_TOP.offline : SCREEN_TOP.online;
  const panelProps = {
    model, callCount, mirror, isEventCall: isGameCall, userId, listening: game.listening, tiles: ctx.call.tiles,
    authorNames: game.authorNames, activeThreadId: game.activeThreadId,
    onOpenRoundThread: game.openThreadInCall, onCloseThread: () => game.setActiveThreadId(null), onClose: () => closeSidePanel(root, setChatOpen, game.setActiveThreadId),
  };

  return (
    <ListeningGameContext.Provider value={game.listeningCtxValue}>
      <div ref={root} tabIndex={-1} role="dialog" aria-modal="true" aria-label={model.name} data-testid="call-screen" {...{ [CALL_SCREEN_ATTR]: '' }} data-mode={model.mode} className={`fixed inset-x-0 bottom-0 z-50 flex overflow-hidden bg-neutral-900 text-white outline-none ${top.screen}`}>
        {offline && <StripBand />}
        <CallScreenMainColumn
          barVisible={barVisible} topHeader={top.header} model={model} tr={tr} minimise={minimise}
          isEventCall={isEventCall} inCall={inCall} ctx={ctx} userId={userId} game={game}
          panel={panel} mobileDrawer={mobileDrawer} panelProps={panelProps}
          listeningBar={buildListeningBarActions(isEventCall, barVisible)} onChat={chatOrBack(people, chatOpen, onChat)} onEnd={handleEnd} goToChat={goToChat} people={people} isDesktop={isDesktop}
        />
        <ScreenSideOverlays inCall={inCall} model={model} callCount={callCount} callStatus={ctx.call.status} onTranscribeAction={tr.onAction} panel={panel} panelProps={panelProps} isEventCall={isEventCall} isGameCall={isGameCall} game={game} userId={userId} people={people} isDesktop={isDesktop} />
      </div>
    </ListeningGameContext.Provider>
  );
}

export function CallScreen() {
  const ctx = useRoomCall();
  const chat = useContext(ChatContext);
  useMinimiseOnNavigation(ctx);
  const now = useNow(Boolean(ctx?.screenOpen));
  const model = ctx && chat ? screenModel(ctx, chat.chats, now) : null;
  const open = Boolean(ctx?.screenOpen && model);
  useWakeLock(open && (model?.mode === 'ringing' || model?.mode === 'connecting' || model?.mode === 'direct' || model?.mode === 'group'));
  const recordingOff = useRecordingOff(open);
  if (!open || !ctx || !chat || !model || !recordingOff) return null;
  return createPortal(<Screen ctx={ctx} model={model} userId={chat.userId} authors={chat.authors} goToChat={chat.goToChat} />, document.body);
}
