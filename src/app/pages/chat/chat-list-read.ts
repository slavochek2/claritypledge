/**
 * @file chat-list-read.ts
 * @description The chat list's read (rows and the viewer's unseen tags together) and the local changes laid over it.
 * Moved out of chat-provider.tsx (P1521).
 */
import { getMyChats, getUnseenMentions, type ChatSummary, type UnseenMention } from '@/app/data/chat-service';
import { LIST_READ_TIMEOUT_MS, TAGS_READ_TIMEOUT_MS } from './chat-timing';

/** A change already shown in the list while its write is under way. */
export interface Override {
  archived?: boolean;
  manualUnread?: boolean;
  read?: boolean;
  /** P1521: tags in this thread (or 'all' threads) just seen. */
  threadSeen?: string;
}

export function applyOverrides(rows: ChatSummary[], overrides: ReadonlyMap<string, Override>): ChatSummary[] {
  return rows.map((c) => {
    const o = overrides.get(c.conversationId);
    if (!o) return c;
    return {
      ...c,
      ...(o.archived !== undefined ? { archived: o.archived } : {}),
      ...(o.manualUnread !== undefined ? { manualUnread: o.manualUnread } : {}),
      ...(o.read ? { unreadCount: 0, manualUnread: false } : {}),
      ...(c.unseenMentions && (o.read || o.threadSeen)
        ? { unseenMentions: c.unseenMentions.filter((m) => (m.threadRootId ? o.threadSeen !== 'all' && o.threadSeen !== m.threadRootId : !o.read)) }
        : {}),
    };
  });
}

type Tags = Map<string, UnseenMention[]>;

/**
 * `tags` is null when they were not read (hidden tab), failed, or are slow: the markers shown then stay. A slow read never holds
 * back the list: `late` is its answer still to come.
 */
export async function readChatList(): Promise<{ rows: ChatSummary[]; tags: Tags | null; late?: Promise<Tags | null> }> {
  // Not in a hidden tab: coming back to it reads the list again.
  const reading: Promise<Tags | null> = document.visibilityState === 'hidden' ? Promise.resolve(null) : getUnseenMentions().catch(() => null);
  const timeout = new Promise<'slow'>((resolve) => setTimeout(() => resolve('slow'), TAGS_READ_TIMEOUT_MS));
  const [rows, tags] = await Promise.race([
    Promise.all([getMyChats(), Promise.race([reading, timeout])]),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('chat list read timed out')), LIST_READ_TIMEOUT_MS)),
  ]);
  return tags === 'slow' ? { rows, tags: null, late: reading } : { rows, tags };
}
