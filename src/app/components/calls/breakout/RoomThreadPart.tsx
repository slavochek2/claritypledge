/**
 * @file RoomThreadPart.tsx
 * @description P1908: inside a breakout room the call's chat panel shows the room's own thread, and what is typed goes there.
 * Back shows the call's chat until the panel is opened again.
 */
import { useLanguage } from '@/i18n/use-language';
import { Suspense, lazy } from 'react';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { useCallChatFocus } from '@/app/pages/chat/call/call-chat-focus';
import { CallPanelFailed, CallPanelWait, CallPartBoundary } from '../call-part-boundary';
import type { ScreenModel } from '../call-screen-model';

const ThreadPanel = lazy(() => import('@/app/pages/chat/ThreadPanel').then((m) => ({ default: m.ThreadPanel })));

export function RoomThreadPart({ call, summary, rootId, covered, onBack, onClose }: { call: string; summary: NonNullable<ScreenModel['chat']>; rootId: string; covered: boolean; onBack: () => void; onClose: () => void }) {
  useLanguage();
  const focusCard = useCallChatFocus(summary.conversationId, rootId);
  return (
    <div data-testid="call-panel-breakout" className={covered ? 'hidden' : 'flex min-h-0 flex-1 flex-col'}>
      <CallPartBoundary key={`${call}:${rootId}`} part="chat-panel" fallback={<CallPanelFailed text={CALL_SCREEN_COPY.chatNotLoaded} />}>
        <Suspense fallback={<CallPanelWait label={CALL_SCREEN_COPY.chatLoading} slowText={CALL_SCREEN_COPY.chatSlow} />}>
          <ThreadPanel key={`thread:${rootId}`} summary={summary} rootId={rootId} highlightId={focusCard} onBackToChat={onBack} onClose={onClose} fill focusable={!covered} inCallPanel={{ closePanel: onClose }} />
        </Suspense>
      </CallPartBoundary>
    </div>
  );
}
