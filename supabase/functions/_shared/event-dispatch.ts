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

/**
 * P1922: how late the cron may still send a reminder. Without it the cron took only reminder times
 * still in the future, so a time stored between two ticks (someone registering minutes before
 * start − 24 h), a send that failed in the last half hour, or a claim stuck past the reminder time was never sent
 * and never retried. Two hours covers those (one tick late, a stuck-claim takeover, three retries of
 * a failed send). It is kept short because the reminder says "tomorrow": sent two hours late, that
 * is wrong only for an event starting at 22:00 or later. A longer miss is an outage, stays unsent,
 * and shows in the daily overdue check (P1256: a reminder for an event already under way is worse
 * than silence).
 */
export const REMINDER_LATE_GRACE_MS = 2 * 60 * 60 * 1000;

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
  | 'skipped:already-sent' // a stuck claim whose send WAS recorded, or (P1922) a late reminder already sent: id restored, nothing re-sent
  | 'skipped:stopped' // P1815: the person stopped this kind; STOPPED marker left, nothing (or the queued email withdrawn)
  | 'skipped:too-late' // P1922: a late reminder would arrive on the event's own day ("tomorrow" would be wrong); schedule cleared
  | 'error:db' // the claim RPC or send-log read failed — counted as an error, never as a skip
  | 'error:writeback' // SENT, but the id could not be stored; the stuck path repairs it from the log
  | 'error:threw';

/**
 * P1922: the rows the cron considers for a reminder — the dispatcher's query, shared so a test runs the
 * real selector. Unsent or stuck-PENDING, event not cancelled, reminder time in
 * (now − REMINDER_LATE_GRACE_MS, now + DISPATCH_WINDOW_MS]. Returned unawaited, so a caller may add filters.
 */
export function reminderCandidates(supabase: SupabaseClient, now: Date) {
  const windowEnd = new Date(now.getTime() + DISPATCH_WINDOW_MS).toISOString();
  const lateFloor = new Date(now.getTime() - REMINDER_LATE_GRACE_MS).toISOString();
  const stuckThreshold = new Date(now.getTime() - STUCK_PENDING_THRESHOLD_MS).toISOString();
  return supabase
    .from('event_rsvps')
    .select(`
      id, event_id, profile_id,
      reminder_scheduled_at, reminder_attempted_at,
      mailgun_message_ids,
      profiles(email, name),
      events!inner(id, title, datetime, duration_minutes, timezone, location, description, slug, host_id, status, preparation_enabled, series_slug, flow, canvas_timing)
    `)
    .neq('events.status', 'cancelled')
    .or(
      `and(reminder_scheduled_at.lte.${windowEnd},reminder_scheduled_at.gt.${lateFloor},mailgun_message_ids->>reminder.is.null),` +
      `and(reminder_scheduled_at.lte.${windowEnd},reminder_scheduled_at.gt.${lateFloor},mailgun_message_ids->>reminder.eq.PENDING,reminder_attempted_at.lt.${stuckThreshold})`,
    );
}

/** `at` when it is still ahead of the wall clock, else undefined (send now). */
function futureOrUndefined(at: Date): Date | undefined {
  return at.getTime() > Date.now() ? at : undefined;
}

/** The calendar date of `at` in `timeZone` (YYYY-MM-DD); an unknown or missing zone reads as UTC. Pure. */
function localDate(at: Date, timeZone: string | null | undefined): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timeZone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
  } catch {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
  }
}

/**
 * P1922: a reminder whose time has passed is sent late only while it is still the day before the event
 * where the event happens; the reminder says "tomorrow". Pure.
 */
export function lateReminderTooLate(scheduledAt: string, eventDatetime: string, timeZone: string | null | undefined, now: Date): boolean {
  if (new Date(scheduledAt).getTime() > now.getTime()) return false;
  return localDate(now, timeZone) >= localDate(new Date(eventDatetime), timeZone);
}

export function isStuckPending(attemptedAt: string | null, now: Date = new Date()): boolean {
  if (!attemptedAt) return false;
  return now.getTime() - new Date(attemptedAt).getTime() > STUCK_PENDING_THRESHOLD_MS;
}

function withinDrift(stored: string, expected: Date): boolean {
  return Math.abs(new Date(stored).getTime() - expected.getTime()) <= MAX_TIME_DRIFT_MS;
}

