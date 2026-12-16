/**
 * @file CallChatPanel.tsx
 * @description P1711 / P1725 (2026-12-02 redesign): call side panel (desktop) and bottom drawer
 * (mobile event calls). Drops Chat|Points tabs; hosts Draft, mini-/live Round, Mirror, or Chat.
 */
import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, MoreVertical, Sparkles, X } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { NarrowColumn } from '@/app/components/shared/presentational/narrow-column';
import type { ScreenModel } from './call-screen-model';
import type { CallMirror } from './use-call-mirror';
import { CallPanelFailed, CallPanelWait, CallPartBoundary } from './call-part-boundary';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import type { CallTile } from '@/lib/calls/use-call';
import { ListeningDraftPanel } from '@/app/pages/chat/call/ListeningDraftPanel';

const ConversationPane = lazy(() => import('@/app/pages/chat/ConversationPane').then((m) => ({ default: m.ConversationPane })));
const ThreadPanel = lazy(() => import('@/app/pages/chat/ThreadPanel').then((m) => ({ default: m.ThreadPanel })));
const PointsPanel = lazy(() => import('@/app/pages/chat/PointsPanel').then((m) => ({ default: m.PointsPanel })));
const HEAD_BTN = 'flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-full px-2.5 text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

function ChatPanelHead({
  model,
  showPointsMenu,
  onOpenPoints,
  onClose,
}: {
  model: ScreenModel;
  showPointsMenu: boolean;
  onOpenPoints: () => void;
  onClose: () => void;
}) {
  return (
    <div className="flex h-12 shrink-0 items-center gap-1.5 border-b px-3">
      <span className="min-w-0 flex-1 truncate text-sm font-semibold">{model.name}</span>
      {showPointsMenu && (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button type="button" data-testid="call-panel-more" aria-label="Chat options" title="Chat options" className={HEAD_BTN}>
              <MoreVertical className="h-4 w-4" aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="z-[70]">
            <DropdownMenuItem data-testid="call-panel-points-item" className="min-h-10 gap-2" onSelect={onOpenPoints}>
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              <span>Points</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <button type="button" aria-label={CALL_SCREEN_COPY.closeChat} title={CALL_SCREEN_COPY.closeChat} onClick={onClose} className={HEAD_BTN}>
        <X className="h-5 w-5" aria-hidden="true" />
      </button>
    </div>
  );
}

function ReturnToRoundStrip({ status, onReturn }: { status: 'pending' | 'active'; onReturn: () => void }) {
  return (
    <button
      type="button"
      data-testid="call-return-to-round"
      onClick={onReturn}
      className="flex min-h-10 shrink-0 items-center justify-between gap-2 border-b bg-blue-50 px-3 text-xs font-semibold text-blue-700 hover:bg-blue-100"
    >
      <span>{status === 'pending' ? LISTENING_GAME_UI.pendingRoundReturn : LISTENING_GAME_UI.activeRoundReturn}</span>
      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
    </button>
  );
}

function PanelBodyContent({
  model, mirror, showingDraft, showingRoundThread, showPoints, onClosePoints, userId, listening, tiles, authorNames, activeThreadId, onCloseThread, onClose, covered,
}: {
  model: ScreenModel;
  mirror: CallMirror | null;
  showingDraft: boolean;
  showingRoundThread: boolean;
  showPoints: boolean;
  onClosePoints: () => void;
  userId: string;
  listening?: ListeningGameState;
  tiles: readonly CallTile[];
  authorNames: Record<string, string>;
  activeThreadId: string | null;
  onCloseThread: () => void;
  onClose: () => void;
  covered: boolean;
}) {
  if (mirror) {
    return (
      <div className="flex min-h-0 flex-1" data-testid="call-mirror-frame">
        <ThreadPanel key={`clarify:${mirror.rootId}`} summary={mirror.summary} rootId={mirror.rootId} highlightId={null} onClose={mirror.close} clarifyPanel fill inCall />
      </div>
    );
  }
  if (showingDraft && listening) {
    return (
      <ListeningDraftPanel
        conversationId={model.conversationId}
        userId={userId}
        game={listening}
        tiles={tiles}
        authorNames={authorNames}
      />
    );
  }
  if (showingRoundThread && model.chat && activeThreadId) {
    return (
      <ThreadPanel key={`thread:${activeThreadId}`} summary={model.chat} rootId={activeThreadId} highlightId={null} onBackToChat={onCloseThread} onClose={onClose} fill inCall />
    );
  }
  if (showPoints) {
    return <PointsPanel conversationId={model.conversationId} onClose={onClosePoints} embedded />;
  }
  // P1777: under the people list the chat is hidden, not gone; it must not mark messages read meanwhile.
  return <ConversationPane conversationId={model.conversationId} highlightId={null} paneVisible={!covered} embedded />;
}

function useFocusAfterMirror(aside: React.RefObject<HTMLElement | null>, mirror: CallMirror | null) {
  const had = useRef(!!mirror);
  useEffect(() => {
    const lost = !document.activeElement || document.activeElement === document.body;
    if (had.current && !mirror && lost) aside.current?.focus({ preventScroll: true });
    had.current = !!mirror;
  }, [aside, mirror]);
}

/** The draft panel shows once the Speaker has picked a listener (UAT 3: never while they are still choosing). */
function isDraftShown(isEventCall: boolean, mirror: CallMirror | null, activeThreadId: string | null, listening?: ListeningGameState): boolean {
  if (!isEventCall || mirror || activeThreadId || !listening?.drafting) return false;
  return Boolean(listening.draftPartnerId) && !listening.openRound;
}

function resolvePanelViewFlags(
  isEventCall: boolean,
  mirror: CallMirror | null,
  activeThreadId: string | null,
  listening?: ListeningGameState,
) {
  const showingDraft = isDraftShown(isEventCall, mirror, activeThreadId, listening);
  const showingRoundThread = Boolean(!mirror && activeThreadId);
  const openRound = listening?.openRound ?? null;
  const openRootId = openRound?.threadRootId ?? null;
  const returnStatus =
    isEventCall && !mirror && !showingDraft && !showingRoundThread && openRootId &&
    (openRound?.status === 'pending' || openRound?.status === 'active')
      ? openRound.status
      : null;
  return { showingDraft, showingRoundThread, openRootId, returnStatus };
}

export function CallChatPanel({
  model, callCount, mirror, isEventCall, userId, listening, tiles, authorNames,
  activeThreadId, onOpenRoundThread, onCloseThread, onClose, mobileDrawer = false, covered = false,
}: {
  model: ScreenModel;
  callCount: number;
  mirror: CallMirror | null;
  isEventCall: boolean;
  userId: string;
  listening?: ListeningGameState;
  tiles: readonly CallTile[];
  authorNames: Record<string, string>;
  activeThreadId: string | null;
  onOpenRoundThread: (rootId: string) => void;
  onCloseThread: () => void;
  onClose: () => void;
  mobileDrawer?: boolean;
  /** P1777: the people list is over it; the panel stays mounted (a round keeps its state) but is not on screen. */
  covered?: boolean;
}) {
  const aside = useRef<HTMLElement>(null);
  const [showPoints, setShowPoints] = useState(false);
  useEffect(() => { setShowPoints(false); }, [model.conversationId]);
  const handleClose = () => { setShowPoints(false); onClose(); };
  useFocusAfterMirror(aside, mirror);
  const { showingDraft, showingRoundThread, openRootId, returnStatus } = resolvePanelViewFlags(
    isEventCall, mirror, activeThreadId, listening,
  );
  const containerClass = mobileDrawer
    ? 'flex min-h-0 flex-1 flex-col border-t border-white/15 bg-background text-foreground outline-none shadow-2xl'
    : 'flex h-full w-[360px] shrink-0 flex-col border-l border-white/10 bg-background text-foreground outline-none xl:w-[440px]';
  const activePoints = showPoints && !mirror && !showingDraft && !showingRoundThread;
  const boundaryKey = `${model.conversationId}:${callCount}:${mirror?.rootId ?? activeThreadId ?? (activePoints ? 'points' : 'chat')}`;

  return (
    <aside ref={aside} tabIndex={-1} aria-label={CALL_SCREEN_COPY.chat} data-testid={mobileDrawer ? 'call-mobile-drawer' : 'call-chat-panel'} className={containerClass}>
      {!mirror && !showingDraft && !showingRoundThread && !activePoints && (
        <ChatPanelHead model={model} showPointsMenu={isEventCall} onOpenPoints={() => setShowPoints(true)} onClose={handleClose} />
      )}
      {activePoints && (
        <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b px-2.5" data-testid="call-points-header">
          <button type="button" data-testid="call-points-back" onClick={() => setShowPoints(false)} className="inline-flex min-h-10 items-center gap-1 rounded-md px-2 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>{LISTENING_GAME_UI.backToChat}</span>
          </button>
          <span className="truncate text-sm font-semibold">Points</span>
          <button type="button" aria-label={CALL_SCREEN_COPY.closeChat} title={CALL_SCREEN_COPY.closeChat} onClick={handleClose} className={HEAD_BTN}>
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
      )}
      {returnStatus && openRootId && (
        <ReturnToRoundStrip status={returnStatus} onReturn={() => { setShowPoints(false); onOpenRoundThread(openRootId); }} />
      )}
      <div className="flex min-h-0 flex-1 flex-col">
        <NarrowColumn value={true}>
          <CallPartBoundary key={boundaryKey} part="chat-panel" fallback={<CallPanelFailed text={CALL_SCREEN_COPY.chatNotLoaded} />}>
            <Suspense fallback={<CallPanelWait label={CALL_SCREEN_COPY.chatLoading} slowText={CALL_SCREEN_COPY.chatSlow} />}>
              <PanelBodyContent
                covered={covered}
                model={model}
                mirror={mirror}
                showingDraft={showingDraft}
                showingRoundThread={showingRoundThread}
                showPoints={activePoints}
                onClosePoints={() => setShowPoints(false)}
                userId={userId}
                listening={listening}
                tiles={tiles}
                authorNames={authorNames}
                activeThreadId={activeThreadId}
                onCloseThread={onCloseThread}
                onClose={handleClose}
              />
            </Suspense>
          </CallPartBoundary>
        </NarrowColumn>
      </div>
    </aside>
  );
}
