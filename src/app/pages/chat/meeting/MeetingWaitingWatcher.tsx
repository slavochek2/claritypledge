/**
 * @file MeetingWaitingWatcher.tsx
 * @description P1825 §3/§5: always mounted above the call screen. While a meeting call (chat kind circle) is live and this
 * person is its host, it keeps the meeting's waiting list current and publishes the host state for the chip, popup, People
 * section, minimised pill and floating window. It reads while the tab is in front, or while the floating window is open
 * (the page is then often hidden); with the tab hidden and no floating window it pauses, as P1748 did.
 */
import { useLanguage } from '@/i18n/use-language';
import { useContext, useEffect, useState } from 'react';
import { useRoomCall } from '@/app/contexts/call-context';
import { useFloatingWindowOpen } from '@/app/components/calls/floating-window-store';
import { ChatContext } from '../chat-state';
import { usePageVisible } from '../chat-hooks';
import { clearPeopleOpen } from '@/app/components/calls/call-people-intent';
import { clearMeetingWaiting, useMeetingWaiting } from './meeting-waiting-store';
import { setHostCall, useHostRecheck } from './use-host-waiting';
import { useMeetingInfo } from './use-meeting-info';

export function MeetingWaitingWatcher() {
  useLanguage();
  const room = useRoomCall();
  const chat = useContext(ChatContext);
  const status = room?.call.status;
  const live = status === 'in-call' || status === 'reconnecting';
  const id = room?.conversationId ?? null;
  const isMeeting = live && !!id && chat?.chats.find((c) => c.conversationId === id)?.kind === 'circle';
  const meeting = isMeeting ? id : null;
  const visible = usePageVisible();
  const floating = useFloatingWindowOpen();
  // The meeting's info is first read once the host can see something (/finish round 4, Codex): a call that goes live while
  // the tab is hidden reads nothing until the tab, or the floating window, is shown (metered rule 3).
  const [armed, setArmed] = useState<string | null>(null);
  useEffect(() => {
    if (!meeting) setArmed(null);
    else if (visible || floating) setArmed(meeting);
  }, [meeting, visible, floating]);
  const { info, reload } = useMeetingInfo(armed !== null && armed === meeting ? meeting : null);
  const host = meeting !== null && info?.isHost === true;
  useHostRecheck(host, reload);
  useMeetingWaiting(host ? meeting : null, host && (visible || floating));
  useEffect(() => {
    const hosted = host ? meeting : null;
    setHostCall(hosted);
    return () => {
      setHostCall(null);
      if (hosted) {
        clearMeetingWaiting(hosted); // the hosted call ended: no stale list, popup or People request carries over
        clearPeopleOpen();
      }
    };
  }, [host, meeting]);
  return null;
}
