/**
 * P1380: the "Starting in 15 minutes" email — one send per RSVP, Preparation-on events only.
 *
 * Two callers, one path:
 *   - dispatch-event-emails (cron, every 30 min): events starting in (now, now+45m]. Mailgun
 *     `deliverytime` = start − 15 min; when that moment has already passed (missed tick, event
 *     starting within 15 min), the email goes immediately.
 *   - send-event-emails on RSVP: a registration made less than 45 min before start would
 *     otherwise wait up to 30 min for the next tick — it dispatches its own row right away.
 *
 * Double-send safety is the same atomic claim the reminder uses: write
 * mailgun_message_ids.starting_soon = 'PENDING' only while it is NULL. A claim left PENDING
 * longer than STUCK_MS (a crash between claim and write-back) is retried; minutes, not the
 * reminder's 7 hours, because this email is useless an hour late.
 */
import { markStoppedBeforeClaim, withdrawIfStopped } from './email-stop-apply.ts';
import { STOPPED_MARKER, stopState } from './email-stops.ts';
import {
  buildStartingSoon,
  EMAIL_STOP_UNKNOWN,
  EMAIL_STOPPED,
  logEmailSend,
  sendEmail,
  type EventRow,
  type SupabaseClient,
} from './email-helpers.ts';
import { isOnlineLocation, mintEmailLink } from './event-links.ts';
import { claimMessage, writeBackMessage } from './rsvp-message-ids.ts';

export const STARTING_SOON_LEAD_MS = 15 * 60 * 1000;
/** Look-ahead: one 30-min cron interval past the 15-min lead, so every event is seen by a tick. */
export const STARTING_SOON_WINDOW_MS = 45 * 60 * 1000;
export const STARTING_SOON_STUCK_MS = 10 * 60 * 1000;

export interface StartingSoonRsvp {
  id: string;
  event_id: string;
  profile_id: string | null;
  starting_soon_attempted_at: string | null;
  mailgun_message_ids: Record<string, string> | null;
  profiles: { email: string; name: string | null } | null;
  events: EventRow & { status: string };
}

export type StartingSoonOutcome =
  | 'sent'
  | 'failed:mailgun'
  | 'skipped:no-email'
  | 'skipped:not-eligible'
  | 'skipped:already-claimed'
  | 'skipped:already-sent' // P1425: a stuck claim whose send was recorded; id repaired, not re-sent
  | 'skipped:stopped' // P1815: the person stopped this kind (marker left, or the queued email withdrawn)
  | 'error:db'
  | 'error:writeback'; // P1425: sent, but the id could not be stored (the stuck path repairs it)

/** Whether this row's event is one the email is for, right now. Pure — unit-tested. */
export function startingSoonEligible(
  event: { datetime: string; status: string; preparation_enabled?: boolean | null },
  now: Date,
): boolean {
  if (!event.preparation_enabled) return false;
  if (event.status === 'cancelled') return false;
  const start = new Date(event.datetime).getTime();
  return start > now.getTime() && start - now.getTime() <= STARTING_SOON_WINDOW_MS;
}

/** start − 15 min, or undefined (send now) when that moment is not in the future. Pure. */
export function startingSoonDeliverAt(eventDatetime: string, now: Date): Date | undefined {
  const at = new Date(new Date(eventDatetime).getTime() - STARTING_SOON_LEAD_MS);
  return at.getTime() > now.getTime() ? at : undefined;
}

/** Unclaimed, or claimed so long ago the claimer must have died. Pure. */
export function startingSoonClaimable(
  ids: Record<string, string> | null,
  attemptedAt: string | null,
  now: Date,
): boolean {
  const v = ids?.starting_soon;
  if (v == null) return true;
  if (v !== 'PENDING') return false;
  return !attemptedAt || now.getTime() - new Date(attemptedAt).getTime() > STARTING_SOON_STUCK_MS;
}

async function mintStartingSoonLinks(
  supabase: SupabaseClient,
  rsvpId: string,
  event: StartingSoonRsvp['events'],
): Promise<{ arrivedUrl: string | null; notYetUrl: string | null; roomUrl: string | null }> {
  const online = isOnlineLocation(event.location);
  const [arrivedUrl, notYetUrl, roomUrl] = online
    ? [null, null, await mintEmailLink(supabase, rsvpId, 'room', event)]
    : [
      await mintEmailLink(supabase, rsvpId, 'arrived', event),
      await mintEmailLink(supabase, rsvpId, 'not_yet', event),
      null,
    ];
  return { arrivedUrl, notYetUrl, roomUrl };
}

/** The send did not happen because of a stop: leave STOPPED, or release the claim when the stop was unreadable. */
async function settleUnsentStop(
  supabase: SupabaseClient,
  rsvpId: string,
  token: string,
  sent: typeof EMAIL_STOPPED | typeof EMAIL_STOP_UNKNOWN,
): Promise<StartingSoonOutcome> {
  if (sent === EMAIL_STOPPED) {
    await writeBackMessage(supabase, rsvpId, 'starting_soon', token, { starting_soon: STOPPED_MARKER });
    return 'skipped:stopped';
  }
  await writeBackMessage(supabase, rsvpId, 'starting_soon', token, { starting_soon: null, starting_soon_for: null });
  return 'error:db'; // P1815: an unreadable stop is a database failure, counted (P1425: never a healthy skip)
}

