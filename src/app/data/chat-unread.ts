/**
 * @file chat-unread.ts
 * @description P1711 D26: the ONE rule for whether a new message counts as unread in the browser's live count.
 * It mirrors get_my_chats' `system_kind IS DISTINCT FROM 'call'` (migration 20261125112703): a person's own
 * message never counts, and a 'call' line (an answered, declined or ended call) never counts; 'call_unread' does.
 */
import type { ChatSystemKind } from './chat-snapshot';

export function countsAsUnread(m: { authorId: string | null; systemKind?: ChatSystemKind | null }, viewerId: string | null): boolean {
  if (viewerId !== null && m.authorId === viewerId) return false;
  return m.systemKind !== 'call';
}
