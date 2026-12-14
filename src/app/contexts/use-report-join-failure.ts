/**
 * @file use-report-join-failure.ts
 * @description P1847: one Mixpanel event for each call join that fails, so "the call cannot start" has a reason on record.
 * Reason and timing only: no names, chat ids or content. Leaving while it connects is not a failure, and neither is a call
 * that connected and dropped later. Returns the call, so the provider wraps its engine in it (quality ratchet).
 */
import { useEffect, useRef } from 'react';
import { analytics } from '@/lib/mixpanel';
import type { UseCall } from '@/lib/calls/use-call';

export function useReportJoinFailure<C extends Pick<UseCall, 'status' | 'failure'>>(call: C): C {
  const { status, failure } = call;
  const joiningSince = useRef<number | null>(null);
  useEffect(() => {
    if (status === 'joining') {
      joiningSince.current = Date.now();
      return;
    }
    if (status === 'leaving') return; // a failed join passes through here on its way to 'failed'
    const since = joiningSince.current;
    joiningSince.current = null;
    if (since === null || status !== 'failed' || !failure) return;
    // 'unavailable' is a refused hidden page or a server that could not; which one cannot be told here, so the record says
    // only that the page was hidden at the time.
    const reason = failure === 'unavailable' && document.visibilityState === 'hidden' ? 'unavailable_while_hidden' : failure;
    analytics.track('call_join_failed', { reason, after_ms: Date.now() - since });
  }, [status, failure]);
  return call;
}
