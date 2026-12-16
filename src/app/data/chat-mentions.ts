/**
 * @file chat-mentions.ts
 * @description P1521: the people tagged in a message, as the database writes them. Pure.
 */

/** P1521: one person tagged in a message's body; `at` is where their "@" sits, counted in characters (code points). */
export interface ChatMention {
  id: string;
  name: string;
  at: number;
}

/** P1521: a tag of the signed-in person that they have not seen yet. */
export interface UnseenMention {
  messageId: string;
  /** Set when the tag is inside a thread: opening the thread, not the chat, sees it. */
  threadRootId: string | null;
}

/** The stored tags; anything else in the column is read as no tags. */
export function mapMentions(value: unknown): ChatMention[] | null {
  if (!Array.isArray(value)) return null;
  const list = value.filter(
    (x): x is ChatMention => typeof x?.id === 'string' && typeof x.name === 'string' && Number.isInteger(x.at) && x.at >= 0,
  );
  return list.length ? list.map(({ id, name, at }) => ({ id, name, at })) : null;
}
