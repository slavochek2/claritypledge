/**
 * @file RecordingUploadNotice.tsx
 * @description P1799 Solution §6 (founder 2026-12-14): after a call with recorded video still to upload from this browser,
 * the end of the call says so under its buttons, where it cannot be missed, and every page after it in a bar at the top,
 * in the page's flow so it covers nothing.
 */
import { useRoomCall } from '@/app/contexts/call-context';
import { RECORDING_COPY } from './recording-copy';
import type { UploadView } from './use-upload-view';

function Progress({ view, className }: { view: UploadView; className: string }) {
  return (
    <div
      className={`h-2 overflow-hidden rounded-full ${className}`}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={view.percent}
      aria-label={RECORDING_COPY.uploadingTitle}
      data-testid="recording-upload-progress"
    >
      <div className="h-full rounded-full bg-blue-600 transition-[width]" style={{ width: `${view.percent}%` }} />
    </div>
  );
}

/** Under "You left the call" (or the message a call ended with), on the dark call screen. */
export function RecordingUploadCard() {
  const view = useRoomCall()?.upload;
  if (!view) return null;
  return (
    <div data-testid="recording-upload-card" className="w-[calc(100%-2rem)] max-w-sm rounded-xl bg-neutral-800 p-4 text-center text-white ring-1 ring-white/10">
      <p className="text-sm font-semibold">{RECORDING_COPY.uploadingTitle}</p>
      <Progress view={view} className="my-3 bg-white/15" />
      <p className="text-sm tabular-nums text-white/85" data-testid="recording-upload-amount">{RECORDING_COPY.uploadingAmount(view.percent, view.minutesLeft)}</p>
      <p role="status" className="mt-2 text-sm text-white/75">{view.unsaved ? RECORDING_COPY.uploadingBodyUnsaved : RECORDING_COPY.uploadingBody}</p>
    </div>
  );
}

/** At the top of the page, beside the call bar's place; not while the call screen covers the page and says it itself. */
export function RecordingUploadBar() {
  const ctx = useRoomCall();
  if (!ctx?.upload || ctx.screenOpen) return null;
  const view = ctx.upload;
  return (
    <div data-testid="recording-upload-bar" className="border-b border-blue-200 bg-blue-50 px-4 py-2 text-sm text-neutral-900">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="font-semibold">{RECORDING_COPY.uploadingTitle}</p>
        <Progress view={view} className="min-w-24 max-w-60 flex-1 bg-blue-200" />
        <p className="tabular-nums" data-testid="recording-upload-amount">{RECORDING_COPY.uploadingAmount(view.percent, view.minutesLeft)}</p>
      </div>
      <p role="status" className="text-xs text-neutral-700">{view.unsaved ? RECORDING_COPY.uploadingBodyUnsaved : RECORDING_COPY.uploadingBody}</p>
    </div>
  );
}
