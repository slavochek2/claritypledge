/**
 * @file language-store.ts
 * @description P1945 A7, A8: which language the app is in on this device, and loading its catalog.
 *
 * The effective language is the one the person chose, else the first of the phone's or browser's languages we have,
 * else English. It is kept on the device; for members the profile keeps it too (profile-language.tsx).
 */
import type { CompiledMessage } from '@lingui/message-utils/compileMessage';
import { compileEnglish, compileMessage } from './compile-message';
import { i18n } from './i18n';
import { PSEUDO_LANGUAGE, SOURCE_LANGUAGE, detectLanguage, isSupportedLanguage } from './languages';

/**
 * The switch for the whole feature. While false everyone sees English and no language control is shown, so the app can
 * take the translated screens piece by piece. Founder decision 2026-12-28: it turns on when every language is ready.
 * index.html repeats this value (LANGUAGES-LIVE); a test asserts the two agree.
 */
export const LANGUAGES_LIVE = false;

/** Set to '1' on one device to use the languages there before they are live (and the pseudo-language). */
export const PREVIEW_KEY = 'cp_languages_preview';
/** `{ tag, chosen }`: what this device shows, and whether a person picked it or we read it off the browser. */
export const LANGUAGE_KEY = 'cp_language';

export interface StoredLanguage {
  tag: string;
  chosen: boolean;
}

export function readKept(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null; // storage blocked: this visit follows the browser's language
  }
}

