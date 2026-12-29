/**
 * P1945: the translations, `src/locales/<tag>.json`: `{ "<message id>": "<translation>" }`, one per line, sorted by id. The
 * English is not in them: it is in the code, and `collectMessages()` reads it from there. The id comes from the English
 * itself, so a changed English text is a new message without a translation.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getCatalogs } from '@lingui/cli/api';
import { getConfig } from '@lingui/conf';
import { generateMessageId } from '@lingui/message-utils/generateMessageId';

export type Translations = Record<string, string>;
export interface Message { message: string; origin?: [string, number?][]; comments?: string[] }

const here = path.dirname(fileURLToPath(import.meta.url));
export const translationsFile = (tag: string) => path.resolve(here, '../../src/locales', `${tag}.json`);

/** Empty for a language without a file. */
export const readTranslations = (tag: string): Translations =>
  (existsSync(translationsFile(tag)) ? JSON.parse(readFileSync(translationsFile(tag), 'utf8')) as Translations : {});

export function writeTranslations(tag: string, translations: Translations): void {
  const lines = Object.entries(translations).filter(([, words]) => words).sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([id, words]) => `${JSON.stringify(id)}: ${JSON.stringify(words)}`);
  mkdirSync(path.dirname(translationsFile(tag)), { recursive: true });
  writeFileSync(translationsFile(tag), lines.length ? `{\n${lines.join(',\n')}\n}\n` : '{}\n');
}

/** The translation of an English text that is a message of the app. */
export const translationOf = (translations: Translations, english: string): string | undefined => translations[generateMessageId(english)] || undefined;

/** Every message of the app by id, from the code. About 6 seconds. */
export async function collectMessages(): Promise<Record<string, Message>> {
  const [catalog] = await getCatalogs(getConfig({ configPath: path.join(here, 'lingui.config.ts') }));
  const collected = await catalog?.collect();
  if (!collected) throw new Error('the messages could not be collected');
  return collected as Record<string, Message>;
}
