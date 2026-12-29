/**
 * @file language-to-save.ts
 * @description P1945 A7: what this device has to tell the server about the member's language, if anything (profile-language.tsx).
 */
import { PSEUDO_LANGUAGE } from './languages';

/** `<user id> <language>`: what this device last agreed with whose profile. */
export const SAVED_KEY = 'cp_language_saved';

/** What to ask the server, or null when this device and the profile already agree. */
export function languageToSave(userId: string, now: { tag: string; chosen: boolean }, saved: string | null): { tag: string; chosen: boolean } | null {
  if (now.tag === PSEUDO_LANGUAGE) return null;
  const [savedFor, savedTag] = (saved ?? '').split(' ');
  if (savedFor === userId) return savedTag === now.tag ? null : { tag: now.tag, chosen: true }; // changed since, on this device
  // Another account's language, still on this device after they signed out, is not this person's choice.
  return { tag: now.tag, chosen: now.chosen && savedTag !== now.tag };
}
