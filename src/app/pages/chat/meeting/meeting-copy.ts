/**
 * @file meeting-copy.ts
 * @description P1748: the words of the meeting UI (placeholders from the spec's Technical Design), and the invite result mapping.
 */
import { copyOf, follow, wordingsOf } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
import type { InviteSendResult } from '@/app/data/meeting-service';

export const MEETING_COPY = copyOf(() => ({
  newMeeting: t`New meeting`,
  meeting: t`Meeting`, // P1852 D1: the header button
  // P1820: Google Meet's words, at the founder's request ("copy").
  startNow: t`Start an instant meeting`,
  linkForLater: t`Create a meeting for later`,
  schedule: t`Schedule in calendar`, // P1852 D3
  namePlaceholder: t`Meeting name (optional)`, // P1947 D6
  scheduleLine: t`Opens with the meeting link filled in. Choose the time and the people there.`, // the prototype's words
  laterTitle: t`Here's your joining information`,
  laterLine: t`Send this to people that you want to meet with. Make sure that you save it so that you can use it later, too.`,
  linkTitle: t`Meeting link`,
  makeNewLink: t`Make a new link`,
  leaveMeeting: t`Leave chat`, // founder UAT 2026-12-10: it leaves the chat; the call has its own Leave
  leaveTitle: t`Leave this chat?`,
  leaveBody: t`You'll lose this chat and its history. You can come back only if you're let in again.`,
  readyTitle: t`Your meeting's ready`,
  meetingDetails: t`Meeting details`, // Meet's label for the same icon
  addOthers: t`Add others`,
  readyShare: t`Or share this meeting link with others that you want in the meeting`,
  readyLine: t`People who use this meeting link must get your permission before they can join.`,
  addPeople: t`Add people`,
  inviteTab: t`Invite`,
  addField: t`Enter name or email`,
  suggestions: t`Suggestions`,
  inMeeting: t`In meeting`,
  // [FOUNDER DECISION: label] Google's says "Send email" because it only emails; ours also adds people directly.
  add: t`Add`,
  noOne: t`No one found. Type an email to invite someone new.`,
  copy: t`Copy link`,
  copied: t`Link copied`,
  createFailed: t`Couldn't create the meeting. Please try again.`,
  leaveFailed: t`Couldn't leave the meeting. Please try again.`,
  letInFailed: t`Couldn't update the list. Please try again.`,
  // P1825: the host's admission words (Google Meet's, at the founder's request).
  admit: t`Admit`,
  admitAll: t`Admit all`,
  view: t`View`,
  deny: t`Deny`,
  close: t`Close`,
  waitingHeading: t`Waiting to be admitted`,
  inTheMeeting: t`In the meeting`,
} as const));

/** P1852: the calendar event's title: the name the host typed (P1947), else the host's. [FOUNDER DECISION at UAT: copy] */
export const calendarTitle = (host: string | null, typed = '') => typed.trim() || (host?.trim() ? t`${host.trim()}'s meeting` : t`Meeting`);

/** P1809: the label beside a held account's name. */
export let GUEST_LABEL = follow(() => t`guest`, (words) => { GUEST_LABEL = words; });
/** P1809: a name with the guest label, "Ana (guest)", for sentences. */
export const nameWithGuest = (name: string, isGuest: boolean | undefined) => (isGuest ? `${name} (${GUEST_LABEL})` : name);

/** P1825 §3: the chip's text, "1 guest waiting" / "{n} guests waiting". */
export const guestsWaitingText = (n: number) => (n === 1 ? t`1 guest waiting` : t`${n} guests waiting`);
/** P1825 §3: the popup's line for the people who just asked. */
export const wantsToJoinText = (people: ReadonlyArray<{ name: string | null; isGuest?: boolean }>) => {
  const first = nameWithGuest(people[0]?.name ?? t`Someone`, people[0]?.isGuest);
  if (people.length <= 1) return t`${first} wants to join this call`;
  if (people.length === 2) return t`${first} and 1 other want to join`;
  return t`${first} and ${people.length - 1} others want to join`;
};
/** P1825 §4: the per-person menu's accessible name. */
export const moreOptionsText = (name: string | null) => (name != null ? t`More options for ${name}` : t`More options for Someone`);
/** P1825 §5: the minimised pill's count. */
export const pillWaitingText = (n: number) => t` · ${n} waiting`;

export const invitedText = (email: string) => t`Invite sent to ${email}`;
export const joinedAsText = (email: string) => t`Joined as ${email}`;
export const inviteRowText = (email: string) => t`Invite ${email}`;
export const cantAddText = (name: string) => t`${name} can't be added`;
/** A request that never reached an answer (network, server error) is not a refusal: say so and offer the retry. */
export const couldntAddText = (name: string) => t`Couldn't add ${name}. Please try again.`;
export const addedText = (name: string) => t`${name} added`;
/** P1892: admitted while the call had no free place. [FOUNDER DECISION: copy] drafts */
let CALL_FULL = follow(() => t`The call is full.`, (words) => { CALL_FULL = words; });
export const inChatCallFullText = (name: string | null) => {
  const inChat = name != null ? t`${name} is in the chat.` : t`Someone is in the chat.`;
  return `${inChat} ${CALL_FULL}`; // two whole sentences; isInformation reads the second one at the end
};
export let ALL_IN_CHAT_CALL_FULL = follow(() => t`They are in the chat. ${CALL_FULL}`, (words) => { ALL_IN_CHAT_CALL_FULL = words; });
/** Said after a press that worked: information, never drawn as a failure. */
export const isInformation = (line: string) => wordingsOf(CALL_FULL).some((words) => line.includes(words));
export const cantJoinText = (name: string | null) => (name != null ? t`${name} can't join` : t`Someone can't join`);

export const INVITE_MESSAGES: Record<Exclude<InviteSendResult, 'sent'>, string> = copyOf(() => ({
  too_many: t`You've sent a lot of invites. Try again later.`,
  full: t`Couldn't send the invite. Please try again.`, // groups have no size limit since P1892; an old server's answer
  not_allowed: t`Only the host can invite people.`,
  bad_email: t`That doesn't look like an email address.`,
  failed: t`Couldn't send the invite. Please try again.`,
}));
