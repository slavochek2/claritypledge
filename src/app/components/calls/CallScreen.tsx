/**
 * @file CallScreen.tsx
 * @description P1711 D24: the call screen. While a call is open (ringing, connecting, connected, or an abnormal end
 * waiting for OK) it fills the window above every page, the app header included. Minimise, Escape, Back on a phone or any
 * navigation shrinks it to the strip (CallBar.tsx). On desktop, Chat opens the call's chat in a 360 px panel on the right;
 * on a phone it minimises the call and opens the chat, with the strip on top.
 */
import { Suspense, lazy, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useRoomCall, type CallContextValue } from '@/app/contexts/call-context';
import { useRoomCapture } from '@/app/contexts/room-capture-context';
import { useOfflineStripShown } from '@/app/contexts/offline-status-context';
import { claimRoomBar } from '@/app/components/session/room-bar-owner';
import { RoomCaptureBar } from '@/app/components/session/room-capture-bar';
import { LIVE_SESSION_JOIN, TRANSCRIBE_STARTING } from '@/app/components/session/capture-copy';
import { LiveSessionAnnouncer, LiveSessionText } from '@/app/components/session/LiveSessionText';
import { ChatContext } from '@/app/pages/chat/chat-state';
import { chatPath } from '@/app/pages/chat/chat-view-model';
import { useRecordingOff } from '@/app/pages/chat/use-chat-home';
import { DESKTOP_QUERY, useMediaQuery } from '@/app/hooks/use-media-query';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { CallStage } from './CallStage';
import { CallControls } from './CallControls';
import { CallNotices } from './CallNotices';
import { screenModel, type ScreenModel } from './call-screen-model';
import { useCallCount, useCallTranscribe } from './use-call-transcribe';
import { useNow, useWakeLock } from './call-ui-kit';
import { useFocusTrap } from './use-focus-trap';
import { useCallMirror, type CallMirror } from './use-call-mirror';
import { CALL_SCREEN_ATTR } from './call-screen-layer';
import { CallPartBoundary } from './call-part-boundary';
import { ListeningRoundBar } from './ListeningRoundBar';
import { InCallOptInSheet } from './InCallOptInSheet';
import { CallChatPanel } from './CallChatPanel';
import { useCallListeningWiring } from './use-call-listening-wiring';
import { ListeningGameContext } from '@/app/pages/chat/call/ListeningGameContext';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';

// The transcribe code loads only once a call is up, so it stays out of the bundle every page loads.
const ChatTranscribeAction = lazy(() => import('@/app/pages/chat/ChatTranscribe').then((m) => ({ default: m.ChatTranscribeAction })));

/** "{name} is transcribing · Join", under the call's status (founder, 2026-11-26: on the call screen, not only in its chat). */
function LiveLine({ name, onJoin, starting = false }: { name: string; onJoin: (() => void) | undefined; starting?: boolean }) {
  return (
    // Review (Gemini 2, 3; Codex 7): a block line, and the shared filled-blue Button (design-system rule 8) at 44 px.
    <div className="mt-1 flex min-h-11 items-center justify-center gap-2 text-xs text-white/80" data-testid="call-live-session">
      <LiveSessionText name={name} />
      {/* Focused on a tap (Safari does not), as the call's round buttons are (review round 7, Codex 7). */}
      {onJoin && (
        <Button type="button" onClick={starting ? undefined : (e) => { e.currentTarget.focus(); onJoin(); }} aria-busy={starting || undefined} aria-disabled={starting || undefined} className="min-h-11 shrink-0 rounded-full px-4 aria-disabled:pointer-events-none aria-disabled:opacity-70">
          {starting ? TRANSCRIBE_STARTING : LIVE_SESSION_JOIN}
        </Button>
      )}
    </div>
  );
}

/** Minimise: a filled round button, labelled from the sm width up, so it reads as the way back to the app (founder, 2026-11-26). */
function MinimiseButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      data-testid="call-minimise"
      aria-label={CALL_SCREEN_COPY.minimise}
      title={CALL_SCREEN_COPY.minimise}
      onClick={onClick}
      className="flex h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-full bg-white/15 px-2.5 text-sm font-medium hover:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white sm:pr-4"
    >
      <ChevronDown className="h-6 w-6" aria-hidden="true" />
      <span className="hidden sm:inline">{CALL_SCREEN_COPY.minimise}</span>
    </button>
  );
}

