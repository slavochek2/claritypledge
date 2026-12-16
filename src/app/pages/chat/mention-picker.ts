/**
 * P1520: the @ picker's matching, kept apart from the Composer component (Fast Refresh needs a component file to
 * export only components).
 */
import type { ReactNode } from 'react';

/**
 * P1520 / P1521: one entry of the @ picker. The viewer's own mirror ("<name> · Your mirror (private)") switches the composer's
 * mode when picked and inserts no text; an entry with `person` puts that person's name in the text.
 */
export interface MentionEntry {
  id: string;
  /** What the picker matches against and shows first (the mirror's name, "Your mirror", or a person's name). */
  label: string;
  /** Shown after the label; for the mirror it says it is private, for a person it is their @handle. */
  detail: string;
  mark: ReactNode;
  /** Extra words the typed query may match ("mirror" finds a mirror whatever it is called; a person's handle). */
  keywords?: string[];
  /** P1521: set for a person of this chat. */
  person?: { id: string; name: string };
}

/** More rows than this are not drawn: a longer name is typed instead. */
export const MAX_OPTIONS = 50;

/**
 * The `@query` just before the caret, or null. It starts a word and may hold up to two spaces, so a full name can be typed
 * ("@john s"); once nothing matches the picker is closed, so ordinary words after a name do not keep it open.
 */
export function mentionQuery(text: string, caret: number): string | null {
  const m = /(?:^|\s)@([^\s@]{0,30}(?: [^\s@]{1,30}){0,2})$/.exec(text.slice(0, caret));
  return m ? (m[1] ?? '') : null;
}

/** Lower case without accents, so "jose" finds "José". */
const plain = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** The query starts the label, one of its words, or a keyword. */
export function matchMentions(entries: MentionEntry[], query: string): MentionEntry[] {
  const q = plain(query);
  const hit = (words: string) => {
    const w = plain(words);
    return w.startsWith(q) || w.split(/\s+/).some((_, i, all) => all.slice(i).join(' ').startsWith(q));
  };
  return entries.filter((e) => [e.label, ...(e.keywords ?? [])].some(hit)).slice(0, MAX_OPTIONS);
}
