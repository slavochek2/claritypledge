/**
 * @file CallTranscribePill.tsx
 * @description P1725 (UAT round 2): compact transcription banner at the top of an expanded event
 * CallScreen, shown only while transcribing. It sits in the background of the call: no outline,
 * a moving waveform (the same one as the room transcription bar) instead of a red dot, a plain
 * Clarify button, an icon-only Open room, and the Stop control (the bottom bar no longer has one).
 */
import { ArrowUpRight, Mic, Square } from 'lucide-react';
import { SHORT, useCaptureStatus } from '@/app/components/session/capture-status';
import { liveSessionLine } from '@/app/components/session/capture-copy';
import { LiveSessionText } from '@/app/components/session/LiveSessionText';
import { useAutoJoinedBy } from '@/app/contexts/call-auto-transcribe';
import { useRoomCapture } from '@/app/contexts/room-capture-context';
import { useClarifyDraftAvailability } from '@/app/pages/chat/use-clarify-availability';
import { useClarifyRecording } from '@/app/pages/chat/use-clarify-recording';
import { CaptureLevelMeter } from '@/app/components/session/capture-level-meter';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { ConfirmStopDialog } from '@/app/components/session/confirm-stop-dialog';
import { useStopQuestion } from '@/app/components/session/confirm-stop';

const CLARIFY_PHASES = new Set(['capturing', 'paused']);
/** The blue bar's words for the same button (capture-controls.tsx / room-capture-bar.tsx). */
const RECONNECT_MIC = 'Reconnect mic';
/** Desktop hover hint for Clarify (title only: the accessible name stays the visible "Clarify"). */
const CLARIFY_HINT = 'Clarify what was just said';
const CLARIFY_BTN = 'inline-flex min-h-10 shrink-0 items-center justify-center rounded-full bg-blue-600 px-3 text-xs font-semibold text-white transition-colors hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50';
const PILL_BTN = 'inline-flex min-h-10 shrink-0 items-center justify-center gap-1 rounded-full bg-white/15 px-3 text-xs font-semibold text-white transition-colors hover:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50';

function PillClarifyPress({ roomId, conversationId }: { roomId: string; conversationId: string }) {
  const { press, pending } = useClarifyRecording(roomId, conversationId);
  return (
    <button type="button" onClick={press} disabled={pending} data-testid="call-transcribe-clarify" title={CLARIFY_HINT} className={CLARIFY_BTN}>
      {LISTENING_GAME_UI.clarify}
    </button>
  );
}

function PillClarifySlot() {
  const { phase, roomId, conversationId } = useRoomCapture();
  const eligible = !!roomId && !!conversationId && CLARIFY_PHASES.has(phase);
  const available = useClarifyDraftAvailability(eligible);
  if (!eligible || available !== true) return null;
  return <PillClarifyPress roomId={roomId} conversationId={conversationId} />;
}

/** P1783 (founder, 2026-12-04): the pill says what the blue bar says, in the bar's short words. All is well: "Transcribing",
 *  on wide screens only. A warning (mic lost, no sound, not recording, audio not reaching us, live text stalled) shows on
 *  every screen, in red, so nobody talks for ten minutes into a dead mic. */
