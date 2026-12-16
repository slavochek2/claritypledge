/**
 * @file meeting-registration.ts
 * @description P1819: registering for an event that asks the meeting questions. The server takes the answers, the LinkedIn
 * (written to the profile only when it has none) and the seat in one transaction (register_with_meeting_answers), and refuses
 * a seat without the answers on every other path. Mirrors registerForHike. Also the two reads: whether the caller's own
 * profile has a LinkedIn (a boolean, never the URL), and the host's read of every registrant's answers.
 */
import { supabase } from '@/lib/supabase';
import { clearListReturnCache } from '@/lib/list-return-cache';
import { invokeEventEmails } from '@/lib/event-emails';
import { guardSeatWrite, isAnonymousRlsDenial, SessionMismatchError } from '@/lib/session-guard';
import { logDbError } from './db-error-logger';
import { isRemovalRefusal } from './event-waitlist';
import type { HighStakesFrequency, HostingFrequency, MeetingAnswers, MeetingQuestionKey } from './meeting-question-model';

export type MeetingRegisterResult =
  | 'ok' | 'already' | 'full' | 'cancelled' | 'not_found' | 'closed' | 'failed'
  /** The server refused one answer; the form marks that question. */
  | { invalid: MeetingQuestionKey };

const RESULTS: readonly string[] = ['ok', 'already', 'full', 'cancelled', 'not_found'];
const HINT_TO_KEY: Record<string, MeetingQuestionKey> = {
  linkedin_required: 'linkedin', linkedin_invalid: 'linkedin', frequency: 'frequency', kinds: 'kinds',
};

export async function registerWithMeetingAnswers(
  event: { id: string; slug: string },
  profileId: string,
  answers: MeetingAnswers,
): Promise<MeetingRegisterResult> {
  if (!(await guardSeatWrite(profileId))) return 'failed';
  let result;
  try {
    result = await supabase.rpc('register_with_meeting_answers', {
      p_slug: event.slug,
      p_linkedin: answers.linkedin,
      p_frequency: answers.frequency,
      p_kinds: answers.kinds,
      p_own_meetings: answers.own,
    });
  } finally {
    clearListReturnCache();
  }
  const { data, error, status } = result;
  if (isAnonymousRlsDenial(error, status)) throw new SessionMismatchError(profileId);
  if (error) {
    const key = HINT_TO_KEY[(error as { hint?: string }).hint ?? ''];
    if (key) return { invalid: key };
    if (isRemovalRefusal(error)) return 'closed';
    logDbError('registerWithMeetingAnswers', error);
    return 'failed';
  }
  if (typeof data !== 'string' || !RESULTS.includes(data)) return 'failed';
  if (data === 'ok') invokeEventEmails('rsvp', event.id, profileId);
  return data as MeetingRegisterResult;
}

/** Does the signed-in person's own profile have a LinkedIn URL? On error, false: the form then asks, and the server ignores the answer when the profile already has one. */
export async function myProfileHasLinkedin(): Promise<boolean> {
  const { data, error } = await supabase.rpc('my_profile_has_linkedin');
  if (error) {
    logDbError('myProfileHasLinkedin', error);
    return false;
  }
  return data === true;
}

export interface MeetingAnswerRow {
  profileId: string;
  linkedinUrl: string;
  /** The older values answer P1819's question about all meetings. */
  frequency: HighStakesFrequency | HostingFrequency;
  kinds: string[];
  own: string[];
}

/** The host's read (RLS: own row or the event's host). Never throws to the UI. */
export async function getMeetingAnswersForHost(eventId: string): Promise<MeetingAnswerRow[]> {
  const { data, error } = await supabase
    .from('event_meeting_answers')
    .select('profile_id, linkedin_url, hosting_frequency, meeting_kinds, own_meetings')
    .eq('event_id', eventId);
  if (error) {
    logDbError('getMeetingAnswersForHost', error, { eventId });
    return [];
  }
  return ((data ?? []) as Array<{ profile_id: string; linkedin_url: string; hosting_frequency: MeetingAnswerRow['frequency']; meeting_kinds: string[]; own_meetings: string[] }>)
    .map((r) => ({ profileId: r.profile_id, linkedinUrl: r.linkedin_url, frequency: r.hosting_frequency, kinds: r.meeting_kinds ?? [], own: r.own_meetings ?? [] }));
}
