/**
 * P1945 D12: the words of a push notification in the reader's language. The server writes them, because a push is shown with no
 * page open. English is written here; the other languages are taken out of the app's catalogs into push-words.generated.ts
 * (`npm run i18n:push`), so there is one place where words are translated. src/i18n/push-messages.ts lists the same English for
 * the catalogs, and src/tests/p1945-i18n-push-words.test.ts fails when the three disagree.
 */
import { PUSH_TRANSLATIONS } from './push-words.generated.ts';

/** `{name}` and `{n}` are filled in by `fill`. Every user-visible string of the browser pushes, in one place. */
export const PUSH_ENGLISH = {
  ringTitle: '{name} is calling you', // [copy]
  ringBody: 'Open ClarityPledge to answer', // [copy]
  missedTitle: 'Missed call from {name}', // [copy]
  answeredTitle: 'Answered on another device', // [copy]
  declinedTitle: 'Call declined', // [copy]
  endedTitle: 'Call ended', // [copy]
  firstContactBody: 'Sent you a first message', // [copy]
  more: '{words} (+{n} more)', // [copy]
  groupFallback: 'your group', // [copy]
  eventFallback: 'your event', // [copy]
  voice: 'Voice message',
  sharedPoint: 'Shared a point',
  sharedStory: 'Shared a story',
  sentMessage: 'Sent a message',
  someone: 'Someone',
  member: 'A member',
} as const;

export type PushWords = Record<keyof typeof PUSH_ENGLISH, string>;

/** The words for a language; English for one we do not have, and for a single word that has no translation yet. */
export function pushWords(language: string | null | undefined): PushWords {
  const own = language && Object.hasOwn(PUSH_TRANSLATIONS, language) ? PUSH_TRANSLATIONS[language] : {};
  return { ...PUSH_ENGLISH, ...own };
}

/** Puts the values in, once each: a name that itself reads "{n}" stays as written. */
export const fill = (words: string, values: Record<string, string | number>): string =>
  words.replace(/\{(\w+)\}/g, (hole, key: string) => (Object.hasOwn(values, key) ? String(values[key]) : hole));

/** A ring is worth more than its language: a slow database gets this long, then the words are English. */
const LANGUAGE_WAIT_MS = 1000;

/** The language of each of these people, for the words above. A failure or a slow answer costs the translation, never the push. */
export async function languagesOf(rpc: (fn: string, args: Record<string, unknown>) => Promise<unknown>, ids: string[], waitMs = LANGUAGE_WAIT_MS): Promise<Record<string, string>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  if (ids.length === 0) return {};
  try {
    const got = await Promise.race([
      rpc('languages_of', { p_ids: [...new Set(ids)] }),
      new Promise<null>((done) => { timer = setTimeout(() => done(null), waitMs); }),
    ]);
    return got && typeof got === 'object' && !Array.isArray(got) ? got as Record<string, string> : {};
  } catch {
    return {};
  } finally {
    clearTimeout(timer);
  }
}
