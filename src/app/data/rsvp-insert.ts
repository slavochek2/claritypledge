/**
 * @file rsvp-insert.ts
 * @description P1927: the one-tap seat insert shared by api.ts and events-service-real.ts. The database enforces the
 * limit (host excluded); this inserts the person's own row and maps the answer (rsvp-result.ts).
 */
import { supabase } from '@/lib/supabase';
import { clearListReturnCache } from '@/lib/list-return-cache';
import { guardSeatWrite, isAnonymousRlsDenial, SessionMismatchError } from '@/lib/session-guard';
import { logDbError } from './db-error-logger';
import { rsvpErrorResult, type RsvpResult } from './rsvp-result';

/**
 * Inserts `profileId`'s seat. P1441: never inserts as anyone else (an anonymous insert fails RLS and would read as
 * "event full"); the caller turns SessionMismatchError into "please sign in again". P897: the expected answers
 * (duplicate, full, removed) stay out of Sentry; only an unknown error is reported.
 */
export async function insertOwnRsvp(eventId: string, profileId: string, logLabel: string): Promise<RsvpResult> {
  if (!(await guardSeatWrite(profileId))) return 'failed';
  let inserted;
  try {
    inserted = await supabase.from('event_rsvps').insert({ event_id: eventId, profile_id: profileId });
  } finally {
    clearListReturnCache(); // P1515: admission to a canvas follows this row; Back must not serve a canvas read under the old one (success or failure)
  }
  const { error, status } = inserted;
  if (isAnonymousRlsDenial(error, status)) throw new SessionMismatchError(profileId);
  if (error) {
    const result = rsvpErrorResult(error);
    if (result === 'failed') logDbError(logLabel, error);
    return result;
  }
  return 'ok';
}
