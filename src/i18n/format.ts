/**
 * @file format.ts
 * @description P1945 A3: the locale for every date, time and number the app shows. A literal 'en-US' or 'en-GB' in a
 * `toLocale...String` or `Intl` call is refused by lint; this takes its place:
 *
 *   date.toLocaleDateString(uiLocale(), {...})           // was 'en-US'
 *   date.toLocaleDateString(uiLocale('en-GB'), {...})    // was 'en-GB'
 *   date.toLocaleTimeString(uiLocale('device'), {...})   // was undefined or []: the device's own clock and order
 *
 * In English it returns the variant the call site always used, so English output does not change. In every other
 * language it returns that language. While the languages are hidden, 'device' is the device's own language, as before them;
 * once they are here a person whose device speaks German chose English, and its dates are English too. Time zones are the call site's business, as before.
 *
 * Not for text a program reads back (an offset, a sort key): there use MACHINE_LOCALE, which never changes.
 */
import { i18n } from './i18n';
import { languagesAvailable } from './language-store';
import { PSEUDO_LANGUAGE, SOURCE_LANGUAGE } from './languages';

/** The device's English (a 24-hour clock in Britain), or American English on a device set to another language. */
function deviceEnglish(): string {
  const device = typeof navigator === 'undefined' ? '' : (navigator.language ?? '');
  return /^en(-|$)/i.test(device) ? device : 'en-US';
}

export function uiLocale(english?: 'en-US' | 'en-GB'): string;
export function uiLocale(english: 'device'): string | undefined;
export function uiLocale(english: 'en-US' | 'en-GB' | 'device' = 'en-US'): string | undefined {
  if (i18n.locale !== SOURCE_LANGUAGE && i18n.locale !== PSEUDO_LANGUAGE) return i18n.locale;
  if (english !== 'device') return english;
  return languagesAvailable() ? deviceEnglish() : undefined;
}

/** For output a program parses, never for output a person reads. */
export const MACHINE_LOCALE = 'en-US';
