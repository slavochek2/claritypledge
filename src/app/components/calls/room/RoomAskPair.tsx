/**
 * @file RoomAskPair.tsx
 * @description P1857 (D4, D16): on a desktop, Request to listen and Transcribe or Clarify, side by side above the tray.
 * Transcribe while the call is not transcribed, Clarify in the same place while it is.
 */
import type { MouseEvent } from 'react';
import { ArrowRight, AudioLines, Hand, MessageCircleQuestion } from 'lucide-react';
import { cn } from '@/lib/utils';
import { TRANSCRIBE_STARTING } from '@/app/components/session/capture-copy';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import type { TranscribeAction } from '../CallControls';
import { ClarifyOrElse } from '../CallClarifyControl';
import { ASK_YIELDS_DARK, DARK_OUTLINE, PILL } from './room-style';
import { askWord } from './room-step';

/** Safari does not focus a tapped button, and what opens next (the first-time box, the principle) gives focus back to it. */
const focusThen = (act: () => void) => (e: MouseEvent<HTMLButtonElement>) => { e.currentTarget.focus(); act(); };

export function TranscribePill({ transcribe }: { transcribe: TranscribeAction | null }) {
  if (!transcribe) return null;
  if (transcribe.on) {
    return (
      <ClarifyOrElse on fallback={null}>
        {({ press, pending }) => (
          <button type="button" data-testid="call-clarify" disabled={pending} onClick={focusThen(press)} className={cn(PILL, DARK_OUTLINE)}>
            <MessageCircleQuestion size={18} aria-hidden="true" />{LISTENING_GAME_UI.clarify}
          </button>
        )}
      </ClarifyOrElse>
    );
  }
  return (
    <button type="button" data-testid="call-transcribe" aria-busy={transcribe.starting || undefined} aria-disabled={transcribe.starting || undefined} onClick={transcribe.starting ? undefined : focusThen(transcribe.start)} className={cn(PILL, DARK_OUTLINE, 'aria-disabled:opacity-60')}>
      <AudioLines size={18} aria-hidden="true" />{transcribe.starting ? TRANSCRIBE_STARTING : CALL_SCREEN_COPY.aiTranscribe}
    </button>
  );
}

/** Your round while something else stands in its place: where it is, and the way back, where the ask was (D4, D13). */
export function RoundReturnPill({ word, onReturn, quiet }: { word: string; onReturn: () => void; quiet: boolean }) {
  return (
    <div className="flex justify-center pb-2">
      <button type="button" data-testid="call-round-return" data-primary-action="next-step" onClick={onReturn} className={cn(PILL, quiet ? DARK_OUTLINE : cn('bg-blue-600 text-white hover:bg-blue-700', ASK_YIELDS_DARK))}>
        {word}<ArrowRight size={18} aria-hidden="true" />
      </button>
    </div>
  );
}

/** `quiet`: an open panel has the filled button (D19). */
export function RoomAskPair({ onAsk, busy, quiet, transcribe, optedIn }: {
  /** Absent while there is nobody to ask. */
  onAsk?: () => void;
  busy: boolean;
  /** D47: not opted in, the ask says "Review principle", and that is what the tap opens first (D6). */
  optedIn: boolean;
  quiet: boolean;
  transcribe: TranscribeAction | null;
}) {
  return (
    <div data-testid="call-ask-pair" className="flex items-center justify-center gap-2 pb-2 empty:hidden">
      {onAsk && (
        <button type="button" data-testid="call-request-to-listen" disabled={busy} onClick={focusThen(onAsk)} className={cn(PILL, quiet ? DARK_OUTLINE : cn('bg-blue-600 text-white hover:bg-blue-700', ASK_YIELDS_DARK))}>
          <Hand size={18} aria-hidden="true" />{askWord(optedIn)}
        </button>
      )}
      <TranscribePill transcribe={transcribe} />
    </div>
  );
}