export function CallScreen() {
  const ctx = useRoomCall();
  const chat = useContext(ChatContext);
  const open = !!ctx?.screenOpen;
  const now = useNow(open);
  const model = ctx && chat && open ? screenModel(ctx, chat.chats, now) : null;
  useMinimiseOnNavigation(ctx);
  useWakeLock(!!model && model.mode !== 'ended' && model.mode !== 'refused' && model.mode !== 'outcome');
  // The screen shows the chat's messages and names: session recording is off before any of it mounts (privacy policy).
  const recordingOff = useRecordingOff(!!model);
  if (!ctx || !chat || !model || !recordingOff) return null;
  return createPortal(<Screen ctx={ctx} model={model} userId={chat.userId} authors={chat.authors} goToChat={chat.goToChat} />, document.body);
}

/** D24: any navigation (Back on a phone included) minimises the call screen. */
function useMinimiseOnNavigation(ctx: CallContextValue | null) {
  const { pathname } = useLocation();
  const last = useRef(pathname);
  const minimise = ctx?.setScreenOpen;
  useEffect(() => {
    if (last.current === pathname) return;
    last.current = pathname;
    minimise?.(false);
  }, [pathname, minimise]);
}

/** Where the screen and its header start: at the window's top, or below the offline strip (review round 5d, Opus N2). */
const SCREEN_TOP = {
  online: { screen: 'top-0', header: 'pt-[max(0.5rem,env(safe-area-inset-top))]' },
  offline: { screen: 'top-[calc(1.75rem+env(safe-area-inset-top))]', header: 'pt-2' },
};

/** The incoming call card (IncomingCall.tsx), the only modal alertdialog in the app. */
const MODAL_CARD = '[role="alertdialog"][aria-modal="true"]';

/** Offline, the screen starts below the strip; this band fills the strip's height above it, so on a page that draws no
 *  strip (/donate, an embed) nothing of the page shows or takes a press there. The strip, where drawn, sits over it
 *  (review round 5e, Opus R3). */
function StripBand() {
  return <div aria-hidden="true" data-testid="call-screen-band" className="absolute inset-x-0 bottom-full h-[calc(1.75rem+env(safe-area-inset-top))] bg-neutral-900" />;
}

/** While the screen is up the page behind it does not scroll, so where scrollbars always show, the page's does not stand
 *  beside the call (review round 4, visual check). */
function useNoPageScroll() {
  // A class with its rule in index.css (review round 5, Gemini 6, Codex 6): it also releases the page's scrollbar gutter.
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add('call-screen-open');
    return () => root.classList.remove('call-screen-open');
  }, []);
}

/** Escape minimises the screen; while the panel shows the Mirror it closes the Mirror instead, and the call stays up. The
 *  chat page under the screen leaves Escape to it (call-screen-layer.ts, review round 109, Gemini 1). */
function useEscapeMinimises(minimise: () => void, callMirror: CallMirror | null, chatOpen: boolean) {
  const mirror = useRef<(() => void) | null>(null);
  mirror.current = callMirror && chatOpen ? callMirror.close : null;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Review round 5e (Gemini 4): with the incoming card up, Escape is the card's, and minimising the screen under it
      // would change what sits behind the card unseen.
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector(MODAL_CARD)) return;
      (mirror.current ?? minimise)();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [minimise]);
}

function CallScreenMainColumn({
  barVisible,
  topHeader,
  model,
  tr,
  minimise,
  isEventCall,
  inCall,
  ctx,
  userId,
  game,
  panel,
  mobileDrawer,
  panelProps,
  onChat,
  onEnd,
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
  onChat: () => void;
  onEnd: () => void;
}) {
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      {barVisible && <RoomCaptureBar short />}
      <header className={`grid grid-cols-[1fr_auto_1fr] items-start gap-2 px-2 ${topHeader}`}>
        <div className="flex" data-testid="call-minimise-column"><MinimiseButton onClick={minimise} /></div>
        <div className="min-w-0 max-w-[calc(100vw-8rem)] pt-1 text-center sm:max-w-md">
          <h2 className="truncate text-lg font-semibold" data-testid="call-screen-name">{model.name}</h2>
          <p role="status" className="min-h-5 truncate text-sm tabular-nums text-white/75" data-testid="call-screen-status">{model.status}</p>
          <LiveSessionAnnouncer name={tr.otherName} />
          {tr.otherName && <LiveLine name={tr.otherName} onJoin={tr.transcribe?.start} starting={tr.transcribe?.starting} />}
        </div>
        <span aria-hidden="true" />
      </header>
      {isEventCall && (
        <ListeningRoundBar game={game.listening} tiles={ctx.call.tiles} userId={userId} authorNames={game.authorNames} onOpenRoundThread={game.openThreadInCall} onOpenOptIn={() => game.setOptInOpen(true)} />
      )}
      <main className={mobileDrawer ? 'relative shrink-0' : 'relative min-h-0 flex-1'}>
        <CallStage model={model} call={ctx.call} preview={ctx.direct.preview} onOk={ctx.dismiss} pinnedParticipantIds={game.pinnedIds} listening={game.listening.enabled ? game.listening : undefined} userId={userId} compactStage={mobileDrawer && Boolean(game.listening.activeRound)} />
      </main>
      {mobileDrawer && <CallChatPanel {...panelProps} mobileDrawer />}
      <div className="flex shrink-0 flex-col gap-2">
        {(inCall || model.mode === 'ringing') && <CallNotices call={ctx.call} extra={ctx.direct.cameraRefused ? CALL_SCREEN_COPY.cameraRefused : null} />}
        <CallControls model={model} ctx={ctx} chatOpen={panel || mobileDrawer} chatDot={(model.chat?.unreadCount ?? 0) > 0} onChat={onChat} onEnd={onEnd} transcribe={tr.transcribe} />
      </div>
    </div>
  );
}

