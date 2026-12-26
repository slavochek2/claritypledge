/**
 * @file use-call-card-over.ts
 * @description P1930: in the Android app on a phone, a ringing call, or one accepted and connecting (P1921), fills the screen
 * over any page. The chat under it is not being read: its messages stay unread and its phone notification stays. On a wide
 * screen the call is a small card (IncomingCall.tsx) and the chat stays readable. P1928: the "Update the app" screen covers
 * it at every width.
 */
import { useUpdateScreenShown } from '@/app/components/pwa/update-screen-shown';
import { useRoomCall } from '@/app/contexts/call-context';
import { DESKTOP_QUERY, useMediaQuery } from '@/app/hooks/use-media-query';
import { isStoreApp } from '@/lib/store-app';

export function useCallCardOver(): boolean {
  const direct = useRoomCall()?.direct;
  const wide = useMediaQuery(DESKTOP_QUERY);
  const updateOver = useUpdateScreenShown();
  if (updateOver) return true;
  if (wide || !direct || !isStoreApp()) return false;
  // handoverPending: accepted on the phone, its card about to be drawn.
  return !!direct.handover || !!direct.handoverPending || (!!direct.incoming && !direct.incoming.noticeOnly);
}
