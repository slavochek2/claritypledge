/** P1945 B1: "Translate" / "See original" under words a person wrote. Never put it inside a link or a button. */
import { t } from '@lingui/core/macro';
import { cn } from '@/lib/utils';
import { useLanguage } from '@/i18n/use-language';
import type { NoTranslation } from '@/app/data/translate-content-service';
import type { Translated } from './use-translated';

function whyNot(why: NoTranslation | undefined): string {
  if (why === 'day') return t`You've reached today's translations, try again tomorrow`;
  if (why === 'month') return t`Translations are paused until next month`;
  if (why === 'too_long') return t`This text is too long to translate`;
  return t`Couldn't translate this. Please try again.`;
}

function label(step: Translated['step']): string {
  if (step === 'open') return t`See original`;
  return step === 'asking' ? t`Translating…` : t`Translate`;
}

/** `here`: false draws nothing, for a card that has the line in one of two places. */
export function TranslateLine({ by, here = true, className }: { by: Translated; here?: boolean; className?: string }) {
  useLanguage();
  if (!by.offered || !here) return null;
  return (
    <div className={cn('mt-1 text-xs text-muted-foreground', className)} data-testid="translatable">
      {by.step === 'open' && <span>{t`Automatically translated.`} </span>}
      <button
        type="button" onClick={(e) => void by.press(e)} onKeyDown={(e) => e.stopPropagation()} aria-busy={by.step === 'asking'}
        className="inline-flex min-h-10 items-center font-medium text-blue-600 hover:underline"
      >
        {label(by.step)}
      </button>
      {by.step === 'refused' && <span role="alert" className="block">{whyNot(by.why)}</span>}
    </div>
  );
}
