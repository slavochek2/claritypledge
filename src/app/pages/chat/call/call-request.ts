/**
 * @file call-request.ts
 * @description P1946: the words of a call request and of the box that sends one. Pure.
 */
import type { ChatMessage } from '@/app/data/chat-mappers';
import type { CallRequestState } from '@/app/data/chat-call-requests';

/** The fixed words the server puts first (_chat_call_request_body); only what follows is the person's own. */
const FIXED_WORDS = 'Can you call me?';
export const CALL_REQUEST_LINE_MAX = 200;

// [FOUNDER DECISION: copy] every string below is a placeholder to approve at UAT.
export const CALL_REQUEST_COPY = {
  menu: 'Request a call',
  title: (first: string) => `Ask ${first} to call you`,
  placeholder: "What's it about? (optional)",
  send: 'Send',
  retry: 'Try again',
  settings: 'Settings',
  call: (first: string) => `Call ${first}`,
  own: 'You asked for a call',
  copyLink: 'Copy link',
  iphone: "Calls aren't available on iPhone yet. Write back instead.",
} as const;

/** The first name as its owner writes it ("Anne-Marie", "DeShawn"), like the rest of the chat. */
export const firstNameOf = (name: string): string => name.trim().split(/\s+/)[0] ?? '';

/** Still the words of a request: a message taken down by ClarityPledge keeps its mark but not its words (P1763). */
export const isRequestText = (body: string | null): boolean => (body ?? '').startsWith(FIXED_WORDS);

/** The person's own line of a request; '' when they wrote none. */
export function requestLine(body: string | null): string {
  const text = body ?? '';
  return (text.startsWith(FIXED_WORDS) ? text.slice(FIXED_WORDS.length) : text).trim();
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

/** What happens when they call and ClarityPledge is closed. An email is promised only when one would be sent. */
export function deviceLine(s: CallRequestState, ios: boolean): string {
  const mail = s.emails ? " We'll email you if they call." : '';
  if (ios) {
    const start = "Calls don't ring on iPhone yet.";
    if (s.phone) return `${start} With ClarityPledge closed, your other phone can ring.`;
    if (s.browsersNotIos > 0) return `${start} With ClarityPledge closed, only a browser alert can show on your other devices.`;
    return `${start} Nothing else of yours can ring.${mail}`;
  }
  if (s.phone) return 'With ClarityPledge closed, your phone can ring.';
  if (s.browsers > 0) return 'With ClarityPledge closed, only a browser alert can show.';
  return `With ClarityPledge closed, nothing can ring.${mail}`;
}
