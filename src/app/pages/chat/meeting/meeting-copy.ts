/**
 * @file meeting-copy.ts
 * @description P1748: the words of the meeting UI (placeholders from the spec's Technical Design), and the invite result mapping.
 */
import type { InviteSendResult } from '@/app/data/meeting-service';

export const MEETING_COPY = {
  newMeeting: 'New meeting',
  meeting: 'Meeting', // P1852 D1: the header button
  // P1820: Google Meet's words, at the founder's request ("copy").
  startNow: 'Start an instant meeting',
  linkForLater: 'Create a meeting for later',
  schedule: 'Schedule in calendar', // P1852 D3
  namePlaceholder: 'Meeting name (optional)', // P1947 D6
  scheduleLine: 'Opens with the meeting link filled in. Choose the time and the people there.', // the prototype's words
  laterTitle: "Here's your joining information",
  laterLine: 'Send this to people that you want to meet with. Make sure that you save it so that you can use it later, too.',
  linkTitle: 'Meeting link',
  makeNewLink: 'Make a new link',
  leaveMeeting: 'Leave chat', // founder UAT 2026-12-10: it leaves the chat; the call has its own Leave
  leaveTitle: 'Leave this chat?',
  leaveBody: "You'll lose this chat and its history. You can come back only if you're let in again.",
  readyTitle: "Your meeting's ready",
  meetingDetails: 'Meeting details', // Meet's label for the same icon
  addOthers: 'Add others',
  readyShare: 'Or share this meeting link with others that you want in the meeting',
  readyLine: 'People who use this meeting link must get your permission before they can join.',
  addPeople: 'Add people',
  inviteTab: 'Invite',
  addField: 'Enter name or email',
  suggestions: 'Suggestions',
  inMeeting: 'In meeting',
  // [FOUNDER DECISION: label] Google's says "Send email" because it only emails; ours also adds people directly.
  add: 'Add',
  noOne: 'No one found. Type an email to invite someone new.',
  copy: 'Copy link',
  copied: 'Link copied',
  createFailed: "Couldn't create the meeting. Please try again.",
  leaveFailed: "Couldn't leave the meeting. Please try again.",
  letInFailed: "Couldn't update the list. Please try again.",
  // P1825: the host's admission words (Google Meet's, at the founder's request).
  admit: 'Admit',
  admitAll: 'Admit all',
  view: 'View',
  deny: 'Deny',
  close: 'Close',
  waitingHeading: 'Waiting to be admitted',
  inTheMeeting: 'In the meeting',
} as const;

/** P1852: the calendar event's title: the name the host typed (P1947), else the host's. [FOUNDER DECISION at UAT: copy] */
export const calendarTitle = (host: string | null, typed = '') => typed.trim() || (host?.trim() ? `${host.trim()}'s meeting` : 'Meeting');

/** P1809: the label beside a held account's name. */
export const GUEST_LABEL = 'guest';
/** P1809: a name with the guest label, "Ana (guest)", for sentences. */
export const nameWithGuest = (name: string, isGuest: boolean | undefined) => (isGuest ? `${name} (${GUEST_LABEL})` : name);

/** P1825 §3: the chip's text, "1 guest waiting" / "{n} guests waiting". */
export const guestsWaitingText = (n: number) => (n === 1 ? '1 guest waiting' : `${n} guests waiting`);
/** P1825 §3: the popup's line for the people who just asked. */
export const wantsToJoinText = (people: ReadonlyArray<{ name: string | null; isGuest?: boolean }>) => {
  const first = nameWithGuest(people[0]?.name ?? 'Someone', people[0]?.isGuest);
  if (people.length <= 1) return `${first} wants to join this call`;
  if (people.length === 2) return `${first} and 1 other want to join`;
  return `${first} and ${people.length - 1} others want to join`;
};
/** P1825 §4: the per-person menu's accessible name. */
export const moreOptionsText = (name: string | null) => `More options for ${name ?? 'Someone'}`;
/** P1825 §5: the minimised pill's count. */
export const pillWaitingText = (n: number) => ` · ${n} waiting`;

export const invitedText = (email: string) => `Invite sent to ${email}`;
export const joinedAsText = (email: string) => `Joined as ${email}`;
export const inviteRowText = (email: string) => `Invite ${email}`;
export const cantAddText = (name: string) => `${name} can't be added`;
/** A request that never reached an answer (network, server error) is not a refusal: say so and offer the retry. */
export const couldntAddText = (name: string) => `Couldn't add ${name}. Please try again.`;
export const addedText = (name: string) => `${name} added`;
/** P1892: admitted while the call had no free place. [FOUNDER DECISION: copy] drafts */
const CALL_FULL = 'The call is full.';
export const inChatCallFullText = (name: string | null) => `${name ?? 'Someone'} is in the chat. ${CALL_FULL}`;
export const ALL_IN_CHAT_CALL_FULL = `They are in the chat. ${CALL_FULL}`;
/** Said after a press that worked: information, never drawn as a failure. */
export const isInformation = (line: string) => line.endsWith(CALL_FULL);
export const cantJoinText = (name: string | null) => `${name ?? 'Someone'} can't join`;

export const INVITE_MESSAGES: Record<Exclude<InviteSendResult, 'sent'>, string> = {
  too_many: "You've sent a lot of invites. Try again later.",
  full: "Couldn't send the invite. Please try again.", // groups have no size limit since P1892; an old server's answer
  not_allowed: 'Only the host can invite people.',
  bad_email: "That doesn't look like an email address.",
  failed: "Couldn't send the invite. Please try again.",
};
