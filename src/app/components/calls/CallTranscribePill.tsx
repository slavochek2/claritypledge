/**
 * @file CallTranscribePill.tsx
 * @description P1725 (UAT round 2): compact transcription banner at the top of an expanded event
 * CallScreen, shown only while transcribing. It sits in the background of the call: no outline,
 * a moving waveform (the same one as the room transcription bar) instead of a red dot, a plain
 * Clarify button, an icon-only Open room, and the Stop control (the bottom bar no longer has one).
 */
import { ArrowUpRight, Square } from 'lucide-react';
import { useRoomCapture } from '@/app/contexts/room-capture-context';
import { useClarifyDraftAvailability } from '@/app/pages/chat/use-clarify-availability';
import { useClarifyRecording } from '@/app/pages/chat/use-clarify-recording';
import { CaptureLevelMeter } from '@/app/components/session/capture-level-meter';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { ConfirmStopDialog } from '@/app/components/session/confirm-stop-dialog';
import { useStopQuestion } from '@/app/components/session/confirm-stop';

const CLARIFY_PHASES = new Set(['capturing', 'paused']);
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

export function CallTranscribePill({ onOpenRoom, onStop }: { onOpenRoom: () => void; onStop?: () => unknown }) {
  const { open, stopping, phase } = useRoomCapture();
  const question = useStopQuestion();   // P1783: this Stop ends it for everyone, so it asks first
  const handleOpenRoom = () => {
    onOpenRoom();
    open();
  };
  return (
    <div
      role="status"
      data-testid="call-transcribe-pill"
      className="pointer-events-auto inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-full bg-black/40 px-2 py-1 text-xs text-white backdrop-blur"
    >
      <span className="inline-flex shrink-0 items-center gap-2 pl-1.5 pr-0.5">
        {phase !== 'observing' && <CaptureLevelMeter quiet active={phase === 'capturing' || phase === 'stalled'} />}
        <span className="hidden font-medium text-white/85 sm:inline">{LISTENING_GAME_UI.transcribing}</span>
      </span>
      <PillClarifySlot />
      {onStop && (
        <button
          type="button"
          disabled={stopping}
          onClick={question.ask}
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
