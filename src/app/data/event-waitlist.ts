/**
 * @file event-waitlist.ts
 * @description P1529 D24, P1927: the waiting list of a full event with a limited number of places, for every flow. Joining is
 * not a seat: when a place frees up the first person in line gets it automatically (the server promotes them and emails them).
 * The database writes (join_waiting_list, leave_event_waitlist); a person reads their own row. The host reads the list with
 * get_event_waitlist_public and, for answers and skip reasons, get_event_waitlist_answers.
 */
import { SaidError } from '@/i18n/shown-error';
import { t } from '@lingui/core/macro';
import { supabase } from '@/lib/supabase';
import { guardSeatWrite, isAnonymousRlsDenial, SessionMismatchError } from '@/lib/session-guard';
import { logDbError, throwDbError } from './db-error-logger';
import { invokeEventEmails } from '@/lib/event-emails';
import { clearListReturnCache } from '@/lib/list-return-cache';
import type { RegistrationAnswers } from './registration-answer-model';
import type { MeetingAnswers, MeetingQuestionKey, HighStakesFrequency } from './meeting-question-model';
import { DEFAULT_HIKE_ASKS, normalizeHikeAnswers, type HikeAnswers, type HikeAsks } from './hike-answer-model';

/**
 * 'not_full': a place is free, so the person should register instead. 'registered': they already have a place. 'past': the
 * event is over. 'now_only': a hike's "later" is no longer offered. `{ invalid }`: the meeting form marks that question.
 */
export type WaitlistResult =
  | 'ok' | 'already' | 'registered' | 'not_full' | 'cancelled' | 'not_found' | 'failed' | 'closed' | 'past' | 'now_only'
  | { invalid: MeetingQuestionKey };

const JOIN_RESULTS: readonly string[] = ['ok', 'already', 'registered', 'not_full', 'cancelled', 'not_found', 'closed', 'past', 'now_only'];
const MEETING_HINT_TO_KEY: Record<string, MeetingQuestionKey> = {
  linkedin_required: 'linkedin', linkedin_invalid: 'linkedin', frequency: 'frequency', kinds: 'kinds',
};

/** The answers each flow sends with a join (join_waiting_list's p_answers). A one-tap event sends none. */
export type WaitAnswers = Record<string, unknown>;
export const mastermindWaitAnswers = (a: RegistrationAnswers): WaitAnswers => ({
  participation: a.participation, observer_prep: a.observerPrep, phone: a.phone, hope: a.hope, recording_accepted: a.recordingAccepted,
});
export const meetingWaitAnswers = (a: MeetingAnswers): WaitAnswers => ({
  linkedin: a.linkedin, frequency: a.frequency, kinds: a.kinds, own_meetings: a.own,
});
export function hikeWaitAnswers(answers: HikeAnswers, asks: HikeAsks = DEFAULT_HIKE_ASKS): WaitAnswers {
  const a = normalizeHikeAnswers(answers, asks);
  return { when: a.when, transport: a.transport, free_seats: a.freeSeats, help: a.help, help_other: a.helpOther };
}

/**
 * P1700: whether a refused registration or waiting-list join was the host's removal. Matches only the two messages those
 * paths raise for a removed person (registration trigger; join_event_waitlist), never a bare 42501.
 */
export function isRemovalRefusal(error: { message?: string } | null | undefined): boolean {
  const m = error?.message ?? '';
  return m.includes('registration is closed for you on this event') || m.includes('not authorized for this event');
}

/** P1700: the signed-in caller's own removal status for an event (my_event_removed). Anonymous gets false; an error reads as false. */
export async function getMyEventRemoval(eventId: string): Promise<boolean> {
  const { data, error } = await supabase.rpc('my_event_removed', { p_event: eventId });
  if (error) {
    logDbError('getMyEventRemoval', error);
    return false;
  }
  return data === true;
}

/** P1927: one join for every flow. The server checks the answers as a registration would and keeps the place in line. */
export async function joinWaitingList(slug: string, profileId: string, answers: WaitAnswers = {}): Promise<WaitlistResult> {
  if (!(await guardSeatWrite(profileId))) return 'failed';
  const { data, error, status } = await supabase.rpc('join_waiting_list', { p_slug: slug, p_answers: answers });
  if (isAnonymousRlsDenial(error, status)) throw new SessionMismatchError(profileId);
  if (error) {
    const key = MEETING_HINT_TO_KEY[(error as { hint?: string }).hint ?? ''];
    if (key) return { invalid: key };
    if (isRemovalRefusal(error)) return 'closed';
    logDbError('joinWaitingList', error);
    return 'failed';
  }
  return typeof data === 'string' && JOIN_RESULTS.includes(data) ? (data as WaitlistResult) : 'failed';
}

