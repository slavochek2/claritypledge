/**
 * @file RoomAskPair.tsx
 * @description P1857 (D16, D69): what stands above a desktop's tray in every state of a call: Transcribe or Clarify in one
 * fixed place, and to its left at most one button: Request to listen, or the way back to your round while it is hidden.
 * Transcribe while the call is not transcribed, Clarify in the same place while it is.
 */
import type { MouseEvent } from 'react';
import { ArrowRight, AudioLines, Hand, MessageCircleQuestion } from 'lucide-react';
import { cn } from '@/lib/utils';
import { TRANSCRIBE_STARTING } from '@/app/components/session/capture-copy';
import { useClarifyDraftAvailability } from '@/app/pages/chat/use-clarify-availability';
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

const filled = (quiet: boolean) => (quiet ? DARK_OUTLINE : cn('bg-blue-600 text-white hover:bg-blue-700', ASK_YIELDS_DARK));

/** Your round while it is out of sight: the way back, in the ask's place (D69). Where it is narrow, the first words give way
 *  and where the round stands stays whole. */
function BackToRound({ state, onReturn, quiet }: { state: string; onReturn: () => void; quiet: boolean }) {
  return (
    <button type="button" data-testid="call-round-return" data-primary-action="next-step" onClick={onReturn} className={cn(PILL, 'min-w-0 max-w-full', filled(quiet))}>
      <span className="flex min-w-0"><span className="min-w-0 truncate">{LISTENING_GAME_UI.backToRound}</span><span className="shrink-0 whitespace-pre">{` · ${state}`}</span></span>
      <ArrowRight size={18} className="shrink-0" aria-hidden="true" />
    </button>
  );
}

/** What stands beside Clarify: the ask, the way back to your round, or nothing. */
export type AskSlot = { kind: 'ask'; onAsk: () => void; optedIn: boolean; busy: boolean } | { kind: 'back'; state: string; onReturn: () => void } | null;

/** `quiet`: something else has the filled button (D19). */
export function RoomAskPair({ slot, quiet, transcribe }: { slot: AskSlot; quiet: boolean; transcribe: TranscribeAction | null }) {
  // Once the server has said there is no Clarify, a transcribed call has nothing beside the slot, as one without transcription.
  const noClarify = useClarifyDraftAvailability(Boolean(transcribe)) === false;
  const alone = !transcribe || (transcribe.on && noClarify);
  return (
    // Three columns, the outer two equal: Clarify keeps its place whatever the slot beside it holds (D39, D69).
    <div data-testid="call-ask-pair" className={cn('pb-2', alone ? 'flex justify-center' : 'grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2')}>
      <div className="flex min-w-0 justify-end">
        {slot?.kind === 'ask' && (
          // D47: not opted in, the ask says "Review principle", and that is what the tap opens first (D6).
          <button type="button" data-testid="call-request-to-listen" disabled={slot.busy} onClick={focusThen(slot.onAsk)} className={cn(PILL, filled(quiet))}>
            <Hand size={18} aria-hidden="true" />{askWord(slot.optedIn)}
          </button>
        )}
        {slot?.kind === 'back' && <BackToRound state={slot.state} onReturn={slot.onReturn} quiet={quiet} />}
      </div>
      {!alone && <div className="flex justify-center"><TranscribePill transcribe={transcribe} /></div>}
    </div>
  );
}
