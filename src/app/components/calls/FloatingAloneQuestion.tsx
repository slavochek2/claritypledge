/**
 * @file FloatingAloneQuestion.tsx
 * @description P1965: "Are you still there?" in the floating call window, in place of the line for an empty call: the question,
 * the time left and Stay. It is the page's own question (alone-question-store.ts), so answering it here closes the dialog too.
 * Everything fits a window of 240 x 160 above the call buttons; `narrow` keeps the words clear of the waiting guests' chip in
 * the top right corner.
 */
import { Button } from '@/components/ui/button';
import { useLanguage } from '@/i18n/use-language';
import { ALONE_COPY, timeLeft } from './alone-question-copy';
import type { AloneQuestion } from './alone-question-store';

export function FloatingAloneQuestion({ question, narrow }: { question: AloneQuestion; narrow: boolean }) {
  useLanguage();
  return (
    <div data-testid="floating-alone-question" className={`flex w-full flex-col items-center gap-1.5 text-center ${narrow ? 'pl-2 pr-20 min-[300px]:px-20' : 'px-3'}`}>
      <p role={question.stayFailed ? 'alert' : undefined} className={question.stayFailed ? 'text-xs leading-tight' : 'text-sm font-semibold leading-tight'}>
        {question.stayFailed ? ALONE_COPY.failed : ALONE_COPY.title}
      </p>
      <div className="flex items-center gap-3">
        <span data-testid="floating-alone-time" className="text-sm tabular-nums">{timeLeft(question.secondsLeft)}</span>
        <Button type="button" className="h-10 px-5" onClick={question.stay} data-testid="floating-alone-stay">{ALONE_COPY.stay}</Button>
      </div>
    </div>
  );
}
