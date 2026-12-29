/**
 * P1945 B: "Translate" under a text a person wrote. The app names the text ({ kind, id, ... }) and never sends words, so this
 * cannot be used to translate anything else. The text is read with the READER'S OWN rights (their token, the same select or
 * function the app uses to show it); a text they may not read and one that does not exist are the same answer.
 *
 * A public story or point is kept 30 days for the next reader (keep_content_translation checks that it is still public and
 * unchanged). Everything else goes back to the reader's device and nowhere else, and no text is ever logged.
 */

export const TRANSLATOR = 'ms-2026-06-06-1';
export const MAX_CHARACTERS = 10_000;
/** The app's languages (src/i18n/languages.ts, held equal by src/tests/p1945-translate-content.test.ts) by the service's name. */
export const TARGETS: Record<string, string> = {
  en: 'en', id: 'id', ms: 'ms', de: 'de', es: 'es', fil: 'fil', fr: 'fr', it: 'it', nl: 'nl', pl: 'pl', 'pt-BR': 'pt', vi: 'vi', tr: 'tr',
  ru: 'ru', uk: 'uk', hi: 'hi', th: 'th', my: 'my', km: 'km', ko: 'ko', ja: 'ja', 'zh-Hans': 'zh-Hans',
};

export type Kind = 'story' | 'point' | 'message' | 'agreement' | 'letter_story' | 'letter_point' | 'letter_reply';
/** `letter` and `token` open what is only reachable through a letter or an invitation. For a letter_reply `letter` is the delivery. */
export interface Ask { kind: Kind; id: string; target: string; letter?: string; token?: string }
export interface Source { text: string; isPublic: boolean }
export interface Kept { body: string | null; source_language: string }
export type Caller = { profile: string } | { ip: string };
/**
 * Whose share the characters come from. A guest counts like a member while in a meeting. Outside one a guest account costs nothing
 * to make, so there it counts as signed out, or a few of them could use up everyone's month.
 */
export async function callerOf(
  user: { id: string; is_anonymous?: boolean }, inMeeting: (id: string) => Promise<boolean>, address: () => Promise<string>,
): Promise<Caller> {
  return user.is_anonymous === true && !(await inMeeting(user.id)) ? { ip: await address() } : { profile: user.id };
}
export type Allowance = 'ok' | 'day' | 'month';
export type Translated = { text: string; language: string } | 'month' | 'failed';

export interface Deps {
  cors: Record<string, string>;
  ready: boolean;
  /** Who asks: a member or a guest by id, anyone signed out by a hash of the address. Null: the token is not valid. */
  caller: (req: Request) => Promise<Caller | null>;
  /** With the reader's own rights. Null: not there, or not for this reader. */
  read: (req: Request, ask: Ask) => Promise<Source | null>;
  kept: (kind: Kind, id: string, hash: string, target: string) => Promise<Kept | null>;
  keep: (kind: Kind, id: string, hash: string, target: string, kept: Kept) => Promise<void>;
  /** A negative number gives back. */
  take: (caller: Caller, characters: number) => Promise<Allowance>;
  translate: (text: string, language: string) => Promise<Translated>;
  log: (line: string) => void;
}

const KINDS = new Set<string>(['story', 'point', 'message', 'agreement', 'letter_story', 'letter_point', 'letter_reply']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** An invitation token is a uuid or, on old agreements, another short text without spaces. */
const TOKEN = /^[\w-]{8,100}$/;

export function askOf(raw: unknown): Ask | null {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== 'object') return null;
  const { kind, id, target, letter, token } = r;
  if (typeof kind !== 'string' || !KINDS.has(kind) || typeof id !== 'string' || !UUID.test(id)) return null;
  if (typeof target !== 'string' || !Object.hasOwn(TARGETS, target)) return null;
  if (letter !== undefined && (typeof letter !== 'string' || !UUID.test(letter))) return null;
  if (token !== undefined && (typeof token !== 'string' || !TOKEN.test(token))) return null;
  // What a letter shows is a copy inside that letter: without the letter or its token there is no telling which copy.
  if (kind.startsWith('letter_') && !letter && !token) return null;
  return { kind: kind as Kind, id: id.toLowerCase(), target, ...(letter ? { letter } : {}), ...(token ? { token } : {}) };
}

export async function hashOf(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * What of a text is sent. The app takes two things out of a story or point before it shows them, and finds both by their English
 * letters: its hashtags (shown as tags) and the line "Supporting quotes from ..." (src/lib/utils.ts, src/lib/story-quotes.ts). Translated, they
 * would stay in the text. The line goes only where it ends the text: older letters hold the quotes themselves under it. A tag here starts after a space, so a # inside a link is left alone.
 */
export function wordsToSend(kind: Kind, text: string): string {
  if (kind === 'message' || kind === 'agreement') return text;
  return text
    .replace(/(^|\s)#\w+(?=\s|[,;!?)]|[.:](?!\w)|$)/g, '$1')
    .replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim()
    .replace(/(^|\n)[ \t]*Supporting quotes from [^\n]*$/, '').trimEnd();
}

/** Microsoft does not say whether an emoji is one character or two, so it counts as two here: our count may never be the lower one. */
export const lengthOf = (text: string): number => text.length;

export async function handleTranslateContent(req: Request, deps: Deps): Promise<Response> {
  const answer = (status: number, body: object) =>
    new Response(JSON.stringify(body), { status, headers: { ...deps.cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  if (req.method === 'OPTIONS') return new Response('ok', { headers: deps.cors });
  if (req.method !== 'POST') return answer(405, { error: 'method_not_allowed' });
  if (!deps.ready) return answer(503, { error: 'unavailable' });
  const ask = askOf(await req.json().catch(() => null));
  if (!ask) return answer(400, { error: 'invalid_request' });

  try {
    const caller = await deps.caller(req);
    if (!caller) return answer(401, { error: 'sign_in_again' });
    const source = await deps.read(req, ask);
    if (!source?.text.trim()) return answer(404, { error: 'not_found' });
    const words = wordsToSend(ask.kind, source.text);
    if (!words.trim()) return answer(200, { text: null, language: 'und' }); // only tags: nothing to translate
    const characters = lengthOf(words);
    if (characters > MAX_CHARACTERS) return answer(422, { error: 'too_long' });

    const hash = await hashOf(source.text);
    const said = (k: Kept) => answer(200, { text: k.body, language: k.source_language });
    const { kind, id, target } = ask;
    if (source.isPublic) {
      const kept = await deps.kept(kind, id, hash, target);
      if (kept) return said(kept);
    }

    const allowance = await deps.take(caller, characters);
    if (allowance !== 'ok') return answer(429, { error: 'limit', until: allowance });
    const made = await deps.translate(words, TARGETS[target] as string);
    if (typeof made === 'string') {
      await deps.take(caller, -characters).catch(() => deps.log('translate-content: could not give the characters back'));
      return made === 'month' ? answer(429, { error: 'limit', until: 'month' }) : answer(502, { error: 'failed' });
    }
    const result: Kept = { body: made.language === TARGETS[target] ? null : made.text, source_language: made.language };
    // Not kept is not lost: the reader has it, the next one asks again.
    if (source.isPublic) await deps.keep(kind, id, hash, target, result).catch(() => deps.log(`translate-content: not kept (${kind})`));
    return said(result);
  } catch (e) {
    deps.log(`translate-content: ${ask.kind}: ${e instanceof Error ? e.name : 'error'}`); // never the message: it could hold text
    return answer(500, { error: 'failed' });
  }
}
