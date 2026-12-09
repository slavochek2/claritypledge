/**
 * P1810: adapter to P1815's sendEmail. Fails closed: until P1815's helper (which appends the
 * unsubscribe link and re-reads the person's stop) is present on this branch, nothing is sent.
 */
import * as helpers from './email-helpers.ts';
import type { SupabaseClient } from './email-helpers.ts';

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

/** Maps the P1815 helper's answer. Only a definite "not sent" is 'rejected' (retried); a null may follow a 5xx the provider accepted. */
export function mapSendResult(r: unknown, sentinels: { stopped: unknown; stopUnknown: unknown }): AlertSendOutcome {
  if (r === sentinels.stopped) return { outcome: 'stopped' };
  if (r === sentinels.stopUnknown) return { outcome: 'rejected', error: 'stop state unknown' };
  if (r === null || r === undefined) return { outcome: 'unknown', error: 'provider did not confirm the send' };
  if (typeof r === 'string') return { outcome: 'sent', providerId: r };
  return { outcome: 'rejected', error: 'unexpected send result' };
}

export async function sendMessageAlert(input: AlertSendInput): Promise<AlertSendOutcome> {
  if (!('EMAIL_STOPPED' in helpers)) {
    return { outcome: 'rejected', error: 'P1815 send helper not present' };
  }
  const h = helpers as unknown as Record<string, unknown>;
  const send = h.sendEmail as unknown as (o: unknown) => Promise<unknown>;
  try {
    const r = await send({
      kind: 'message_alert',
      to: input.to,
      subject: input.subject,
      html: input.html,
      text: input.text,
      fromName: input.fromName,
      fromLocalPart: 'messages',
      stopCheck: { supabase: input.supabase, profileId: input.profileId, chatIds: input.chatIds },
    });
    return mapSendResult(r, { stopped: h.EMAIL_STOPPED, stopUnknown: h.EMAIL_STOP_UNKNOWN });
  } catch (err) {
    // The request may have reached the provider: never retried.
    return { outcome: 'unknown', error: err instanceof Error ? err.message : 'send threw' };
  }
}