const STARTING_SOON_CLAIM_OUTCOME = {
  held: 'skipped:already-claimed',
  repaired: 'skipped:already-sent',
  error: 'error:db',
} as const;

/** A stopped person is marked STOPPED before any claim; an unreadable stop claims and sends nothing. */
async function preClaimStopOutcome(
  supabase: SupabaseClient,
  rsvp: StartingSoonRsvp,
  profileId: string,
): Promise<StartingSoonOutcome | null> {
  const stop = await stopState(supabase, profileId, 'event_reminders');
  if (stop === 'unknown') return 'error:db'; // P1815: an unreadable stop is a database failure, counted (P1425: never a healthy skip)
  if (stop !== 'stopped') return null;
  await markStoppedBeforeClaim(supabase, rsvp.id, 'starting_soon', rsvp.mailgun_message_ids?.starting_soon);
  return 'skipped:stopped';
}

export async function dispatchStartingSoon(
  supabase: SupabaseClient,
  rsvp: StartingSoonRsvp,
  now: Date,
): Promise<StartingSoonOutcome> {
  const { events: event, profiles: profileData } = rsvp;
  const email = profileData?.email;
  if (!email) return 'skipped:no-email';
  if (!startingSoonEligible(event, now)) return 'skipped:not-eligible';
  if (!startingSoonClaimable(rsvp.mailgun_message_ids, rsvp.starting_soon_attempted_at, now)) {
    return 'skipped:already-claimed';
  }

  // P1815: a person who stopped event reminders is never claimed for (STOPPED marker, not an empty
  // key). An unreadable stop claims and sends nothing; the next tick retries.
  if (!rsvp.profile_id) return 'skipped:no-email';
  const stopOutcome = await preClaimStopOutcome(supabase, rsvp, rsvp.profile_id);
  if (stopOutcome) return stopOutcome;

  // Atomic claim (P1425: per-key, with a claim token in starting_soon_attempted_at). A stuck
  // PENDING is taken over only if it is STILL the same stuck claim, and only after the send log
  // shows its send never went out — otherwise its id is repaired and nothing is re-sent. The claim
  // records starting_soon_for up front, so an edit that keeps the start keeps an in-flight claim.
  const claim = await claimMessage(
    supabase, rsvp, 'starting_soon', rsvp.mailgun_message_ids?.starting_soon,
    rsvp.starting_soon_attempted_at, now, STARTING_SOON_STUCK_MS, event.datetime, { starting_soon_for: event.datetime },
  );
  if (claim.status === 'held') return 'skipped:already-claimed';
  if (claim.status !== 'claimed') return STARTING_SOON_CLAIM_OUTCOME[claim.status];

  // Links minted now, redeemed at click: a magic link minted here would be dead by then.
  const links = await mintStartingSoonLinks(supabase, rsvp.id, event);

  const message = buildStartingSoon(event, profileData?.name, links);
  const sent = await sendEmail({
    to: email,
    kind: 'event_starting_soon',
    accountFooter: true,
    stopCheck: { supabase, profileId: rsvp.profile_id },
    ...message,
    deliverAt: startingSoonDeliverAt(event.datetime, now),
  });
  // P1815: stopped between the pre-claim check and the send, or the stop is unreadable.
  if (sent === EMAIL_STOPPED || sent === EMAIL_STOP_UNKNOWN) {
    return settleUnsentStop(supabase, rsvp.id, claim.token, sent);
  }
  const messageId = sent;

  // Write back over OUR claim only (PENDING + our token). On a Mailgun failure the key goes back
  // to absent so the next tick retries while the event is still ahead.
  // starting_soon_for: the start this email was scheduled for. send-event-emails' update path
  // keeps a sent email when an edit leaves the start unchanged (no second "starting in 15").
  const stored = await writeBackMessage(supabase, rsvp.id, 'starting_soon', claim.token, {
    starting_soon: messageId ?? null,
    starting_soon_for: messageId ? event.datetime : null,
  });

  await logEmailSend(supabase, {
    eventId: rsvp.event_id,
    profileId: rsvp.profile_id,
    emailType: 'starting_soon',
    claimToken: claim.token,
    messageId,
    errorMessage: messageId ? undefined : 'Mailgun returned null message ID',
  });

  if (!messageId) return 'failed:mailgun';
  if (await withdrawIfStopped(supabase, rsvp.profile_id, rsvp.id, 'starting_soon', 'event_reminders', messageId)) {
    return 'skipped:stopped';
  }
  return stored === 'error' ? 'error:writeback' : 'sent';
}

export const STARTING_SOON_SELECT = `
  id, event_id, profile_id, starting_soon_attempted_at, mailgun_message_ids,
  profiles(email, name),
  events!inner(id, title, datetime, duration_minutes, timezone, location, description, slug, host_id, status, preparation_enabled)
`;
