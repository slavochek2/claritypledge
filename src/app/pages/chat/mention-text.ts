/**
 * @file mention-text.ts
 * @description P1521: a tagged person in a composer's stored text, as pure functions. The stored value (the draft, and what Send carries)
 * holds each tag as the token `<@profile-id|Full Name>`; the field shows "@Full Name". The database turns a token into those words when the
 * message is stored and keeps who was tagged, and where, in `mentions`; nobody reading the chat ever receives a token.
 */
import type { ChatMention } from '@/app/data/chat-mappers';

const TOKEN = /<@([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\|([^<>|]{1,200})>/gi;

export interface MentionSpan {
  /** Position in the shown text (UTF-16 units, like a caret); `end` is just after the name. */
  start: number;
  end: number;
  id: string;
  name: string;
}

/** A name as a token can hold it: the three delimiters and line breaks become spaces; the cut never leaves half a character. Empty: no tag can hold it. */
export const tokenName = (name: string): string => name.replace(/[<>|\s]+/g, ' ').trim().slice(0, 200).replace(/[\uD800-\uDBFF]$/, '');
export const mentionToken = (id: string, name: string): string => `<@${id}|${tokenName(name)}>`;

/** The stored value as the person sees it, and where the tags sit in that text. */
export function decodeMentions(value: string): { text: string; spans: MentionSpan[] } {
  const spans: MentionSpan[] = [];
  let text = '';
  let at = 0;
  for (const m of value.matchAll(TOKEN)) {
    text += value.slice(at, m.index);
    const name = m[2] ?? '';
    spans.push({ start: text.length, end: text.length + name.length + 1, id: m[1] ?? '', name });
    text += `@${name}`;
    at = (m.index ?? 0) + m[0].length;
  }
  return { text: text + value.slice(at), spans };
}

function encode(text: string, spans: MentionSpan[]): string {
  let out = '';
  let at = 0;
  for (const s of spans) {
    out += text.slice(at, s.start) + mentionToken(s.id, s.name);
    at = s.end;
  }
  return out + text.slice(at);
}

/**
 * The stored value after the field changed to `next`. Tags outside the changed part move with the text; a tag the change cut into, or ran on
 * from ("@Ann" typed on to "@Anna"), is ordinary words from then on. `caret` (where the field's caret is after the change) says which of two
 * equal names went: the text after it is untouched.
 */
/** No glue after the name, or the same glue the message was sent with. */
const glueKept = (glue: string | undefined, before: string): boolean => glue === undefined || before.startsWith(glue);

export function editMentions(value: string, next: string, caret?: number, replaced?: { start: number; end: number }, insertedAt?: number): string {
  const decoded = decodeMentions(value);
  const { text } = decoded;
  // words put in at a known point (dictation): nothing to guess, tags after it move by what was put in, a tag it lands inside is gone
  if (insertedAt !== undefined) {
    const shift = next.length - text.length;
    return encode(next, decoded.spans
      .filter((s) => s.end <= insertedAt || s.start >= insertedAt)
      .map((s) => (s.start >= insertedAt ? { ...s, start: s.start + shift, end: s.end + shift } : s)));
  }
  // a tag inside a selection that was typed or pasted over is gone, whatever the new words say
  const spans = replaced && replaced.end > replaced.start ? decoded.spans.filter((s) => s.end <= replaced.start || s.start >= replaced.end) : decoded.spans;
  if (spans.length === 0) return next;
  const limit = Math.min(text.length, next.length);
  const after = caret === undefined ? 0 : next.length - caret;
  let tail = after > 0 && after <= limit && text.endsWith(next.slice(next.length - after)) ? after : 0;
  let head = 0;
  while (head < limit - tail && text[head] === next[head]) head++;
  while (tail < limit - head && text[text.length - 1 - tail] === next[next.length - 1 - tail]) tail++;
  const shift = next.length - text.length;
  const kept = spans
    .map((s) => (s.end <= head ? { now: s, was: s } : s.start >= text.length - tail ? { now: { ...s, start: s.start + shift, end: s.end + shift }, was: s } : null))
    // a letter typed against the name ends the tag; one that was already there (the message was sent that way) does not
    // the database's word rules (_chat_mentions_spot_ok): a letter after the name, or an address around it ("x@Bob", "@Bob.example"),
    // ends the tag, unless the message was sent that way and those characters are untouched
    .filter((p): p is { now: MentionSpan; was: MentionSpan } => p !== null
      && glueKept(/^[.@]*[\p{L}\p{N}]/u.exec(next.slice(p.now.end))?.[0], text.slice(p.was.end))
      && (!/[\p{L}\p{N}_%+]$/u.test(next.slice(0, p.now.start)) || [...next.slice(0, p.now.start)].pop() === [...text.slice(0, p.was.start)].pop()))
    .map((p) => p.now);
  return encode(next, kept);
}

/**
 * A sent message as the edit box's stored value: each tag it carries back as a token, so the edit says exactly which tags it keeps
 * (the database never has to guess them from the words). `at` counts characters as the database does, not UTF-16 units.
 */
export function storedFromMessage(body: string, mentions: readonly ChatMention[] | null | undefined): string {
  // a textarea holds line ends as \n only; the tokens never contain one, so the positions are untouched
  if (!mentions?.length) return body.replace(/\r\n?/g, '\n');
  const unit: number[] = [];
  for (let i = 0; i < body.length; i += (body.codePointAt(i) ?? 0) > 0xffff ? 2 : 1) unit.push(i);
  unit.push(body.length);
  const spans: MentionSpan[] = [];
  let last = 0;
  for (const m of [...mentions].sort((a, b) => a.at - b.at)) {
    const start = unit[m.at];
    if (start === undefined || start < last) continue;
    const end = start + m.name.length + 1;
    if (body.slice(start, end) !== `@${m.name}` || tokenName(m.name) !== m.name) continue;   // a name a token cannot hold stays words
    spans.push({ start, end, id: m.id, name: m.name });
    last = end;
  }
  return encode(body, spans).replace(/\r\n?/g, '\n');
}

/** Does every tag of this message fit in a token? If not, an edit sends words alone and the database finds the names in them. */
export const allMarkable = (body: string, mentions: readonly ChatMention[] | null | undefined): boolean =>
  decodeMentions(storedFromMessage(body, mentions)).spans.length === (mentions?.length ?? 0);

/** The token an edit carries when it keeps none of the message's tags; the database writes no words for it. */
export const NO_TAGS = '<@00000000-0000-0000-0000-000000000000|->';

/**
 * What an edit sends: its tokens (or NO_TAGS when a tagged message keeps none), unless they would push it over the length a message may
 * have, counted in characters as the database counts them (then its words alone).
 */
export function editToSend(stored: string, hadTags = false, limit = 4000, markable = true): string {
  if (decodeMentions(stored).text.trim() === '') return '';
  if (!markable) return decodeMentions(stored).text;                                  // an empty edit stays empty: the server refuses it
  const marked = hadTags && decodeMentions(stored).spans.length === 0 ? NO_TAGS + stored : stored;
  return [...marked].length <= limit ? marked : decodeMentions(stored).text;
}

/** The stored value with the shown text's `from..to` (the typed "@que") replaced by a tag and a space, and where the caret goes. */
export function insertMention(value: string, from: number, to: number, person: { id: string; name: string }): { value: string; caret: number } {
  const name = tokenName(person.name);
  const { text } = decodeMentions(value);
  const rest = text.slice(to);
  const gap = rest.startsWith(' ') ? '' : ' ';
  const cleared = editMentions(value, text.slice(0, from) + gap + rest);
  const { text: base, spans } = decodeMentions(cleared);
  const shown = `@${name}`;
  const moved = spans.map((s) => (s.start >= from ? { ...s, start: s.start + shown.length, end: s.end + shown.length } : s));
  const next = base.slice(0, from) + shown + base.slice(from);
  const all = [...moved, { start: from, end: from + shown.length, id: person.id, name }].sort((a, b) => a.start - b.start);
  return { value: encode(next, all), caret: from + shown.length + 1 };
}

/** How much longer the stored value is than what the field shows: what the field's own limit gives up. */
export const mentionsReserve = (value: string): number => value.length - decodeMentions(value).text.length;

/** What a message of mine shows while it is being sent: the words, and the tags as the server will return them. */
export function sentPreview(body: string | null): { body: string | null; mentions: ChatMention[] | null } {
  if (body === null) return { body, mentions: null };
  const { text, spans } = decodeMentions(body);
  return { body: text, mentions: spans.length ? spans.map((s) => ({ id: s.id, name: s.name, at: [...text.slice(0, s.start)].length })) : null };
}

export type MentionPart = { text: string } | { mention: ChatMention };

/** `[label](address)`: shown as typed (P1652), so a tag inside one is words too. */
const MD_LINK = /\[[^\]]*\]\([^)]*\)/g;

/** A stored body cut at its tags (`at` counts characters, as the database does). An entry that does not match the words there is ignored. */
export function mentionParts(body: string, mentions: readonly ChatMention[] | null | undefined): MentionPart[] {
  if (!mentions?.length) return [{ text: body }];
  const chars = [...body];
  const literal = [...body.matchAll(MD_LINK)].map((m) => {
    const from = [...body.slice(0, m.index)].length;
    return { from, to: from + [...m[0]].length };
  });
  const parts: MentionPart[] = [];
  let at = 0;
  for (const m of [...mentions].sort((a, b) => a.at - b.at)) {
    const end = m.at + [...m.name].length + 1;
    if (m.at < at || chars.slice(m.at, end).join('') !== `@${m.name}`) continue;
    if (literal.some((l) => m.at >= l.from && m.at < l.to)) continue;
    if (m.at > at) parts.push({ text: chars.slice(at, m.at).join('') });
    parts.push({ mention: m });
    at = end;
  }
  if (at < chars.length) parts.push({ text: chars.slice(at).join('') });
  return parts;
}