/** The mastermind's join (its own form's answers). */
export function joinWaitlist(slug: string, profileId: string, answers: RegistrationAnswers): Promise<WaitlistResult> {
  return joinWaitingList(slug, profileId, mastermindWaitAnswers(answers));
}

export async function leaveWaitlist(slug: string): Promise<void> {
  const { error } = await supabase.rpc('leave_event_waitlist', { p_slug: slug });
  if (error) throwDbError('leaveWaitlist', error, 'Could not leave the waiting list');
}

/** A person's own entry: the answers they gave, per flow (null for a flow whose answers it does not hold). */
export interface MyWaitlistEntry {
  mastermind: RegistrationAnswers | null;
  meeting: MeetingAnswers | null;
  hike: HikeAnswers | null;
}

/**
 * This person's own waiting-list entry, or null when they are not on it (the table's policy shows them nobody else's). The
 * answers prefill the form when they change them, or register when a place has opened.
 */
export async function getMyWaitlistEntry(eventId: string, profileId: string): Promise<MyWaitlistEntry | null> {
  const { data, error } = await supabase.from('event_waitlist')
    .select('participation, observer_prep, phone, hope, answers, own_meetings, help_other')
    .eq('event_id', eventId).eq('profile_id', profileId).maybeSingle();
  if (error) throwDbError('getMyWaitlistEntry', error, 'Could not read the waiting list');
  if (!data) return null;
  const a = (data.answers ?? null) as Record<string, unknown> | null;
  return {
    mastermind: data.participation ? {
      participation: data.participation as RegistrationAnswers['participation'],
      observerPrep: (data.observer_prep as RegistrationAnswers['observerPrep']) ?? null,
      phone: data.phone as RegistrationAnswers['phone'],
      hope: (data.hope as string | null) ?? '',
      recordingAccepted: true, // a row exists only after the acceptance
    } : null,
    meeting: a && typeof a.frequency === 'string' ? {
      linkedin: (a.linkedin as string | null) ?? null,
      frequency: a.frequency as HighStakesFrequency,
      kinds: Array.isArray(a.kinds) ? (a.kinds as string[]) : [],
      own: (data.own_meetings as string[] | null) ?? [],
    } : null,
    hike: a && typeof a.when === 'string' ? {
      when: a.when as HikeAnswers['when'],
      transport: (a.transport as HikeAnswers['transport']) ?? null,
      freeSeats: (a.free_seats as number | null) ?? null,
      help: (a.help as HikeAnswers['help']) ?? null,
      helpOther: (data.help_other as string | null) ?? null,
    } : null,
  };
}

/** One person on the waiting list as the event page shows it (no email, no answers). Position 1 joined first. */
export interface WaitlistEntry {
  profileId: string;
  name: string;
  slug: string;
  avatarColor: string;
  avatarUrl: string | null;
  hasPledged: boolean;
  position: number;
}

/** The waiting list for the event page: the host and registered attendees get it, everyone else gets an empty list. */
export async function getWaitlistPublic(eventId: string): Promise<WaitlistEntry[]> {
  const { data, error } = await supabase.rpc('get_event_waitlist_public', { p_event: eventId });
  if (error) throwDbError('getWaitlistPublic', error, 'Could not read the waiting list');
  const rows = (data ?? []) as Array<{
    profile_id: string; name: string; slug: string | null; avatar_color: string | null; avatar_url: string | null;
    has_pledged: boolean | null; position: number;
  }>;
  return rows.map((r) => ({
    profileId: r.profile_id,
    name: r.name,
    slug: r.slug ?? '',
    avatarColor: r.avatar_color ?? '',
    avatarUrl: r.avatar_url,
    hasPledged: r.has_pledged ?? false,
    position: r.position,
  }));
}

