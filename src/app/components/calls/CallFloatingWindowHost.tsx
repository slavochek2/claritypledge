/**
 * @file CallFloatingWindowHost.tsx
 * @description P1796: mounts the floating call window for the tab's live call, screen open or minimised. Always loaded but
 * small: the window's code is a lazy import fetched only once a call is connected, in a browser that offers a document
 * picture-in-picture window (decisions.md 2026-11-30, the engine chunk ruling). Unmounting it (the call ended, the person
 * left) closes the window.
 */
import { lazy, Suspense, useCallback, useContext } from 'react';
import { useRoomCall } from '@/app/contexts/call-context';
import { ChatContext } from '@/app/pages/chat/chat-state';
import { useHostWaiting } from '@/app/pages/chat/meeting/use-host-waiting';
import { requestPeopleOpen } from './call-people-intent';
import { screenModel } from './call-screen-model';
import { useNow } from './call-ui-kit';
import { CallPartBoundary } from './call-part-boundary';
import { currentScreenEnd, floatingWindowSupported } from './floating-window-store';

const CallFloatingWindow = lazy(() => import('./CallFloatingWindow'));

export function CallFloatingWindowHost() {
  const ctx = useRoomCall();
  const status = ctx?.call.status;
  // Leaving keeps it, so End shows busy as on the call page; the window closes once the call is over.
  const live = status === 'in-call' || status === 'reconnecting' || status === 'leaving';
  const conversationId = ctx?.conversationId ?? null;
  const leave = ctx?.leave;
  // P1920: ticks while the call is live, so a held "left the call" line reaches the window when its wait is over.
  const now = useNow(live);
  // The call screen's own End when it is up (it also closes a listening round); minimised, leave as the call bar does.
  const onEnd = useCallback(() => {
    const screenEnd = currentScreenEnd();
    if (screenEnd) screenEnd();
    else void leave?.();
  }, [leave]);
  // P1793 (review round 10): the person who stays reads the same line in the window as on the call screen. The chat
  // list names the other person; it is null signed out, where the window has no call anyway.
  const chat = useContext(ChatContext);
  // P1825 §5: the host's chip in the window brings the full call back on People (best effort for the tab to come forward).
  const waiting = useHostWaiting().count;
  const setScreenOpen = ctx?.setScreenOpen;
  const onOpenPeople = useCallback(() => {
    requestPeopleOpen();
    setScreenOpen?.(true);
    try {
      window.focus();
    } catch {
      /* the browser may refuse; the call screen still opens */
    }
  }, [setScreenOpen]);
  if (!ctx || !live || !conversationId || !floatingWindowSupported()) return null;
  const model = screenModel(ctx, chat?.chats ?? [], now);
  const notice = model?.message ?? null;
  const direct = model?.direct ?? false; // P1920 D1: "End call" in a one-on-one
  return (
    <CallPartBoundary key={conversationId} part="call-floating-window">
      <Suspense fallback={null}>
        <CallFloatingWindow call={ctx.call} direct={direct} onEnd={onEnd} notice={notice} waiting={waiting} onOpenPeople={onOpenPeople} />
      </Suspense>
    </CallPartBoundary>
  );
}
