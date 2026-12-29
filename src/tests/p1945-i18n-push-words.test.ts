/** P1945 D12: the words of push notifications: the app's catalogs, the server's English and the generated file agree. */
import { readFileSync } from 'node:fs';
import { generateMessageId } from '@lingui/message-utils/generateMessageId';
import { expect, it } from 'vitest';
import { PUSH_MESSAGES } from '@/i18n/push-messages';
import { LANGUAGES } from '@/i18n/languages';
import { PUSH_ENGLISH } from '../../supabase/functions/_shared/push-words.ts';
// @ts-expect-error plain .mjs without types
import { GENERATED, pushWordsFile } from '../../scripts/i18n/push-words.mjs';
import { readTranslations } from '../../scripts/i18n/catalogs.ts';

it('the messages for translators are the English the server sends', () => {
  expect(Object.fromEntries(Object.entries(PUSH_MESSAGES).map(([k, m]) => [k, m.message]))).toEqual(PUSH_ENGLISH);
});

it('the generated file is what the catalogs give now (else: npm run i18n:push)', () => {
  expect(readFileSync(GENERATED, 'utf8')).toBe(pushWordsFile(readTranslations));
});

const only = (message: string, translation: string) => (tag: string) => (tag === 'de' ? { [generateMessageId(message)]: translation } : {});

it('takes a translation over, and leaves out what has none', () => {
  const made = pushWordsFile(only('Call ended', 'Anruf beendet'));
  expect(JSON.parse(made.slice(made.indexOf('= {') + 2, -2))).toEqual({ de: { endedTitle: 'Anruf beendet' } });
  expect(LANGUAGES.length).toBeGreaterThan(20);
});

it('refuses a translation that lost its placeholder or brought a plural form', () => {
  expect(() => pushWordsFile(only('Missed call from {name}', 'Verpasster Anruf'))).toThrow(/placeholders/);
  expect(() => pushWordsFile(only('{words} (+{n} more)', '{words} (+{n, plural, other {#}})'))).toThrow(/placeholders/);
});
