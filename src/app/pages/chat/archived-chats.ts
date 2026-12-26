import type { ChatSummary } from '@/app/data/chat-mappers';
import { isChatVisibleInList, sortByActivity } from './chat-view-model';

/** P1929: the Archived page: every archived chat, whatever tab it would be in, newest activity first. */
export function archivedChats(chats: ChatSummary[], now: Date = new Date()): ChatSummary[] {
  return sortByActivity(chats.filter((c) => c.archived && isChatVisibleInList(c, now)));
}
