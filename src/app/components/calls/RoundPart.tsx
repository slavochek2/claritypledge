/** @file RoundPart.tsx @description A round's thread in the call's chat panel. Split from CallChatPanel.tsx (quality ratchet). */
import { useLanguage } from '@/i18n/use-language';
import { Suspense, lazy } from 'react';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { useCallChatFocus } from '@/app/pages/chat/call/call-chat-focus';
import { CallPanelFailed, CallPanelWait, CallPartBoundary } from './call-part-boundary';
import type { ScreenModel } from './call-screen-model';

const ThreadPanel = lazy(() => import('@/app/pages/chat/ThreadPanel').then((m) => ({ default: m.ThreadPanel })));

export function RoundPart({ call, summary, rootId, shown, onCloseThread, onClose }: { call: string; summary: NonNullable<ScreenModel['chat']>; rootId: string; shown: boolean; onCloseThread: () => void; onClose: () => void }) {
  useLanguage();
  const focusCard = useCallChatFocus(summary.conversationId, rootId); // round 7 review: a card published into this thread
  return (
    <div data-testid="call-panel-round" className={shown ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
      <CallPartBoundary key={`${call}:${rootId}`} part="chat-panel" fallback={<CallPanelFailed text={CALL_SCREEN_COPY.chatNotLoaded} />}>
        <Suspense fallback={<CallPanelWait label={CALL_SCREEN_COPY.chatLoading} slowText={CALL_SCREEN_COPY.chatSlow} />}>
          <ThreadPanel key={`thread:${rootId}`} summary={summary} rootId={rootId} highlightId={focusCard} onBackToChat={onCloseThread} onClose={onClose} fill focusable={shown} inCallPanel={{ closePanel: onClose }} />
        </Suspense>
      </CallPartBoundary>
    </div>
  );
}
