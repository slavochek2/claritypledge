/**
 * P1603: registering for a HIDDEN event. A direct insert into event_rsvps is refused by the database for a hidden event
 * (an id the visitor happened to see must not be a way in); the only door is rsvp_to_event_by_slug, which takes the link
 * itself as proof and keeps every check the direct path has (signed in, not cancelled, capacity, removed people, the
 * server-stamped time). So this needs the slug the RSVP was offered on, and returns 'not_found' without it.
 */
import { supabase } from '@/lib/supabase';
import { clearListReturnCache } from '@/lib/list-return-cache';
import { invokeEventEmails } from '@/lib/event-emails';
import { guardSeatWrite, isAnonymousRlsDenial, SessionMismatchError } from '@/lib/session-guard';
import { logDbError } from './db-error-logger';
import { rsvpErrorResult, type RsvpResult } from './rsvp-result';

/** The answers rsvp_to_event_by_slug returns (a removal is an error, mapped to 'closed'). */
const HIDDEN_RESULTS = ['ok', 'already', 'full', 'cancelled', 'not_found'] as const;

/** P1927: the link door's answer, typed like the direct path's (rsvp-result.ts). Throws SessionMismatchError exactly where
 *  the direct path does. `sendEmails`: the manual path sends the confirmation. */
export async function rsvpToHiddenEvent(eventId: string, profileId: string, slug: string | undefined, sendEmails: boolean): Promise<RsvpResult> {
  if (!slug) return 'not_found';
  if (!(await guardSeatWrite(profileId))) return 'failed';
  let result;
  try {
    result = await supabase.rpc('rsvp_to_event_by_slug', { p_slug: slug });
  } finally {
    clearListReturnCache(); // admission to a canvas follows the RSVP row, as for a direct insert
  }
  const { data, error, status } = result;
  if (isAnonymousRlsDenial(error, status)) throw new SessionMismatchError(profileId);
  if (error) {
    const mapped = rsvpErrorResult(error);
    if (mapped === 'failed') logDbError('rsvpToHiddenEvent', error);
    return mapped;
  }
  if (data === 'ok' && sendEmails) invokeEventEmails('rsvp', eventId, profileId);
  return typeof data === 'string' && (HIDDEN_RESULTS as readonly string[]).includes(data) ? (data as RsvpResult) : 'failed';
}
