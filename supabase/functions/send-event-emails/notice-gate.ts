// P1966: whether an event email may go out. An event-wide notice is sent only when the event is in the state it announces,
// and each kind a limited number of times an hour per event. A confirmation is limited per person and event.
//
// Only the email is refused, never the schedule work beside it: a reinstated or moved event must get its reminders back
// even when its notice is not sent again.
import { reserveMailSlot, type RpcClient } from '../_shared/mail-rate-limit.ts';
import { tokenDigest } from '../_shared/token-digest.ts';
import type { SupabaseClient } from '../_shared/email-helpers.ts';
import type { EmailRequest } from './routing.ts';

export type NoticeKind = 'cancel' | 'uncancel' | 'update' | 'confirmation';

/**
 * Per hour, the longest window mail_rate_limits keeps rows for. A host may correct a time or place several times in a row.
 * One more cancellation than "back on": an event cancelled and reinstated over and over must still end on a true "cancelled".
 */
const HOURLY_LIMIT: Record<NoticeKind, number> = { cancel: 4, uncancel: 3, update: 6, confirmation: 3 };

/** cancel, uncancel and update are the event host's alone; every other action passes here. */
export async function hostMayRun(supabase: SupabaseClient, action: EmailRequest['action'], eventId: string, caller: string): Promise<boolean> {
  if (action !== 'cancel' && action !== 'uncancel' && action !== 'update') return true;
  const { data: eventCheck } = await supabase.from('events').select('host_id').eq('id', eventId).single();
  return !!eventCheck && eventCheck.host_id === caller;
}

/** Only a cancellation is true of a cancelled event; every other notice speaks of an event that is on. */
export function matchesState(kind: NoticeKind, status: string | null | undefined): boolean {
  return (status === 'cancelled') === (kind === 'cancel');
}

/**
 * Takes one of this hour's sends for the kind. When the limiter itself fails, the email goes out: a person who is not told
 * that their event is cancelled is worse off than one told twice.
 */
async function takeSlot(db: unknown, kind: NoticeKind, eventId: string, personId = ''): Promise<boolean> {
  const key = await tokenDigest(`event-notice:${kind}:${eventId}:${personId}`);
  const slot = await reserveMailSlot(db as RpcClient, 'send-event-emails', 'target', key, { limit: HOURLY_LIMIT[kind], windowSeconds: 60 * 60 });
  if (slot.allowed || 'unavailable' in slot) return true;
  console.warn(`[send-event-emails] ${kind} notice for event ${eventId} not sent: hourly limit reached`);
  return false;
}

/**
 * Whether one event-wide notice may go out, asked before each recipient and answered once for all of them. The hour's send is
 * taken at the first question, so a host who edits an event nobody has joined yet uses nothing up.
 */
export function noticeGate(db: unknown, kind: 'cancel' | 'uncancel' | 'update', event: { id: string; status?: string | null }): () => Promise<boolean> {
  let answer: Promise<boolean> | undefined;
  return () => answer ??= matchesState(kind, event.status) ? takeSlot(db, kind, event.id) : Promise.resolve(false);
}

/** A person's own confirmation. One for a place the waiting list gave (P1927) is sent once per promotion already, so it never
 *  counts; it still needs the event to be on. */
export async function confirmationAllowed(db: unknown, event: { id: string; status?: string | null }, personId: string, promoted = false): Promise<boolean> {
  return matchesState('confirmation', event.status) && (promoted || await takeSlot(db, 'confirmation', event.id, personId));
}
