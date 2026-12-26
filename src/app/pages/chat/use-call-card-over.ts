/**
 * @file use-call-card-over.ts
 * @description P1930: in the Android app on a phone, a ringing call, or one accepted and connecting (P1921), fills the screen
 * over any page. The chat under it is not being read: its messages stay unread and its phone notification stays. On a wide
 * screen the call is a small card (IncomingCall.tsx) and the chat stays readable. P1928: in an app too old for the site the
 * "Update the app" screen covers every chat, except during a call. Worked out here from the version and the call, not from
 * whether that screen is drawn: a chat already loaded would be marked read in the moment before the screen reports itself.
 */
import { useSyncExternalStore } from 'react';
import { callBusy, useRoomCall } from '@/app/contexts/call-context';
import { DESKTOP_QUERY, useMediaQuery } from '@/app/hooks/use-media-query';
import { isStoreApp, isStoreAppTooOld, subscribeStoreApp } from '@/lib/store-app';

export function useCallCardOver(): boolean {
  const ctx = useRoomCall();
  const direct = ctx?.direct;
  const wide = useMediaQuery(DESKTOP_QUERY);
  const tooOld = useSyncExternalStore(subscribeStoreApp, () => isStoreAppTooOld(), () => false);
  if (tooOld && !(ctx && callBusy(ctx.call.status))) return true;
  if (wide || !direct || !isStoreApp()) return false;
  // handoverPending: accepted on the phone, its card about to be drawn.
  return !!direct.handover || !!direct.handoverPending || (!!direct.incoming && !direct.incoming.noticeOnly);
}
