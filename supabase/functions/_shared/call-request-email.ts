/**
 * P1946: the email to the person who was asked to call back. PURE: no I/O. Same shape and guards as the message alert (P1810):
 * one link to the chat, every name sanitised, and the topic of a person the reader never wrote to left out.
 */
import {
  type AlertEnvelope, type AlertItem, type BuiltAlertEmail, greeting, isBrandLikeName, isFirstContact, itemLine, renderLines, safeText,
  sanitiseDisplayName,
} from './message-alert-email.ts';

/** The fixed words _chat_call_request_body puts before the person's own. */
const FIXED_START = /^Can you call me\?(\s*Suggested topic:)?/;

/** As long as the server lets it be, with room for links made inert. */
const TOPIC_MAX = 240;

/** `request` is one of `items`; the others are that chat's unread messages, oldest first. */
export function buildCallRequestEmail(
  { envelope, request, items, linkBase }: { envelope: AlertEnvelope; request: AlertItem; items: AlertItem[]; linkBase: string },
): BuiltAlertEmail {
  const posing = isBrandLikeName(request.author_name);
  const name = posing ? 'A member' : sanitiseDisplayName(request.author_name);
  const topic = isFirstContact(request) ? '' : safeText((request.body ?? '').replace(FIXED_START, ''), TOPIC_MAX);
  const others = isFirstContact(request) ? [] : items.filter((i) => i !== request); // without the words there is nothing to list
  // [FOUNDER DECISION: copy]
  const lines = [
    { text: greeting(envelope.to_name) },
    { text: `${name} invites you to call them back.${topic ? `\nSuggested topic: ${topic}` : ''}` },
    ...(others.length ? [{ text: others.map(itemLine).join('\n') }] : []),
    { text: '', link: { url: `${linkBase}/chats/c/${request.conversation_id}`, label: 'Open the chat to call' } },
    { text: `Replies to this email don't reach ${posing ? 'anyone' : name}. Answer in the chat.` },
  ];
  return {
    subject: `${name} invites you to call them back`,
    ...renderLines(lines),
    fromName: posing ? 'ClarityPledge' : `"${name} (ClarityPledge)"`,
    chatIds: [request.conversation_id],
  };
}
