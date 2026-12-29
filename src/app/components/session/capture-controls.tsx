/**
 * @file capture-controls.tsx
 * @description P1388: the recorder's controls, shared by the capture bar and the /transcribe
 * room page (which claims the bar's slot and draws its own chrome — P1323 R6), so the two
 * surfaces say the same thing in the same words.
 *
 *   - captureStatusText: one line that says what is actually happening — recording, paused,
 *     no sound, or the mic gone. Every failure here is silent, so the line must name it.
 *   - PauseResumeButton: the recorder's own pause. Pause stops the recorder writing.
 *   - CaptureInfoButton: ⓘ — what is captured, where it goes, the recorder's part. Read by
 *     the people who care, invisible to everyone else; the bar carries no added sentence.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { ArrowRight, Info, Mic, Pause, Play, Square } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useRoomCapture } from '@/app/contexts/room-capture-context';
import { EVENT_TEXT_ARRIVES, whereItGoesText } from './capture-copy';
import { ConfirmStopDialog } from './confirm-stop-dialog';
import { useStopQuestion } from './confirm-stop';


/** P1388 (founder, 2026-10-02): one compact row — Pause and Stop together as the recording
 *  controls, Open apart at the end as navigation. Equal weight; no full-width primary. */
const CONTROL_CLASS =
  'flex items-center gap-1.5 whitespace-nowrap text-sm font-medium rounded-md h-10 px-3 border border-blue-300 bg-white text-blue-900 hover:bg-blue-100 transition-colors disabled:opacity-50';

/** A square, not the LogOut door: this stops something, it leaves nothing. Neutral at rest,
 *  destructive on hover/focus — P1323 R7's End treatment, kept. Presentational, so the /live
 *  bar uses the same control (P1388: one compact row across both bars). */
export function SessionStopButton({ onClick, label, ariaLabel, disabled, testId }: {
  onClick: () => void; label: string; ariaLabel?: string; disabled?: boolean; testId?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
      data-testid={testId}
      className="flex items-center gap-1.5 whitespace-nowrap text-sm font-medium rounded-md h-10 px-3 border border-blue-300 bg-white text-blue-900 hover:text-destructive hover:border-destructive/40 hover:bg-destructive/5 focus-visible:text-destructive focus-visible:bg-destructive/5 active:text-destructive active:bg-destructive/10 transition-colors disabled:opacity-50 disabled:pointer-events-none"
    >
      <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
      {label}
    </button>
  );
}

/** Navigation, set apart at the end of the row with an arrow (Open / Rejoin). */
export function SessionGoButton({ onClick, label, disabled, testId }: { onClick: () => void; label: string; disabled?: boolean; testId?: string }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} data-testid={testId} className={`${CONTROL_CLASS} ml-auto`}>
      {label}
      <ArrowRight className="h-4 w-4" aria-hidden="true" />
    </button>
  );
}

/** Visible "Stop" sits inside the accessible name "Stop transcribing" (label-in-name).
 *  P1783: it stops the transcript for everyone, so it asks first (`onClick` runs on the answer Stop). */
export function StopCaptureButton({ onClick, label = t`Stop`, testId }: { onClick: () => unknown; label?: string; testId?: string }) {
  useLanguage();
  const { stopping } = useRoomCapture();
  const question = useStopQuestion(onClick);
  return (
    <>
      <SessionStopButton onClick={() => void question.ask()} label={stopping ? t`Stopping…` : label} ariaLabel={t`Stop transcribing`} disabled={stopping || question.checking} testId={testId} />
      <ConfirmStopDialog open={question.open} onOpenChange={question.setOpen} onStop={onClick} />
    </>
  );
}

export function OpenRoomButton({ onClick, testId }: { onClick: () => void; testId?: string }) {
  useLanguage();
  const { stopping } = useRoomCapture();
  return <SessionGoButton onClick={onClick} label={t`Open`} disabled={stopping} testId={testId} />;
}

