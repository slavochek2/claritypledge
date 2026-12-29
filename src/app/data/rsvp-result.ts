/**
 * @file rsvp-result.ts
 * @description P1927: what a one-tap registration answered. The database enforces the limit for every flow (the seat
 * trigger raises 'this event is full' with HINT 'full', host excluded), so the services no longer count places
 * themselves: they map the server's answer here. 'already' replaces the old `false` for a duplicate (23505).
 */
import { isRemovalRefusal } from './event-waitlist';

export type RsvpResult = 'ok' | 'already' | 'full' | 'cancelled' | 'closed' | 'not_found' | 'failed';

/** True for the two results that mean the person holds a place now. */
export const isSeated = (r: RsvpResult): boolean => r === 'ok' || r === 'already';

/** The seat trigger's full refusal (P1927), matched on its hint first, its message as the fallback. */
export function isFullRefusal(error: { message?: string; hint?: string } | null | undefined): boolean {
  return error?.hint === 'full' || (error?.message ?? '').includes('this event is full'); // i18n-ignore: the server's own message, matched
}

/** Maps an insert's or RPC's error to a result. Never called for an anonymous RLS denial (the caller throws first). */
export function rsvpErrorResult(error: { code?: string; message?: string; hint?: string }): RsvpResult {
  if (error.code === '23505') return 'already';
  if (isFullRefusal(error)) return 'full';
  if (isRemovalRefusal(error)) return 'closed';
  return 'failed';
}
