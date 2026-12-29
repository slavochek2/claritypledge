/**
 * P1945: the translation step of every build of this app: the site, the filled pages, the unit tests.
 *
 * One definition, because the option matters: the plugin's own transform does not read `descriptorFields` from
 * lingui.config.ts, and by default it drops the English from a production build. English is the fallback for a missing
 * translation and has no catalog of its own, so a build without it would show message codes. The test
 * src/tests/p1945-i18n-build.test.ts fails if the English goes missing.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lingui } from '@lingui/vite-plugin';
import type { Plugin, PluginOption } from 'vite';
import { LANGUAGES, SOURCE_LANGUAGE } from '../../src/i18n/languages.ts';
import { readTranslations, translationOf } from './catalogs.ts';

const configPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'lingui.config.ts');

export const i18nPlugin = (): PluginOption => lingui({ configPath, macroTransform: { macro: { descriptorFields: 'message' } } });

/** The words of index.html, in the order it reads them: the loading screen's (messages of src/components/ui/clarity-loader.tsx) and the page title's (seo-head.ts). */
export const LOADER_MESSAGES = ['Loading', 'This is taking longer than usual.', 'Reload', 'ClarityPledge: Verify understanding before you agree or disagree'];

/**
 * `{ de: ['Lädt', ...], ... }`: every language of the app; an empty list where one of the words has no translation yet, and
 * then the English in index.html stays.
 */
export function loaderWords(): Record<string, string[]> {
  const out: Record<string, string[]> = { [SOURCE_LANGUAGE]: [] };
  for (const { tag } of LANGUAGES) {
    if (tag === SOURCE_LANGUAGE) continue;
    const translations = readTranslations(tag);
    const words = LOADER_MESSAGES.map((english) => translationOf(translations, english) ?? '');
    out[tag] = words.every(Boolean) ? words : [];
  }
  return out;
}

/** Puts the words into the page itself: they are for the wait before any of the app's files has arrived. */
export const i18nLoaderPlugin = (): Plugin => ({
  name: 'p1945-loader-words',
  transformIndexHtml(html) {
    const words = JSON.stringify(loaderWords()).replaceAll('<', '\\u003c');
    const filled = html.replace(/\/\*LANGUAGE_WORDS\*\/.*?\/\*END\*\//, () => words);
    if (filled === html) throw new Error('p1945-loader-words: index.html has no LANGUAGE_WORDS place');
    return filled;
  },
});
