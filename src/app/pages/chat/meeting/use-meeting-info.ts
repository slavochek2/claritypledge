/**
 * @file use-meeting-info.ts
 * @description P1748: reads a meeting's info (link code, whether the viewer is the host) on mount and again when told the
 * meeting changed (a new link); null until known or when unreadable.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { getMeetingInfo, type MeetingInfo } from '@/app/data/meeting-service';

const changeListeners = new Set<(conversationId: string) => void>();

/** Tell every open reader of this meeting to read it again (a new link was made). */
export function meetingInfoChanged(conversationId: string): void {
  changeListeners.forEach((l) => l(conversationId));
}

export function useMeetingInfo(conversationId: string | null) {
  const [info, setInfo] = useState<MeetingInfo | null>(null);
  const [failed, setFailed] = useState(false);
  // A late answer for a meeting the viewer has left must not overwrite the one now open (P1748 review).
  const current = useRef(conversationId);
  current.current = conversationId;
  const reload = useCallback(() => {
    if (!conversationId) return;
    Promise.resolve(getMeetingInfo(conversationId)).then(
      (i) => {
        if (current.current !== conversationId) return;
        setInfo(i ?? null);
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
  useEffect(() => {
    if (!conversationId) return;
    // A change heard while the tab is hidden is read when it is shown (metered rule 3; /finish round 5, Codex).
    let owed = false;
    const l = (id: string) => {
      if (id !== conversationId) return;
      if (document.visibilityState === 'visible') reload();
      else owed = true;
    };
    const onShow = () => {
      if (owed && document.visibilityState === 'visible') {
        owed = false;
        reload();
      }
    };
    changeListeners.add(l);
    document.addEventListener('visibilitychange', onShow);
    return () => {
      changeListeners.delete(l);
      document.removeEventListener('visibilitychange', onShow);
    };
  }, [conversationId, reload]);
  return { info, failed, reload };
}
