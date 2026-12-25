/**
 * P1927: emails for people on an event's waiting list.
 *
 * 1. The "you got a place" email. A promotion happens inside someone else's transaction (a cancellation, a removal,
 *    a raised limit), so it writes an owed row in `event_promotion_emails` and this sender delivers it: claimed by
 *    `claim_promotion_emails`, sent through the normal confirmation (which also schedules reminders), reported by
 *    `finish_promotion_email`. At most one email per promotion: a send whose result is unknown stays 'sending' and is
 *    never sent again; a failed send is retried up to 3 times; a person no longer registered gets nothing.
 * 2. Event-wide emails (cancelled, reinstated, changed) also go to the people waiting (founder decision 2).
 *    Removed people have no entry (the removal deletes it), and a registered person is never listed, so each person
 *    gets one email.
 */
import { escapeHtml } from './email-helpers.ts';
import type { SupabaseClient } from './email-helpers.ts';

// [FOUNDER DECISION: copy] — proposed drafts, shown at UAT for the founder to change.
export const PROMOTED_SUBJECT = (title: string) => `A place opened: you're registered for ${title}`;
export const PROMOTED_LINE =
  "A place opened and you were next on the waiting list, so you're now registered. If you can't come anymore, please cancel so the next person gets it.";

/** The normal confirmation, opened by the promotion line and with the promotion subject. */
export function withPromotedIntro<T extends { subject: string; html: string; text: string }>(email: T, title: string): T {
  const line = escapeHtml(PROMOTED_LINE);
  // The shared layout (email-helpers.ts) marks its card body with `<!-- Body -->`: the line becomes the card's first row
  // under the header. Without the marker it leads the email as a paragraph, so it is never lost.
  const anchor = email.html.indexOf('<!-- Body -->');
  const html = anchor >= 0
    ? `${email.html.slice(0, anchor)}<tr><td style="padding:24px 40px 0;font-size:16px;line-height:1.5;color:#111827;">${line}</td></tr>${email.html.slice(anchor)}`
    : `<p style="font-size:16px;line-height:1.5;color:#111827;">${line}</p>${email.html}`;
  return { ...email, subject: PROMOTED_SUBJECT(title), html, text: `${PROMOTED_LINE}\n\n${email.text}` };
}

export type WaitingRecipient = { profile_id: string; email: string; name: string | null };

/** People on the event's waiting list who are not registered, with an email address. One row per person. */
export async function loadWaitingRecipients(supabase: SupabaseClient, eventId: string): Promise<WaitingRecipient[]> {
  const { data, error } = await supabase
    .from('event_waitlist')
    .select('profile_id, profiles(email, name)')
    .eq('event_id', eventId);
  if (error || !data) {
    if (error) console.error(`waitlist recipients: could not read event ${eventId} (${error.message})`);
    return [];
  }
  const { data: registered } = await supabase.from('event_rsvps').select('profile_id').eq('event_id', eventId);
  const taken = new Set((registered ?? []).map((r) => r.profile_id as string));
  const seen = new Set<string>();
  const out: WaitingRecipient[] = [];
  for (const row of data) {
    const id = row.profile_id as string;
    const p = row.profiles as unknown as { email: string | null; name: string | null } | null;
    const email = p?.email?.trim();
    if (!email || taken.has(id) || seen.has(id)) continue;
    seen.add(id);
    out.push({ profile_id: id, email, name: p?.name ?? null });
  }
  return out;
}

type Claimed = { id: number; event_id: string; profile_id: string; attempts: number };
/** What the confirmation send returned: a message id, SENT_NO_ID, a stop marker, or null (failed, may retry). */
export type SendResult = unknown;

const CLAIMS_PER_CALL = 100;
const CLAIM_BUDGET_MS = 40_000;

/**
 * Deliver owed promotion emails for one event (a client's poke after a cancellation or a limit change) or for every
 * event (the 5-minute tick). Any caller is safe: only owed rows are sent, each at most once.
 */
export async function processPromotions(
  supabase: SupabaseClient,
  eventId: string | null,
  send: (eventId: string, userId: string) => Promise<SendResult>,
): Promise<{ sent: number; failed: number; void: number }> {
  const counts = { sent: 0, failed: 0, void: 0 };
  // One row claimed at a time, so a sender that dies mid-run leaves only the row in flight unfinished (its result is
  // unknown; the claim closes it as sent after an hour). `after` moves past each row, so one that just failed waits for
  // the next call instead of being retried at once. A time budget keeps the call inside the function's limit; the tick
  // picks up the rest.
  const started = Date.now();
  let after = 0;
  for (let i = 0; i < CLAIMS_PER_CALL && Date.now() - started < CLAIM_BUDGET_MS; i++) {
    const { data, error } = await supabase.rpc('claim_promotion_emails', { p_event: eventId, p_limit: 1, p_after: after });
    if (error) {
      console.error(`promotions: claim failed (${error.message})`);
      break;
    }
    const rows = (data ?? []) as Claimed[];
    if (rows.length === 0) break;
    // Every row a claim returns is now 'sending' and handled here, even if the claim returned more than asked for:
    // one left behind would close as sent after an hour with no email.
    for (const row of rows) {
      after = Math.max(after, row.id);
      const { outcome, note } = await deliverOne(supabase, row, send);
      const { error: finishError } = await supabase.rpc('finish_promotion_email', { p_id: row.id, p_outcome: outcome, p_error: note });
      if (finishError) console.error(`promotions: could not record outcome for ${row.id} (${finishError.message})`);
      counts[outcome] += 1;
    }
  }
  return counts;
}

/** One owed email: void if the person is no longer registered, else sent through the confirmation path. */
async function deliverOne(
  supabase: SupabaseClient,
  row: Claimed,
  send: (eventId: string, userId: string) => Promise<SendResult>,
): Promise<{ outcome: 'sent' | 'void' | 'failed'; note: string | null }> {
  let still;
  try {
    const read = await supabase
      .from('event_rsvps')
      .select('id')
      .eq('event_id', row.event_id)
      .eq('profile_id', row.profile_id)
      .maybeSingle();
    // A failed read answers { data: null, error } without throwing: it must not read as "no longer registered".
    if (read.error) return { outcome: 'failed', note: `registration read failed: ${read.error.message}` }; // nothing sent: retried
    still = read.data;
  } catch (e) {
    return { outcome: 'failed', note: e instanceof Error ? e.message : String(e) }; // nothing sent yet: retried
  }
  if (!still) return { outcome: 'void', note: 'no longer registered' };
  try {
    const result = await send(row.event_id, row.profile_id);
    // null = the provider refused or failed: retried. Anything else (an id, SENT_NO_ID, a stop, no address) is final.
    return result === null ? { outcome: 'failed', note: 'send returned null' } : { outcome: 'sent', note: null };
  } catch (e) {
    // Thrown once the send began: the provider may have accepted it, so the result is unknown and it counts as sent
    // (at most one email per promotion).
    return { outcome: 'sent', note: `result unknown: ${e instanceof Error ? e.message : String(e)}` };
  }
}
