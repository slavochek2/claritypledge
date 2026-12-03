/**
 * @file round-line-left.ts
 * @description P1774: did the newest line only leave (its round was cancelled), with nothing new arriving?
 * Then the message list keeps the reader's place instead of treating the line above it as a new message.
 */
import type { ChatMessage } from '@/app/data/chat-service';
import { isRemovedRoundLine } from '@/app/data/call-listening-types';
import { compareMessages } from './chat-view-model';

/** `all` still holds the removed line; `tail` is the newest message shown now. */
function onlyRoundLineLeft(all: readonly ChatMessage[], lastShownId: string | null, tail: ChatMessage | undefined): boolean {
  const left = all.find((m) => m.id === lastShownId);
  if (!left || 'localId' in left || !isRemovedRoundLine(left)) return false;
  return !tail || (!('localId' in tail) && compareMessages(tail, left) < 0);
}

/** What a changed newest message means: follow it to the bottom, count it as new, uncount a line that left, or nothing. */
export function tailChange(all: readonly ChatMessage[], lastShownId: string | null, tail: ChatMessage | undefined, viewerId: string | null, stick: boolean): 'follow' | 'count' | 'uncount' | 'none' {
  if (stick) return 'follow';
  if (onlyRoundLineLeft(all, lastShownId, tail)) return 'uncount';
  if (!tail) return 'none';
  if (tail.authorId === viewerId) return 'follow';
  return 'localId' in tail ? 'none' : 'count';
}
