/**
 * @file call-request.ts
 * @description P1946: the words of a call request and of the box that sends one. Pure.
 */
import type { ChatMessage } from '@/app/data/chat-mappers';
import type { CallRequestState } from '@/app/data/chat-call-requests';

/** The fixed words the server puts first (_chat_call_request_body); only what follows is the person's own. They are what emails and
 *  the chat list show; the card has its own sentence. */
const FIXED_WORDS = 'Can you call me?';
const FIXED_START = /^Can you call me\?(\s*Suggested topic:)?/;
export const CALL_REQUEST_LINE_MAX = 200;

// [FOUNDER DECISION: copy] every string below is a placeholder to approve at UAT.
export const CALL_REQUEST_COPY = {
  menu: 'Request a call back',
  title: (first: string) => `Ask ${first} to call you back`,
  placeholder: 'Suggested topic (optional)',
  send: 'Send',
  retry: 'Try again',
  call: (first: string) => `Call ${first}`,
  own: (name: string) => `You asked ${name} to call you back`,
  asked: (name: string) => `${name} invites you to call them back`,
  emailed: (first: string) => `We emailed ${first} an invitation to call you back`,
  topic: (line: string) => `Suggested topic: ${line}`,
  iphone: "Calls aren't available on iPhone yet. Write back instead.",
} as const;

/** The first name as its owner writes it ("Anne-Marie", "DeShawn"), like the rest of the chat. */
export const firstNameOf = (name: string): string => name.trim().split(/\s+/)[0] ?? '';

/** Still the words of a request: a message taken down by ClarityPledge keeps its mark but not its words (P1763). */
export const isRequestText = (body: string | null): boolean => (body ?? '').startsWith(FIXED_WORDS);

/** The person's own line of a request; '' when they wrote none. */
export function requestLine(body: string | null): string {
  return (body ?? '').replace(FIXED_START, '').trim();
}

/** What the edit box holds of a message: a request's line without the fixed words, any other message whole. `stored` already has
 *  its tags in it (storedFromMessage): their positions count from the start of the whole body. */
export function editableWords(m: Pick<ChatMessage, 'callRequest'> | null, stored: string): string {
  return m?.callRequest ? requestLine(stored) : stored;
}

export function editErrorText(e: unknown): string {
  const why = e instanceof Error ? e.message : '';
  if (/empty/.test(why)) return 'A message cannot be empty.';
  if (/call request too long/.test(why)) return `That is too long (${CALL_REQUEST_LINE_MAX} characters at most).`;
  return 'Could not save. Try again.';
}

/** "You can ask again on 5 January", in the viewer's own time zone. */
export function askAgainText(nextAt: string): string {
  return `You can ask again on ${new Date(nextAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}`;
}

/** Where the call will reach the person asking; null when a device of theirs rings anyway. `app`: offer the Android app. */
export function reachLine(s: CallRequestState, ios: boolean, inApp: boolean): { text: string; app: boolean } | null {
  if (ios && s.phone) return { text: "Calls don't ring on iPhone yet. Your other phone will ring.", app: false };
  if (ios && s.browsersNotIos > 0) return { text: "Calls don't ring on iPhone yet. You can answer on your computer.", app: false };
  if (ios) return { text: "Calls don't ring on iPhone yet. Keep ClarityPledge open on a computer to get the call.", app: false };
  if (s.phone || s.browsersNotIos > 0) return null; // an iPhone's browser cannot answer
  return inApp
    ? { text: 'Keep ClarityPledge open to get the call.', app: false }
    : { text: 'This browser rings only while ClarityPledge is open.', app: true };
}
