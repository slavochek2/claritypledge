/**
 * @file kept-translations.ts
 * @description P1945 B3: translations of people's texts that this device has already shown, so a second look costs nothing. They live
 * only here (localStorage), for 30 days, and go on sign-out (session-end.ts) or when somebody else is signed in. Each is tied to the words it was made from: when the
 * text changes, what was kept for it is dropped. `text: null` means the text already is in the reader's language.
 */
import { storedLoginUserId } from '@/auth/stored-session';
import { readKept, writeKept } from '@/i18n/language-store';

export interface Translation { text: string | null; language: string }
interface Kept extends Translation { of: number; at: number }

const KEY = 'cp_translations';
const DAYS_30 = 30 * 24 * 60 * 60 * 1000;
/** Well inside what a browser gives one site, so the rest of the app always has room. */
const MOST_ENTRIES = 300;
const MOST_CHARACTERS = 400_000;

let held: { owner: string; all: Map<string, Kept> } | null = null;

/** Whose translations these are: the person whose login this device has, or nobody. */
export const translationsOwner = (): string => storedLoginUserId() ?? '';
const fresh = (k: Kept) => k.at > Date.now() - DAYS_30;

/** A 53-bit fingerprint (cyrb53): tells one text from another at once; nothing secret rests on it. */
function fingerprint(text: string): number {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return 4294967296 * (2097151 & b) + (a >>> 0);
}

function isKept(value: unknown): value is Kept {
  const k = value as Kept | null;
  return !!k && typeof k === 'object' && (k.text === null || typeof k.text === 'string') && typeof k.language === 'string'
    && typeof k.of === 'number' && typeof k.at === 'number';
}

function load(): Map<string, Kept> {
  const owner = translationsOwner();
  if (held?.owner === owner) return held.all;
  const all = new Map<string, Kept>();
  held = { owner, all };
  const text = readKept(KEY);
  if (text === null) return all;
  let old = true;
  try {
    const raw = JSON.parse(text) as { owner?: unknown; all?: unknown } | null;
    if (raw?.owner === owner && Array.isArray(raw.all)) {
      for (const entry of raw.all) if (Array.isArray(entry) && typeof entry[0] === 'string' && isKept(entry[1]) && fresh(entry[1])) all.set(entry[0], entry[1]);
      old = all.size < raw.all.length;
    }
  } catch { /* not ours to read: start empty */ }
  if (old) save(all); // somebody else's, or past its 30 days: it goes from the device too
  return all;
}

function drop(): void {
  try { localStorage.removeItem(KEY); } catch { /* nothing was kept */ }
}

function save(all: Map<string, Kept>): void {
  let characters = 0;
  const newest = [...all].sort((x, y) => y[1].at - x[1].at)
    .filter(([, k], i) => i < MOST_ENTRIES && fresh(k) && (characters += k.text?.length ?? 0) <= MOST_CHARACTERS);
  const owner = translationsOwner();
  held = { owner, all: new Map(newest) };
  if (!newest.length) return drop();
  writeKept(KEY, JSON.stringify({ owner, all: newest })); // a full storage keeps them for this visit only
}

export function keptTranslation(key: string, source: string): Translation | null {
  const kept = load().get(key);
  if (!kept) return null;
  if (!fresh(kept) || kept.of !== fingerprint(source)) { // an open tab loaded it before its 30 days were over
    load().delete(key);
    save(load());
    return null;
  }
  return { text: kept.text, language: kept.language };
}

/** `owner`: who asked. An answer that comes after they have signed out is shown to nobody and not kept. */
export function keepTranslation(key: string, source: string, made: Translation, owner: string): void {
  if (owner !== translationsOwner()) return;
  save(load().set(key, { ...made, of: fingerprint(source), at: Date.now() }));
}

export function forgetTranslations(): void {
  held = null;
  drop();
}
