/**
 * P1815: change a person's stops and withdraw the mail already queued for them.
 *
 * Reminders and "starting soon" emails are handed to the provider up to 72 hours before delivery
 * (DISPATCH_WINDOW_MS), so re-reading a stop before handover cannot stop those: a stop also
 * cancels the person's already-queued emails of the stopped kinds (Resolved Decision 1). Either
 * the sweep here sees the stored id, or the dispatcher's post-send re-check sees the stop.
 *
 * A withdrawn or skipped email leaves the marker STOPPED in its `mailgun_message_ids` key, never an
 * empty key (see STOPPED_MARKER). Every write goes through setMessageIds, the per-key
 * compare-and-set (src/tests/p1425-message-ids-writers.test.ts forbids writing the column whole).
 *
 * Only notification preferences are accepted: service mail can never be stopped.
 */
import { cancelScheduledEmail, SENT_NO_ID, type CancelOutcome, type SupabaseClient } from './email-helpers.ts';
import { kindsForPreference, type EmailKind, type EmailPreference } from './email-kinds.ts';
import { isNotificationPreference, STOPPED_MARKER, stopState } from './email-stops.ts';
import { setMessageIds, type MessageKind } from './rsvp-message-ids.ts';

/** Which `mailgun_message_ids` key holds each queued kind. */
const MESSAGE_KEY: Partial<Record<EmailKind, MessageKind>> = {
  event_reminder: 'reminder',
  event_starting_soon: 'starting_soon',
};

function keysFor(preference: EmailPreference): MessageKind[] {
  return kindsForPreference(preference).flatMap((k) => (MESSAGE_KEY[k] ? [MESSAGE_KEY[k] as MessageKind] : []));
}

/** A value that is a real, cancellable provider id (not absent, PENDING, SENT_NO_ID or STOPPED). */
export function isRealMessageId(v: string | null | undefined): v is string {
  return !!v && v !== 'PENDING' && v !== SENT_NO_ID && v !== STOPPED_MARKER;
}

interface FutureRsvp {
  id: string;
  ids: Record<string, string>;
  reminderScheduledAt: string | null;
  preparationEnabled: boolean;
}

/** The person's registrations whose event has not started. Two plain reads (no embedded join). */
async function futureRsvps(db: SupabaseClient, profileId: string): Promise<FutureRsvp[]> {
  const { data: rsvps, error } = await db
    .from('event_rsvps')
    .select('id, event_id, mailgun_message_ids, reminder_scheduled_at')
    .eq('profile_id', profileId);
  if (error) throw new Error(`event_rsvps read failed: ${error.message}`);
  const rows = (rsvps ?? []) as Array<{
    id: string; event_id: string; mailgun_message_ids: Record<string, string> | null; reminder_scheduled_at: string | null;
  }>;
  if (rows.length === 0) return [];
  const { data: events, error: eventsError } = await db
    .from('events')
    .select('id, datetime, preparation_enabled')
    .in('id', [...new Set(rows.map((r) => r.event_id))]);
  if (eventsError) throw new Error(`events read failed: ${eventsError.message}`);
  const byId = new Map(((events ?? []) as Array<{ id: string; datetime: string; preparation_enabled: boolean | null }>)
    .map((e) => [e.id, e]));
  const now = Date.now();
  return rows.flatMap((r) => {
    const e = byId.get(r.event_id);
    if (!e || new Date(e.datetime).getTime() <= now) return [];
    return [{
      id: r.id,
      ids: r.mailgun_message_ids ?? {},
      reminderScheduledAt: r.reminder_scheduled_at,
      preparationEnabled: !!e.preparation_enabled,
    }];
  });
}

async function readIds(db: SupabaseClient, rsvpId: string): Promise<Record<string, string>> {
  const { data } = await db.from('event_rsvps').select('mailgun_message_ids').eq('id', rsvpId).maybeSingle();
  return ((data as { mailgun_message_ids: Record<string, string> | null } | null)?.mailgun_message_ids ?? {});
}

/** Retries a lost compare-and-set against a fresh read, a few times. */
async function casLoop(
  db: SupabaseClient,
  rsvp: FutureRsvp,
  key: MessageKind,
  step: (current: string | undefined) => Promise<{ expected: string | null; to: string | null } | null>,
): Promise<boolean> {
  let ids = rsvp.ids;
  for (let attempt = 0; attempt < 3; attempt++) {
    const move = await step(ids[key]);
    if (!move) return true; // nothing (more) to do
    const r = await setMessageIds(db, rsvp.id, key, move.expected, { [key]: move.to });
    if (r === 'ok') return true;
    if (r === 'error') return false;
    ids = await readIds(db, rsvp.id);
  }
  return false;
}

/**
 * Stop these preferences for a person: write the stop rows, mute the named chats, then withdraw
 * queued mail. Stop rows go first, so a dispatcher that reads after them skips, and one that read
 * before them is caught by its post-send re-check. Throws on a database error.
 */