/** False when storage is blocked or full. */
export function writeKept(key: string, value: string): boolean {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export const previewingLanguages = () => readKept(PREVIEW_KEY) === '1';

export const languagesAvailable = (): boolean => LANGUAGES_LIVE || previewingLanguages();

const isAllowed = (tag: unknown): tag is string => isSupportedLanguage(tag) || (tag === PSEUDO_LANGUAGE && previewingLanguages());

export function storedLanguage(): StoredLanguage | null {
  try {
    const kept = JSON.parse(readKept(LANGUAGE_KEY) ?? 'null') as Partial<StoredLanguage> | null;
    return kept && isAllowed(kept.tag) ? { tag: kept.tag, chosen: kept.chosen === true } : null;
  } catch {
    return null;
  }
}

/** A choice that could not be stored: it holds until the page is closed. */
let chosenHere: StoredLanguage | null = null;

/** The language this device should show now. */
export function effectiveLanguage(): StoredLanguage {
  // Without a page (the filled pages are made by Node, whose `navigator` is the build machine's) it is English.
  if (typeof window === 'undefined' || !languagesAvailable()) return { tag: SOURCE_LANGUAGE, chosen: false };
  const kept = chosenHere ?? storedLanguage();
  if (kept?.chosen) return kept;
  // Not chosen: read again each time, so a phone whose language was changed is followed.
  return { tag: detectLanguage(navigator.languages ?? [navigator.language]), chosen: false };
}

type Catalog = Record<string, string>;
const catalogs = import.meta.glob<Catalog>('../locales/*.json', { import: 'default' });

/** A translation is read the first time it is shown, by the rules of its own language; the English in its place by English ones. */
function readWhenShown(catalog: Catalog): Record<string, CompiledMessage> {
  const read = new Map<string, CompiledMessage>();
  return new Proxy(catalog as unknown as Record<string, CompiledMessage>, {
    get(_, id) {
      const words = typeof id === 'string' && Object.prototype.hasOwnProperty.call(catalog, id) ? catalog[id] : undefined;
      if (!words) return undefined;
      const known = read.get(id as string) ?? compileMessage(words);
      read.set(id as string, known);
      return known;
    },
  });
}

/** The translations of a language, and how the English is read where one is missing. */
async function loadCatalog(tag: string): Promise<{ messages: Record<string, CompiledMessage>; read: (english: string) => CompiledMessage }> {
  if (tag === SOURCE_LANGUAGE) return { messages: {}, read: compileEnglish };
  if (tag === PSEUDO_LANGUAGE) return { messages: {}, read: (await import('./pseudo')).compilePseudo };
  const load = catalogs[`../locales/${tag}.json`];
  if (!load) throw new Error(`No catalog for language ${tag}`);
  return { messages: readWhenShown(await load()), read: compileEnglish };
}

/** Counts what was asked for: an older, slower download never replaces a newer choice, also when the newer one failed. */
let asked = 0;
/** The page shows the English of a text that is signed (translated-note.tsx), not a language anyone chose. */
let showsOriginal = false;

/**
 * Shows the app in `tag`, in place. False when its catalog could not be loaded (the current language stays).
 * `remember` runs when the catalog is in, just before the screens change: whoever reacts to the change finds it done.
 * `stillWanted` is asked at the same moment: false leaves everything as it is.
 */
export async function showLanguage(tag: string, remember?: () => void, stillWanted: () => boolean = () => true): Promise<boolean> {
  const mine = ++asked;
  showsOriginal = false;
  let catalog: Awaited<ReturnType<typeof loadCatalog>>;
  try {
    catalog = await loadCatalog(tag);
  } catch (error) {
    console.error('[i18n] the language could not be loaded', tag, error);
    document.documentElement.lang = i18n.locale; // index.html had named the language that was to come
    // This choice stopped an older one that was still on its way: the language of this device is shown after all.
    const own = effectiveLanguage().tag;
    if (mine === asked && own !== tag && own !== i18n.locale) void showLanguage(own);
    return false;
  }
  if (mine !== asked || !stillWanted()) return true; // a newer choice is on its way, or nobody waits for this one
  remember?.();
  i18n.setMessagesCompiler(catalog.read);
  i18n.loadAndActivate({ locale: tag, messages: catalog.messages });
  document.documentElement.lang = tag;
  return true;
}

/** A person picked a language on this device, or their profile did. Remembered only when its catalog is here. */
export async function chooseLanguage(tag: string, remember?: () => void, stillWanted?: () => boolean): Promise<boolean> {
  if (!isAllowed(tag)) return false;
  return showLanguage(tag, () => {
    const choice: StoredLanguage = { tag, chosen: true };
    chosenHere = writeKept(LANGUAGE_KEY, JSON.stringify(choice)) ? null : choice;
    remember?.();
  }, stillWanted);
}

/** The English of a text that is signed. The language of the device stays what it is. */
export function showOriginal(): void {
  void showLanguage(SOURCE_LANGUAGE);
  showsOriginal = true;
}

/** The language of the device: after the original, and once more when its catalog could not load. */
export function showOwnLanguage(): void {
  void showLanguage(effectiveLanguage().tag);
}

/** Back to the language of the device, unless another one was picked meanwhile. */
export function leaveOriginal(): void {
  if (showsOriginal) showOwnLanguage();
}

/** How long the first frame waits for the catalog before it opens in English (A8). */
export const FIRST_FRAME_WAIT_MS = 3000;

/**
 * Before the first render. Null when there is nothing to wait for (English), so an English opening is not delayed by
 * even a microtask. Otherwise resolves when the catalog is in, or after FIRST_FRAME_WAIT_MS: the app then opens in
 * English and changes by itself when the catalog arrives.
 */
export function startLanguage(): Promise<void> | null {
  // Not in index.css: while the languages are hidden, what people wrote in Thai or Hindi keeps the look it had.
  if (languagesAvailable()) void import('@/fonts-languages.css').catch((e: unknown) => console.warn('[i18n] the letters of other languages did not load', e));
  const { tag, chosen } = effectiveLanguage();
  if (tag === SOURCE_LANGUAGE) return null;
  if (!chosen) writeKept(LANGUAGE_KEY, JSON.stringify({ tag, chosen } satisfies StoredLanguage));
  return Promise.race([
    showLanguage(tag).then(() => undefined),
    new Promise<void>((resolve) => setTimeout(() => { document.documentElement.lang = i18n.locale; resolve(); }, FIRST_FRAME_WAIT_MS)),
  ]);
}