function PillStatus({ phase }: { phase: string }) {
  const status = useCaptureStatus();
  const { roomId } = useRoomCapture();
  // Founder 2026-11-27, kept from the blue bar: someone who joined on their own is told who started it ("Anna is
  // transcribing"), on every screen, the long name cut short and " is transcribing" kept whole.
  const startedBy = useAutoJoinedBy(roomId ?? '');
  if (startedBy && status.kind === 'running') {
    return (
      <span className="inline-flex min-w-0 items-center gap-2 pl-1.5 pr-0.5">
        {/* On a phone the name needs the meter's room (e2e: 36 px of name at 360 px with it). */}
        {phase !== 'observing' && <span className="max-sm:hidden"><CaptureLevelMeter quiet active={phase === 'capturing' || phase === 'stalled'} /></span>}
        {/* Below 360 px the line does not fit beside Minimise and the buttons: as on the blue bar, it becomes a dot and
            stays readable to assistive tech. */}
        <span aria-hidden="true" data-testid="call-transcribe-pill-dot" className="hidden h-2.5 w-2.5 shrink-0 rounded-full bg-white/85 max-[359px]:inline-block" />
        <span data-testid="call-transcribe-pill-status" data-warn="false" title={liveSessionLine(startedBy)} className="min-w-0 font-medium text-white/85 max-[359px]:sr-only">
          <LiveSessionText name={startedBy} />
        </span>
      </span>
    );
  }
  const words = status.kind === 'running' ? LISTENING_GAME_UI.transcribing : SHORT[status.kind];
  return (
    <span className="inline-flex min-w-0 items-center gap-2 pl-1.5 pr-0.5">
      {phase !== 'observing' && !status.warn && <CaptureLevelMeter quiet active={phase === 'capturing' || phase === 'stalled'} />}
      <span
        data-testid="call-transcribe-pill-status"
        data-warn={status.warn}
        title={status.text}
        // Review round 2 (Gemini): only the all-is-well "Transcribing" hides on a phone. Any other state ("Paused", "Mic
        // changed", "Stopping…") shows on every screen too; a warning is the one drawn in red.
        className={status.warn
          ? 'truncate rounded-full bg-red-600 px-2 py-0.5 font-semibold text-white'
          : status.kind === 'running' ? 'hidden truncate font-medium text-white/85 sm:inline' : 'truncate font-medium text-white/85'}
      >
        {words}
      </span>
    </span>
  );
}

/** Nothing is being recorded (the mic is gone, or the recorder could not start): the one way back, as on the blue bar. */
function PillReconnect() {
  const { micLost, tapDown, stopping, reconnectMic } = useRoomCapture();
  if (!micLost && !tapDown) return null;
  return (
    // Review round 2 (Gemini): on a phone the words would push Stop and Open off a 320 px pill, so there the button is the
    // mic icon alone (40 px), named for assistive tech; from sm up it says "Reconnect mic".
    <button type="button" disabled={stopping} onClick={() => void reconnectMic()} aria-label={RECONNECT_MIC} title={RECONNECT_MIC} data-testid="call-transcribe-reconnect" className={`${CLARIFY_BTN} gap-1 max-sm:w-10 max-sm:px-0`}>
      <Mic className="h-3.5 w-3.5" aria-hidden="true" />
      <span className="max-sm:hidden">{RECONNECT_MIC}</span>
    </button>
  );
}

export function CallTranscribePill({ onOpenRoom, onStop }: { onOpenRoom: () => void; onStop?: () => unknown }) {
  const { open, stopping, phase } = useRoomCapture();
  const question = useStopQuestion(onStop);   // P1783: this Stop ends it for everyone, so it asks first
  const handleOpenRoom = () => {
    onOpenRoom();
    open();
  };
  return (
    <div
      role="status"
      data-testid="call-transcribe-pill"
      className="pointer-events-auto inline-flex min-h-11 max-w-full items-center gap-1 rounded-full bg-black/40 px-1.5 py-1 sm:gap-1.5 sm:px-2 text-xs text-white backdrop-blur"
    >
      <PillStatus phase={phase} />
      <PillReconnect />
      <PillClarifySlot />
      {onStop && (
        <button
          type="button"
          disabled={stopping || question.checking}
          onClick={() => void question.ask()}
          aria-label={CALL_SCREEN_COPY.stopTranscribing}
          title={CALL_SCREEN_COPY.stopTranscribing}
          data-testid="call-transcribe-stop"
          className={`${PILL_BTN} w-10 px-0`}
        >
          <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
        </button>
      )}
      {onStop && <ConfirmStopDialog open={question.open} onOpenChange={question.setOpen} onStop={onStop} />}
      <button
        type="button"
        disabled={stopping}
        onClick={handleOpenRoom}
        aria-label={LISTENING_GAME_UI.openTranscriptRoom}
        title={LISTENING_GAME_UI.openTranscriptRoom}
        data-testid="call-transcribe-open-room"
        className={`${PILL_BTN} w-10 px-0`}
      >
        <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
