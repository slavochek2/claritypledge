/**
 * @file unseen-mentions.ts
 * @description P1521: the viewer's unseen tags as the chat list holds them. Pure.
 */
import type { ChatMessageEvent, ChatSummary, UnseenMention } from '@/app/data/chat-service';

/** The list rows with their unseen tags. `tags` null (the read failed): what the list showed before stays. */
export function listTags(rows: ChatSummary[], tags: Map<string, UnseenMention[]> | null, before: ChatSummary[]): ChatSummary[] {
  return rows.map((c) => {
    const unseenMentions = tags ? tags.get(c.conversationId) : before.find((b) => b.conversationId === c.conversationId)?.unseenMentions;
    if (unseenMentions?.length) return { ...c, unseenMentions };
    return c.unseenMentions ? { ...c, unseenMentions: undefined } : c;
  });
}

/** Whether a thread message's event can change the viewer's markers: it tags them, or a message that tagged them changed. */
export function listMentions(event: ChatMessageEvent, me: string, chats: ChatSummary[]): boolean {
  const m = event.message;
  if (m.authorId !== me && m.mentions?.some((x) => x.id === me)) return true;
  return event.type === 'UPDATE' && chats.some((c) => c.unseenMentions?.some((u) => u.messageId === m.id));
}

/** Where opening a chat's row goes when every unseen tag is inside a thread: the oldest of them, in its thread. */
export function threadTagToOpen(chat: Pick<ChatSummary, 'unseenMentions'>): { rootId: string; messageId: string } | undefined {
  const tags = chat.unseenMentions ?? [];
  const [first] = tags;
  return first?.threadRootId && tags.every((t) => t.threadRootId) ? { rootId: first.threadRootId, messageId: first.messageId } : undefined;
}
