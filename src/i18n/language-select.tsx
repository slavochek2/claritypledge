/**
 * @file language-select.tsx
 * @description P1945 A7: the one language list of the app, each language written in its own script. It stands at the top of
 * a meeting's join screen, in the public footers, under More in a call and in Settings. The browser's own list is used on
 * purpose: a phone shows its own picker, and it works over a call without a layer of ours. Nothing while languages are not live.
 */
import { t } from '@lingui/core/macro';
import { useId, useState } from 'react';
import { Globe } from 'lucide-react';
import { toast } from 'sonner';
import { analytics } from '@/lib/mixpanel';
import { cn } from '@/lib/utils';
import { LANGUAGES, PSEUDO_LANGUAGE } from './languages';
import { chooseLanguage, languagesAvailable, previewingLanguages } from './language-store';
import { useLanguage } from './use-language';

const LOOKS = {
  /** On a page: the footers. */
  page: 'border-input bg-background text-foreground focus-visible:ring-ring',
  /** On the dark ground of a meeting link. */
  dark: 'border-neutral-600 bg-neutral-800 text-white focus-visible:ring-white',
};

/** The list alone, for a row that already says "Language" (`labelledBy`). */
function List({ place, look, labelledBy, className }: { place: string; look: keyof typeof LOOKS; labelledBy: string; className?: string }) {
  // The language the page is in, not the one this device wants: the two differ while a signed text shows its English and
  // when a catalog could not load, and a browser reports no choice of the entry that is already selected.
  const language = useLanguage();
  const [asked, setAsked] = useState<string | null>(null);
  const pick = async (tag: string) => {
    setAsked(tag);
    const shown = await chooseLanguage(tag);
    setAsked(null);
    if (shown) analytics.track('language_chosen', { language: tag, place });
    else toast.error(t`Could not load this language. Check your connection and try again.`);
  };
  return (
    <select
      value={asked ?? language}
      onChange={(e) => void pick(e.target.value)}
      disabled={asked !== null}
      aria-labelledby={labelledBy}
      data-testid="language-select"
      // The device's own letters: ours would download four fonts only to draw the names in this list.
      className={cn('font-[family-name:system-ui] min-h-10 max-w-full rounded-md border px-2 text-sm focus-visible:outline-none focus-visible:ring-2', LOOKS[look], className)}
    >
      {LANGUAGES.map((l) => <option key={l.tag} value={l.tag} lang={l.tag}>{l.name}</option>)}
      {previewingLanguages() && <option value={PSEUDO_LANGUAGE}>{PSEUDO_LANGUAGE}</option>}
    </select>
  );
}

/** A globe and the list: readable whatever language the page is in now. */
export function LanguageSelect({ place, look = 'page', className }: { place: 'join' | 'footer'; look?: keyof typeof LOOKS; className?: string }) {
  useLanguage();
  const id = useId();
  if (!languagesAvailable()) return null;
  return (
    <div className={cn('flex items-center justify-center gap-2', className)}>
      <Globe className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span id={id} className="sr-only">{t`Language`}</span>
      <List place={place} look={look} labelledBy={id} />
    </div>
  );
}

/** A named row: under More in a call, and in Settings. */
export function LanguageRow({ place, className }: { place: 'call' | 'settings'; className?: string }) {
  useLanguage();
  const id = useId();
  if (!languagesAvailable()) return null;
  return (
    <div className={cn('flex min-h-[52px] w-full items-center gap-3', className)} data-testid="language-row">
      <Globe className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span id={id} className="flex-auto shrink-0 text-sm font-medium">{t`Language`}</span>
      <List place={place} look="page" labelledBy={id} className="min-w-0 max-w-[60%]" />
    </div>
  );
}
