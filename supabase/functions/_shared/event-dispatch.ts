/**
 * Reminder dispatch for one RSVP — the per-row half of dispatch-event-emails.
 *
 * P1425: moved out of dispatch-event-emails/index.ts so it can be exercised by a test (index.ts
 * calls serve() on import). Two changes ride with the move, both from the 2026-10-03 incident in
 * which one attendee received the same reminder 13 times:
 *
 *   1. Every claim and write-back goes through `setMessageIds` — a per-key compare-and-set in the
 *      database — instead of spreading the row's `mailgun_message_ids` as read at query time and
 *      writing the whole object back. The feedback claim used to be built from the PRE-reminder
 *      read, so it erased the reminder id the reminder dispatch had just stored, and the next tick
 *      sent the reminder again.
 *   2. `dueKinds` dispatches a kind only when ITS OWN scheduled time is inside the window. The
 *      query matches a row if ANY kind is due; the old per-row check then sent feedback whenever it
 *      was unsent, including > 72h ahead, where Mailgun rejects `o:deliverytime`. Each rejection
 *      went through the same erasing write, which is what turned one duplicate into thirteen.
 *
 * P1771: the after-event feedback email is gone. A stored feedback_scheduled_at never causes a send.
 */
import { markStoppedBeforeClaim, withdrawIfStopped } from './email-stop-apply.ts';
import { STOPPED_MARKER, stopState } from './email-stops.ts';
import {
  buildReminder,
  EMAIL_STOP_UNKNOWN,
  EMAIL_STOPPED,
  logEmailSend,
  sendEmail,
  type EventRow,
  type ReminderPrep,
  type SupabaseClient,
} from './email-helpers.ts';
import { withHikeArrival } from './hike-arrival-email.ts';
import { choseToObserve, isHike, loadGroupChatUrl, loadHikeAnswers, withHikeBlock, withPreparationOffered, withSeriesBlock } from './series-email-block.ts';
import { mintEmailLink } from './event-links.ts';
import { claimMessage, writeBackMessage } from './rsvp-message-ids.ts';

// Tolerated delta between stored *_scheduled_at and expected time (spec security review).
const MAX_TIME_DRIFT_MS = 30 * 60 * 1000; // 30 minutes

// A PENDING claim older than this is treated as stuck and taken over (after the send-log check).
// P1425: was 7h (P947, when the cron ran every 6h). With a 30-min cron a claim made within 7h of
// its own deadline could never recover. A live claim lasts one function invocation — bounded by
// the edge runtime's wall-clock limit, minutes at most — so 20 min cannot take over a live one.
export const STUCK_PENDING_THRESHOLD_MS = 20 * 60 * 1000;

/** Mailgun EU rejects an `o:deliverytime` further ahead than this. */
export const DISPATCH_WINDOW_MS = 72 * 60 * 60 * 1000;

export interface RsvpRow {
  id: string;
  event_id: string;
  profile_id: string | null;
  reminder_scheduled_at: string | null;
  reminder_attempted_at: string | null;
  mailgun_message_ids: Record<string, string> | null;
  profiles: { email: string; name: string | null } | null;
  events: EventRow & { status: string; host_id: string | null };
}

/**
 * Why a dispatch reports an outcome instead of returning void: the cron's `dispatched` counts emails
 * Mailgun accepted rather than rows handed over, and a skip says why (P1256, P1425).
 */
export type DispatchOutcome =
  | 'sent'
  | 'failed:mailgun'
  | 'skipped:no-email'
  | 'skipped:not-scheduled'
  | 'skipped:time-drift'
  | 'skipped:already-claimed'
  | 'skipped:already-sent' // a stuck claim whose send WAS recorded: id repaired, nothing re-sent
  | 'skipped:stopped' // P1815: the person stopped this kind; STOPPED marker left, nothing (or the queued email withdrawn)
  | 'error:db' // the claim RPC or send-log read failed — counted as an error, never as a skip
  | 'error:writeback' // SENT, but the id could not be stored; the stuck path repairs it from the log
  | 'error:threw';

export function isStuckPending(attemptedAt: string | null, now: Date = new Date()): boolean {
  if (!attemptedAt) return false;
  return now.getTime() - new Date(attemptedAt).getTime() > STUCK_PENDING_THRESHOLD_MS;
}

function withinDrift(stored: string, expected: Date): boolean {
  return Math.abs(new Date(stored).getTime() - expected.getTime()) <= MAX_TIME_DRIFT_MS;
}

/**
 * P1425: which kinds THIS row should send on THIS tick. A kind is due only when its own scheduled
 * time is in (now, windowEnd] and it is unsent (or its claim is stuck). Pure.
 */
