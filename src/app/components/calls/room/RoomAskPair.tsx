/**
 * @file RoomAskPair.tsx
 * @description P1857 (D16, D69, D78): what stands above a desktop's tray in every state of a call: Clarify in one fixed
 * place, and to its left at most one button: Request to listen, or the way back to your round while it is hidden.
 * The two meet at the tray's middle and are equally wide, so together they stand in the middle. Clarify is there whether the
 * call is transcribed or not, so nothing moves when someone starts or stops (D39; round 9, D114).
 */
import { useLanguage } from '@/i18n/use-language';
import type { MouseEvent } from 'react';
import { ArrowRight, AudioLines, Hand, MessageCircleQuestion } from 'lucide-react';
import { cn } from '@/lib/utils';
import { TRANSCRIBE_STARTING } from '@/app/components/session/capture-copy';
import { useClarifyDraftAvailability } from '@/app/pages/chat/use-clarify-availability';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import type { TranscribeAction } from '../CallControls';
import { ClarifyOrElse } from '../CallClarifyControl';
import { DARK_OUTLINE, ON_DARK, PILL } from './room-style';
import { askWord } from './room-step';

/** D78: both buttons of the pair are this wide, so the pair is centred; a longer word may still grow to the left. */
const PAIR_WIDTH = 'min-w-[min(11.5rem,100%)] justify-center';

/** Safari does not focus a tapped button, and what opens next (the first-time box, the principle) gives focus back to it. */
const focusThen = (act: () => void) => (e: MouseEvent<HTMLButtonElement>) => { e.currentTarget.focus(); act(); };

/** D114: one name on a phone and a desktop, and one press: with no live text yet it asks to start it (D128) and opens Your
 *  Mirror (`onClarify`), which says it is listening, or, while you are muted and someone else transcribes, to unmute. Where the
 *  server has no Clarify the button only transcribes, and says so. */
export function TranscribePill({ transcribe, onClarify }: { transcribe: TranscribeAction | null; onClarify: () => void }) {
  useLanguage();
  const noClarify = useClarifyDraftAvailability(Boolean(transcribe)) === false;
  if (!transcribe || (transcribe.held && noClarify)) return null;
  if (transcribe.on) {
    return (
      <ClarifyOrElse on fallback={null} onNoWords={onClarify}>
        {({ press, pending }) => (
          <button type="button" data-testid="call-clarify" disabled={pending} onClick={focusThen(press)} className={cn(PILL, DARK_OUTLINE, PAIR_WIDTH)}>
            <MessageCircleQuestion size={18} aria-hidden="true" />{LISTENING_GAME_UI.clarify}
          </button>
        )}
      </ClarifyOrElse>
    );
  }
  if (!noClarify) {
    return (
      <button type="button" data-testid="call-transcribe" title={transcribe.elsewhere ? undefined : LISTENING_GAME_UI.clarifyStartsText} aria-busy={transcribe.starting || undefined} onClick={focusThen(onClarify)} className={cn(PILL, DARK_OUTLINE, PAIR_WIDTH)}>
        <MessageCircleQuestion size={18} aria-hidden="true" />{LISTENING_GAME_UI.clarify}
      </button>
    );
  }
  return (
    <button type="button" data-testid="call-transcribe" aria-busy={transcribe.starting || undefined} aria-disabled={transcribe.starting || undefined} onClick={transcribe.starting ? undefined : focusThen(() => transcribe.askStart())} className={cn(PILL, DARK_OUTLINE, PAIR_WIDTH, 'aria-disabled:opacity-60')}>
      <AudioLines size={18} aria-hidden="true" />{transcribe.starting ? TRANSCRIBE_STARTING : CALL_SCREEN_COPY.aiTranscribe}
    </button>
  );
}

/** Whether it shows filled is decided once, when it appears (D110, one-filled.ts). */
const FILLED = cn('bg-blue-600 text-white hover:bg-blue-700', ON_DARK);

/** Your round while it is out of sight: the way back, in the ask's place (D69). Where it is narrow, the first words give way
 *  and where the round stands stays whole. */
function BackToRound({ state, onReturn }: { state: string; onReturn: () => void }) {
  useLanguage();
  return (
    <button type="button" data-testid="call-round-return" data-primary-action="next-step" onClick={onReturn} className={cn(PILL, PAIR_WIDTH, 'max-w-full', FILLED)}>
      <span className="flex min-w-0"><span className="min-w-0 truncate">{LISTENING_GAME_UI.backToRound}</span><span className="shrink-0 whitespace-pre">{` · ${state}`}</span></span>
      <ArrowRight size={18} className="shrink-0" aria-hidden="true" />
    </button>
  );
}

/** What stands beside Clarify: the ask, the way back to your round, or nothing. */
export type AskSlot = { kind: 'ask'; onAsk: () => void; optedIn: boolean; busy: boolean } | { kind: 'back'; state: string; onReturn: () => void } | null;

/** `solo`: nobody to ask here (you are alone, or no listening in this call). */
export function RoomAskPair({ slot, transcribe, onClarify, solo = false }: { slot: AskSlot; transcribe: TranscribeAction | null; onClarify: () => void; solo?: boolean }) {
  useLanguage();
  // Once the server has said there is no Clarify, a transcribed call has nothing beside the slot, as one without transcription.
  const noClarify = useClarifyDraftAvailability(Boolean(transcribe)) === false;
  const alone = !transcribe || (transcribe.on && noClarify);
  if (solo && !slot) return <div data-testid="call-ask-pair" className="flex justify-center pb-2">{!alone && <TranscribePill transcribe={transcribe} onClarify={onClarify} />}</div>;
  return (
    // Two equal columns that meet at the tray's middle: Clarify keeps its place whatever the slot beside it holds (D39, D69).
    <div data-testid="call-ask-pair" className={cn('pb-2', alone ? 'flex justify-center' : 'grid grid-cols-2 items-center gap-2')}>
      <div className="flex min-w-0 justify-end">
        {slot?.kind === 'ask' && (
          // D47: not opted in, the ask says "Review principle", and that is what the tap opens first (D6).
          <button type="button" data-testid="call-request-to-listen" disabled={slot.busy} onClick={focusThen(slot.onAsk)} className={cn(PILL, PAIR_WIDTH, FILLED)}>
            <Hand size={18} aria-hidden="true" />{askWord(slot.optedIn)}
          </button>
        )}
        {slot?.kind === 'back' && <BackToRound state={slot.state} onReturn={slot.onReturn} />}
      </div>
      {!alone && <div className="flex min-w-0 justify-start" data-testid="call-clarify-place"><TranscribePill transcribe={transcribe} onClarify={onClarify} /></div>}
    </div>
  );
}
