/**
 * P1945 Part C: an AI answer (Mirror, clarify, canvas) in the language its reader uses the app in, read from their profile because
 * some runs start in the database with no request from the app. English, and a profile without a language, change nothing: the
 * request is then exactly the one it always was. ClarityPledge Support has its own rule (support-agent.ts).
 * Pure of Deno and esm.sh imports, so vitest loads it.
 */
import { languagesOf } from './push-words.ts';

/** The app's languages (src/i18n/languages.ts) as a model knows them; src/tests/p1945-answer-language.test.ts holds the two equal. */
export const LANGUAGE_NAMES: Record<string, string> = {
  id: 'Indonesian', ms: 'Malay', de: 'German', es: 'Spanish', fil: 'Filipino', fr: 'French', it: 'Italian', nl: 'Dutch', pl: 'Polish',
  'pt-BR': 'Brazilian Portuguese', vi: 'Vietnamese', tr: 'Turkish', ru: 'Russian', uk: 'Ukrainian', hi: 'Hindi', th: 'Thai', my: 'Burmese',
  km: 'Khmer', ko: 'Korean', ja: 'Japanese', 'zh-Hans': 'Simplified Chinese',
};

/** What the model is told; null when there is nothing to tell. */
export function languageNote(language: string | null | undefined): string | null {
  if (!language || !Object.hasOwn(LANGUAGE_NAMES, language)) return null;
  const name = LANGUAGE_NAMES[language];
  return `Language: the person you write for uses the app in ${name}. Write what they will read in ${name}. When their own words, or the text you work from, are in another language, write in that language instead. Keys, ids, and any label or value your instructions fix stay exactly as given, quotes stay in the words of their source, and "ClarityPledge" and the names of its plans stay in English.`;
}

interface Instructed { systemInstruction: { parts: Array<{ text: string }> } }

export function withLanguageNote<R extends Instructed>(request: R, note: string): R {
  const [first, ...rest] = request.systemInstruction.parts;
  return { ...request, systemInstruction: { parts: [{ text: `${first?.text ?? ''}\n\n${note}` }, ...rest] } };
}

/** The note for one person, or null: what index.ts gives a handler as `languageNote`. */
export type LanguageNote = (personId: string) => Promise<string | null>;

/** Reads the person's profile. A lookup that fails or is slow costs the language, never the answer. */
export const languageNoteReader = (rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown }>): LanguageNote => async (personId) => {
  const languages = await languagesOf(async (name, args) => (await rpc(name, args)).data, [personId]);
  return languageNote(languages[personId]);
};

/** Puts this person's note on each request it is given; the profile is read once, when the first request is about to go out. */
export function inLanguageOf(note: LanguageNote | undefined, personId: string): <R extends Instructed>(request: R) => Promise<R> {
  let asked: Promise<string | null> | null = null;
  return async (request) => {
    const said = await (asked ??= note ? note(personId) : Promise.resolve(null));
    return said ? withLanguageNote(request, said) : request;
  };
}
