/**
 * P1946: the email to the person who was asked to call back. PURE: no I/O. Same guards as the message alert (P1810):
 * one link (the page with one Call button, src/app/pages/chat/call/CallBackPage.tsx; with a ticket, through "Continue as Anna", which signs the reader in), every name sanitised, and the topic of a person the reader never wrote to left out (the email says only that there is one).
 */
import {
  type AlertEnvelope, type AlertItem, type BuiltAlertEmail, greeting, isBrandLikeName, isFirstContact, itemLine, safeText,
  sanitiseDisplayName, truncateCodePoints,
} from './message-alert-email.ts';
import { renderCallEmail } from './call-email-layout.ts';
import { firstName } from './email-helpers.ts';

/** The fixed words _chat_call_request_body puts before the person's own. */
const FIXED_START = /^Can you call me\?(\s*Suggested topic:)?/;

/** As long as the server lets it be, with room for links made inert. */
const TOPIC_MAX = 240;
/** What a mail list still shows of a subject. */
const SUBJECT_TOPIC_MAX = 60;

/** `request` is one of `items`; the others are that chat's unread messages, oldest first. `ticket`: the sign-in ticket filed for this
 *  email, or null when there is none: the button then opens the page itself, behind the normal login. */
export function buildCallRequestEmail(
  { envelope, request, items, linkBase, ticket }: { envelope: AlertEnvelope; request: AlertItem; items: AlertItem[]; linkBase: string; ticket: string | null },
): BuiltAlertEmail {
  const posing = isBrandLikeName(request.author_name);
  const name = posing ? 'A member' : sanitiseDisplayName(request.author_name);
  const first = posing || name === 'Someone' ? null : firstName(name);
  const written = safeText((request.body ?? '').replace(FIXED_START, ''), TOPIC_MAX);
  const topic = isFirstContact(request) ? '' : written;
  const others = isFirstContact(request) ? [] : items.filter((i) => i !== request); // without the words there is nothing to list
  // [FOUNDER DECISION: copy]
  const subject = `${name} asked you to call back${topic ? `: ${truncateCodePoints(topic, SUBJECT_TOPIC_MAX)}` : ''}`;
  return {
    subject,
    ...renderCallEmail({
      subject,
      greeting: greeting(envelope.to_name),
      headline: `${name} invites you to call them back`,
      detail: topic ? { label: 'Suggested topic', value: topic } : undefined,
      note: written && !topic ? 'They suggested a topic. Open the page to see it.' : undefined,
      messages: others.map(itemLine),
      button: { label: first ? `Call ${first}` : 'Call back', url: `${linkBase}${ticket ? `/auth/call-link?ticket=${ticket}` : `/chats/c/${request.conversation_id}/call`}` },
      small: `${ticket ? 'The button signs you in, so please don\'t forward this email. ' : ''}Replies to this email don't reach ${posing ? 'anyone' : name}. Answer in the chat.`,
    }),
    fromName: posing ? 'ClarityPledge' : `"${name} (ClarityPledge)"`,
    chatIds: [request.conversation_id],
  };
}
