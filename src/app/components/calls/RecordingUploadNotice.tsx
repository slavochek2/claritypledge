/**
 * @file RecordingUploadNotice.tsx
 * @description P1799 Solution §6 (founder 2026-12-14): after a call with recorded video still to upload from this browser,
 * the end of the call says so under its buttons, where it cannot be missed, and every page after it in a bar at the top,
 * in the page's flow so it covers nothing.
 */
import { useLanguage } from '@/i18n/use-language';
import { useRoomCall } from '@/app/contexts/call-context';
import { RECORDING_COPY } from './recording-copy';
import { RecordingProgress } from './RecordingProgress';
import type { UploadView } from './use-upload-view';

function Progress({ view, className }: { view: UploadView; className: string }) {
  useLanguage();
  return <RecordingProgress percent={view.percent} label={RECORDING_COPY.uploadingTitle} className={className} testId="recording-upload-progress" />;
}

/** P1853: nothing until enough was sent to tell. */
function TimeLeft({ view, className = '' }: { view: UploadView; className?: string }) {
  useLanguage();
  if (view.minutesLeft === null) return null;
  return <p className={`tabular-nums ${className}`} data-testid="recording-upload-time-left">{RECORDING_COPY.timeLeft(view.minutesLeft)}</p>;
}

/** Under "You left the call" (or the message a call ended with), on the dark call screen. */
export function RecordingUploadCard() {
  useLanguage();
  const view = useRoomCall()?.upload;
  if (!view) return null;
  return (
    <div data-testid="recording-upload-card" className="w-[calc(100%-2rem)] max-w-sm rounded-xl bg-neutral-800 p-4 text-center text-white ring-1 ring-white/10">
      <p className="text-sm font-semibold">{RECORDING_COPY.uploadingTitle}</p>
      <Progress view={view} className="my-3 bg-white/15" />
      <TimeLeft view={view} className="text-sm text-white/85" />
      <p role="status" className="mt-2 text-sm text-white/75">{view.unsaved ? RECORDING_COPY.uploadingBodyUnsaved : RECORDING_COPY.uploadingBody}</p>
    </div>
  );
}

/** At the top of the page, beside the call bar's place; not while the call screen covers the page and says it itself. */
export function RecordingUploadBar() {
  useLanguage();
  const ctx = useRoomCall();
  if (!ctx?.upload || ctx.screenOpen) return null;
  const view = ctx.upload;
  return (
    <div data-testid="recording-upload-bar" className="border-b border-blue-200 bg-blue-50 px-4 py-2 text-sm text-neutral-900">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="font-semibold">{RECORDING_COPY.uploadingTitle}</p>
        {/* The bar and its time stay together: on a phone both go under the title. */}
        <div className="flex min-w-56 flex-1 items-center gap-x-3">
          <Progress view={view} className="my-1.5 min-w-16 max-w-60 flex-1 bg-blue-200" />
          <TimeLeft view={view} className="shrink-0" />
        </div>
      </div>
      <p role="status" className="text-xs text-neutral-700">{view.unsaved ? RECORDING_COPY.uploadingBodyUnsaved : RECORDING_COPY.uploadingBody}</p>
    </div>
  );
}
