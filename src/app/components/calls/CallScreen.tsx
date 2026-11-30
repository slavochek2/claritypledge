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
import { ChevronDown, X } from 'lucide-react';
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
import { NarrowColumn } from '@/app/components/shared/presentational/narrow-column';
import { useNow, useWakeLock } from './call-ui-kit';
import { useFocusTrap } from './use-focus-trap';
import { useCallMirror, type CallMirror } from './use-call-mirror';
import { CALL_SCREEN_ATTR } from './call-screen-layer';
import { CallPanelFailed, CallPanelWait, CallPartBoundary } from './call-part-boundary';

// The chat page's code loads only when the panel first opens, and the transcribe code once a call is up, so both stay
// out of the bundle every page loads.
const ConversationPane = lazy(() => import('@/app/pages/chat/ConversationPane').then((m) => ({ default: m.ConversationPane })));
const ChatTranscribeAction = lazy(() => import('@/app/pages/chat/ChatTranscribe').then((m) => ({ default: m.ChatTranscribeAction })));
const ThreadPanel = lazy(() => import('@/app/pages/chat/ThreadPanel').then((m) => ({ default: m.ThreadPanel })));

const HEAD_BTN = 'flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-full px-2.5 text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** The chat panel's head: the chat's name and Close. Transcribe is a main control of the call (founder, 2026-11-26). */
function PanelHead({ model, onClose }: { model: ScreenModel; onClose: () => void }) {
  return (
    <div className="flex h-12 shrink-0 items-center gap-1 border-b px-3">
      <span className="min-w-0 flex-1 truncate text-sm font-semibold">{model.name}</span>
      <button type="button" aria-label={CALL_SCREEN_COPY.closeChat} title={CALL_SCREEN_COPY.closeChat} onClick={onClose} className={HEAD_BTN}>
        <X className="h-5 w-5" aria-hidden="true" />
      </button>
    </div>
  );
}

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
  return createPortal(<Screen ctx={ctx} model={model} goToChat={chat.goToChat} />, document.body);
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

function Screen({ ctx, model, goToChat }: { ctx: CallContextValue; model: ScreenModel; goToChat: (to: string, intent?: 'follow') => unknown }) {
  useNoPageScroll();
  const isDesktop = useMediaQuery(DESKTOP_QUERY);
  const [chatOpen, setChatOpen] = useState(false);
  const { barVisible } = useRoomCapture();
  const offline = useOfflineStripShown();
  // D24: while capture runs, this screen's top bar carries the recording line with Stop (the page's copy stands down).
  useLayoutEffect(() => claimRoomBar(), []);
  const setOpen = ctx.setScreenOpen;
  const minimise = useCallback(() => setOpen(false), [setOpen]);
  const openPanel = useCallback(() => setChatOpen(true), []);
  const mirror = useCallMirror({ isDesktop, chatOpen, openPanel, minimise });
  const root = useRef<HTMLDivElement>(null);
  // Review round 5f (Opus F1): where focus was, read before the trap moves it, so a StrictMode remount (dev, the e2e
  // server) cannot replace it with the screen itself and closing gives focus back to the page's control.
  const [returnTo] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null));
  useFocusTrap(root, returnTo);
  useEscapeMinimises(minimise, mirror, chatOpen);
  const inCall = model.mode === 'connecting' || model.mode === 'direct' || model.mode === 'group';
  const tr = useCallTranscribe(ctx, model, inCall);
  const callCount = useCallCount(ctx.call.status);
  const panel = inCall && chatOpen && isDesktop;
  const onChat = () => {
    if (isDesktop) {
      setChatOpen((o) => !o);
      return;
    }
    minimise();
    goToChat(chatPath(model.conversationId), 'follow');
  };
  // The panel's Close takes its own focus away with it: focus goes back to Chat, where the panel was opened (review round 21,
  // Codex 5).
  const closePanel = () => {
    setChatOpen(false);
    root.current?.querySelector<HTMLElement>('[data-testid="call-chat"]')?.focus();
  };
  const cameraNote = ctx.direct.cameraRefused ? CALL_SCREEN_COPY.cameraRefused : null;
  // Review round 5c (Opus M-B): z-50, the layer of the menus and dialogs the chat panel opens (portaled to the page, after
  // this screen), so they show above it. Above z-50 they would open hidden behind it and block every click on it.
  // Review round 5d (Opus N2): the offline strip (z-60) is then above the screen too, so offline the screen starts below
  // it, as the nav does (simple-navigation.tsx); the strip carries the status-bar inset itself.
  const top = offline ? SCREEN_TOP.offline : SCREEN_TOP.online;
  return (
    <div ref={root} tabIndex={-1} role="dialog" aria-modal="true" aria-label={model.name} data-testid="call-screen" {...{ [CALL_SCREEN_ATTR]: '' }} data-mode={model.mode} className={`fixed inset-x-0 bottom-0 z-50 flex bg-neutral-900 text-white outline-none ${top.screen}`}>
      {offline && <StripBand />}
      <div className="flex min-w-0 flex-1 flex-col">
        {barVisible && <RoomCaptureBar short />}
        <header className={`grid grid-cols-[1fr_auto_1fr] items-start gap-2 px-2 ${top.header}`}>
          {/* Review round 15 (Gemini 5): no min-w-0 here, so this column keeps Minimise's width; with it, a long chat name in
              the narrow column beside the desktop chat panel ran under the button. */}
          <div className="flex" data-testid="call-minimise-column">
            <MinimiseButton onClick={minimise} />
          </div>
          <div className="min-w-0 max-w-[calc(100vw-8rem)] pt-1 text-center sm:max-w-md">
            <h2 className="truncate text-lg font-semibold" data-testid="call-screen-name">{model.name}</h2>
            <p role="status" className="min-h-5 truncate text-sm tabular-nums text-white/75" data-testid="call-screen-status">{model.status}</p>
            <LiveSessionAnnouncer name={tr.otherName} />
            {tr.otherName && <LiveLine name={tr.otherName} onJoin={tr.transcribe?.start} starting={tr.transcribe?.starting} />}
          </div>
          <span aria-hidden="true" />
        </header>
        <main className="relative min-h-0 flex-1">
          <CallStage model={model} call={ctx.call} preview={ctx.direct.preview} onOk={ctx.dismiss} />
        </main>
        <div className="flex flex-col gap-2">
          {(inCall || model.mode === 'ringing') && <CallNotices call={ctx.call} extra={cameraNote} />}
          <CallControls model={model} ctx={ctx} chatOpen={panel} chatDot={(model.chat?.unreadCount ?? 0) > 0} onChat={onChat} onEnd={() => void ctx.leave()} transcribe={tr.transcribe} />
        </div>
      </div>
      {/* Keyed by chat: a call in another chat starts these parts afresh, so a first-time explanation opened for one chat
          cannot start a recording in the next, and a part that failed tries again (review round 25, Codex 2; Gemini r24 3).
          Gone while the call leaves, and keyed by the call too, so a call back in the same chat, joined with no idle (or
          no leaving) render between, starts it afresh too (review round 30, Codex 1; round 31, Gemini 1). */}
      {inCall && model.chat && ctx.call.status !== 'leaving' && (
        <CallPartBoundary key={`${model.conversationId}:${callCount}`} part="chat-transcribe">
          <Suspense fallback={null}>
            <ChatTranscribeAction chat={model.chat} onAction={tr.onAction} />
          </Suspense>
        </CallPartBoundary>
      )}
      {panel && <CallChatPanel model={model} callCount={callCount} mirror={mirror} onClose={closePanel} />}
    </div>
  );
}

