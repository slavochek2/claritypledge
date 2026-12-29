/**
 * @file use-translated.ts
 * @description P1945 B1: words a person wrote, in the original or the reader's language. For a card that is one control: it draws `words`
 * itself and puts `<TranslateLine>` outside the control. Everywhere else `Translatable` does both.
 */
import { useState, type MouseEvent } from 'react';
import { languagesAvailable } from '@/i18n/language-store';
import { useOwnLanguage } from '@/i18n/use-language';
import { keptTranslation, type Translation } from '@/app/data/kept-translations';
import { translateContent, translationKey, TranslationRefused, type ContentRef, type NoTranslation } from '@/app/data/translate-content-service';
import { alreadyReadable } from './already-readable';

type State = { step: 'asking' } | { step: 'open'; made: Translation } | { step: 'refused'; why: NoTranslation };

export interface Translated {
  /** What to draw: the original, or its translation once the reader asked for it. */
  words: string;
  /** The language of `words` when they are a translation: goes on the element that holds them. */
  lang?: string;
  /** False: nothing to press here (one language, no name for the server, or already the reader's language). */
  offered: boolean;
  step: 'original' | State['step'];
  why?: NoTranslation;
  press: (e: MouseEvent) => Promise<void>;
}

/** Can this text have a "Translate" at all, and in which language would it answer? */
function canAsk(of: ContentRef | null | undefined, text: string, target: string): ContentRef | null {
  return of && languagesAvailable() && !alreadyReadable(text, target) ? of : null;
}

const ask = (of: ContentRef, text: string, target: string): Promise<State> => translateContent(of, text, target).then(
  (made) => ({ step: 'open', made }),
  (error) => ({ step: 'refused', why: error instanceof TranslationRefused ? error.reason : 'failed' }),
);

/** The server found the text already in the reader's language: now, or on an earlier visit. */
const inOwnLanguage = (state: State | null, kept: Translation | null): boolean =>
  (state?.step === 'open' ? state.made : state ? null : kept)?.text === null;

function drawn(state: State | null, text: string, target: string): Pick<Translated, 'words' | 'lang' | 'step' | 'why'> {
  if (!state) return { words: text, step: 'original' };
  if (state.step === 'refused') return { words: text, step: 'refused', why: state.why };
  if (state.step === 'open' && state.made.text) return { words: state.made.text, lang: target, step: 'open' };
  return { words: text, step: state.step };
}

/** `of` names the text for the server; null when it is not saved yet or has no name the server knows. `text` is the whole text as saved. */
export function useTranslated(of: ContentRef | null | undefined, text: string): Translated {
  const target = useOwnLanguage();
  const [asked, setAsked] = useState<{ for: string; state: State } | null>(null);
  const ref = canAsk(of, text, target);
  // What was asked belongs to these words in this language: when either changes, the original is back, for good.
  const now = ref && `${translationKey(ref, target)}\n${text}`;
  if (asked && asked.for !== now) setAsked(null);
  const state = now && asked?.for === now ? asked.state : null;
  const kept = ref && !state ? keptTranslation(translationKey(ref, target), text) : null;

  const press = async (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation(); // a card opens on a tap anywhere else
    if (!ref || !now || state?.step === 'asking') return;
    if (state?.step === 'open') { setAsked(null); return; }
    if (kept) { setAsked({ for: now, state: { step: 'open', made: kept } }); return; }
    setAsked({ for: now, state: { step: 'asking' } });
    const next = await ask(ref, text, target);
    setAsked((was) => (was?.for === now ? { for: now, state: next } : was));
  };

  return { ...drawn(state, text, target), offered: !!ref && !inOwnLanguage(state, kept), press };
}
