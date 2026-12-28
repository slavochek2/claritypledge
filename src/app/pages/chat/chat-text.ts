/**
 * @file chat-text.ts
 * @description P1512: the sentences the chat shows for a message and for a failure. Pure.
 */
import { follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
import type { ChatMessage } from '@/app/data/chat-mappers';
import { CALL_LINE_COPY } from './call/call-line-copy';
import { isCallSystemKind } from './call/call-line';
import { isListeningRoundSystemKind } from '@/app/data/call-listening-game';

/** A message that carries an attachment of a kind not known here (a quote's summary; P1631: a card in a Clarify's copy of a thread). */
export let ATTACHMENT_LABEL = follow(() => t`An attachment`, (words) => { ATTACHMENT_LABEL = words; });

/** One line for a quote bar or a forward preview. */
export function messageSummary(m: Pick<ChatMessage, 'body' | 'isDeleted' | 'attachmentKind' | 'kind' | 'audio'> & { systemKind?: string | null }): string {
  if (m.isDeleted) return t`Message deleted`;
  // A call line's body is JSON: never shown raw (it cannot be quoted or forwarded, this is the backstop).
  if (isCallSystemKind(m.systemKind)) return CALL_LINE_COPY.neutral;
  if (isListeningRoundSystemKind(m.systemKind)) return t`Listening round`;
  if (m.body) return m.body;
  if (m.audio) return t`Voice message`;
  if (m.attachmentKind) return { point: t`A point`, story: t`A story`, letter: t`A letter`, canvas: t`A canvas`, canvas_version: t`A canvas` }[m.attachmentKind] ?? ATTACHMENT_LABEL;
  return m.kind === 'message' ? '' : t`Forwarded message`;
}

/** Turns the RPCs' "chat: …" errors into a sentence for a toast or an inline notice. */
export function chatErrorText(error: unknown, fallback = t`Something went wrong. Try again.`): string {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  const m = /chat: ([^"]+?)(?:["\n]|$)/.exec(raw) ?? /: (cannot message this person|conversation not available)/.exec(raw);
  const reason = m?.[1]?.trim() ?? '';
  if (/cannot message this person|cannot start a conversation/.test(reason)) return t`You cannot message this person.`;
  if (/no longer available/.test(reason)) return t`This person is no longer available.`;
  if (/too many new conversations/.test(reason)) return t`You have started too many new conversations today. Try again tomorrow.`;
  // P1946
  if (/call already requested/.test(reason)) return t`You already asked in the last 7 days.`;
  if (/call can only be requested/.test(reason)) return t`You can't ask for a call in this chat.`;
  if (/call request too long/.test(reason)) return t`That is too long (200 characters at most).`;
  if (/message too long/.test(reason)) return t`That message is too long (4,000 characters at most).`;
  if (/not available|not found/.test(reason)) return t`That is no longer available.`;
  if (/offline|fetch|network/i.test(raw)) return t`You seem to be offline. Try again when you are back.`;
  return fallback;
}
