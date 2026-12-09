/**
 * P1815: what a person has stopped, and the one-time ticket behind an "Unsubscribe or choose emails" link.
 *
 * Split in two files so the sender can use it without a cycle: THIS file reads a stop and mints a
 * ticket (email-helpers.ts imports it); email-stop-apply.ts changes stops and withdraws queued
 * mail (it imports email-helpers.ts for cancelScheduledEmail).
 *
 * Only notification preferences can be stopped. Service mail has no preference, so no page, ticket
 * or request can stop it (invariant).
 */
import type { SupabaseClient } from './email-helpers.ts';
import { hashTicket, newTicket } from './event-links.ts';
import { NOTIFICATION_PREFERENCES, type EmailPreference } from './email-kinds.ts';

/** Written into `mailgun_message_ids.<key>` in place of an id when the person stopped that kind.
 *  A marker and never an empty key: `/day`'s "reminder overdue and unsent" alarm counts empty keys,
 *  and the cron re-selects them every tick. It is not an addressable provider id. */
export const STOPPED_MARKER = 'STOPPED';

export const STOP_TICKET_TTL_MS = 90 * 24 * 60 * 60 * 1000;

export function isNotificationPreference(v: unknown): v is EmailPreference {
  return typeof v === 'string' && (NOTIFICATION_PREFERENCES as readonly string[]).includes(v);
}

/**
 * 'stopped' | 'on' | 'unknown'. A read error is 'unknown', and unknown NEVER sends: a stop must hold
 * even during a database hiccup. The dispatcher skips without claiming (the next 30-minute cron
 * tick retries); sendEmail returns EMAIL_STOP_UNKNOWN and the dispatcher writes its claim back
 * to absent so the tick after retries.
 */
export async function stopState(
  db: SupabaseClient,
  profileId: string,
  preference: EmailPreference,
): Promise<'stopped' | 'on' | 'unknown'> {
  try {
    const { data, error } = await db
      .from('email_kind_stops')
      .select('preference')
      .eq('profile_id', profileId)
      .eq('preference', preference)
      .maybeSingle();
    if (error) {
      console.error(`stopState read failed for ${profileId}/${preference}: ${error.message}`);
      return 'unknown';
    }
    return data ? 'stopped' : 'on';
  } catch (err) {
    console.error('stopState threw:', err);
    return 'unknown';
  }
}

/**
 * Mint the opaque ticket for the stop link: 32 random bytes in the email, only sha256 stored
 * (same pattern as event email links, P1380), so no signing secret is needed. It names the
 * person and, for a message alert, the chats the email named. Returns the plaintext, or null
 * when it could not be stored (the caller then sends nothing).
 */
export async function mintStopTicket(
  db: SupabaseClient,
  profileId: string,
  sourceKind: string,
  chatIds: string[] = [],
): Promise<string | null> {
  const ticket = newTicket();
  const { error } = await db.from('email_stop_tickets').insert({
    token_hash: await hashTicket(ticket),
    profile_id: profileId,
    chat_ids: chatIds,
    source_kind: sourceKind,
    expires_at: new Date(Date.now() + STOP_TICKET_TTL_MS).toISOString(),
  });
  if (error) {
    console.error('mintStopTicket failed:', error.message);
    return null;
  }
  return ticket;
}
