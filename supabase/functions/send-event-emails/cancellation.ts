// send-event-emails' two notices about a cancelled event, "cancelled" and "back on", kept out of index.ts so it stays under its
// size limit (quality ratchet). P1966: each is sent only when the event is in that state, and a limited number of times.
import {
  buildCancellation,
  buildUncancel,
  cancelScheduledEmail,
  logEmailSend,
  sendEmail,
  SENT_NO_ID,
  type SupabaseClient,
} from '../_shared/email-helpers.ts';
import { STOPPED_MARKER } from '../_shared/email-stops.ts';
import { linkBaseFor } from '../_shared/link-base.ts';
import { clearMessageIds } from '../_shared/rsvp-message-ids.ts';
import { matchesState, noticeGate } from './notice-gate.ts';
import { mailWaiting } from './routing.ts';

/**
 * P1256: is this stored value an id Mailgun can actually be asked to cancel?
 *
 * Three non-id values can sit in `mailgun_message_ids.<kind>`: absent/null (never
 * attempted), 'PENDING' (claimed, in flight), and SENT_NO_ID (Mailgun took it but
 * returned no id). Only a real id is cancellable. Before this, the guard excluded
 * 'PENDING' alone, so SENT_NO_ID would have been handed to Mailgun's DELETE as if it
 * were a message id.
 */
export function isCancellableId(id: string | null | undefined): id is string {
  return !!id && id !== 'PENDING' && id !== SENT_NO_ID && id !== STOPPED_MARKER; // P1815: STOPPED is a marker, not an id
}

export async function cancelIfReal(id: string): Promise<void> {
  if (isCancellableId(id)) await cancelScheduledEmail(id);
}

export async function handleCancel(supabase: SupabaseClient, eventId: string, req: Request) {
  const { data: event } = await supabase
    .from('events')
    .select('id, title, datetime, duration_minutes, timezone, location, description, slug, host_id, status')
    .eq('id', eventId)
    .single();

  if (!event) throw new Error('Event not found');
  if (!matchesState('cancel', event.status)) return; // P1966: nothing to announce

  const { data: rsvps } = await supabase
    .from('event_rsvps')
    .select('id, profile_id, mailgun_message_ids, profiles(email, name)')
    .eq('event_id', eventId);

  if (!rsvps) return;
  const allowed = noticeGate(supabase, 'cancel', event);

  await Promise.all(rsvps.map(async (rsvp) => {
    const ids = rsvp.mailgun_message_ids as Record<string, string> | null;
    // Only cancel real Mailgun IDs — not PENDING (no Mailgun ID to cancel yet), and
    // not SENT_NO_ID (P1256: sent, but Mailgun returned nothing to cancel it by).
    // Bound to locals so the type guard narrows without a non-null assertion.
    const reminderId = ids?.reminder;
    const feedbackId = ids?.feedback;
    // P1380: the starting-soon email sits at Mailgun for up to 45 min before delivery.
    const startingSoonId = ids?.starting_soon;
    if (isCancellableId(reminderId)) await cancelScheduledEmail(reminderId);
    if (isCancellableId(feedbackId)) await cancelScheduledEmail(feedbackId);
    if (isCancellableId(startingSoonId)) await cancelScheduledEmail(startingSoonId);

    const profileData = rsvp.profiles as unknown as { email: string; name: string | null } | null;
    const email = profileData?.email;
    if (email && await allowed()) {
      const cancellation = buildCancellation(event, profileData?.name, linkBaseFor(req));
      const cancellationId = await sendEmail({ to: email, kind: 'event_cancellation', accountFooter: true, ...cancellation });
      await logEmailSend(supabase, {
        eventId,
        profileId: rsvp.profile_id ?? null,
        emailType: 'cancellation',
        messageId: cancellationId,
        errorMessage: cancellationId ? undefined : 'Mailgun returned null message ID',
      });
    }
  }));
  await mailWaiting(supabase, eventId, 'cancellation', (to, name) =>
    sendEmail({ to, kind: 'event_cancellation', accountFooter: true, ...buildCancellation(event, name, linkBaseFor(req)) }), allowed);
}

export async function handleUncancel(supabase: SupabaseClient, eventId: string, req: Request) {
  const { data: event } = await supabase
    .from('events')
    .select('id, title, datetime, duration_minutes, timezone, location, description, slug, host_id, status')
    .eq('id', eventId)
    .single();

  if (!event) throw new Error('Event not found');
  if (!matchesState('uncancel', event.status)) return; // P1966: nothing to announce

  const { data: rsvps } = await supabase
    .from('event_rsvps')
    .select('id, profile_id, mailgun_message_ids, profiles(email, name)')
    .eq('event_id', eventId);

  if (!rsvps) return;
  const allowed = noticeGate(supabase, 'uncancel', event);

  await Promise.all(rsvps.map(async (rsvp) => {
    // P1380: handleCancel withdrew the scheduled starting-soon email at Mailgun but its id is
    // still stored, which would block a new one forever. Back on → let the cron schedule again.
    // P1425: the reminder and feedback were withdrawn too, and their ids were left stored — so after
    // an uncancel the cron (which only sends a kind whose id is absent) never sent them again.
    // Cleared per key against a fresh read; anything still scheduled at Mailgun is cancelled first.
    const cleared = await clearMessageIds(supabase, rsvp.id, ['reminder', 'feedback', 'starting_soon'], cancelIfReal);
    if (cleared !== 'ok') {
      // The withdrawn ids are still stored, so the cron will NOT re-send these emails. Loud on purpose.
      console.error(`uncancel: could not clear message ids for rsvp ${rsvp.id} (${cleared}) — reminders will not be re-sent`);
    }

    const profileData = rsvp.profiles as unknown as { email: string; name: string | null } | null;
    const email = profileData?.email;
    if (email && await allowed()) {
      const uncancel = buildUncancel(event, profileData?.name, linkBaseFor(req));
      const uncancelId = await sendEmail({ to: email, kind: 'event_uncancel', accountFooter: true, ...uncancel });
      await logEmailSend(supabase, {
        eventId,
        profileId: rsvp.profile_id ?? null,
        emailType: 'uncancel',
        messageId: uncancelId,
        errorMessage: uncancelId ? undefined : 'Mailgun returned null message ID',
      });
    }
  }));
  await mailWaiting(supabase, eventId, 'uncancel', (to, name) =>
    sendEmail({ to, kind: 'event_uncancel', accountFooter: true, ...buildUncancel(event, name, linkBaseFor(req)) }), allowed);
}