/**
 * The desktop panel beside the call: the call's chat, or, while a Clarify or New point asked during the call is open,
 * the Mirror's thread (founder: "switch to the chat with mirror agent and then I can close that one"). The Mirror's ×
 * removes ?clarify=, and the panel is the call's chat again.
 */
/** The Mirror closing inside the panel takes its focused × with it: focus goes to the panel, not out of the screen (review
 *  round 109, Gemini 3). Only focus that was lost moves: closed from elsewhere (Back), a call control keeps it (round 110,
 *  Gemini 2). */
function useFocusAfterMirror(aside: React.RefObject<HTMLElement | null>, mirror: CallMirror | null) {
  const had = useRef(!!mirror);
  useEffect(() => {
    const lost = !document.activeElement || document.activeElement === document.body;
    if (had.current && !mirror && lost) aside.current?.focus({ preventScroll: true });
    had.current = !!mirror;
  }, [aside, mirror]);
}

function CallChatPanel({ model, callCount, mirror, onClose }: { model: ScreenModel; callCount: number; mirror: CallMirror | null; onClose: () => void }) {
  const aside = useRef<HTMLElement>(null);
  useFocusAfterMirror(aside, mirror);
  return (
    <aside ref={aside} tabIndex={-1} data-testid="call-chat-panel" aria-label={CALL_SCREEN_COPY.chat} className="flex w-[360px] shrink-0 flex-col border-l border-white/10 bg-background text-foreground outline-none xl:w-[440px]">
      {!mirror && <PanelHead model={model} onClose={onClose} />}
      {/* Keyed by the call too, as the Transcribe part is, so a panel that failed tries again in a call back in the same
          chat (review round 32, Gemini 3). */}
      {/* Keyed by what it shows as well: a Mirror thread that failed to load must not leave the call's chat failed after it
          (review round 108, Gemini 6). */}
      <CallPartBoundary key={`${model.conversationId}:${callCount}:${mirror?.rootId ?? 'chat'}`} part="chat-panel" fallback={<CallPanelFailed text={CALL_SCREEN_COPY.chatNotLoaded} />}>
        <Suspense fallback={<CallPanelWait label={CALL_SCREEN_COPY.chatLoading} slowText={CALL_SCREEN_COPY.chatSlow} />}>
          {/* Phone-narrow on a wide window: its point cards keep their phone layout (founder, 2026-11-26). */}
          <NarrowColumn.Provider value>
            {/* A row around the Mirror: its panel is sized for the chat page's row (fixed width, no grow), and straight in this
                column it took only its content's height, so it did not scroll and its input sat mid-panel (founder UAT,
                2026-11-27). In a row it stretches to the panel's full height. */}
            {mirror
              ? <div className="flex min-h-0 flex-1" data-testid="call-mirror-frame"><ThreadPanel key={`clarify:${mirror.rootId}`} summary={mirror.summary} rootId={mirror.rootId} highlightId={null} onClose={mirror.close} clarifyPanel /></div>
              : <ConversationPane conversationId={model.conversationId} highlightId={null} paneVisible embedded />}
          </NarrowColumn.Provider>
        </Suspense>
      </CallPartBoundary>
    </aside>
  );
}
