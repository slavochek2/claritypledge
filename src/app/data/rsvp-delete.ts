/**
 * @file rsvp-delete.ts
 * @description P1927: taking a registration away, and the one retry its lock order calls for.
 *
 * A person's own cancellation is a direct delete: it locks the registration row, and only then does the promotion trigger
 * lock the event row. The host's removal locks the event row first, then deletes. The same person cancelled and removed
 * at the same moment can therefore deadlock; PostgreSQL aborts one side (40P01), and the page sends that request once
 * more (spec Invariants, "Lock order").
 */
import { supabase } from '@/lib/supabase';
import { clearListReturnCache } from '@/lib/list-return-cache';

const DEADLOCK = '40P01';

/** Runs the request, and once more if the database aborted it as one side of a deadlock. Any other answer is returned as is. */
export async function retryOnDeadlock<T extends { error: { code?: string } | null }>(run: () => PromiseLike<T>): Promise<T> {
  const first = await run();
  return first.error?.code === DEADLOCK ? await run() : first;
}

/** Deletes this person's own registration for the event (RLS: only their own), retried once on a deadlock, and returns the
 *  deleted row's id. The Back cache is cleared after it, success or failure: admission to a canvas follows this row (P1515). */
export async function cancelOwnRsvp(eventId: string, profileId: string) {
  try {
    return await retryOnDeadlock(() => supabase.from('event_rsvps').delete().eq('event_id', eventId).eq('profile_id', profileId).select('id'));
  } finally {
    clearListReturnCache();
  }
}
