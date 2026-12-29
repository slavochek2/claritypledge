/**
 * @file CallRecordingControls.tsx
 * @description P1799: the call screen's "Recording" label. Record itself lives in More (room/CallMoreSheet.tsx,
 * founder 2026-12-10, as Google Meet), which opens the Record panel (CallRecordPanel.tsx).
 * - CallRecordingPill: the "Recording" indicator beside the transcription pill, styled the same (founder 2026-12-09), with
 *   its own Stop. During this device's 3 s countdown it reads "<name> started recording" and Stop cancels at once, with no
 *   question (spec §1).
 */
import { useLanguage } from '@/i18n/use-language';
import { useEffect, useState } from 'react';
import { Square } from 'lucide-react';
import { useRoomCapture } from '@/app/contexts/room-capture-context';
import type { CallRecording } from '@/app/contexts/use-call-recording';
import { useStopAsking } from './use-stop-asking';
import { RECORDING_COPY } from './recording-copy';
import { StopRecordingDialog } from './RecordingDialogs';
import { recordingNote, stopBoth } from './recording-actions';
import type { TranscribeAction } from './CallControls';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';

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

/** P1853: in the list, the place of the wave above (8 bars on a phone, 14 from sm) stays empty, so words and Stops stand in
 *  columns. While another tab transcribes ('observing') the row above draws no wave, so there is no place to keep. */
function WavePlace() {
  const { phase } = useRoomCapture();
  if (phase === 'observing') return null;
  return <span aria-hidden="true" data-testid="call-recording-pill-space" className="w-[30px] shrink-0 sm:w-[54px]" />;
}

/** P1853: in the list the label is as wide as "Transcribing" above it, so Stop stands right beside it and under the other Stop. */
function PillLabel({ text, underTranscribing }: { text: string; underTranscribing: boolean }) {
  useLanguage();
  return (
    <span
      data-as-wide-as={underTranscribing ? LISTENING_GAME_UI.transcribing : undefined}
      className={`inline-flex min-w-0 flex-col font-medium ${underTranscribing ? 'after:invisible after:block after:h-0 after:overflow-hidden after:content-[attr(data-as-wide-as)]' : ''}`}
    >
      <span className="truncate text-white/85" data-testid="call-recording-pill-label">{text}</span>
    </span>
  );
}

type Asking = [boolean, (open: boolean) => void];

/** `underTranscribing`: a row of the Call activity list below the Transcribing row. `asking`: the stop question's state, kept by a parent
 *  that draws the pill in more than one place and draws StopRecordingQuestion itself, so the question stays as it was when the pill moves
 *  (P1857 review rounds 10 and 11). */
export function CallRecordingPill({ recording, transcribe, underTranscribing = false, asking }: { recording: CallRecording | undefined; transcribe: TranscribeAction | null; underTranscribing?: boolean; asking?: Asking }) {
  return recording ? <RecordingPill recording={recording} transcribe={transcribe} underTranscribing={underTranscribing} kept={asking} /> : null;
}

function RecordingPill({ recording, transcribe, underTranscribing, kept }: { recording: CallRecording; transcribe: TranscribeAction | null; underTranscribing: boolean; kept?: Asking }) {
  useLanguage();
  const { live, mine } = recording.snapshot;
  const own = useStopAsking(recording);
  const [asking, setAsking] = kept ?? own;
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
      className="pointer-events-auto inline-flex min-h-11 max-w-full items-center gap-1 rounded-full bg-black/40 px-1.5 py-1 sm:gap-1.5 sm:px-2 text-xs text-white backdrop-blur"
    >
      {/* P1853 (founder 2026-12-16): the word alone. A wave here only repeated the one above and followed no sound. */}
      <span className="inline-flex min-w-0 items-center gap-2 pl-1.5 pr-0.5">
        {underTranscribing && <WavePlace />}
        <PillLabel text={label} underTranscribing={underTranscribing} />
      </span>
      {counting && <span className="tabular-nums text-white/70" data-testid="call-recording-countdown">{seconds}</span>}
      {note && <span className="min-w-0 truncate text-white/70" data-testid="call-recording-note">{note}</span>}
      <button
        type="button"
        aria-label={RECORDING_COPY.stopRecording}
        title={RECORDING_COPY.stopRecording}
        data-testid="call-recording-stop"
        className={PILL_BTN}
        // During the countdown Stop cancels at once with no question (spec §1); after it, one confirm.
        onClick={() => (counting ? void recording.stop() : setAsking(true))}
      >
        <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
      </button>
      {!kept && <StopRecordingQuestion recording={recording} transcribe={transcribe} asking={[asking, setAsking]} />}
    </div>
  );
}

/** The "stop for everyone?" question. A parent that draws the pill in more than one place draws this once, where it stays: the question
 *  then keeps its ticks and a stop in flight when the pill moves (review round 11). */
export function StopRecordingQuestion({ recording, transcribe, asking: [asking, setAsking] }: { recording: CallRecording; transcribe: TranscribeAction | null; asking: Asking }) {
  return <StopRecordingDialog open={asking} onOpenChange={setAsking} transcribing={!!transcribe?.on} onStop={(also) => stopBoth(recording, transcribe, also)} />;
}
