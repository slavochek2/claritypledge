/**
 * @file CallRecordingControls.tsx
 * @description P1799: the call screen's "Recording" label. Record itself lives in the bar's ⋮ menu (CallMoreMenu.tsx,
 * founder 2026-12-10, as Google Meet), which opens the Record panel (CallRecordPanel.tsx).
 * - CallRecordingPill: the "Recording" indicator beside the transcription pill, styled the same (founder 2026-12-09), with
 *   its own Stop. During this device's 3 s countdown it reads "<name> started recording" and Stop cancels at once, with no
 *   question (spec §1).
 */
import { useEffect, useState } from 'react';
import { Square } from 'lucide-react';
import type { CallRecording } from '@/app/contexts/use-call-recording';
import { useStopAsking } from './use-stop-asking';
import { RECORDING_COPY } from './recording-copy';
import { StopRecordingDialog } from './RecordingDialogs';
import { recordingNote, stopBoth } from './recording-actions';
import type { TranscribeAction } from './CallControls';

const PILL_BTN = 'inline-flex min-h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/15 text-xs font-semibold text-white transition-colors hover:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50';

function useSecondsLeft(endsAt: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (endsAt === null) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [endsAt]);
  return endsAt === null ? 0 : Math.max(0, Math.ceil((endsAt - now) / 1000));
}

/** `underTranscribing`: a row of the Call activity list below the Transcribing row, whose Stop has a button after it. */
export function CallRecordingPill({ recording, transcribe, underTranscribing = false }: { recording: CallRecording | undefined; transcribe: TranscribeAction | null; underTranscribing?: boolean }) {
  return recording ? <RecordingPill recording={recording} transcribe={transcribe} underTranscribing={underTranscribing} /> : null;
}

function RecordingPill({ recording, transcribe, underTranscribing }: { recording: CallRecording; transcribe: TranscribeAction | null; underTranscribing: boolean }) {
  const { live, mine } = recording.snapshot;
  const [asking, setAsking] = useStopAsking(recording);
  const counting = mine.kind === 'countdown';
  const seconds = useSecondsLeft(counting ? mine.endsAt : null);
  if (!live && !counting) return null;
  const note = recordingNote(recording);
  const label = counting && live ? RECORDING_COPY.startedBy(live.starterName) : RECORDING_COPY.recording;
  return (
    <div
      role="status"
      data-testid="call-recording-pill"
      data-state={mine.kind}
      className="pointer-events-auto inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-full bg-black/40 py-1 pl-2.5 pr-1.5 sm:pr-2 text-xs text-white backdrop-blur"
    >
      {/* As the transcription pill (P1725): it sits in the background of the call, a white dot rather than a red one. */}
      <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full bg-white/85" />
      <span className="min-w-0 truncate font-medium text-white/85" data-testid="call-recording-pill-label">{label}</span>
      {counting && <span className="tabular-nums text-white/70" data-testid="call-recording-countdown">{seconds}</span>}
      {note && <span className="min-w-0 truncate text-white/70" data-testid="call-recording-note">{note}</span>}
      <button
        type="button"
        aria-label={RECORDING_COPY.stopRecording}
        title={RECORDING_COPY.stopRecording}
        data-testid="call-recording-stop"
        // Founder 2026-12-14: the two Stops of the list line up.
        className={`${PILL_BTN} ml-auto ${underTranscribing ? 'mr-11 sm:mr-[46px]' : ''}`}
        // During the countdown Stop cancels at once with no question (spec §1); after it, one confirm.
        onClick={() => (counting ? void recording.stop() : setAsking(true))}
      >
        <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
      </button>
      <StopRecordingDialog
        open={asking}
        onOpenChange={setAsking}
        transcribing={!!transcribe?.on}
        onStop={(also) => stopBoth(recording, transcribe, also)}
      />
    </div>
  );
}
