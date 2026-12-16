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
export function editMentions(value: string, next: string, caret?: number): string {
  const { text, spans } = decodeMentions(value);
  if (spans.length === 0) return next;
  const limit = Math.min(text.length, next.length);
  const after = caret === undefined ? 0 : next.length - caret;
  let tail = after > 0 && after <= limit && text.endsWith(next.slice(next.length - after)) ? after : 0;
  let head = 0;
  while (head < limit - tail && text[head] === next[head]) head++;
  while (tail < limit - head && text[text.length - 1 - tail] === next[next.length - 1 - tail]) tail++;
  const shift = next.length - text.length;
  const kept = spans
    .map((s) => (s.end <= head ? s : s.start >= text.length - tail ? { ...s, start: s.start + shift, end: s.end + shift } : null))
    .filter((s): s is MentionSpan => s !== null && !/^[\p{L}\p{N}]/u.test(next.slice(s.end)));
  return encode(next, kept);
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
