/**
 * @file door-copy.ts
 * @description P1809 D7: the words of the meeting link's door, copied from Google Meet.
 */
export const DOOR_COPY = {
  heading: 'Join the meeting', // while the host's name is unknown
  invited: (host: string) => `${host} invited you to a meeting`,
  continueGuest: 'Continue as guest',
  orSignIn: 'Or sign in to join',
  signIn: 'Sign in',
  nameHeading: 'Enter your name to join',
  nameLabel: 'Enter your name',
  ask: 'Ask to join',
  micQuestion: 'Do you want people in the meeting to see and hear you?', // [copy] P1857 D84
  allowMicAndCamera: 'Allow microphone and camera',
  continueWithout: 'Continue without',
  back: 'Back',
  missingName: 'Enter your name to join.',
  failed: "We couldn't reach the meeting. Please try again.",
} as const;
