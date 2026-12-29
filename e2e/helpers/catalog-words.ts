/** The words the app has for an English text, from its own catalogs, so a test does not repeat a translation that may be written better later. */
import { readFileSync } from 'node:fs';
import { generateMessageId } from '@lingui/message-utils/generateMessageId';

const catalogs: Record<string, Record<string, string>> = {};

export function words(tag: string, english: string): string {
  catalogs[tag] ??= JSON.parse(readFileSync(new URL(`../../src/locales/${tag}.json`, import.meta.url), 'utf8')) as Record<string, string>;
  const found = catalogs[tag][generateMessageId(english)];
  if (!found || found === english) throw new Error(`${tag} has no translation of "${english}"`);
  return found;
}
