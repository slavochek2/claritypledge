/**
 * @file languages.ts
 * @description P1945: the languages the app can be shown in, one tag per language, used everywhere (catalogs, the
 * profile column, `<html lang>`). The Android folder and the translation service's code are derived from this table.
 * Pure data and pure functions: safe to import from scripts and from the build.
 */

export interface Language {
  /** The app's tag, also the name of its file in src/locales. */
  tag: string;
  /** The language's own name, in its own script (the list shows only this). */
  name: string;
  /** Resource folder on Android; the default folder is English. */
  androidFolder: string;
  /** The translation service's code (Part B). */
  serviceCode: string;
}

const same = (tag: string, name: string): Language => ({ tag, name, androidFolder: `values-${tag}`, serviceCode: tag });

/** In the order the list shows them: English first, then by each language's own name as written. */
export const LANGUAGES: readonly Language[] = [
  { tag: 'en', name: 'English', androidFolder: 'values', serviceCode: 'en' },
  { tag: 'id', name: 'Bahasa Indonesia', androidFolder: 'values-in', serviceCode: 'id' },
  same('ms', 'Bahasa Melayu'),
  same('de', 'Deutsch'),
  same('es', 'Español'),
  { tag: 'fil', name: 'Filipino', androidFolder: 'values-b+fil', serviceCode: 'fil' },
  same('fr', 'Français'),
  same('it', 'Italiano'),
  same('nl', 'Nederlands'),
  same('pl', 'Polski'),
  { tag: 'pt-BR', name: 'Português (Brasil)', androidFolder: 'values-pt-rBR', serviceCode: 'pt' },
  same('vi', 'Tiếng Việt'),
  same('tr', 'Türkçe'),
  same('ru', 'Русский'),
  same('uk', 'Українська'),
  same('hi', 'हिन्दी'),
  same('th', 'ไทย'),
  same('my', 'မြန်မာ'),
  same('km', 'ខ្មែរ'),
  same('ko', '한국어'),
  same('ja', '日本語'),
  { tag: 'zh-Hans', name: '简体中文', androidFolder: 'values-b+zh+Hans', serviceCode: 'zh-Hans' },
];

export const SOURCE_LANGUAGE = 'en';

/** Every letter accented and the text stretched about 35%: finds unwrapped text and tight controls. Never offered. */
export const PSEUDO_LANGUAGE = 'en-XA';

const TAGS = new Set(LANGUAGES.map((l) => l.tag));

/** Old or regional codes whose first part is not our tag. */
const ALIASES: Record<string, string> = { in: 'id', tl: 'fil', zh: 'zh-Hans', pt: 'pt-BR' };

export function isSupportedLanguage(tag: unknown): tag is string {
  return typeof tag === 'string' && TAGS.has(tag);
}

/** A phone's or browser's language as one of our tags, or null when we do not have it. */
export function normaliseLanguage(raw: string | null | undefined): string | null {
  if (!raw) return null;
  if (TAGS.has(raw)) return raw;
  const base = raw.toLowerCase().split(/[-_]/)[0] ?? '';
  const tag = ALIASES[base] ?? base;
  return TAGS.has(tag) ? tag : null;
}

/** The first language of the reader's own list that we have, else English. */
export function detectLanguage(preferred: readonly string[]): string {
  for (const raw of preferred) {
    const tag = normaliseLanguage(raw);
    if (tag) return tag;
  }
  return SOURCE_LANGUAGE;
}