export function dueKinds(
  rsvp: Omit<RsvpRow, 'id' | 'event_id' | 'profile_id' | 'profiles' | 'events'>,
  now: Date,
  windowEnd: Date = new Date(now.getTime() + DISPATCH_WINDOW_MS),
): { reminder: boolean } {
  const ids = rsvp.mailgun_message_ids ?? {};
  const inWindow = (t: string | null) => {
    if (!t) return false;
    const ms = new Date(t).getTime();
    return ms > now.getTime() && ms <= windowEnd.getTime();
  };
  const unsent = (v: string | undefined, attemptedAt: string | null) =>
    v == null || (v === 'PENDING' && isStuckPending(attemptedAt, now));
  return {
    reminder: inWindow(rsvp.reminder_scheduled_at) && unsent(ids.reminder, rsvp.reminder_attempted_at),
  };
}

/** P1380: this person's preparation state for the reminder, and the link to finish it. A failed read degrades to no prep. */
async function readReminderPrep(
  supabase: SupabaseClient,
  rsvp: RsvpRow,
  preparationOn: boolean | null | undefined,
  profileId: string | null | undefined,
): Promise<{ prep: ReminderPrep | null; prepareUrl: string | null }> {
  let prep: ReminderPrep | null = null;
  let prepareUrl: string | null = null;
  if (preparationOn && profileId) {
    const { data: prepRow, error: prepErr } = await supabase
      .from('event_preparations')
      .select('started_at, completed_at')
      .eq('event_id', rsvp.event_id)
      .eq('profile_id', profileId)
      .maybeSingle();
    if (prepErr) {
      console.warn(`reminder prep read failed for rsvp ${rsvp.id}: ${prepErr.message}`);
    } else {
      prep = prepRow?.completed_at ? 'complete' : prepRow?.started_at ? 'started' : 'not_started';
      if (prep !== 'complete') prepareUrl = await mintEmailLink(supabase, rsvp.id, 'prepare', rsvp.events);
    }
  }
  return { prep, prepareUrl };
}

/** A stopped person is marked STOPPED before any claim; an unreadable stop claims and sends nothing. */
async function preClaimStopOutcome(
  supabase: SupabaseClient,
  rsvp: RsvpRow,
  profileId: string,
): Promise<DispatchOutcome | null> {
  const stop = await stopState(supabase, profileId, 'event_reminders');
  if (stop === 'unknown') return 'error:db'; // P1815: an unreadable stop is a database failure, counted (P1425: never a healthy skip)
  if (stop !== 'stopped') return null;
  await markStoppedBeforeClaim(supabase, rsvp.id, 'reminder', rsvp.mailgun_message_ids?.reminder);
  return 'skipped:stopped';
}

