/**
 * P1810: the message-alert email. PURE: no I/O, so every rule here is testable.
 *
 * The shape follows the 2026-06-16 ruling: plain paragraphs, one link, a person's name, no
 * button, no table, no image. Every piece of user-written text is defanged (nothing clickable)
 * and escaped, and every display name is sanitised before it reaches a header or a subject.
 */
import { escapeHtml, firstName } from './email-helpers.ts';
import { PUSH_ENGLISH, type PushWords } from './push-words.ts';

export interface AlertEnvelope {
  email_id?: string;
  to_email?: string;
  to_name: string | null;
  cadence?: string;
  is_first: boolean;
  is_paused_notice: boolean;
  profile_id?: string;
}

export interface AlertItem {
  message_id?: string;
  conversation_id: string;
  conversation_kind: string; // 'event' | 'group' | 'dm' | ...
  conversation_title: string | null;
  event_title: string | null;
  dm_other_name: string | null;
  author_id: string | null;
  author_name: string | null;
  trigger: string; // direct | reply | mention | chatter
  created_at?: string;
  body: string | null;
  message_kind?: string | null;
  forward_body: string | null;
  attachment_kind: string | null;
  is_voice: boolean | null;
  recipient_wrote_here: boolean | null;
}

export interface BuiltAlertEmail {
  subject: string;
  html: string;
  text: string;
  fromName: string;
  chatIds: string[];
}

const PREVIEW_MAX = 140;
const NAME_MAX = 40;

/** Control characters (incl CR, LF, tab, DEL, C1) and the Unicode line separators. */
function isControl(ch: string): boolean {
  const c = ch.codePointAt(0) ?? 0;
  return c <= 0x1f || (c >= 0x7f && c <= 0x9f) || c === 0x2028 || c === 0x2029;
}

