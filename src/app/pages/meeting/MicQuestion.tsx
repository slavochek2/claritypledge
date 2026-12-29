/**
 * @file MicQuestion.tsx
 * @description P1857 D84: the one question before the browser's own, in the place of "Ask to join". One filled button.
 */
import { useLanguage } from '@/i18n/use-language';
import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { PRIMARY_ACTION_ATTR } from '@/lib/offscreen-action-detector';
import { DOOR_COPY } from './door-copy';
import { DARK_PRIMARY, DARK_SECONDARY } from './meeting-dark';
import type { MicQuestion as Question } from './use-mic-question';

export function MicQuestion({ question, action }: { question: Question; action: string }) {
  useLanguage();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), []);
  return (
    <div ref={box} tabIndex={-1} role="group" aria-labelledby="mic-question" data-testid="mic-question" className="flex w-full flex-col gap-3 text-center outline-none">
      <p id="mic-question" className="text-base font-semibold">{DOOR_COPY.micQuestion}</p>
      <Button type="button" size="lg" className={`w-full aria-disabled:opacity-70 ${DARK_PRIMARY}`} aria-busy={question.asking || undefined} aria-disabled={question.asking || undefined} onClick={question.asking ? undefined : question.allow} data-testid="mic-question-allow" {...{ [PRIMARY_ACTION_ATTR]: action }}>
        {DOOR_COPY.allowMicAndCamera}
      </Button>
      <Button type="button" size="lg" variant="outline" className={`w-full ${DARK_SECONDARY}`} onClick={question.without} data-testid="mic-question-without">
        {DOOR_COPY.continueWithout}
      </Button>
    </div>
  );
}
