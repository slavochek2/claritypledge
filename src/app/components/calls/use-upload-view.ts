/**
 * @file use-upload-view.ts
 * @description P1799 Solution §6: what is left to upload after a call, as a percentage and an estimate, for the call screen's
 * end and the page's top bar. While anything is unsent, closing the tab asks the browser for its leave warning; browsers
 * may skip it, and the segments then resume at the next visit (the guarantee).
 */
import { useEffect, useRef, useState } from 'react';
import type { UploadProgress } from '@/app/contexts/use-call-recording';

export interface UploadView {
  percent: number;
  /** Whole minutes, at least 1; null until enough was sent to tell. */
  minutesLeft: number | null;
}

/** An estimate needs this long, so the first piece alone does not decide it. */
const ESTIMATE_AFTER_MS = 5000;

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
export function useUploadView(uploads: UploadProgress, inCall: boolean): UploadView | null {
  const { pendingBytes, pendingSegments } = uploads;
  const pending = pendingSegments > 0;
  useLeaveWarning(pending);
  const shown = pending && !inCall;
  /** The whole is what was left when the call ended (or more, when a last piece was still being saved). */
  const start = useRef<{ bytes: number; at: number } | null>(null);
  const [view, setView] = useState<UploadView>({ percent: 0, minutesLeft: null });
  useEffect(() => {
    if (!shown) {
      start.current = null;
      setView({ percent: 0, minutesLeft: null });
      return;
    }
    const now = Date.now();
    if (!start.current || pendingBytes > start.current.bytes) start.current = { bytes: pendingBytes, at: now };
    const { bytes, at } = start.current;
    const sent = bytes - pendingBytes;
    const took = now - at;
    setView({
      percent: bytes > 0 ? Math.round((sent / bytes) * 100) : 0,
      minutesLeft: sent > 0 && took >= ESTIMATE_AFTER_MS ? Math.max(1, Math.ceil((pendingBytes / sent) * (took / 60_000))) : null,
    });
  }, [shown, pendingBytes]);
  return shown ? view : null;
}
