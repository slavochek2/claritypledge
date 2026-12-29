/**
 * @file CallTranscribePill.tsx
 * @description P1725 (UAT round 2): compact transcription banner at the top of an expanded event
 * CallScreen, shown only while transcribing. It sits in the background of the call: no outline,
 * a moving waveform (the same one as the room transcription bar) instead of a red dot, an icon-only Open room, and the
 * Stop control. P1799 (founder 2026-12-10): Clarify moved to the bottom bar (CallClarifyControl.tsx), so it stays visible
 * when the labels shrink to icons.
 */
import { useLanguage } from '@/i18n/use-language';
import { follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
import { ArrowUpRight, Mic, Square } from 'lucide-react';
import { SHORT, useCaptureStatus } from '@/app/components/session/capture-status';
import { useAutoJoinedBy } from '@/app/contexts/call-auto-transcribe';
import { useRoomCapture } from '@/app/contexts/room-capture-context';
import { CaptureLevelMeter } from '@/app/components/session/capture-level-meter';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { CALL_SCREEN_COPY, transcribingEveryoneLine } from '@/app/pages/chat/call/call-screen-copy';
import { ConfirmStopDialog } from '@/app/components/session/confirm-stop-dialog';
import { useStopQuestion } from '@/app/components/session/confirm-stop';
import { CALL_WAVE_METER } from './call-wave-style';

/** The blue bar's words for the same button (capture-controls.tsx / room-capture-bar.tsx). */
let RECONNECT_MIC = follow(() => t`Reconnect mic`, (words) => { RECONNECT_MIC = words; });
const ACTION_BTN = 'inline-flex min-h-10 shrink-0 items-center justify-center rounded-full bg-blue-600 px-3 text-xs font-semibold text-white transition-colors hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50';
const PILL_BTN = 'inline-flex min-h-10 shrink-0 items-center justify-center gap-1 rounded-full bg-white/15 px-3 text-xs font-semibold text-white transition-colors hover:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50';

/** P1857 D33 (b): "Transcribing everyone · started by Ada". The name is cut short first; the rest stays whole, unless
 *  the name is gone and there is still no space (P1908: the bar with breakout rooms, beside an open panel). */
function EveryoneLine({ by }: { by: string }) {
  useLanguage();
  return (
    <span className="flex min-w-0" data-testid="call-transcribe-everyone">
      <span className="min-w-0 overflow-hidden text-ellipsis whitespace-pre">{CALL_SCREEN_COPY.transcribingEveryone}</span>
      <span className="min-w-0 truncate [flex-shrink:9999]">{by}</span>
    </span>
  );
}

/** P1783 (founder, 2026-12-04): the pill says what the blue bar says, in the bar's short words. All is well: "Transcribing",
 *  on wide screens only. A warning (mic lost, no sound, not recording, audio not reaching us, live text stalled) shows on
 *  every screen, in red, so nobody talks for ten minutes into a dead mic. */
function PillStatus({ phase, named }: { phase: string; named: boolean }) {
  useLanguage();
  const status = useCaptureStatus();
  const { roomId } = useRoomCapture();
  // Founder 2026-11-27, kept from the blue bar: someone who joined on their own is told who started it, on every screen,
  // the long name cut short and the rest kept whole. P1857 D33: in the words "Transcribing everyone · started by Anna".
  const startedBy = useAutoJoinedBy(roomId ?? '');
  // P1853 (founder 2026-12-16): the starter is named while the label shows in full; as a row of the list it says
  // "Transcribing", since one person's start transcribes everyone. The name stays in the row's tooltip.
  if (startedBy && status.kind === 'running' && !named) {
    return (
      <span className="inline-flex min-w-0 items-center gap-2 pl-1.5 pr-0.5">
        {/* On a phone the name needs the meter's room (e2e: 36 px of name at 360 px with it). */}
        {phase !== 'observing' && <span className={`max-sm:hidden [@container(max-width:43rem)]:hidden ${CALL_WAVE_METER}`}><CaptureLevelMeter quiet active={phase === 'capturing' || phase === 'stalled'} /></span>}
        {/* Below 360 px the line does not fit beside Minimise and the buttons: as on the blue bar, it becomes a dot and
            stays readable to assistive tech. */}
        <span aria-hidden="true" data-testid="call-transcribe-pill-dot" className="hidden h-2.5 w-2.5 shrink-0 rounded-full bg-white/85 max-[359px]:inline-block" />
        <span data-testid="call-transcribe-pill-status" data-warn="false" title={transcribingEveryoneLine(startedBy)} className="min-w-0 font-medium text-white/85 max-[359px]:sr-only">
          <EveryoneLine by={startedBy} />
        </span>
      </span>
    );
  }
  // D33: the starter's own label, in full, says it transcribes everyone and that they started it.
  const words = status.kind !== 'running' ? SHORT[status.kind] : named ? LISTENING_GAME_UI.transcribing : <EveryoneLine by={CALL_SCREEN_COPY.startedByYou} />;
  return (
    <span className={`inline-flex min-w-0 items-center gap-2 pl-1.5 pr-0.5 ${CALL_WAVE_METER}`}>
      {phase !== 'observing' && !status.warn && <CaptureLevelMeter quiet active={phase === 'capturing' || phase === 'stalled'} />}
      <span
        data-testid="call-transcribe-pill-status"
        data-warn={status.warn}
        title={startedBy && status.kind === 'running' ? transcribingEveryoneLine(startedBy) : status.text}
        // Review round 2 (Gemini): only the all-is-well "Transcribing" hides on a phone. Any other state ("Paused", "Mic
        // changed", "Stopping…") shows on every screen too; a warning is the one drawn in red.
        className={status.warn
          ? 'truncate rounded-full bg-red-600 px-2 py-0.5 font-semibold text-white'
          : status.kind === 'running' ? `${named ? 'inline' : 'hidden min-w-0 sm:flex'} truncate font-medium text-white/85` : 'truncate font-medium text-white/85'}
      >
        {words}
      </span>
    </span>
  );
}

/** Nothing is being recorded (the mic is gone, or the recorder could not start): the one way back, as on the blue bar. */
function PillReconnect() {
  useLanguage();
  const { micLost, tapDown, stopping, reconnectMic } = useRoomCapture();
  if (!micLost && !tapDown) return null;
  return (
    // Review round 2 (Gemini): on a phone the words would push Stop and Open off a 320 px pill, so there the button is the
    // mic icon alone (40 px), named for assistive tech; from sm up it says "Reconnect mic".
    <button type="button" disabled={stopping} onClick={() => void reconnectMic()} aria-label={RECONNECT_MIC} title={RECONNECT_MIC} data-testid="call-transcribe-reconnect" className={`${ACTION_BTN} gap-1 max-sm:w-10 max-sm:px-0`}>
      <Mic className="h-3.5 w-3.5" aria-hidden="true" />
      <span className="max-sm:hidden">{RECONNECT_MIC}</span>
    </button>
  );
}

/** `named`: a row of the Call activity list, which says "Transcribing" on a phone too. `onOpenRoom` null (P1809 D11, a guest): the
 *  room is outside the call screen, so there is no button to it. */
export function CallTranscribePill({ onOpenRoom, onStop, named = false }: { onOpenRoom: (() => void) | null; onStop?: () => unknown; named?: boolean }) {
  useLanguage();
  const { open, stopping, phase } = useRoomCapture();
  const question = useStopQuestion(onStop);   // P1783: this Stop ends it for everyone, so it asks first
  const handleOpenRoom = () => {
    onOpenRoom?.();
    open();
  };
  return (
    <div
      role="status"
      data-testid="call-transcribe-pill"
      className="pointer-events-auto inline-flex min-h-11 max-w-full items-center gap-1 rounded-full bg-black/40 px-1.5 py-1 sm:gap-1.5 sm:px-2 text-xs text-white backdrop-blur"
    >
      <PillStatus phase={phase} named={named} />
      <PillReconnect />
      {onStop && (
        <button
          type="button"
          disabled={stopping || question.checking}
          onClick={() => void question.ask()}
          aria-label={CALL_SCREEN_COPY.stopTranscribing}
          title={CALL_SCREEN_COPY.stopTranscribing}
          data-testid="call-transcribe-stop"
          className={`${PILL_BTN} ml-auto w-10 px-0`}
        >
          <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
        </button>
      )}
      {onStop && <ConfirmStopDialog open={question.open} onOpenChange={question.setOpen} onStop={onStop} />}
      {onOpenRoom && (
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
      )}
    </div>
  );
}
