/**
 * @file use-upload-view.ts
 * @description P1799 Solution §6: what is left to upload after a call, as a percentage and an estimate, for the call screen's
 * end and the page's top bar. While this device records or anything is unsent, closing the tab asks the browser for its leave warning; browsers
 * may skip it, and the segments then resume at the next visit (the guarantee).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { UploadProgress } from '@/app/contexts/use-call-recording';

export interface UploadView {
  percent: number;
  /** Whole minutes, at least 1; null until enough was sent to tell. */
  minutesLeft: number | null;
  /** Closing the tab would lose some of it. */
  unsaved: boolean;
}

/** An estimate needs this long, so the first piece alone does not decide it. */
const ESTIMATE_AFTER_MS = 5000;
/** The estimate is worked out again this often, so on a stalled connection it grows instead of standing still. */
const AGAIN_MS = 5000;

function useLeaveWarning(pending: boolean): void {
  useEffect(() => {
    if (!pending) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [pending]);
}

/** Null while there is nothing to say: in a call, or nothing left to upload. */
export function useUploadView(uploads: UploadProgress, inCall: boolean, recording = false): UploadView | null {
  const { pendingBytes, pendingSegments } = uploads;
  const pending = pendingSegments > 0;
  // While this device records there is always up to 10 s not stored yet, whatever the queue says.
  useLeaveWarning(pending || recording);
  const shown = pending && !inCall;
  /** The whole: what was left when the call ended, plus what was still being saved then. */
  const whole = useRef<{ bytes: number; last: number; at: number } | null>(null);
  const [view, setView] = useState({ percent: 0, minutesLeft: null as number | null });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!shown) return;
    const t = setInterval(() => setTick((n) => n + 1), AGAIN_MS);
    return () => clearInterval(t);
  }, [shown]);
  useEffect(() => {
    if (!shown) {
      whole.current = null;
      setView((v) => (v.percent === 0 && v.minutesLeft === null ? v : { percent: 0, minutesLeft: null }));
      return;
    }
    const now = Date.now();
    whole.current ??= { bytes: pendingBytes, last: pendingBytes, at: now };
    const w = whole.current;
    w.bytes += Math.max(0, pendingBytes - w.last);
    w.last = pendingBytes;
    const sent = w.bytes - pendingBytes;
    const took = now - w.at;
    const next = {
      // Never 100 while something is left: people close the tab on it.
      percent: w.bytes > 0 ? Math.min(99, Math.round((sent / w.bytes) * 100)) : 0,
      minutesLeft: sent > 0 && took >= ESTIMATE_AFTER_MS ? Math.max(1, Math.ceil((pendingBytes / sent) * (took / 60_000))) : null,
    };
    // The same object while nothing changed: this is in the call context, and every consumer would draw again.
    setView((v) => (v.percent === next.percent && v.minutesLeft === next.minutesLeft ? v : next));
  }, [shown, pendingBytes, tick]);
  const unsaved = !!uploads.unsaved;
  return useMemo(() => (shown ? { ...view, unsaved } : null), [shown, view, unsaved]);
}
