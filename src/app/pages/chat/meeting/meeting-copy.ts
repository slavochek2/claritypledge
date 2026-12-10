/**
 * @file meeting-copy.ts
 * @description P1748: the words of the meeting UI (placeholders from the spec's Technical Design), and the invite result mapping.
 */
import type { InviteSendResult } from '@/app/data/meeting-service';

export const MEETING_COPY = {
  newMeeting: 'New meeting',
  // P1820: Google Meet's words, at the founder's request ("copy").
  startNow: 'Start an instant meeting',
  linkForLater: 'Create a meeting for later',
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
  full: 'This meeting is full',
  createFailed: "Couldn't create the meeting. Please try again.",
  leaveFailed: "Couldn't leave the meeting. Please try again.",
  letInFailed: "Couldn't update the list. Please try again.",
} as const;

export const invitedText = (email: string) => `Invite sent to ${email}`;
export const joinedAsText = (email: string) => `Joined as ${email}`;
export const inviteRowText = (email: string) => `Invite ${email}`;
export const cantAddText = (name: string) => `${name} can't be added`;
/** A request that never reached an answer (network, server error) is not a refusal: say so and offer the retry. */
export const couldntAddText = (name: string) => `Couldn't add ${name}. Please try again.`;
export const addedText = (name: string) => `${name} added`;
export const cantJoinText = (name: string | null) => `${name ?? 'Someone'} can't join`;

export const INVITE_MESSAGES: Record<Exclude<InviteSendResult, 'sent'>, string> = {
  too_many: "You've sent a lot of invites. Try again later.",
  full: MEETING_COPY.full,
  not_allowed: 'Only the host can invite people.',
  bad_email: "That doesn't look like an email address.",
  failed: "Couldn't send the invite. Please try again.",
};
