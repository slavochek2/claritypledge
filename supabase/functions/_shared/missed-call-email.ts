/**
 * P1946: the missed-call email. PURE: no I/O. Same guards as the message alert (P1810):
 * one link to the chat, every name sanitised, the words of a person the reader never wrote to left out. It never says
 * whether a device rang, because that is not always known.
 */
import {
  type AlertEnvelope, type AlertItem, type BuiltAlertEmail, greeting, isBrandLikeName, isFirstContact, itemLine, sanitiseDisplayName,
} from './message-alert-email.ts';
import { renderCallEmail } from './call-email-layout.ts';

export interface MissedCall {
  call_id: string;
  conversation_id: string;
  caller_id: string;
  caller_name: string | null;
  started_at: string;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "14:05 UTC on 3 January": the person's own time zone is not stored, so the zone is named. */
function callTime(iso: string): string {
  const d = new Date(iso);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(d.getUTCHours())}:${two(d.getUTCMinutes())} UTC on ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** Calls are of one chat and one caller, oldest first, never empty; items are that caller's unread messages there. */
export function buildMissedCallEmail(
  { envelope, calls, items, linkBase }: { envelope: AlertEnvelope; calls: MissedCall[]; items: AlertItem[]; linkBase: string },
): BuiltAlertEmail {
  const last = calls[calls.length - 1];
  const posing = isBrandLikeName(last.caller_name);
  const name = posing ? 'A member' : sanitiseDisplayName(last.caller_name);
  // [FOUNDER DECISION: copy]
  const when = calls.length === 1 ? `at ${callTime(last.started_at)}` : `${calls.length} times, last at ${callTime(last.started_at)}`;
  const subject = `${name} tried to call you`;
  return {
    subject,
    ...renderCallEmail({
      subject,
      greeting: greeting(envelope.to_name),
      headline: `${name} tried to call you ${when}`,
      // a first contact's messages all read the same (no words of theirs): one line says it
      messages: items.filter((it, i) => !isFirstContact(it) || items.findIndex(isFirstContact) === i).map(itemLine),
      button: { label: 'Open the chat', url: `${linkBase}/chats/c/${last.conversation_id}` },
      small: `Replies to this email don't reach ${posing ? 'anyone' : name}. Answer in the chat.`,
    }),
    fromName: posing ? 'ClarityPledge' : `"${name} (ClarityPledge)"`,
    chatIds: [last.conversation_id],
  };
}