export async function dispatchReminder(
  supabase: SupabaseClient,
  rsvp: RsvpRow,
  now: Date,
): Promise<DispatchOutcome> {
  const { events: event, profile_id: profileId, profiles: profileData } = rsvp;
  const email = profileData?.email;
  if (!email) return 'skipped:no-email';
  if (!rsvp.reminder_scheduled_at) return 'skipped:not-scheduled';

  // Validate stored time matches expected (security: guard against crafted RSVPs)
  const expectedReminder = new Date(new Date(event.datetime).getTime() - 24 * 60 * 60 * 1000);
  if (!withinDrift(rsvp.reminder_scheduled_at, expectedReminder)) {
    console.warn(`Skipping reminder for rsvp ${rsvp.id}: stored time drifts >30min from expected`);
    return 'skipped:time-drift';
  }

  // P1815: a person who stopped event reminders is never claimed for. STOPPED (not an empty key) so
  // the "overdue and unsent" alarm and the cron's re-select ignore it. An unreadable stop sends
  // nothing and claims nothing: a stop must hold through a database hiccup; the next tick retries.
  if (!profileId) return 'skipped:no-email';
  const stopOutcome = await preClaimStopOutcome(supabase, rsvp, profileId);
  if (stopOutcome) return stopOutcome;

  // Atomic claim (P1425: claim token in reminder_attempted_at; a stuck claim is taken over only
  // after the send log shows its send never went out — P947's claim never re-claimed at all).
  const claim = await claimMessage(
    supabase, rsvp, 'reminder', rsvp.mailgun_message_ids?.reminder, rsvp.reminder_attempted_at, now,
    STUCK_PENDING_THRESHOLD_MS, rsvp.reminder_scheduled_at,
  );
  if (claim.status !== 'claimed') return claimOutcome(claim.status);

  const deliverAt = new Date(rsvp.reminder_scheduled_at);
  // P1380: on a Preparation-on event the reminder is about the preparation if it is not done.
  // A failed read degrades to today's reminder rather than skipping the send.
  // P1675 3c: a hike offers preparation without the stored flag (a copy; the flag is never written).
  const offered = withPreparationOffered(event);
  const { prep, prepareUrl } = await readReminderPrep(supabase, rsvp, offered.preparation_enabled, profileId);
  // P1529: the series block; an observer gets no laptop line. Other series: byte-identical.
  // P1675 R7: a hike's reminder carries the group chat line + link (read after this person's registration row is read).
  // Only the group chat is added here; the answer-driven lines stay confirmation-only. Other flows: unchanged.
  const reminder = withHikeArrival(withHikeBlock(
    withSeriesBlock(buildReminder(offered, profileData?.name, { prep, prepareUrl }), event, { observer: await choseToObserve(supabase, rsvp.event_id, profileId) }),
    event,
    null,
    isHike(event) ? await loadGroupChatUrl(supabase, rsvp.event_id, profileId) : null,
  ), event, isHike(event) ? await loadHikeAnswers(supabase, rsvp.event_id, profileId) : null, 'reminder');
  const sent = await sendEmail({
    to: email, kind: 'event_reminder', accountFooter: true, stopCheck: { supabase, profileId }, ...reminder, deliverAt,
  });
  // P1815: stopped between the pre-claim check and the send: leave STOPPED over our claim, log nothing as failed.
  if (sent === EMAIL_STOPPED) {
    await writeBackMessage(supabase, rsvp.id, 'reminder', claim.token, { reminder: STOPPED_MARKER });
    return 'skipped:stopped';
  }
  // Unreadable stop: nothing was sent; release the claim so the next tick retries.
  if (sent === EMAIL_STOP_UNKNOWN) {
    await writeBackMessage(supabase, rsvp.id, 'reminder', claim.token, { reminder: null });
    return 'error:db'; // P1815: an unreadable stop is a database failure, counted (P1425: never a healthy skip)
  }
  const messageId = sent;

  // Write the real id over OUR claim only (PENDING + our token). If handleUpdate reset the row
  // between claim and write-back, this matches nothing and the id is not stored: the old Mailgun
  // send fires at the old time (accepted race; P947 arch decision 5) and the new time re-queues on
  // the next tick. On a Mailgun failure the key is removed, so the next tick retries.
  const stored = await writeBackMessage(supabase, rsvp.id, 'reminder', claim.token, { reminder: messageId ?? null });

  await logEmailSend(supabase, {
    eventId: rsvp.event_id,
    profileId,
    emailType: 'reminder',
    claimToken: claim.token,
    messageId,
    errorMessage: messageId ? undefined : 'Mailgun returned null message ID',
  });

  if (!messageId) return 'failed:mailgun';
  // P1815: stopped after the provider accepted the queued email: withdraw it (the stop's own sweep
  // may have run before our id was stored, so this re-check closes the gap).
  if (await withdrawIfStopped(supabase, profileId, rsvp.id, 'reminder', 'event_reminders', messageId)) return 'skipped:stopped';
  return stored === 'error' ? 'error:writeback' : 'sent';
}

function claimOutcome(status: 'held' | 'repaired' | 'error'): DispatchOutcome {
  return status === 'held' ? 'skipped:already-claimed' : status === 'repaired' ? 'skipped:already-sent' : 'error:db';
}

/** An outcome the cron counts as an error (P1425: a dead RPC must not read as a healthy skip). */
export function isErrorOutcome(o: DispatchOutcome): boolean {
  return o === 'failed:mailgun' || o === 'error:db' || o === 'error:writeback' || o === 'error:threw';
}

/**
 * One cron tick's work for one row: the reminder, when due. A throw is
 * recorded as an outcome, so the cron counts it as an error.
 */
export async function dispatchRsvp(
  supabase: SupabaseClient,
  rsvp: RsvpRow,
  now: Date,
  windowEnd: Date = new Date(now.getTime() + DISPATCH_WINDOW_MS),
): Promise<DispatchOutcome[]> {
  const due = dueKinds(rsvp, now, windowEnd);
  const outcomes: DispatchOutcome[] = [];
  const run = async (kind: string, fn: () => Promise<DispatchOutcome>) => {
    try {
      outcomes.push(await fn());
    } catch (err) {
      console.error(`dispatch ${kind} threw for rsvp ${rsvp.id}:`, err);
      outcomes.push('error:threw');
    }
  };
  if (due.reminder) await run('reminder', () => dispatchReminder(supabase, rsvp, now));
  return outcomes;
}