/**
 * P1425: which kinds THIS row should send on THIS tick. A kind is due only when its own scheduled
 * time is in (now − REMINDER_LATE_GRACE_MS, windowEnd] and it is unsent (or its claim is stuck). Pure.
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
    return ms > now.getTime() - REMINDER_LATE_GRACE_MS && ms <= windowEnd.getTime(); // P1922: late but recent is still due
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

/**
 * P1922: clear a passed reminder time, only while it is unchanged and unsent, as a handler does for a
 * time that has passed, so the daily overdue check does not count it forever.
 */
async function clearPassedSchedule(supabase: SupabaseClient, rsvp: RsvpRow): Promise<DispatchOutcome> {
  const { error } = await supabase.from('event_rsvps').update({ reminder_scheduled_at: null })
    .eq('id', rsvp.id).eq('reminder_scheduled_at', rsvp.reminder_scheduled_at).is('mailgun_message_ids->>reminder', null);
  return error ? 'error:db' : 'skipped:too-late';
}

/**
 * P1922: too late to say "tomorrow" (lateReminderTooLate) for an unsent row: schedule cleared, nothing
 * claimed. A stuck PENDING row goes on to the claim, whose send-log repair must run first; the same
 * check is repeated at the send (lateSendBlocked). Null when the reminder may still be sent.
 */
async function skipIfTooLate(supabase: SupabaseClient, rsvp: RsvpRow, now: Date): Promise<DispatchOutcome | null> {
  const scheduled = rsvp.reminder_scheduled_at;
  if (!scheduled || rsvp.mailgun_message_ids?.reminder != null) return null;
  if (!lateReminderTooLate(scheduled, rsvp.events.datetime, rsvp.events.timezone, now)) return null;
  return clearPassedSchedule(supabase, rsvp);
}

/**
 * P1922: a reminder time this close ahead is treated as late. lateSendBlocked and the deliverAt decision
 * read the clock at different moments, so a time a few ms ahead at the check would otherwise pass
 * before the send and go out at once, unguarded. Kept to seconds: a wider margin would let a
 * withdrawn reminder's log entry suppress an on-time replacement (ticks run seconds after :00 and :30).
 */
const LATE_CHECK_MARGIN_MS = 5 * 1000;

/** Release our claim (empty key) without sending; a failed release is a database error, counted. */
async function releaseClaim(supabase: SupabaseClient, rsvp: RsvpRow, token: string): Promise<boolean> {
  return (await writeBackMessage(supabase, rsvp.id, 'reminder', token, { reminder: null })) !== 'error';
}

/**
 * The id of a reminder Mailgun accepted for this person and event for THIS reminder time, null if
 * none, 'error' if the log cannot be read. A reminder is never claimed earlier than DISPATCH_WINDOW_MS
 * before its time (dueKinds), so an entry logged before that belongs to a schedule moved since.
 * MAX_TIME_DRIFT_MS of slack: the window is judged on the edge clock, `created_at` on Postgres's.
 */
async function loggedReminder(
  supabase: SupabaseClient,
  rsvp: RsvpRow,
  profileId: string,
  scheduledMs: number,
): Promise<string | null | 'error'> {
  const { data, error } = await supabase
    .from('email_send_log')
    .select('mailgun_message_id')
    .eq('event_id', rsvp.event_id)
    .eq('profile_id', profileId)
    .eq('email_type', 'reminder')
    .eq('status', 'sent')
    .not('mailgun_message_id', 'is', null)
    .gte('created_at', new Date(scheduledMs - DISPATCH_WINDOW_MS - MAX_TIME_DRIFT_MS).toISOString())
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    console.error(`send-log read failed for late reminder, rsvp ${rsvp.id}: ${error.message}`);
    return 'error';
  }
  return (data?.mailgun_message_id as string | null | undefined) ?? null;
}

/**
 * P1922: the last check before a LATE send (its time passed, or is seconds away: LATE_CHECK_MARGIN_MS), under our claim.
 *
 * 1. Never a second reminder. Writers clear a reminder id when they believe its email was withdrawn
 *    (edit, uncancel, turning reminders back on), and the cancel can race the delivery or fail. Before
 *    the late grace a cleared id with a passed time was never selected again; now it is. So the send
 *    log decides: a reminder Mailgun accepted for this person and event for this reminder time means
 *    they were reminded, and that id goes back on the row. This holds whatever any writer's clock said.
 * 2. Still the day before the event, re-checked on the wall clock after the log read, as close to the
 *    send as this function can be (the reads before it take time).
 *
 * Null = send. Every other outcome releases or replaces our claim; an unreadable log sends nothing.
 */
