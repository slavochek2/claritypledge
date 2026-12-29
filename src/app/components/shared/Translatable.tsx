/**
 * @file Translatable.tsx
 * @description P1945 B1: words a person wrote, with "Translate" under them. The place that shows them keeps drawing them its own way:
 * `children` is called with the original or the translation. Put it around the element that holds the text, never inside a
 * link or a button. While the app has one language it draws the text and nothing else.
 */
import type { ReactNode } from 'react';
import { languagesAvailable } from '@/i18n/language-store';
import type { ContentRef } from '@/app/data/translate-content-service';
import { TranslateLine } from './TranslateLine';
import { useTranslated } from './use-translated';

interface TranslatableProps {
  /** Which text this is, for the server. None: it is not saved yet or has no name the server knows. */
  of: ContentRef | null | undefined;
  /** The whole text as saved: what the server translates. Shorten or strip it inside `children`. */
  text: string;
  children: (words: string) => ReactNode;
  className?: string;
}

export function Translatable(props: TranslatableProps) {
  return props.of && languagesAvailable() ? <WithTranslation {...props} /> : <>{props.children(props.text)}</>;
}

function WithTranslation({ of, text, children, className }: TranslatableProps) {
  const by = useTranslated(of, text);
  return (
    <>
      {/* The same element before and after, so a card inside keeps its open state and its video plays on. */}
      <div lang={by.lang}>{children(by.words)}</div>
      <TranslateLine by={by} className={className} />
    </>
  );
}
