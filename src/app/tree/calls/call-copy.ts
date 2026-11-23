/**
 * @file call-copy.ts
 * @description P1688: every string on the call proof page. All are `[copy]` placeholders: the founder rules on wording later.
 */
import type { CallFailure } from '@/lib/calls/use-call';

export const CALL_COPY = {
  title: '[copy] Call proof (development only)',
  statusPrefix: '[copy] Call status:',
  chatLabel: '[copy] Chat id',
  join: '[copy] Join call',
  joining: '[copy] Joining...',
  reconnecting: '[copy] Reconnecting...',
  micLost: '[copy] Microphone lost. Press the button below to ask for it again.',
  micAskAgain: '[copy] Ask for the microphone again',
  cancel: '[copy] Cancel',
  chatIdRequired: '[copy] Enter a chat id first.',
  soundBlocked: '[copy] Your browser is blocking the sound of this call.',
  turnOnSound: '[copy] Turn on sound',
  starting: '[copy] Starting...',
  startFailed: '[copy] Could not start the transcript. Please try again.',
  startMicFailed: '[copy] The microphone could not be opened, so nothing is being transcribed.',
  mutedMark: '[copy] Muted',
  micOn: '[copy] Mute microphone',
  micOff: '[copy] Unmute microphone',
  camOn: '[copy] Turn camera off',
  camOff: '[copy] Turn camera on',
  cameraError: '[copy] The camera could not be opened.',
  cameraSendFailed: '[copy] Your camera could not be sent to the call. The connection may be slow; try again in a moment.',
  leave: '[copy] Leave call',
  forceRelay: '[copy] Force relay path',
  startTranscript: '[copy] Start transcript',
  signedOut: '[copy] Sign in to use calls.',
  speaking: '[copy] Speaking',
  failures: {
    mic_refused: '[copy] The microphone was refused, so the call did not start.',
    failed: '[copy] The call cannot start.',
    unavailable: '[copy] The call cannot start right now.',
    signed_out: '[copy] You are signed out.',
    refused: '[copy] This chat does not allow you to join its call.',
    connection_lost: '[copy] The call connection was lost.',
    time_limit: '[copy] You were taken out of the call: the time limit was reached.',
    hidden_limit: '[copy] You were taken out of the call: the page was hidden too long.',
  } satisfies Record<CallFailure, string>,
} as const;