function Screen({
  ctx,
  model,
  userId,
  authors,
  goToChat,
}: {
  ctx: CallContextValue;
  model: ScreenModel;
  userId: string;
  authors?: Record<string, ChatAuthor>;
  goToChat: (to: string, intent?: 'follow') => unknown;
}) {
  useNoPageScroll();
  const isDesktop = useMediaQuery(DESKTOP_QUERY);
  const [chatOpen, setChatOpen] = useState(false);
  const { barVisible } = useRoomCapture();
  const offline = useOfflineStripShown();
  useLayoutEffect(() => claimRoomBar(), []);
  const minimise = useCallback(() => ctx.setScreenOpen(false), [ctx]);
  const openPanel = useCallback(() => setChatOpen(true), []);
  const inCall = model.mode === 'connecting' || model.mode === 'direct' || model.mode === 'group';
  const isEventCall = Boolean(inCall && model.chat?.kind === 'event' && model.chat.event?.id);
  const mirror = useCallMirror({ isDesktop, chatOpen, openPanel, minimise, keepInCallOnMobile: isEventCall });
  const root = useRef<HTMLDivElement>(null);
  const [returnTo] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null));
  useFocusTrap(root, returnTo);
  useEscapeMinimises(minimise, mirror, chatOpen);
  const tr = useCallTranscribe(ctx, model, inCall);
  const callCount = useCallCount(ctx.call.status);
  const game = useCallListeningWiring({ ctx, model, isEventCall, isDesktop, userId, authors, setChatOpen });

  const panel = inCall && chatOpen && isDesktop;
  const mobileDrawer = inCall && isEventCall && !isDesktop && (chatOpen || Boolean(mirror));
  const onChat = () => {
    if (isDesktop || isEventCall) return setChatOpen((o) => !o);
    minimise();
    goToChat(chatPath(model.conversationId), 'follow');
  };
  const closePanel = () => {
    setChatOpen(false);
    game.setActiveThreadId(null);
    root.current?.querySelector<HTMLElement>('[data-testid="call-chat"]')?.focus();
  };
  const handleEnd = () => {
    if (game.listening.openRound) void game.listening.endOnLeave();
    void ctx.leave();
  };
  const top = offline ? SCREEN_TOP.offline : SCREEN_TOP.online;
  const panelProps = {
    model, callCount, mirror, isEventCall, panelTab: game.panelTab, onSelectTab: game.selectTab,
    activeThreadId: game.activeThreadId, onCloseThread: () => game.setActiveThreadId(null), onClose: closePanel,
  };

  return (
    <ListeningGameContext.Provider value={game.listeningCtxValue}>
      <div ref={root} tabIndex={-1} role="dialog" aria-modal="true" aria-label={model.name} data-testid="call-screen" {...{ [CALL_SCREEN_ATTR]: '' }} data-mode={model.mode} className={`fixed inset-x-0 bottom-0 z-50 flex bg-neutral-900 text-white outline-none ${top.screen}`}>
        {offline && <StripBand />}
        <CallScreenMainColumn
          barVisible={barVisible} topHeader={top.header} model={model} tr={tr} minimise={minimise}
          isEventCall={isEventCall} inCall={inCall} ctx={ctx} userId={userId} game={game}
          panel={panel} mobileDrawer={mobileDrawer} panelProps={panelProps} onChat={onChat} onEnd={handleEnd}
        />
        {inCall && model.chat && ctx.call.status !== 'leaving' && (
          <CallPartBoundary key={`${model.conversationId}:${callCount}`} part="chat-transcribe">
            <Suspense fallback={null}><ChatTranscribeAction chat={model.chat} onAction={tr.onAction} /></Suspense>
          </CallPartBoundary>
        )}
        {panel && <CallChatPanel {...panelProps} />}
        {isEventCall && <InCallOptInSheet open={game.optInOpen} onClose={() => game.setOptInOpen(false)} onOptIn={game.listening.optInFromCall} />}
      </div>
    </ListeningGameContext.Provider>
  );
}
