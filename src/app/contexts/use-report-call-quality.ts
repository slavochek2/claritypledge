/**
 * @file use-report-call-quality.ts
 * @description P1862: one Mixpanel event, `call_quality`, when this person's time in a call ends: how well their side of it
 * ran. Numbers only: no names, chat ids, call ids or content. Reading the
 * numbers makes no network request, and nothing here can end or delay a call. Returns the call, so the provider wraps its
 * engine in it, as useReportJoinFailure does.
 */
import { useEffect, useRef } from 'react';
import { analytics } from '@/lib/mixpanel';
import { QualityReader, QualityRecord } from '@/lib/calls/call-quality-record';
import type { UseCall } from '@/lib/calls/use-call';

export const QUALITY_READ_MS = 5000;

/** Now, or when the page is next shown: a hidden tab makes no requests (metered-services.md rule 3). */
function whenShown(send: () => void): void {
  if (document.visibilityState !== 'hidden') return send();
  const onChange = () => {
    if (document.visibilityState === 'hidden') return;
    document.removeEventListener('visibilitychange', onChange);
    send();
  };
  document.addEventListener('visibilitychange', onChange);
}

export function useReportCallQuality<C extends Pick<UseCall, 'status'> & Partial<Pick<UseCall, 'room'>>>(call: C): C {
  const inCall = call.status === 'in-call' || call.status === 'reconnecting';
  const roomRef = useRef(call.room);
  roomRef.current = call.room;

  useEffect(() => {
    if (!inCall) return;
    const record = new QualityRecord(Date.now());
    const reader = new QualityReader();
    let done = false;
    let reading = false;
    const read = async () => {
      const room = roomRef.current?.();
      if (!room || reading) return;
      reading = true;
      try {
        const sample = await reader.read(room);
        if (!done) record.add(sample, Date.now());
      } catch {
        record.skip(Date.now()); // a reading that failed is simply missing from the record
      } finally {
        reading = false;
      }
    };
    const timer = setInterval(() => { void read(); }, QUALITY_READ_MS);
    const finish = () => {
      if (done) return;
      done = true;
      clearInterval(timer);
      window.removeEventListener('pagehide', finish, true);
      const result = record.result(Date.now());
      if (result) whenShown(() => analytics.track('call_quality', result));
    };
    // Capture phase: Mixpanel sends what it holds on its own pagehide listener, so the event must be handed over first.
    window.addEventListener('pagehide', finish, true);
    return finish;
  }, [inCall]);

  return call;
}
