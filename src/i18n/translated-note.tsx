/**
 * @file translated-note.tsx
 * @description P1945 D10: the short line just below the button that signs the Pledge, the Partner Agreement, the Group Terms or
 * the meeting terms. The English version counts, so a person who reads a translation is told and can read the original:
 * the page turns to English in place (nothing typed is lost, nothing is stored) and back, also when they leave the page.
 */
import { Trans } from '@lingui/react/macro';
import { useEffect } from 'react';
import { cn } from '@/lib/utils';
import { leaveOriginal, showOriginal, showOwnLanguage } from './language-store';
import { LANGUAGES, SOURCE_LANGUAGE } from './languages';
import { useLanguage, useOwnLanguage } from './use-language';

const LINK = 'inline-flex min-h-10 items-center underline underline-offset-2 hover:no-underline';

export function TranslatedNote({ className }: { className?: string }) {
  const language = useLanguage();
  const own = useOwnLanguage();
  // Leaving the page while it shows the original gives the person their language back.
  useEffect(() => leaveOriginal, []);
  if (own === SOURCE_LANGUAGE) return null;
  const name = LANGUAGES.find((l) => l.tag === own)?.name ?? own;
  return (
    <p className={cn('text-center text-xs text-muted-foreground', className)} data-testid="translated-note">
      {language === SOURCE_LANGUAGE ? (
        <button type="button" className={LINK} onClick={showOwnLanguage}><Trans>Show in {name}</Trans></button>
      ) : (
        <Trans>Automatically translated from English. <button type="button" className={LINK} onClick={showOriginal}>See original.</button></Trans>
      )}
    </p>
  );
}
