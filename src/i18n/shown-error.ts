/**
 * @file shown-error.ts
 * @description P1945 A4: the words shown when something failed.
 *
 * An error's own text stays English everywhere it is thrown, logged and grouped (Sentry). Where a screen used to show
 * `err.message`, it calls `shownError(err, fallback)`:
 *  - English: the error's own text, as before, whatever it says;
 *  - another language: the translation of a sentence written for people (`SENTENCES`, client and server), else the
 *    caller's translated fallback. An unknown or technical text is never shown in English inside a translated screen.
 *
 * src/tests/p1945-i18n-shown-error.test.ts fails when a sentence here is no longer thrown or sent by anything.
 */
import { msg } from '@lingui/core/macro';
import { i18n } from './i18n';
import { SOURCE_LANGUAGE } from './languages';

export const SENTENCES = [
  // client: src/app/data, src/lib
  msg`Could not start a room. Please try again.`,
  msg`Could not start the upload. Please try again.`,
  msg`Upload failed. Please try again.`,
  msg`Could not save your explanation. Please try again.`,
  msg`Could not process this image. Try a different file.`,
  msg`Please use JPEG, PNG, or WebP format (max 5MB)`,
  msg`This person has already been invited to this letter.`,
  msg`You cannot send photos to this chat.`,
  msg`The server did not respond. Check your connection and try again.`,
  // edge functions: supabase/functions
  msg`Something went wrong. Please try again.`,
  msg`Too many requests. Please wait a while and try again.`,
  msg`Invalid request. Please check your input and try again.`,
  msg`Couldn't open this letter. Please try again.`,
  msg`Couldn't send your sign-in link. Please try again.`,
  msg`You must accept the Terms of Service to continue`,
  msg`Invalid or expired invitation`,
  msg`Invitation has expired`,
  msg`Agreement is no longer pending`,
  msg`Cannot sign your own agreement`,
  msg`Letter is not available`,
  // the database: supabase/migrations
  msg`this room is full`,
  msg`this room is closed`,
  msg`cannot join this room`,
];

const byEnglish = new Map(SENTENCES.map((s) => [s.message ?? '', s]));

/** The sentence in the reader's language, or null when it is not one written for people. */
export function knownSentence(english: string): string | null {
  const known = byEnglish.get(english.trim());
  return known ? i18n._(known) : null;
}

/** An error whose words are already in the reader's language, made from a code: shown as it is. */
export class SaidError extends Error {}

export function shownError(error: unknown, fallback: string): string {
  if (error instanceof SaidError) return error.message;
  const own = typeof error === 'string' ? error : (error as { message?: unknown } | null)?.message;
  if (typeof own !== 'string' || !own.trim()) return fallback;
  return knownSentence(own) ?? (i18n.locale === SOURCE_LANGUAGE ? own : fallback);
}
