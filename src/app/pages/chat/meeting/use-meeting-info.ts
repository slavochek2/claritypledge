/**
 * @file use-meeting-info.ts
 * @description P1748: reads a meeting's info (link code, whether the viewer is the host) once per mount; null until known or when unreadable.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { getMeetingInfo, type MeetingInfo } from '@/app/data/meeting-service';

export function useMeetingInfo(conversationId: string | null) {
  const [info, setInfo] = useState<MeetingInfo | null>(null);
  const [failed, setFailed] = useState(false);
  // A late answer for a meeting the viewer has left must not overwrite the one now open (P1748 review).
  const current = useRef(conversationId);
  current.current = conversationId;
  const reload = useCallback(() => {
    if (!conversationId) return;
    getMeetingInfo(conversationId).then(
      (i) => {
        if (current.current !== conversationId) return;
        setInfo(i);
        setFailed(false);
      },
      () => {
        if (current.current === conversationId) setFailed(true);
      },
    );
  }, [conversationId]);
  useEffect(() => {
    setInfo(null);
    reload();
  }, [reload]);
  return { info, failed, reload };
}
