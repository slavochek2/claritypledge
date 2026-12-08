/**
 * @file use-meeting-info.ts
 * @description P1748: reads a meeting's info (link code, whether the viewer is the host) once per mount; null until known or when unreadable.
 */
import { useCallback, useEffect, useState } from 'react';
import { getMeetingInfo, type MeetingInfo } from '@/app/data/meeting-service';

export function useMeetingInfo(conversationId: string | null) {
  const [info, setInfo] = useState<MeetingInfo | null>(null);
  const [failed, setFailed] = useState(false);
  const reload = useCallback(() => {
    if (!conversationId) return;
    getMeetingInfo(conversationId).then(
      (i) => {
        setInfo(i);
        setFailed(false);
      },
      () => setFailed(true),
    );
  }, [conversationId]);
  useEffect(() => {
    setInfo(null);
    reload();
  }, [reload]);
  return { info, failed, reload };
}
