/**
 * @file CallScreen.tsx
 * @description P1711 D24: the full-window call. P1857: the call itself is room/RoomColumn, what opens over or beside it is
 * room/RoomSide; this file holds the window (focus, Escape, minimising) and the state they share.
 */
import { Suspense, lazy, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { useRoomCall, type CallContextValue } from '@/app/contexts/call-context';
import { useOfflineStripShown } from '@/app/contexts/offline-status-context';
import { claimRoomBar } from '@/app/components/session/room-bar-owner';
import { ChatContext } from '@/app/pages/chat/chat-state';
import { chatPath } from '@/app/pages/chat/chat-view-model';
import { useRecordingOff } from '@/app/pages/chat/use-chat-home';
import { DESKTOP_QUERY, useMediaQuery } from '@/app/hooks/use-media-query';
import { screenModel, type ScreenModel } from './call-screen-model';
import { useCallCount, useCallTranscribe } from './use-call-transcribe';
import { useNow, useWakeLock } from './call-ui-kit';
import { useBoundedCallLeave, usePeopleWiring } from './use-call-screen-actions';
import { useCallMirror } from './use-call-mirror';
import { useSidePanels } from './use-record-panel';
import { chatPanelProps, useCallChat } from './call-chat-panel-props';
import { gameCallKinds } from './call-screen-game-layout';
import { RoomColumn } from './room/RoomColumn';
import { RoomSide } from './room/RoomSide';
import { useRoomPanels, useRoomSheets } from './room/use-room-sheets';
import { useFocusTrap } from './use-focus-trap';
import { CALL_SCREEN_ATTR } from './call-screen-layer';
import { useEndSharedWithFloatingWindow } from './floating-window-store';
import { CallPartBoundary } from './call-part-boundary';
import { CallPrincipleOverlay } from './CallPrincipleOverlay';
import { useCallListeningWiring } from './use-call-listening-wiring';
import { callPanelKey, recallCallPanel } from './call-panel-memory';
import { ListeningGameContext } from '@/app/pages/chat/call/ListeningGameContext';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';

const ChatTranscribeAction = lazy(() => import('@/app/pages/chat/ChatTranscribe').then((m) => ({ default: m.ChatTranscribeAction })));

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

const NO_AUTHORS: Record<string, ChatAuthor> = {};
const MODAL_CARD = '[role="alertdialog"][aria-modal="true"]';

function StripBand() {
  return <div aria-hidden="true" data-testid="call-screen-band" className="absolute inset-x-0 bottom-full h-[calc(1.75rem+env(safe-area-inset-top))] bg-neutral-900" />;
}

/** Escape closes what is open over the call first (the Mirror, a phone's chat), then minimises. */
function useEscapeMinimises(minimise: () => void, closeTop: (() => void) | null, principleOpen: boolean) {
  const top = useRef(closeTop);
  top.current = closeTop;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || principleOpen || document.querySelector(MODAL_CARD)) return;
      (top.current ?? minimise)();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [minimise, principleOpen]);
}

/** UAT 3: minimising unmounts the screen; returning restores the side panel the person had, for this call. */
function useRecalledChatOpen(ctx: CallContextValue, conversationId: string) {
  const panelKey = callPanelKey(conversationId, ctx.running.get(conversationId)?.startedAt);
  const [chatOpen, setChatOpen] = useState(() => recallCallPanel(panelKey)?.chatOpen ?? false);
  const openPanel = useCallback(() => setChatOpen(true), []);
  return { panelKey, chatOpen, setChatOpen, openPanel };
}

/** The chat's own Transcribe, running behind the call: the call's buttons press it. */
function CallTranscription({ chat, onAction }: { chat: ScreenModel['chat']; onAction: ReturnType<typeof useCallTranscribe>['onAction'] }) {
  if (!chat) return null;
  return (
    <CallPartBoundary part="chat-transcribe">
      <Suspense fallback={null}><ChatTranscribeAction chat={chat} onAction={onAction} /></Suspense>
    </CallPartBoundary>
  );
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
  const offline = useOfflineStripShown();
  const minimise = useCallback(() => ctx.setScreenOpen(false), [ctx]);
  const { inCall, isEventCall, isGameCall } = gameCallKinds(model);
  const mirror = useCallMirror({ chatOpen, openPanel });
  const root = useRef<HTMLDivElement>(null);
  const [returnTo] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null));
  useFocusTrap(root, returnTo);
  const tr = useCallTranscribe(ctx, model, inCall);
  const callCount = useCallCount(ctx.call.status);
  const game = useCallListeningWiring({ ctx, model, isEventCall, isGameCall, userId, authors, chatOpen, setChatOpen, panelKey, isDesktop, closeMirror: mirror.mirror?.close });
  const { people, record } = useSidePanels(isDesktop, usePeopleWiring(ctx.call.tiles, inCall, authors, root), setChatOpen, root);
  const panels = useRoomPanels({ sheets: useRoomSheets(inCall, root), people, record, ask: game.ask, isDesktop });
  const chat = useCallChat({ game, chatOpen, isDesktop, panels, root });
  const chatUp = inCall && chatOpen;
  const closeTop = chatUp && mirror.mirror && mirror.tab === 'mirror' ? mirror.mirror.close : chatUp && !isDesktop ? chat.close : null;
  useEscapeMinimises(minimise, closeTop, game.principleOpen);
  const handleEnd = useEndSharedWithFloatingWindow(useBoundedCallLeave(ctx, model.conversationId, game.listening, true));
  const top = offline ? SCREEN_TOP.offline : SCREEN_TOP.online;
  const known = authors ?? NO_AUTHORS;
  const openMirrorTab = () => { panels.uncover(); mirror.setTab('mirror'); openPanel(); };
  const returnToRound = () => { panels.uncover(); game.round.unfold(); game.closeSheet(); };

  return (
    <ListeningGameContext.Provider value={game.listeningCtxValue}>
      <div ref={root} tabIndex={-1} role="dialog" aria-modal="true" aria-label={model.name} data-testid="call-screen" {...{ [CALL_SCREEN_ATTR]: '' }} data-mode={model.mode} className={`fixed inset-x-0 bottom-0 z-50 flex overflow-hidden bg-neutral-900 text-white outline-none ${top.screen}`}>
        {offline && <StripBand />}
        <RoomColumn
          ctx={ctx} model={model} userId={userId} authors={known} game={game} tr={tr} panels={panels}
          isDesktop={isDesktop} inCall={inCall} panelOpen={chatUp || panels.covering} topHeader={top.header}
          chat={chat} minimise={minimise} onEnd={handleEnd} onMirror={openMirrorTab} onReturnToRound={returnToRound} goToChat={goToChat}
        />
        {inCall && ctx.call.status !== 'leaving' && <CallTranscription key={`${model.conversationId}:${callCount}`} chat={model.chat} onAction={tr.onAction} />}
        {inCall && (
          <RoomSide
            ctx={ctx} model={model} userId={userId} authors={known} game={game} transcribe={tr.transcribe ?? null} panels={panels} isDesktop={isDesktop} chatOpen={chatOpen}
            chatProps={chatPanelProps({ model, callCount, mirror, isGameCall, userId, game, tiles: ctx.call.tiles, transcribe: tr.transcribe ?? null, onClose: chat.close })}
          />
        )}
        {isGameCall && <CallPrincipleOverlay isEventCall={isEventCall} model={model} game={game} userId={userId} />}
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
