/**
 * P1810: adapter to P1815's sendEmail, which re-reads the person's stop and adds the unsubscribe
 * link before handing the email to the provider.
 */
import { EMAIL_STOP_UNKNOWN, EMAIL_STOPPED, sendEmail, type SupabaseClient } from './email-helpers.ts';

export type AlertSendOutcome =
  | { outcome: 'sent'; providerId: string }
  | { outcome: 'stopped' }
  | { outcome: 'rejected'; error: string }
  | { outcome: 'unknown'; error: string };

export interface AlertSendInput {
  supabase: SupabaseClient;
  profileId: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  fromName: string;
  chatIds: string[];
}

/**
 * Maps the P1815 helper's answer. 'rejected' (retried) only when nothing reached the provider:
 * an unreadable stop is checked before any send. A null is 'unknown' (never retried): it may follow
 * a 5xx the provider accepted, and P1815 also returns null when the unsubscribe ticket could not be
 * written, so that one alert is dropped rather than risk a second copy.
 */
export function mapSendResult(r: unknown, sentinels: { stopped: unknown; stopUnknown: unknown }): AlertSendOutcome {
  if (r === sentinels.stopped) return { outcome: 'stopped' };
  if (r === sentinels.stopUnknown) return { outcome: 'rejected', error: 'stop state unknown' };
  if (r === null || r === undefined) return { outcome: 'unknown', error: 'provider did not confirm the send' };
  if (typeof r === 'string') return { outcome: 'sent', providerId: r };
  return { outcome: 'rejected', error: 'unexpected send result' };
}

/** The three emails of the alert job. Each names its registered kind literally (p1815-email-registry.test.ts finds the send sites). */
export function sendMessageAlert(input: AlertSendInput): Promise<AlertSendOutcome> {
  return outcomeOf(() => sendEmail({ kind: 'message_alert', ...fieldsOf(input) }));
}

/** P1946: stopped by the same "messages" setting, and tagged on its own. */
export function sendMissedCallAlert(input: AlertSendInput): Promise<AlertSendOutcome> {
  return outcomeOf(() => sendEmail({ kind: 'missed_call', ...fieldsOf(input) }));
}

/** P1946: the same, to the person who was asked to call back. */
export function sendCallRequestAlert(input: AlertSendInput): Promise<AlertSendOutcome> {
  return outcomeOf(() => sendEmail({ kind: 'call_request', ...fieldsOf(input) }));
}

function fieldsOf(input: AlertSendInput) {
  return {
    to: input.to,
    subject: input.subject,
    html: input.html,
    text: input.text,
    fromName: input.fromName,
    fromLocalPart: 'messages',
    stopCheck: { supabase: input.supabase, profileId: input.profileId, chatIds: input.chatIds },
  };
}

async function outcomeOf(send: () => Promise<unknown>): Promise<AlertSendOutcome> {
  try {
    return mapSendResult(await send(), { stopped: EMAIL_STOPPED, stopUnknown: EMAIL_STOP_UNKNOWN });
  } catch (err) {
    // The request may have reached the provider: never retried.
    return { outcome: 'unknown', error: err instanceof Error ? err.message : 'send threw' };
  }
}