export async function applyStops(
  db: SupabaseClient,
  profileId: string,
  preferences: string[],
  chatIds: string[] = [],
  cancel: (id: string) => Promise<CancelOutcome> = cancelScheduledEmail,
): Promise<{ stopped: EmailPreference[]; muted: string[]; cancelled: number }> {
  const prefs = [...new Set(preferences)];
  const bad = prefs.find((p) => !isNotificationPreference(p));
  if (bad !== undefined) throw new Error(`Not a stoppable preference: ${bad}`);
  const stopped = prefs as EmailPreference[];

  if (stopped.length > 0) {
    const { error } = await db
      .from('email_kind_stops')
      .upsert(stopped.map((preference) => ({ profile_id: profileId, preference })), { onConflict: 'profile_id,preference' });
    if (error) throw new Error(`email_kind_stops write failed: ${error.message}`);
  }
  const muted = [...new Set(chatIds)];
  if (muted.length > 0) {
    const { error } = await db
      .from('chat_alert_mutes')
      .upsert(muted.map((conversation_id) => ({ profile_id: profileId, conversation_id })), { onConflict: 'profile_id,conversation_id' });
    if (error) throw new Error(`chat_alert_mutes write failed: ${error.message}`);
  }

  let cancelled = 0;
  const keys = [...new Set(stopped.flatMap(keysFor))];
  if (keys.length > 0) {
    let failed = false;
    let cancelFailed = false;
    for (const rsvp of await futureRsvps(db, profileId)) {
      for (const key of keys) {
        const ok = await casLoop(db, rsvp, key, async (current) => {
          if (current === STOPPED_MARKER || current === 'PENDING') return null; // PENDING: the dispatcher's re-check handles it
          if (isRealMessageId(current)) {
            // A failed cancel keeps the real id, so a retry can still withdraw it (STOPPED would lose it).
            if ((await cancel(current)) === 'failed') {
              cancelFailed = true;
              return null;
            }
            cancelled++;
            return { expected: current, to: STOPPED_MARKER };
          }
          if (current === SENT_NO_ID) return null; // sent, nothing addressable to withdraw
          // Absent: mark it only where the cron would dispatch it later.
          const scheduled = key === 'reminder' ? !!rsvp.reminderScheduledAt : rsvp.preparationEnabled;
          return scheduled ? { expected: null, to: STOPPED_MARKER } : null;
        });
        if (!ok) failed = true;
      }
    }
    if (failed || cancelFailed) throw new Error('could not withdraw every queued email');
  }
  return { stopped, muted, cancelled };
}

/**
 * Dispatcher, before the claim: this person has stopped the kind, so leave STOPPED where the key
 * was absent (never an empty key; see the file header). A key that is not absent is left alone.
 */
export async function markStoppedBeforeClaim(
  db: SupabaseClient,
  rsvpId: string,
  key: MessageKind,
  current: string | null | undefined,
): Promise<void> {
  if (current != null) return;
  await setMessageIds(db, rsvpId, key, null, { [key]: STOPPED_MARKER });
}

/**
 * Dispatcher, after the provider accepted a (possibly scheduled) email and its id was stored: re-read
 * the stop. If the person stopped meanwhile, withdraw the email we just queued and leave STOPPED.
 * Returns true when it withdrew; throws when the provider cancel failed (the stored id stays).
 *
 * Known gap (P1815 review): an unreadable stop here is left as sent, and a sweep that ran while this
 * key was still PENDING skipped it. So an email survives a stop when the stop lands in that window AND
 * this read fails, or when the dispatcher dies after the provider accepted the email but before this
 * re-check (the key stays PENDING, and a stopped person's later ticks never reach the stuck-claim
 * repair in claimMessage). Both need a crash or a database error coinciding with a stop.
 */
export async function withdrawIfStopped(
  db: SupabaseClient,
  profileId: string,
  rsvpId: string,
  key: MessageKind,
  preference: EmailPreference,
  messageId: string,
  cancel: (id: string) => Promise<CancelOutcome> = cancelScheduledEmail,
): Promise<boolean> {
  if ((await stopState(db, profileId, preference)) !== 'stopped') return false;
  if (isRealMessageId(messageId)) {
    // Throwing leaves the stored id in place and the dispatcher counts the error (error:threw).
    if ((await cancel(messageId)) === 'failed') throw new Error('could not withdraw the queued email');
    await setMessageIds(db, rsvpId, key, messageId, { [key]: STOPPED_MARKER });
  }
  return true;
}

/**
 * Turn a preference back on: delete the stop row, then clear the STOPPED markers of events that
 * have not started, so the next cron tick dispatches those emails again.
 */
export async function clearStops(db: SupabaseClient, profileId: string, preference: string): Promise<void> {
  if (!isNotificationPreference(preference)) throw new Error(`Not a stoppable preference: ${preference}`);
  const { error } = await db.from('email_kind_stops').delete().eq('profile_id', profileId).eq('preference', preference);
  if (error) throw new Error(`email_kind_stops delete failed: ${error.message}`);
  const keys = keysFor(preference);
  if (keys.length === 0) return;
  let failed = false;
  for (const rsvp of await futureRsvps(db, profileId)) {
    for (const key of keys) {
      const now = Date.now(); // read per row: a reminder time can pass while this loop runs
      // P1922: a reminder whose time has passed keeps its STOPPED marker. The cron now sends a
      // reminder up to two hours late, and STOPPED may sit over one already delivered (a cancel that
      // found it gone), so clearing it here would send that reminder a second time.
      if (key === 'reminder' && rsvp.reminderScheduledAt && new Date(rsvp.reminderScheduledAt).getTime() <= now) continue;
      const ok = await casLoop(db, rsvp, key, async (current) =>
        current === STOPPED_MARKER ? { expected: STOPPED_MARKER, to: null } : null);
      if (!ok) failed = true;
    }
  }
  if (failed) throw new Error('could not clear every stopped marker');
}
