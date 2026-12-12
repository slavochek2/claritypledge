/**
 * @file RecordingUploadNotice.tsx
 * @description P1799 Solution §6: after any exit from a call with recorded video still to send from this browser (Leave,
 * ended for all, removed, the last person leaving, navigating away, the server's end, reconnecting giving up), a card
 * says to keep the tab open and shows how much is sent. While anything is unsent, closing the tab asks the browser for its
 * leave warning; browsers may skip it, and the segments then resume at the next visit (the guarantee).
 */
import { useEffect, useState } from 'react';
import type { UploadProgress } from '@/app/contexts/use-call-recording';
import { RECORDING_COPY } from './recording-copy';

/** The largest backlog seen since the queue was last empty: the bar's whole. */
function usePeak(pendingBytes: number): number {
  const [peak, setPeak] = useState(pendingBytes);
  if (pendingBytes === 0 && peak !== 0) setPeak(0);
  else if (pendingBytes > peak) setPeak(pendingBytes);
  return Math.max(peak, pendingBytes);
}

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

export function RecordingUploadNotice({ uploads, inCall, overScreen = false }: {
  uploads: UploadProgress;
  inCall: boolean;
  /** Founder 2026-12-12: the call screen still covers the page ("You left the call", or an end message), so the card sits
   *  above it. Elsewhere it stays level with the page's dialogs, which come later and cover it. */
  overScreen?: boolean;
}) {
  const pending = uploads.pendingSegments > 0;
  useLeaveWarning(pending);
  const peak = usePeak(uploads.pendingBytes);
  if (!pending || inCall) return null;
  const sent = peak > 0 ? Math.round(((peak - uploads.pendingBytes) / peak) * 100) : 0;
  return (
    <div
      role="status"
      data-testid="recording-upload-notice"
      className={`fixed inset-x-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] ${overScreen ? 'z-[60]' : 'z-50'} rounded-xl sm:left-4 sm:right-auto sm:w-80 lg:bottom-4 border border-blue-200 bg-white p-4 shadow-lg`}
    >
      <p className="text-sm font-semibold text-neutral-900">{RECORDING_COPY.uploadingTitle}</p>
      <p className="mt-0.5 text-sm text-neutral-700">{RECORDING_COPY.uploadingBody}</p>
      <div
        className="mt-3 h-2 w-full overflow-hidden rounded-full bg-blue-100"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={sent}
        aria-label={RECORDING_COPY.uploadingTitle}
        data-testid="recording-upload-progress"
      >
        <div className="h-full rounded-full bg-blue-600 transition-[width]" style={{ width: `${sent}%` }} />
      </div>
    </div>
  );
}