/**
 * Host only: registers a person from the waiting list with the answers they gave (host_add_from_waitlist; the limit is not
 * checked, the host decides), then sends the normal confirmation email, as after any registration. The email goes only for a new
 * registration ('ok'); a failed email never fails the add (invokeEventEmails logs and returns).
 */
export async function hostAddFromWaitlist(eventId: string, profileId: string): Promise<'ok' | 'already'> {
  const { data, error } = await supabase.rpc('host_add_from_waitlist', { p_event: eventId, p_user: profileId });
  // A new registration changes the event's attendee list, which the list pages cache (P1364): cleared before any exit.
  clearListReturnCache();
  if (error) {
    // P1927: a refused Add names its reason to the host (the hint the server gives).
    const reason = waitlistReasonText((error as { hint?: string }).hint);
    if (reason) throw new SaidError(reason);
    throwDbError('hostAddFromWaitlist', error, 'Could not add this person');
  }
  if (data === 'ok') void invokeEventEmails('rsvp', eventId, profileId);
  return data === 'already' ? 'already' : 'ok';
}

/**
 * P1927: why the host's Add was refused, or why an automatic promotion passed a person over, in the host's words. Null for a
 * reason this page does not know (the caller then shows its generic text).
 */
export function waitlistReasonText(reason: string | null | undefined): string | null {
  switch (reason) {
    case 'past': return t`This event is over.`;
    case 'cancelled': return t`This event is cancelled.`;
    case 'removed': return t`This person was removed from the event.`;
    case 'missing': return t`This person is no longer on the waiting list.`;
    case 'linkedin_required':
    case 'linkedin_invalid': return t`Their answers no longer fit this event: a LinkedIn profile link is needed.`;
    case 'frequency':
    case 'kinds': return t`Their answers no longer fit this event's questions.`;
    case 'now_only': return t`They chose to introduce themselves later, which is no longer possible.`;
    case 'answers_required':
    case 'answers': return t`They have not answered this event's questions.`;
    default: return null;
  }
}

/** One waiting person's answers and skip reason, for the host only (get_event_waitlist_answers). */
export interface WaitlistHostAnswers {
  meeting: MeetingAnswers | null;
  hike: HikeAnswers | null;
  skipReason: string | null;
}

/** The host's read of the waiting people's answers, keyed by profile id. Never throws to the UI: an error reads as empty. */
export async function getWaitlistAnswersForHost(eventId: string): Promise<Record<string, WaitlistHostAnswers>> {
  const { data, error } = await supabase.rpc('get_event_waitlist_answers', { p_event: eventId });
  if (error) {
    logDbError('getWaitlistAnswersForHost', error);
    return {};
  }
  const out: Record<string, WaitlistHostAnswers> = {};
  for (const r of (data ?? []) as Array<{
    profile_id: string; answers: Record<string, unknown> | null; own_meetings: string[] | null; help_other: string | null;
    skip_reason: string | null;
  }>) {
    const a = r.answers;
    out[r.profile_id] = {
      meeting: a && typeof a.frequency === 'string'
        ? { linkedin: (a.linkedin as string | null) ?? null, frequency: a.frequency as HighStakesFrequency, kinds: Array.isArray(a.kinds) ? (a.kinds as string[]) : [], own: r.own_meetings ?? [] }
        : null,
      hike: a && typeof a.when === 'string'
        ? { when: a.when as HikeAnswers['when'], transport: (a.transport as HikeAnswers['transport']) ?? null, freeSeats: (a.free_seats as number | null) ?? null, help: (a.help as HikeAnswers['help']) ?? null, helpOther: r.help_other }
        : null,
      skipReason: r.skip_reason,
    };
  }
  return out;
}

/** P1927: places left on a limited event, read by its link (a hidden event's registrations are not readable). Null = no limit or unknown. */
export async function getPlacesLeftBySlug(slug: string): Promise<number | null> {
  const { data, error } = await supabase.rpc('get_event_places_left', { p_slug: slug });
  if (error) {
    logDbError('getPlacesLeftBySlug', error);
    return null;
  }
  return typeof data === 'number' ? data : null;
}

/**
 * P1927: after an action that may have freed a place (a cancellation, a removal, a raised or removed limit, a reinstated
 * event), ask for the event's owed "you got a place" emails now rather than at the next 5-minute tick. Never fails the action.
 */
export function sendOwedPromotionEmails(eventId: string): void {
  void invokeEventEmails('promotions', eventId);
}
