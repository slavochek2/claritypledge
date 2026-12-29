/**
 * @file door-copy.ts
 * @description P1809 D7: the words of the meeting link's door, most of them Google Meet's.
 */
import { copyOf } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
export const DOOR_COPY = copyOf(() => ({
  heading: t`Join the meeting`, // while the host's name is unknown
  invited: (host: string) => t`${host} invited you to a meeting`,
  continueEmail: t`Continue with email`, // [FOUNDER DECISION at UAT: copy] P1955; "Continue with Google" is the shared button's own
  continueGuest: t`Join as guest`,
  otherWays: t`Other ways to join`, // founder, 2026-12-29
  nameLabel: t`Enter your name`,
  ask: t`Ask to join`,
  joiningAs: (name: string, guest: boolean) => (guest ? t`Joining as ${name} (guest)` : t`Joining as ${name}`), // founder, 2026-12-29
  // [FOUNDER DECISION at UAT: copy] P1955, the email step
  emailLabel: t`Enter your email`,
  sendLink: t`Email me a link`,
  sending: t`Sending...`,
  checkEmail: t`Check your email`,
  sentTo: (email: string) => t`We sent a link to ${email}. Open it to come back to this meeting.`,
  sendAgain: t`Send it again`,
  sentAgain: t`We sent it again.`,
  otherEmail: t`Use a different email`,
  emailFailed: t`We couldn't send the email. Please try again.`,
  micQuestion: t`Do you want people in the meeting to see and hear you?`, // [copy] P1857 D84
  allowMicAndCamera: t`Allow microphone and camera`,
  continueWithout: t`Continue without`,
  missingName: t`Enter your name to join.`,
  failed: t`We couldn't reach the meeting. Please try again.`,
} as const));
