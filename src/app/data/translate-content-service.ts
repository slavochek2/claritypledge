/**
 * @file translate-content-service.ts
 * @description P1945 B: asks the translate-content server function for one text by its name (kind and id), never by its words.
 * The server reads it with this person's own rights.
 */
import { FunctionsHttpError } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { keepTranslation, translationsOwner, type Translation } from './kept-translations';

export interface ContentRef {
  kind: 'story' | 'point' | 'message' | 'agreement' | 'letter_story' | 'letter_point' | 'letter_reply';
  id: string;
  /** The letter a letter_story or letter_point is shown in; for a letter_reply, its delivery. */
  letter?: string;
  /** The invitation that opened the letter or the agreement, for a reader who is let in by it. */
  token?: string;
}

/** Why there is no translation: today's or this month's share is used, the text is too long, or anything else. */
export type NoTranslation = 'day' | 'month' | 'too_long' | 'failed';
export class TranslationRefused extends Error {
  constructor(readonly reason: NoTranslation) {
    super(`No translation: ${reason}`);
    this.name = 'TranslationRefused';
  }
}

const TIMEOUT_MS = 25_000;

export const translationKey = (of: ContentRef, target: string) => [of.kind, of.letter ?? '', of.id, target].join(':');

async function reasonOf(error: unknown): Promise<NoTranslation> {
  if (!(error instanceof FunctionsHttpError)) return 'failed';
  const body = await (error.context as Response).json().catch(() => null) as { error?: unknown; until?: unknown } | null;
  if (body?.error === 'limit') return body.until === 'month' ? 'month' : 'day';
  return body?.error === 'too_long' ? 'too_long' : 'failed';
}

/** `source`: the words on the screen, so what this device keeps is tied to them. */
export async function translateContent(of: ContentRef, source: string, target: string): Promise<Translation> {
  const owner = translationsOwner();
  const { data, error } = await supabase.functions.invoke<{ text?: unknown; language?: unknown }>('translate-content', {
    body: { ...of, target }, timeout: TIMEOUT_MS,
  });
  if (error) throw new TranslationRefused(await reasonOf(error));
  if (!data || (data.text !== null && typeof data.text !== 'string') || typeof data.language !== 'string') throw new TranslationRefused('failed');
  const made: Translation = { text: data.text, language: data.language };
  keepTranslation(translationKey(of, target), source, made, owner);
  return made;
}