export function PauseResumeButton() {
  useLanguage();
  const { phase, pauseMine, resumeMine, micLost, tapDown, stopping, reconnectMic, pausedForMute } = useRoomCapture();
  if (phase === 'observing') return null; // another tab holds the mic; it pauses there
  if (micLost || tapDown) {
    // Nothing to pause. Capture comes back only on this tap — never on its own.
    return (
      <button type="button" onClick={() => void reconnectMic()} disabled={stopping} data-testid="capture-reconnect" className={CONTROL_CLASS}>
        <Mic className="h-4 w-4" aria-hidden="true" />
        <Trans>Reconnect mic</Trans>
      </button>
    );
  }
  // P1802: muted in the call, unmuting is the way back; a Resume here would do nothing.
  if (pausedForMute) return null;
  // Any pause offers Resume — including an automatic one: off /live the only automatic reason
  // left is a /live record, possibly stale, and without Resume the person was stuck paused
  // (adversarial review 2). A tapped Resume never overrides /live itself or an explain-back.
  const paused = phase === 'paused';
  return (
    <button
      type="button"
      onClick={paused ? resumeMine : pauseMine}
      disabled={stopping}
      aria-pressed={paused}
      data-testid={paused ? 'capture-resume' : 'capture-pause'}
      className={CONTROL_CLASS}
    >
      {paused ? <Play className="h-4 w-4" aria-hidden="true" /> : <Pause className="h-4 w-4" aria-hidden="true" />}
      {paused ? t`Resume` : t`Pause`}
    </button>
  );
}

/** `forEvent`: the capture belongs to an event, so its words are posted to the event's channel. */
/** `onOpenRoom`: where the bar hides its arrow to the transcribe room (this event's own room), the popover keeps one quiet way there. */
export function CaptureInfoButton({ forEvent = false, onOpenRoom, message }: { forEvent?: boolean; onOpenRoom?: () => void; /** Replaces the whole sheet with this one line (the idle bar). */ message?: string } = {}) {
  useLanguage();
  return (
    <Popover>
      <PopoverTrigger
        aria-label={t`About this recording`}
        data-testid="capture-info"
        className="inline-flex items-center justify-center h-10 w-10 -my-2 rounded-full text-blue-700 hover:bg-blue-100"
      >
        <Info className="h-4 w-4" aria-hidden="true" />
      </PopoverTrigger>
      {message ? (
        <PopoverContent className="space-y-2 text-sm" data-testid="capture-info-sheet">
          <p>{message}</p>
          {onOpenRoom && <button type="button" onClick={onOpenRoom} className="block text-blue-600 hover:underline" data-testid="capture-info-open-room"><Trans>Open the live text</Trans></button>}
        </PopoverContent>
      ) : (
      <PopoverContent className="text-sm space-y-2" data-testid="capture-info-sheet">
        {/* Wording approved by the founder 2026-10-02. */}
        <p><Trans><span className="font-medium">What’s recorded:</span> your microphone, while this says Transcribing. Paused records nothing.</Trans></p>
        <p><span className="font-medium"><Trans>Where it goes:</Trans></span> {whereItGoesText(forEvent)}</p>
        {forEvent && <p data-testid="capture-info-arrives"><span className="font-medium"><Trans>When:</Trans></span> {EVENT_TEXT_ARRIVES}</p>}
        <p><Trans><span className="font-medium">Your part:</span> you’re the one recording, so let the people around you know, and pause whenever someone asks.</Trans></p>
        <a href="/privacy-policy" target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline"><Trans>Privacy policy</Trans></a>
        {/* [FOUNDER DECISION: copy, proposed] */}
        {onOpenRoom && (
          <button type="button" onClick={onOpenRoom} className="block text-blue-600 hover:underline" data-testid="capture-info-open-room"><Trans>Open the live text</Trans></button>
        )}
      </PopoverContent>
      )}
    </Popover>
  );
}
