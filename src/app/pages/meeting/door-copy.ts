/**
 * @file door-copy.ts
 * @description P1809 D7: the words of the meeting link's door, copied from Google Meet.
 */
import { copyOf } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
export const DOOR_COPY = copyOf(() => ({
  heading: t`Join the meeting`, // while the host's name is unknown
  invited: (host: string) => t`${host} invited you to a meeting`,
  continueGuest: t`Continue as guest`,
  orSignIn: t`Or sign in to join`,
  signIn: t`Sign in`,
  nameHeading: t`Enter your name to join`,
  nameLabel: t`Enter your name`,
  ask: t`Ask to join`,
  micQuestion: t`Do you want people in the meeting to see and hear you?`, // [copy] P1857 D84
  allowMicAndCamera: t`Allow microphone and camera`,
  continueWithout: t`Continue without`,
  back: t`Back`,
  missingName: t`Enter your name to join.`,
  failed: t`We couldn't reach the meeting. Please try again.`,
} as const));
