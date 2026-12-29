/**
 * @file chat-preview.ts
 * @description P1592: the chat-list preview line. A system post (a round thread's title) has no
 * author, so it reads as its title alone: no "Deleted user: …" prefix. Everything else, including
 * a transcription line (an ordinary "Anna: …"), keeps the existing rule.
 */
import { t } from '@lingui/core/macro';
import type { ChatSearchHit, ChatSummary } from '@/app/data/chat-service';
import { storedGroupEvent } from '@/app/data/stored-words';
import { previewLine } from './chat-view-model';
import { callPreviewText, isCallSystemKind } from './call/call-line';
import { isRemovedRoundLine } from '@/app/data/call-listening-types';
import { isListeningRoundSystemKind } from '@/app/data/call-listening-game';
import { listeningRoundPreviewText } from '@/app/data/call-listening-preview';

export function listPreview(chat: ChatSummary, viewerId: string | null): { prefix: string; text: string } {
  const last = chat.lastMessage;
  // P1711 D26: a call line reads in the reader's wording, never as its JSON body.
  if (last && isCallSystemKind(last.systemKind) && !last.isDeleted) {
    return { prefix: '', text: callPreviewText(last.body, { viewerIsAuthor: !!viewerId && last.authorId === viewerId, authorName: last.authorName }) };
  }
  if (last && isRemovedRoundLine(last)) return { prefix: '', text: '' }; // P1774: until the list refetches
  if (last && isListeningRoundSystemKind(last.systemKind) && !last.isDeleted) {
    return { prefix: '', text: listeningRoundPreviewText(last.body, last.authorName) };
  }
  if (last && last.systemKind && !last.isDeleted) return { prefix: '', text: last.systemKind === 'circle_event' ? storedGroupEvent(last.body ?? '') : last.body ?? '' };
  return previewLine(chat, viewerId);
}

/**
 * The line above a message search hit: "<author> · <chat>". A hit with no author is a system post
 * (a round thread's title): an erased account's messages lose their body, so they are never found
 * by text. It reads as the chat alone, never "Deleted user". (search_my_messages does not return
 * system_kind, so "no author and a body" is the signal.)
 */
export function searchHitHeading(hit: Pick<ChatSearchHit, 'authorId' | 'authorName'>, chat: string): string {
  if (!hit.authorId && !hit.authorName) return chat;
  return `${hit.authorName ?? t`Deleted user`} · ${chat}`;
}
