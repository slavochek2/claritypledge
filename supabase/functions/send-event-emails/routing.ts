// send-event-emails' request side, kept out of index.ts so it stays under its size limit (quality ratchet): the settings
// check, the body type, the actions that answer for themselves (P1927 promotions, P1700 removal) and P1927's mail to the
// waiting list. Index.ts passes in its own confirmation sender, so a promoted person gets the normal confirmation.
import { logEmailSend, type LogEmailSendOpts, type SupabaseClient } from '../_shared/email-helpers.ts';
import { removedResponse } from '../_shared/removal-email.ts';
import { loadWaitingRecipients, processPromotions } from '../_shared/waitlist-emails.ts';
import { secretMatches } from '../_shared/secret-matches.ts';

/** Every setting the function needs: the service role key, or null when any is missing (the caller answers 500). */
export function configuredServiceKey(): string | null {
  const ready = Deno.env.get('MAILGUN_API_KEY') && Deno.env.get('MAILGUN_DOMAIN') && Deno.env.get('SUPABASE_URL') && Deno.env.get('SUPABASE_ANON_KEY');
  return (ready && Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')) || null;
}

/** The request body. `userId` names the rsvp recipient when the host adds someone from the waiting list (P1529 D24). */
export type EmailRequest = { action: 'rsvp' | 'cancel' | 'uncancel' | 'update' | 'removed' | 'promotions'; eventId: string; userId?: string };

/** index.ts's confirmation sender, called with the promotion intro. */
export type ConfirmPromoted = (db: SupabaseClient, eventId: string, userId: string) => Promise<unknown>;

/** P1927: the 5-minute tick (send_promotion_emails_tick) carries the cron secret; it asks for every event's owed emails. */
export function isPromotionsTick(body: EmailRequest, req: Request): boolean {
  return body.action === 'promotions' && secretMatches(req.headers.get('x-cron-secret'), Deno.env.get('CRON_SECRET') ?? '');
}

/** P1927: sends the owed "you got a place" emails, every event's (eventId null) or one event's. Only owed rows are sent, each at
 *  most once, so any signed-in caller may ask after an action that may have promoted someone. */
export async function promotionsResponse(
  db: SupabaseClient, eventId: string | null, confirm: ConfirmPromoted, headers: Record<string, string>,
): Promise<Response> {
  const counts = await processPromotions(db, eventId, (e, u) => confirm(db, e, u));
  // The counts go to the tick only: a signed-in page learns nothing about an event's promotions (any event id is accepted).
  const body = eventId === null ? { ok: true, ...counts } : { ok: true };
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json', ...headers } });
}

/** Signed-in actions that answer for themselves: promotions, and P1700's removal email (400 / 403 / 502 / 200). Null for
 *  every other action. */
export async function selfAnsweringAction(
  db: SupabaseClient, body: EmailRequest, caller: string, confirm: ConfirmPromoted, headers: Record<string, string>,
): Promise<Response | null> {
  if (body.action === 'promotions') {
    // A page asks for one event; every event at once is the tick's (a missing id would read as "all" in the claim).
    if (typeof body.eventId !== 'string' || !body.eventId) {
      return new Response(JSON.stringify({ error: 'eventId required' }), { status: 400, headers: { 'Content-Type': 'application/json', ...headers } });
    }
    return await promotionsResponse(db, body.eventId, confirm, headers);
  }
  if (body.action === 'removed') return await removedResponse(db, body.eventId, caller, body.userId, headers);
  return null;
}

/** P1927 decision 2: people waiting for a place get the event-wide emails too, one each. Each caller calls sendEmail itself, so
 *  every send site names its kind literally (P1815 email registry). */
export async function mailWaiting(
  db: SupabaseClient,
  eventId: string,
  emailType: LogEmailSendOpts['emailType'],
  send: (to: string, name: string | null) => Promise<string | null>,
  allowed: () => Promise<boolean>,
): Promise<void> {
  const waiting = await loadWaitingRecipients(db, eventId);
  if (waiting.length === 0 || !(await allowed())) return; // P1966
  await Promise.all(waiting.map(async (w) => {
    const id = await send(w.email, w.name);
    await logEmailSend(db, {
      eventId,
      profileId: w.profile_id,
      emailType,
      messageId: id,
      errorMessage: id ? undefined : 'Mailgun returned null message ID',
    });
  }));
}
