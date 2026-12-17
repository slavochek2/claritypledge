/**
 * @file listening-opted-out.ts
 * @description P1857 round 3, D40: who said no to listening rounds (the principle screen's Opt out), so a picture can say
 * "Opted out" rather than "Undecided". A chat call reads its no answers from chat_listening_optins (the same rows, and the
 * same member check, as the yes answers); an event call reads them through lg_get_opted_out_users, which returns room
 * members only: the room roster is public (P1114), a preparation's answer is not (P1336), so a person who said no only in
 * their preparation reads "Undecided".
 *
 * Known limit (chat): leaving a group or circle turns a yes into a no on the server (P1748, P1800), so a person who left
 * and was added again reads "Opted out" until they answer again.
 */
import { supabase } from '@/lib/supabase';

type Rows = { data: unknown; error: { message: string } | null };
interface OptOutDb {
  from: (table: string) => { select: (cols: string) => { eq: (c: string, v: unknown) => { eq: (c: string, v: unknown) => { limit: (n: number) => PromiseLike<Rows> } } } };
  rpc: (fn: string, params: Record<string, unknown>) => PromiseLike<Rows>;
}
const db = supabase as unknown as OptOutDb;

const idsOf = (data: unknown) => new Set(((data ?? []) as { user_id: string }[]).map((r) => r.user_id).filter(Boolean));

/** Everyone in this chat with a no answer (the members' read rule; a left member's yes became a no, see above). The call
 *  shows only the people in it, so only their rows matter; a chat has far fewer than 1000 members. */
export async function getChatOptedOutUserIds(conversationId: string): Promise<Set<string>> {
  const { data, error } = await db.from('chat_listening_optins').select('user_id').eq('conversation_id', conversationId).eq('opted_in', false).limit(1000);
  if (error) throw new Error(error.message);
  return idsOf(data);
}

/** Everyone in this event's room who said no. */
export async function getEventOptedOutUserIds(eventId: string): Promise<Set<string>> {
  const { data, error } = await db.rpc('lg_get_opted_out_users', { p_event_id: eventId });
  if (error) throw new Error(error.message);
  return idsOf(data);
}

/**
 * A read that must never stop the roster: on any failure (an old server, a mock without it) the no answers are unknown,
 * and the pictures say "Undecided" for them.
 */
export async function optedOutOrNone(read: () => Promise<Set<string>>): Promise<Set<string>> {
  try {
    return await read();
  } catch (err) {
    console.error('[listening-opted-out] read failed:', err);
    return new Set();
  }
}

/** A Realtime row of an answer: a no adds the person; a yes, or an answer reset to none (reset_room_answer), takes them
 *  out. */
export function applyOptOutPatch(prev: ReadonlySet<string>, row: { profile_id?: unknown; opted_in?: unknown } | null | undefined): ReadonlySet<string> {
  if (!row || typeof row.profile_id !== 'string' || (typeof row.opted_in !== 'boolean' && row.opted_in !== null)) return prev;
  const no = row.opted_in === false;
  if (no === prev.has(row.profile_id)) return prev;
  const next = new Set(prev);
  if (no) next.add(row.profile_id);
  else next.delete(row.profile_id);
  return next;
}