/** Replaces every control character, checked per code point (no regex, so nothing to escape wrongly). */
function replaceControls(s: string, by: string): string {
  return Array.from(s, (ch) => (isControl(ch) ? by : ch)).join('');
}
const NAME_BAD_RE = /["<>,;\\`]/g;

/**
 * Display-name sanitiser. Security-relevant: the result goes into the From header and the
 * subject. Removes control characters (so no CR/LF header injection), quotes, angle brackets,
 * commas, semicolons, backslashes and backticks; collapses whitespace; caps at 40 code points.
 * Empty -> `nobody` ('Someone').
 */
export function sanitiseDisplayName(raw: string | null | undefined, nobody: string = PUSH_ENGLISH.someone): string {
  const cleaned = defangLinks(
    stripInvisible(raw)
      .replace(NAME_BAD_RE, '')
      .replace(/\s+/g, ' ')
      .trim(),
  );
  const capped = Array.from(cleaned).slice(0, NAME_MAX).join('').trim();
  return capped || nobody;
}

/** NFKC-normalised, with control and Unicode format characters (zero-width, bidi, soft hyphen) removed. */
function stripInvisible(raw: string | null | undefined): string {
  return replaceControls(normaliseText(String(raw ?? '')), '');
}

/** NFKC, format characters removed, and the ideographic / halfwidth full stops mapped to '.', so defangLinks sees them. Shared by the name and text paths. */
function normaliseText(s: string): string {
  // \p{DI} (default-ignorable) adds what \p{Cf} misses: variation selectors and the combining grapheme joiner
  return s.normalize('NFKC').replace(/[\p{Cf}\p{DI}]/gu, '').replace(/[。．｡]/g, '.');
}

const CONFUSABLES: Record<string, string> = {
  'а': 'a', 'с': 'c', 'е': 'e', 'о': 'o', 'р': 'p', 'у': 'y', 'і': 'i', 'ӏ': 'l',
  'ο': 'o', 'α': 'a', 'ρ': 'p', 'ε': 'e', 'ι': 'i', '0': 'o', '1': 'l', 'ı': 'i', '|': 'l',
};

/** Lower-case letters only, common look-alikes folded, i and l treated as one letter. */
function skeleton(raw: string | null | undefined): string {
  return Array.from(stripInvisible(raw).toLowerCase(), (ch) => CONFUSABLES[ch] ?? ch)
    .join('')
    .replace(/i/g, 'l')
    .replace(/[^a-z]/g, '');
}

// 'clarity' is a prefix of 'claritypledge', so one check covers the product name and the full brand.
const BRAND_SKELETON = skeleton('clarity');

export function isBrandLikeName(raw: string | null | undefined): boolean {
  return skeleton(raw).includes(BRAND_SKELETON);
}

/** A name safe to show: brand-like names become 'A member' so a stranger cannot speak as us. */
export function shownName(raw: string | null | undefined, words: PushWords = PUSH_ENGLISH): string {
  return isBrandLikeName(raw) ? words.member : sanitiseDisplayName(raw, words.someone);
}

/** Remove link schemes and make hostnames inert: "https://evil.com/x" -> "evil[.]com/x". */
const SCHEME_RE = /\b(?:(?:https?|ftp):\/\/|mailto:(?:\/\/)?)/giu;
const IPV4_RE = /(?<![\p{L}\p{N}.])\d{1,3}(?:\.\d{1,3}){3}(?![\p{L}\p{N}-]|\.\d)/gu;
// Dotted hostname whose last label is 2+ letters (any script) or punycode (xn--...).
const HOST_RE = /(?<![\p{L}\p{N}-])(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+(?:xn--[\p{L}\p{N}-]+|\p{L}{2,})(?![\p{L}\p{N}-])/giu;
const dotsOut = (s: string) => s.replace(/\./g, '[.]');

export function defangLinks(text: string): string {
  return text
    .replace(SCHEME_RE, '')
    .replace(/(^|\s)\/\//gu, '$1')
    .replace(IPV4_RE, dotsOut)
    .replace(HOST_RE, dotsOut);
}

export function truncateCodePoints(text: string, max: number): string {
  const cps = Array.from(text);
  return cps.length <= max ? text : cps.slice(0, max).join('').trimEnd() + '…';
}

/** One header-safe line of text: control characters become spaces, whitespace collapses. */
function oneLine(s: string): string {
  return replaceControls(s, ' ').replace(/\s+/g, ' ').trim();
}

export function safeText(raw: string, max = PREVIEW_MAX): string {
  return truncateCodePoints(defangLinks(oneLine(normaliseText(raw))), max);
}

function senderLabel(item: AlertItem): string {
  return shownName(item.author_name);
}

/** `words`: a push is in the reader's language (P1945); the emails are in English. */
export function previewFor(item: AlertItem, words: PushWords = PUSH_ENGLISH): string {
  if (item.is_voice) return words.voice;
  const body = (item.body ?? '').trim();
  if (!body && item.attachment_kind === 'point') return words.sharedPoint;
  if (!body && item.attachment_kind === 'story') return words.sharedStory;
  const text = body || (item.forward_body ?? '').trim();
  return safeText(text) || words.sentMessage;
}

function chatLabel(item: AlertItem): string {
  if (item.conversation_kind === 'event') return safeText(item.event_title ?? '') || 'your event';
  if (item.conversation_kind === 'dm') return `Direct message from ${shownName(item.dm_other_name ?? item.author_name)}`;
  return safeText(item.conversation_title ?? '') || 'your group';
}

export function isFirstContact(item: AlertItem): boolean {
  return item.conversation_kind === 'dm' && item.recipient_wrote_here === false;
}

export function itemLine(item: AlertItem): string {
  const sender = senderLabel(item);
  if (isFirstContact(item)) return `${sender} sent you a first message.`;
  return `${sender}: ${previewFor(item)}`;
}

type Line = { text: string; link?: { url: string; label: string } };

/** Group by conversation, keeping first-seen order. */
function groupByChat(items: AlertItem[]): Map<string, AlertItem[]> {
  const groups = new Map<string, AlertItem[]>();
  for (const it of items) {
    const g = groups.get(it.conversation_id);
    if (g) g.push(it);
    else groups.set(it.conversation_id, [it]);
  }
  return groups;
}

/** The one named sender, or null when there are several or one poses as the brand. */
function soleSender(items: AlertItem[]): { name: string; first: string } | null {
  const senderKeys = new Set(items.map((i) => i.author_id ?? `name:${i.author_name ?? ''}`));
  if (senderKeys.size !== 1 || items.some((i) => isBrandLikeName(i.author_name))) return null;
  const name = sanitiseDisplayName(items[0].author_name);
  return { name, first: firstName(name) ?? name };
}

// [FOUNDER DECISION: copy] subject lines and sender names are built as recommended and can
// change here.
function subjectFor(items: AlertItem[], sender: { first: string } | null): string {
  if (!sender) return 'New messages on ClarityPledge';
  if (items.every((i) => i.trigger === 'direct')) return oneLine(`${sender.first} wrote to you`);
  // P1521: [FOUNDER DECISION: copy] a tag is the stronger reason when one email carries both.
  if (items.some((i) => i.trigger === 'mention')) return oneLine(`${sender.first} tagged you`);
  if (items.some((i) => i.trigger === 'reply')) return oneLine(`${sender.first} replied to you`);
  return oneLine(`New messages in ${chatLabel(items[0])}`);
}

export function greeting(toName: string | null): string {
  const first = toName ? firstName(sanitiseDisplayName(toName)) : null;
  return first && first !== 'Someone' ? `Hi ${first},` : 'Hi,';
}

function bodyLines(
  envelope: AlertEnvelope, groups: Map<string, AlertItem[]>, sender: { name: string } | null, linkBase: string,
): Line[] {
  const chatIds = [...groups.keys()];
  const lines: Line[] = [{ text: greeting(envelope.to_name) }];
  for (const group of groups.values()) {
    lines.push({ text: [chatLabel(group[0]), ...group.map(itemLine)].join('\n') });
  }
  lines.push({
    text: '',
    link: chatIds.length === 1
      ? { url: `${linkBase}/chats/c/${chatIds[0]}`, label: 'Open the chat' }
      : { url: `${linkBase}/chats`, label: 'Open your chats' },
  });
  lines.push({ text: `Replies to this email don't reach ${sender?.name ?? 'anyone'}. Answer in the chat.` });
  if (envelope.is_first) {
    lines.push({
      text: "You're getting this because someone wrote to you on ClarityPledge. You can stop these emails with the link below.",
    });
  }
  if (envelope.is_paused_notice) {
    lines.push({
      text: "We'll stop emailing you about messages until you next open ClarityPledge. Messages about an event you're going to that starts within a few hours still reach you.",
    });
  }
  return lines;
}

export function renderLines(lines: Line[]): { html: string; text: string } {
  const htmlParts = lines.map((l) => {
    if (l.link) return `<p><a href="${escapeHtml(l.link.url)}">${escapeHtml(l.link.label)}</a></p>`;
    return `<p>${escapeHtml(l.text).replace(/\n/g, '<br>')}</p>`;
  });
  const textParts = lines.map((l) => (l.link ? `${l.link.label}: ${l.link.url}` : l.text));
  return { html: `<html><body>${htmlParts.join('')}</body></html>`, text: textParts.join('\n\n') };
}

export function buildMessageAlertEmail(
  { envelope, items, linkBase }: { envelope: AlertEnvelope; items: AlertItem[]; linkBase: string },
): BuiltAlertEmail {
  const groups = groupByChat(items);
  const sender = soleSender(items);
  return {
    subject: subjectFor(items, sender),
    ...renderLines(bodyLines(envelope, groups, sender, linkBase)),
    fromName: sender ? `"${sender.name} (ClarityPledge)"` : 'ClarityPledge',
    chatIds: [...groups.keys()],
  };
}
