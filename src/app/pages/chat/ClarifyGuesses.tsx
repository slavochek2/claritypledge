/**
 * @file ClarifyGuesses.tsx
 * @description P1632 decisions 26, 28 and 29: up to 3 guesses at the owner's answer, right under the Mirror's question, with no label of their own.
 * A tap TAKES the guess: it is sent as the owner's answer at once (clarify_guess_pick, the guess as it is) and the Mirror drafts from it. Nothing
 * is copied into the typing box, which stays for the owner's own words. While the pick is out the tapped choice shows "Starting…", like a topic pick.
 */
import { useLanguage } from '@/i18n/use-language';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { clarifyGuessPick, type ClarifyDraft } from '@/app/data/clarify-service';
import { ClarifyChoice } from './ClarifyChoice';
import { CLARIFY_BUSY_TOAST, CLARIFY_FAILED_TOAST } from './clarify-copy';
import { runClarifyDraft, touchClarifyThread } from './clarify-run';
import { ANSWER_MODES, trackQuestionAnswered } from './clarify-analytics';
import type { ClarifyThreadMode } from '@/app/data/clarify-story-types';

/** One pick: a started draft runs once (a tick list waits for the owner); busy says so; a refusal means the guesses changed, so the thread is read again. */
async function takeGuess(draft: ClarifyDraft, index: number, rootId: string, mode: ClarifyThreadMode | null): Promise<void> {
  try {
    const r = await clarifyGuessPick(draft.id, index, null);
    // a taken guess answers the question, counted as a typed answer is, marked as a guess
    if (r.status === 'started' && mode && ANSWER_MODES.has(mode)) trackQuestionAnswered(mode, true);
    if (r.status === 'started' && (!r.state || r.state === 'queued')) void runClarifyDraft(r.draftId);
    if (r.status === 'busy') toast(CLARIFY_BUSY_TOAST);
  } catch {
    toast.error(CLARIFY_FAILED_TOAST);
  }
  touchClarifyThread(rootId);
}

/** `mode`: the thread's mode (what question it is asking), for the answered count. */
export function ClarifyGuesses({ draft, rootId, mode = null }: { draft: ClarifyDraft; rootId: string; mode?: ClarifyThreadMode | null }) {
  useLanguage();
  const [taking, setTaking] = useState<number | null>(null);
  const out = useRef(false); // one pick at a time: a second tap while one is out sends nothing
  const guesses = draft.guesses ?? [];
  if (draft.state !== 'guesses' || guesses.length === 0) return null;
  const take = (i: number) => {
    if (out.current) return;
    out.current = true;
    setTaking(i);
    void takeGuess(draft, i, rootId, mode).finally(() => { out.current = false; setTaking(null); });
  };
  return (
    <ul className="flex min-w-0 flex-col gap-1.5 px-3 pt-2" data-testid="clarify-guesses">
      {guesses.map((g, i) => (
        <li key={i} className="min-w-0">
          <ClarifyChoice onClick={() => take(i)} testId="clarify-guess" busy={taking === i}>
            <span className="block min-w-0 break-words">{g}</span>
          </ClarifyChoice>
        </li>
      ))}
    </ul>
  );
}
