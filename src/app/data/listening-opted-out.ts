/**
 * @file listening-opted-out.ts
 * @description P1857 round 3, D40: who said no to listening rounds (the principle screen's Opt out), so a picture can say
 * "Opted out" rather than "Undecided". A chat call reads its no answers from chat_listening_optins (the same rows, and the
 * same member check, as the yes answers); an event call reads them through lg_get_opted_out_users, which applies the
 * event's precedence (the room member's answer, else the preparation's).
 */
import { supabase } from '@/lib/supabase';

type Rows = { data: unknown; error: { message: string } | null };
interface OptOutDb {
  from: (table: string) => { select: (cols: string) => { eq: (c: string, v: unknown) => { eq: (c: string, v: unknown) => { limit: (n: number) => PromiseLike<Rows> } } } };
  rpc: (fn: string, params: Record<string, unknown>) => PromiseLike<Rows>;
}
const db = supabase as unknown as OptOutDb;

const idsOf = (data: unknown) => new Set(((data ?? []) as { user_id: string }[]).map((r) => r.user_id).filter(Boolean));

/** Everyone in this chat who said no (current members only: leaving clears it, as for the yes answers). */
export async function getChatOptedOutUserIds(conversationId: string): Promise<Set<string>> {
  const { data, error } = await db.from('chat_listening_optins').select('user_id').eq('conversation_id', conversationId).eq('opted_in', false).limit(1000);
  if (error) throw new Error(error.message);
  return idsOf(data);
}

/** Everyone at this event who said no. */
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

/** A Realtime row of an answer: a no adds the person, a yes takes them out. A null answer changes nothing: an event room
 *  member's empty answer falls back to their preparation's, which only the next read knows. */
export function applyOptOutPatch(prev: ReadonlySet<string>, row: { profile_id?: unknown; opted_in?: unknown } | null | undefined): ReadonlySet<string> {
  if (!row || typeof row.profile_id !== 'string' || typeof row.opted_in !== 'boolean') return prev;
  const no = row.opted_in === false;
  if (no === prev.has(row.profile_id)) return prev;
  const next = new Set(prev);
  if (no) next.add(row.profile_id);
  else next.delete(row.profile_id);
  return next;
}
