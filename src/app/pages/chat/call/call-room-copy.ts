/**
 * @file call-room-copy.ts
 * @description P1711: every string of a call in a chat (the call control, the panel, the bar, every end and refusal).
 * Approved by the founder on the wording page (2026-11-25), every line OK. The one string not on that page keeps its `[copy]`
 * marker until it is approved: hidden_limit.
 */
import { copyOf } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
import type { CallFailure } from '@/lib/calls/use-call';
import type { ChatCallEndReason } from '@/app/data/chat-calls';

export const ROOM_CALL_COPY = copyOf(() => ({
  // The call control in the chat's header
  call: t`Call`,
  joinCall: t`Join call`,
  switchToThis: t`Switch to this call`,
  joining: t`Joining...`,
  // The panel under the header
  inCall: t`In call`,
  reconnecting: t`Reconnecting...`,
  /** P1862: the connection bars (read out, and on hover) and the line for a connection that stays weak. */
  connection: { excellent: t`Connection: very good`, good: t`Connection: good`, poor: t`Connection: weak`, lost: t`Connection: lost` },
  yourConnectionWeak: t`Your connection is weak`,
  theirConnectionWeak: (name: string) => t`${name}'s connection is weak`,
  mute: t`Mute`,
  unmute: t`Unmute`,
  // Named for what pressing does, like mute/unmute (review round 32, Gemini 3, GLM 3).
  turnCameraOn: t`Turn camera on`,
  turnCameraOff: t`Turn camera off`,
  cameraStarting: t`Starting camera...`,
  // P1780: screen sharing
  shareScreen: t`Share screen`,
  stopSharing: t`Stop sharing`,
  shareStarting: t`Starting...`,
  youAreSharing: t`You are sharing your screen`,
  isSharing: (name: string) => t`${name} is sharing their screen`,
  openShare: t`Open`,
  backToCall: t`Back to the call`,
  shareRefused: t`Your screen could not be shared. Check that this browser may record your screen, then try again.`,
  shareLoading: t`Loading the shared screen...`,
  leave: t`Leave`,
  micLost: t`Your microphone was lost.`,
  micOff: t`Your microphone could not be turned on. Allow it in your browser, then press Unmute again.`, // [copy] P1857 D84
  /** P1865 §2: the host muted this person's microphone. */
  hostMuted: t`The host muted you. You can unmute yourself.`,
  /** P1865 §3: the host removed this person (confirmed by the server). Two sentences, with today's Rejoin button. */
  removedByHost: t`You were removed from the call. Only the host can let you back in.`,
  micAskAgain: t`Ask for the microphone again`,
  micAsking: t`Asking...`,
  cameraError: t`The camera could not be opened.`,
  cameraSendFailed: t`Your camera could not be sent. The connection may be slow; try again in a moment.`,
  soundBlocked: t`Your browser is blocking the call sound.`,
  turnOnSound: t`Turn on sound`,
  speaking: t`Speaking`,
  mutedMark: t`Muted`,
  dismiss: t`OK`,
  // The bar on other pages
  barInCall: (chatName: string) => t`In a call: ${chatName}`,
  barReturn: t`Return`,
  // Where the record controls of the live session and the explain-back were (D2)
  micInUse: t`Your call is using the microphone. Leave the call to record here.`,
  /** Every way a call can end or be refused, each with its own message (D8). */
  ends: {
    signed_out: t`You are signed out.`,
    refused: t`You cannot join a call in this chat.`,
    not_open: t`Calls are not open yet.`,
    month_used: t`The call service is at capacity.`,
    sweep_down: t`Calls are paused for a moment. Try again in a few minutes.`,
    call_full: t`This call is full.`,
    busy: t`Calls are busy right now. Try again later.`,
    share_used: t`You've used this month's meeting hours.`,
    too_many: t`Too many tries. Wait a few minutes and try again.`,
    call_over: t`This call has ended.`,
    not_answered: t`The call has not been answered.`, // [copy]
    answered_elsewhere: t`Answered on another device.`, // [copy]
    host_hours_used: t`The host has used this month's meeting hours.`,
    upgrade_needed: t`This call is one-on-one on the host's free plan.`,
    unavailable: t`The call cannot start right now.`,
    failed: t`The call could not start.`,
    mic_refused: t`The microphone was refused, so the call did not start.`,
    connection_lost: t`The call connection was lost.`,
    time_limit: t`The call ended: it reached its time limit.`,
    hidden_limit: '[copy] You left the call: the page was hidden too long.',
    taken_over: t`You joined this call on another device.`,
    removed: t`You were removed from the call.`,
    room_closed: t`That breakout room is closed.`, // [copy] P1908
    room_not_yours: t`That breakout room is not open to you.`, // [copy] P1908
    own_time_over: t`Your time in this call ended. The host's free plan allows one-on-one calls.`, // [copy] draft
    ended: t`The call ended.`,
  } satisfies Record<CallFailure, string>,
  /** A server end, read from the call row (D8). */
  serverEnds: {
    hour: t`The call ended: it reached its time limit.`,
    alone: t`The call ended because you were alone.`,
    empty: t`The call ended.`,
    budget: t`The call ended: this month's calls are used up.`,
    // A direct call's ends (D15). D23: a hang-up shows no message; the rest are the caller's outcomes (D22).
    declined: t`Call declined`, // [copy]
    cancelled: t`The call was cancelled.`, // [copy]
    missed: t`No answer`, // [copy]
    busy: t`Busy`, // [copy]
    hung_up: t`The call ended.`,
  } satisfies Record<ChatCallEndReason, string>,
} as const));

/** P1892 D5: a full call. The second sentence only for someone who can write in the chat. */
export const callFullText = (canWrite: boolean) => (canWrite ? t`${ROOM_CALL_COPY.ends.call_full} You can still write in the chat.` : ROOM_CALL_COPY.ends.call_full); // [copy]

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
