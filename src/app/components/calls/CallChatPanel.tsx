/**
 * @file CallChatPanel.tsx
 * @description P1711 / P1725: the call screen's chat/points/thread/mirror side panel (desktop)
 * and bottom drawer (mobile event calls).
 */
import { Suspense, lazy, useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { NarrowColumn } from '@/app/components/shared/presentational/narrow-column';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import type { ScreenModel } from './call-screen-model';
import type { CallMirror } from './use-call-mirror';
import { CallPanelFailed, CallPanelWait, CallPartBoundary } from './call-part-boundary';

const ConversationPane = lazy(() => import('@/app/pages/chat/ConversationPane').then((m) => ({ default: m.ConversationPane })));
const ThreadPanel = lazy(() => import('@/app/pages/chat/ThreadPanel').then((m) => ({ default: m.ThreadPanel })));
const PointsPanel = lazy(() => import('@/app/pages/chat/PointsPanel').then((m) => ({ default: m.PointsPanel })));

const HEAD_BTN = 'flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-full px-2.5 text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

function PanelHead({
  model,
  isEventCall,
  panelTab,
  onSelectTab,
  onClose,
}: {
  model: ScreenModel;
  isEventCall: boolean;
  panelTab: 'chat' | 'points';
  onSelectTab: (tab: 'chat' | 'points') => void;
  onClose: () => void;
}) {
  return (
    <div className="flex h-12 shrink-0 items-center gap-1.5 border-b px-3">
      <span className="min-w-0 flex-1 truncate text-sm font-semibold">{model.name}</span>
      {isEventCall && (
        <div className="flex items-center gap-1" role="tablist" aria-label="Meeting panel">
          <button
            type="button"
            role="tab"
            aria-selected={panelTab === 'chat'}
            data-testid="call-panel-tab-chat"
            onClick={() => onSelectTab('chat')}
            className={`min-h-8 rounded-full px-2.5 text-xs font-medium transition-colors ${panelTab === 'chat' ? 'bg-blue-600 text-white' : 'text-muted-foreground hover:bg-muted'}`}
          >
            {LISTENING_GAME_UI.chatButton}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={panelTab === 'points'}
            data-testid="call-panel-tab-points"
            onClick={() => onSelectTab('points')}
            className={`min-h-8 rounded-full px-2.5 text-xs font-medium transition-colors ${panelTab === 'points' ? 'bg-blue-600 text-white' : 'text-muted-foreground hover:bg-muted'}`}
          >
            {LISTENING_GAME_UI.pointsButton}
          </button>
        </div>
      )}
      <button type="button" aria-label={CALL_SCREEN_COPY.closeChat} title={CALL_SCREEN_COPY.closeChat} onClick={onClose} className={HEAD_BTN}>
        <X className="h-5 w-5" aria-hidden="true" />
      </button>
    </div>
  );
}

function useFocusAfterMirror(aside: React.RefObject<HTMLElement | null>, mirror: CallMirror | null) {
  const had = useRef(!!mirror);
  useEffect(() => {
    const lost = !document.activeElement || document.activeElement === document.body;
    if (had.current && !mirror && lost) aside.current?.focus({ preventScroll: true });
    had.current = !!mirror;
  }, [aside, mirror]);
}

function CallChatPanelBody({
  model,
  mirror,
  activeThreadId,
  panelTab,
  onSelectTab,
  onCloseThread,
}: {
  model: ScreenModel;
  mirror: CallMirror | null;
  activeThreadId: string | null;
  panelTab: 'chat' | 'points';
  onSelectTab: (tab: 'chat' | 'points') => void;
  onCloseThread: () => void;
}) {
  if (mirror) {
    return (
      <div className="flex min-h-0 flex-1" data-testid="call-mirror-frame">
        <ThreadPanel key={`clarify:${mirror.rootId}`} summary={mirror.summary} rootId={mirror.rootId} highlightId={null} onClose={mirror.close} clarifyPanel />
      </div>
    );
  }
  if (activeThreadId && model.chat) {
    return (
      <div className="flex min-h-0 flex-1" data-testid="call-thread-frame">
        <ThreadPanel key={`thread:${activeThreadId}`} summary={model.chat} rootId={activeThreadId} highlightId={null} onClose={onCloseThread} onBackToChat={onCloseThread} fill />
      </div>
    );
  }
  if (panelTab === 'points') {
    return (
      <div className="flex min-h-0 flex-1" data-testid="call-points-frame">
        <PointsPanel conversationId={model.conversationId} onClose={() => onSelectTab('chat')} embedded />
      </div>
    );
  }
  return <ConversationPane conversationId={model.conversationId} highlightId={null} paneVisible embedded />;
}

export function CallChatPanel({
  model,
  callCount,
  mirror,
  isEventCall,
  panelTab,
  onSelectTab,
  activeThreadId,
  onCloseThread,
  onClose,
  mobileDrawer = false,
}: {
  model: ScreenModel;
  callCount: number;
  mirror: CallMirror | null;
  isEventCall: boolean;
  panelTab: 'chat' | 'points';
  onSelectTab: (tab: 'chat' | 'points') => void;
  activeThreadId: string | null;
  onCloseThread: () => void;
  onClose: () => void;
  mobileDrawer?: boolean;
}) {
  const aside = useRef<HTMLElement>(null);
  useFocusAfterMirror(aside, mirror);
  const showInPanelThread = !mirror && Boolean(activeThreadId && model.chat);
  const boundaryKey = `${model.conversationId}:${callCount}:${mirror?.rootId ?? activeThreadId ?? panelTab}`;
  return (
    <aside
      ref={aside}
      tabIndex={-1}
      data-testid={mobileDrawer ? 'call-mobile-drawer' : 'call-chat-panel'}
      aria-label={CALL_SCREEN_COPY.chat}
      className={
        mobileDrawer
          ? 'flex min-h-0 flex-1 flex-col border-t border-white/15 bg-background text-foreground outline-none'
          : 'flex w-[360px] shrink-0 flex-col border-l border-white/10 bg-background text-foreground outline-none xl:w-[440px]'
      }
    >
      {!mirror && !showInPanelThread && (
        <PanelHead model={model} isEventCall={isEventCall} panelTab={panelTab} onSelectTab={onSelectTab} onClose={onClose} />
      )}
      <CallPartBoundary key={boundaryKey} part="chat-panel" fallback={<CallPanelFailed text={CALL_SCREEN_COPY.chatNotLoaded} />}>
        <Suspense fallback={<CallPanelWait label={CALL_SCREEN_COPY.chatLoading} slowText={CALL_SCREEN_COPY.chatSlow} />}>
          <NarrowColumn.Provider value>
            <CallChatPanelBody
              model={model}
              mirror={mirror}
              activeThreadId={activeThreadId}
              panelTab={panelTab}
              onSelectTab={onSelectTab}
              onCloseThread={onCloseThread}
            />
          </NarrowColumn.Provider>
        </Suspense>
      </CallPartBoundary>
    </aside>
  );
}
