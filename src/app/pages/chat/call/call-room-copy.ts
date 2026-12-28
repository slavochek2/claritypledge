/**
 * @file call-room-copy.ts
 * @description P1711: every string of a call in a chat (the call control, the panel, the bar, every end and refusal).
 * Approved by the founder on the wording page (2026-11-25), every line OK. The one string not on that page keeps its `[copy]`
 * marker until it is approved: hidden_limit.
 */
import type { CallFailure } from '@/lib/calls/use-call';
import type { ChatCallEndReason } from '@/app/data/chat-calls';

export const ROOM_CALL_COPY = {
  // The call control in the chat's header
  call: 'Call',
  joinCall: 'Join call',
  switchToThis: 'Switch to this call',
  joining: 'Joining...',
  // The panel under the header
  inCall: 'In call',
  reconnecting: 'Reconnecting...',
  /** P1862: the connection bars (read out, and on hover) and the line for a connection that stays weak. */
  connection: { excellent: 'Connection: very good', good: 'Connection: good', poor: 'Connection: weak', lost: 'Connection: lost' },
  yourConnectionWeak: 'Your connection is weak',
  theirConnectionWeak: (name: string) => `${name}'s connection is weak`,
  mute: 'Mute',
  unmute: 'Unmute',
  // Named for what pressing does, like mute/unmute (review round 32, Gemini 3, GLM 3).
  turnCameraOn: 'Turn camera on',
  turnCameraOff: 'Turn camera off',
  cameraStarting: 'Starting camera...',
  // P1780: screen sharing
  shareScreen: 'Share screen',
  stopSharing: 'Stop sharing',
  shareStarting: 'Starting...',
  youAreSharing: 'You are sharing your screen',
  isSharing: (name: string) => `${name} is sharing their screen`,
  openShare: 'Open',
  backToCall: 'Back to the call',
  shareRefused: 'Your screen could not be shared. Check that this browser may record your screen, then try again.',
  shareLoading: 'Loading the shared screen...',
  leave: 'Leave',
  micLost: 'Your microphone was lost.',
  micOff: 'Your microphone could not be turned on. Allow it in your browser, then press Unmute again.', // [copy] P1857 D84
  /** P1865 §2: the host muted this person's microphone. */
  hostMuted: 'The host muted you. You can unmute yourself.',
  /** P1865 §3: the host removed this person (confirmed by the server). Two sentences, with today's Rejoin button. */
  removedByHost: 'You were removed from the call. Only the host can let you back in.',
  micAskAgain: 'Ask for the microphone again',
  micAsking: 'Asking...',
  cameraError: 'The camera could not be opened.',
  cameraSendFailed: 'Your camera could not be sent. The connection may be slow; try again in a moment.',
  soundBlocked: 'Your browser is blocking the call sound.',
  turnOnSound: 'Turn on sound',
  speaking: 'Speaking',
  mutedMark: 'Muted',
  dismiss: 'OK',
  // The bar on other pages
  barInCall: (chatName: string) => `In a call: ${chatName}`,
  barReturn: 'Return',
  // Where the record controls of the live session and the explain-back were (D2)
  micInUse: 'Your call is using the microphone. Leave the call to record here.',
  /** Every way a call can end or be refused, each with its own message (D8). */
  ends: {
    signed_out: 'You are signed out.',
    refused: 'You cannot join a call in this chat.',
    not_open: 'Calls are not open yet.',
    month_used: 'The call service is at capacity.',
    sweep_down: 'Calls are paused for a moment. Try again in a few minutes.',
    call_full: 'This call is full.',
    busy: 'Calls are busy right now. Try again later.',
    share_used: "You've used this month's meeting hours.",
    too_many: 'Too many tries. Wait a few minutes and try again.',
    call_over: 'This call has ended.',
    not_answered: 'The call has not been answered.', // [copy]
    answered_elsewhere: 'Answered on another device.', // [copy]
    host_hours_used: "The host has used this month's meeting hours.",
    upgrade_needed: "This call is one-on-one on the host's free plan.",
    unavailable: 'The call cannot start right now.',
    failed: 'The call could not start.',
    mic_refused: 'The microphone was refused, so the call did not start.',
    connection_lost: 'The call connection was lost.',
    time_limit: 'The call ended: it reached its time limit.',
    hidden_limit: '[copy] You left the call: the page was hidden too long.',
    taken_over: 'You joined this call on another device.',
    removed: 'You were removed from the call.',
    room_closed: 'That breakout room is closed.', // [copy] P1908
    room_not_yours: 'That breakout room is not open to you.', // [copy] P1908
    own_time_over: "Your time in this call ended. The host's free plan allows one-on-one calls.", // [copy] draft
    ended: 'The call ended.',
  } satisfies Record<CallFailure, string>,
  /** A server end, read from the call row (D8). */
  serverEnds: {
    hour: 'The call ended: it reached its time limit.',
    alone: 'The call ended because you were alone.',
    empty: 'The call ended.',
    budget: "The call ended: this month's calls are used up.",
    // A direct call's ends (D15). D23: a hang-up shows no message; the rest are the caller's outcomes (D22).
    declined: 'Call declined', // [copy]
    cancelled: 'The call was cancelled.', // [copy]
    missed: 'No answer', // [copy]
    busy: 'Busy', // [copy]
    hung_up: 'The call ended.',
  } satisfies Record<ChatCallEndReason, string>,
} as const;

/** P1892 D5: a full call. The second sentence only for someone who can write in the chat. */
export const callFullText = (canWrite: boolean) => (canWrite ? `${ROOM_CALL_COPY.ends.call_full} You can still write in the chat.` : ROOM_CALL_COPY.ends.call_full); // [copy]

/** The message for how the last call ended: the call row's reason when the server ended it and the row was read. The server
 *  ends a call by removing its people first, so a removal with a reason is that call's end (review round 74, Codex 1). */
export function endMessage(failure: CallFailure, serverReason: ChatCallEndReason | null, canWrite = false, removedByHost = false): string {
  // P1865: only when the server confirmed that the host removed this person. P1892 reads a removal near this person's own
  // end as `own_time_over`, so a host removal there is still the host's.
  if ((failure === 'removed' || failure === 'own_time_over') && removedByHost) return ROOM_CALL_COPY.removedByHost;
  if (failure === 'call_full') return callFullText(canWrite);
  if ((failure === 'ended' || failure === 'removed') && serverReason) return ROOM_CALL_COPY.serverEnds[serverReason];
  return ROOM_CALL_COPY.ends[failure];
}
