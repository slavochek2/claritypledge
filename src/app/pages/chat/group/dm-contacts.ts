/**
 * @file dm-contacts.ts
 * @description P1800: the people you already have a direct chat with, as picker rows, merged with search results.
 */
import type { ChatPerson, ChatSummary } from '@/app/data/chat-service';
import type { HandleSearchState, PeopleSearchState } from '../use-new-message-search';

/** A person in the group picker; handle is set when they were found by an exact @handle (P1751 handle-bound add). */
export type Chosen = ChatPerson & { handle: string | null };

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

export function duplicateNameCounts(people: ChatPerson[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const p of people) {
    const key = p.name.trim().toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/**
 * The group picker's list: DM contacts merged with people search, the exact @handle hit first, minus hidden ids;
 * a subtitle that adds @handle when two rows share a name; and whether the search is still loading or failed.
 */
export function pickerRows(contacts: ChatPerson[], peopleState: PeopleSearchState, handleState: HandleSearchState, hidden: ReadonlySet<string>, q: string) {
  const handleHit = handleState.status === 'ready' ? handleState.hit : null;
  const people = mergePeople(contacts, peopleState.status === 'ready' ? peopleState.people : [], hidden);
  // An exact @handle hit keeps its handle even when search also found that person (the handle-bound add, P1751).
  const rows: Chosen[] = people.map((p) => ({ ...p, handle: handleHit && handleHit.id === p.id ? handleHit.slug : null }));
  if (handleHit && !hidden.has(handleHit.id) && !people.some((p) => p.id === handleHit.id)) {
    rows.unshift({ id: handleHit.id, name: handleHit.name, slug: handleHit.slug, avatarUrl: handleHit.avatarUrl, avatarColor: handleHit.avatarColor, shared: `@${handleHit.slug}`, dmConversationId: null, handle: handleHit.slug });
  }
  const counts = duplicateNameCounts(rows);
  const subtitle = (p: Chosen) => ((counts.get(p.name.trim().toLowerCase()) ?? 0) > 1 && p.slug && !p.shared.includes(`@${p.slug}`) ? [p.shared, `@${p.slug}`].filter(Boolean).join(' · ') : p.shared);
  const failed = peopleState.status === 'error' || (handleState.status === 'error' && handleState.forQuery === q);
  const loading = peopleState.status === 'loading' || handleState.status === 'loading';
  return { rows, subtitle, failed, loading };
}
