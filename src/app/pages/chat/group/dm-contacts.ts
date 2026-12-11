/**
 * @file dm-contacts.ts
 * @description P1800: the people you already have a direct chat with, as picker rows, merged with search results.
 */
import type { ChatPerson, ChatSummary } from '@/app/data/chat-service';

/** DM partners from the chat list (list order = most recent first); erased accounts (other.id null) and blocked chats (canSend false, either side) are skipped. */
export function dmContacts(chats: ChatSummary[]): ChatPerson[] {
  const out: ChatPerson[] = [];
  const seen = new Set<string>();
  for (const c of chats) {
    const o = c.kind === 'dm' ? c.other : null;
    if (!o || !o.id || !c.canSend || seen.has(o.id)) continue;
    seen.add(o.id);
    out.push({ id: o.id, name: o.name, slug: o.slug, avatarUrl: o.avatarUrl, avatarColor: o.avatarColor, shared: '', dmConversationId: c.conversationId });
  }
  return out;
}

/** Contacts matching the query (name, or slug when it starts with @); all of them for an empty query. */
export function filterContacts(contacts: ChatPerson[], query: string): ChatPerson[] {
  const q = query.trim().toLowerCase();
  if (!q) return contacts;
  if (q.startsWith('@')) {
    const s = q.slice(1);
    return contacts.filter((p) => (p.slug ?? '').toLowerCase().includes(s));
  }
  return contacts.filter((p) => p.name.toLowerCase().includes(q));
}

/** Contacts first, then search hits; deduped by id with the search hit winning; hidden ids removed. */
export function mergePeople(contacts: ChatPerson[], found: ChatPerson[], hidden: ReadonlySet<string>): ChatPerson[] {
  const foundIds = new Set(found.map((p) => p.id));
  return [...contacts.filter((p) => !foundIds.has(p.id)), ...found].filter((p) => !hidden.has(p.id));
}