async function lateSendBlocked(
  supabase: SupabaseClient,
  rsvp: RsvpRow,
  profileId: string,
  token: string,
): Promise<DispatchOutcome | null> {
  const scheduled = rsvp.reminder_scheduled_at;
  if (!scheduled) return null;
  const scheduledMs = new Date(scheduled).getTime();
  if (scheduledMs > Date.now() + LATE_CHECK_MARGIN_MS) return null;
  const logged = await loggedReminder(supabase, rsvp, profileId, scheduledMs);
  if (logged === 'error') {
    await releaseClaim(supabase, rsvp, token);
    return 'error:db'; // never send on a guess; the next tick retries
  }
  if (logged) {
    const r = await writeBackMessage(supabase, rsvp.id, 'reminder', token, { reminder: logged });
    return r === 'error' ? 'error:db' : 'skipped:already-sent';
  }
  if (lateReminderTooLate(scheduled, rsvp.events.datetime, rsvp.events.timezone, new Date())) {
    if (!(await releaseClaim(supabase, rsvp, token))) return 'error:db';
    return clearPassedSchedule(supabase, rsvp);
  }
  return null;
}

/** The reminder email for this person: preparation state, series block, hike lines. */
async function reminderContent(supabase: SupabaseClient, rsvp: RsvpRow, profileId: string) {
  const event = rsvp.events;
  // P1380: on a Preparation-on event the reminder is about the preparation if it is not done.
  // A failed read degrades to today's reminder rather than skipping the send.
  // P1675 3c: a hike offers preparation without the stored flag (a copy; the flag is never written).
  const offered = withPreparationOffered(event);
  const { prep, prepareUrl } = await readReminderPrep(supabase, rsvp, offered.preparation_enabled, profileId);
  // P1529: the series block; an observer gets no laptop line. Other series: byte-identical.
  // P1675 R7: a hike's reminder carries the group chat line + link (read after this person's registration row is read).
  // Only the group chat is added here; the answer-driven lines stay confirmation-only. Other flows: unchanged.
  return withHikeArrival(withHikeBlock(
    withSeriesBlock(buildReminder(offered, rsvp.profiles?.name, { prep, prepareUrl }), event, { observer: await choseToObserve(supabase, rsvp.event_id, profileId) }),
    event,
    null,
    isHike(event) ? await loadGroupChatUrl(supabase, rsvp.event_id, profileId) : null,
  ), event, isHike(event) ? await loadHikeAnswers(supabase, rsvp.event_id, profileId) : null, 'reminder');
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

  const tooLate = await skipIfTooLate(supabase, rsvp, now);
  if (tooLate) return tooLate;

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

  const scheduledAt = new Date(rsvp.reminder_scheduled_at);
  const reminder = await reminderContent(supabase, rsvp, profileId);
  const blocked = await lateSendBlocked(supabase, rsvp, profileId, claim.token);
  if (blocked) return blocked;
  const sent = await sendEmail({
    to: email, kind: 'event_reminder', accountFooter: true, stopCheck: { supabase, profileId }, ...reminder,
    // P1922: a reminder sent late (inside REMINDER_LATE_GRACE_MS) goes out now. Decided after the
    // reads above; sendEmail's own footer read can still let a time this close to now pass before the POST.
    deliverAt: futureOrUndefined(scheduledAt),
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

  // P1922: logged BEFORE the write-back. A late send trusts the log (lateSendBlocked), so the log
  // must hold this send before the row can show it: a writer that clears the row meanwhile finds our
  // PENDING claim, our write-back then lands nowhere, and the next late tick finds this log entry.
  await logEmailSend(supabase, {
    eventId: rsvp.event_id,
    profileId,
    emailType: 'reminder',
    claimToken: claim.token,
    messageId,
    errorMessage: messageId ? undefined : 'Mailgun returned null message ID',
  });

  // Write the real id over OUR claim only (PENDING + our token). If handleUpdate reset the row
  // between claim and write-back, this matches nothing and the id is not stored: the old Mailgun
  // send fires at the old time (accepted race; P947 arch decision 5) and the new time re-queues on
  // the next tick. On a Mailgun failure the key is removed, so the next tick retries.
  const stored = await writeBackMessage(supabase, rsvp.id, 'reminder', claim.token, { reminder: messageId ?? null });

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
