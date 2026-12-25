/**
 * @file use-removed-by-host.ts
 * @description P1865 §3: whether the host removed this person. The call library reports every server removal the same way
 * (signed out, the month's calls used, the free plan's limit, the host), so the sentence about the host is shown only when the
 * server says so: a pass refused with 'removed' (the provider sets the flag), or, after an end with failure 'removed', one read
 * of chat_call_removed_me for the call (once, and only while the page is visible). Anything else (false, an error, no call id)
 * keeps today's screens.
 */
import { useEffect, type RefObject } from 'react';
import { whenVisible } from '@/lib/visible-poll';
import { readRemovedMe } from '@/lib/calls/host-controls';

export function useConfirmRemoval(status: string, failure: string | null, callIdRef: RefObject<string | null>, setRemovedByHost: (removed: boolean) => void): void {
  useEffect(() => {
    const callId = callIdRef.current;
    if (status !== 'failed' || (failure !== 'removed' && failure !== 'own_time_over') || !callId) return;
    let cancelled = false;
    const stop = whenVisible(() => {
      void readRemovedMe(callId).then((confirmed) => {
        // Only for the call this read was for: a newer call in the meantime owns the screen.
        if (!cancelled && confirmed && callIdRef.current === callId) setRemovedByHost(true);
      });
    });
    return () => {
      cancelled = true;
      stop();
    };
  }, [status, failure, callIdRef, setRemovedByHost]);
}
