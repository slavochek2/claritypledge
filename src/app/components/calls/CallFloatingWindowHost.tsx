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
import { LEFT_HOLD_MS, screenModel } from './call-screen-model';
import { useNow } from './call-ui-kit';
import { CallPartBoundary } from './call-part-boundary';
import { currentScreenEnd, floatingWindowSupported } from './floating-window-store';

const CallFloatingWindow = lazy(() => import('./CallFloatingWindow'));

/** What the window shows from the screen model: the line for the person who stays (P1793 review round 10: the same line
 *  as on the call screen; the chat list names the other person) and whether the call is a one-on-one (P1920 D1). P1920:
 *  re-renders each second while a departure the person made themselves may still be held (review rounds 4 and 5, Gemini:
 *  only then, only where the window exists, and no longer once the wait is over), so a held "left the call" line reaches
 *  the window when its wait ends; while it is held the window says nothing, not "Waiting for others to join" (review
 *  round 4, Gemini 1, Codex 2: an empty notice replaces the waiting line). The model always gets the time now (review
 *  round 5, Codex 1): the call timer keeps the first time it is given, so a clock stopped since the page loaded would
 *  backdate it. */
function useWindowModel(ctx: ReturnType<typeof useRoomCall>, live: boolean): { notice: string | null; direct: boolean } {
  const chat = useContext(ChatContext);
  const gone = ctx?.call.remoteGone;
  const now = Date.now();
  useNow(live && !!gone && !gone.dropped && now - gone.at <= LEFT_HOLD_MS && floatingWindowSupported());
  const model = ctx && live ? screenModel(ctx, chat?.chats ?? [], now) : null;
  if (!model) return { notice: null, direct: false };
  return { notice: model.held ? '' : model.message, direct: model.direct };
}

export function CallFloatingWindowHost() {
  const ctx = useRoomCall();
  const status = ctx?.call.status;
  // Leaving keeps it, so End shows busy as on the call page; the window closes once the call is over.
  const live = status === 'in-call' || status === 'reconnecting' || status === 'leaving';
  const conversationId = ctx?.conversationId ?? null;
  const leave = ctx?.leave;
  const { notice, direct } = useWindowModel(ctx, live);
  // The call screen's own End when it is up (it also closes a listening round); minimised, leave as the call bar does.
  const onEnd = useCallback(() => {
    const screenEnd = currentScreenEnd();
    if (screenEnd) screenEnd();
    else void leave?.();
  }, [leave]);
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
  return (
    <CallPartBoundary key={conversationId} part="call-floating-window">
      <Suspense fallback={null}>
        <CallFloatingWindow call={ctx.call} direct={direct} onEnd={onEnd} notice={notice} waiting={waiting} onOpenPeople={onOpenPeople} />
      </Suspense>
    </CallPartBoundary>
  );
}
