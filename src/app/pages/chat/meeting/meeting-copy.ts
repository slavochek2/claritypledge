/**
 * @file meeting-copy.ts
 * @description P1748: the words of the meeting UI (placeholders from the spec's Technical Design), and the invite result mapping.
 */
import type { InviteSendResult } from '@/app/data/meeting-service';

export const MEETING_COPY = {
  newMeeting: 'New meeting',
  startNow: 'Start a meeting now',
  linkForLater: 'Get a link for later',
  linkTitle: 'Meeting link',
  inviteByEmail: 'Invite by email',
  sendInvite: 'Send invite',
  makeNewLink: 'Make a new link',
  leaveMeeting: 'Leave meeting',
  leaveTitle: 'Leave this meeting?',
  leaveBody: "You'll lose this chat and its history. You can come back only if you're let in again.",
  readyTitle: "Your meeting's ready",
  readyLine: 'People who open the link wait until you let them in.',
  copy: 'Copy link',
  copied: 'Link copied',
  full: 'This meeting is full',
  createFailed: "Couldn't create the meeting. Please try again.",
  leaveFailed: "Couldn't leave the meeting. Please try again.",
  letInFailed: "Couldn't update the list. Please try again.",
  emailLabel: 'Email address',
} as const;

export const invitedText = (email: string) => `Invite sent to ${email}`;
export const cantJoinText = (name: string | null) => `${name ?? 'Someone'} can't join`;

export const INVITE_MESSAGES: Record<Exclude<InviteSendResult, 'sent'>, string> = {
  too_many: "You've sent a lot of invites. Try again later.",
  full: MEETING_COPY.full,
  not_allowed: 'Only the host can invite people.',
  bad_email: "That doesn't look like an email address.",
  failed: "Couldn't send the invite. Please try again.",
};
