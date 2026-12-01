/**
 * @file call-listening-copy.ts
 * @description P1725: all user-visible strings for the Listening Game inside an event call.
 * UI Contract strings are verbatim from features/p1725_listening_game_inside_the_call.md.
 * S5 draft labels carry `// [copy]` for founder wording-page sign-off.
 */

const who = (name: string | null | undefined) => name?.trim() || 'Someone';

export const LISTENING_GAME_UI = {
  // UI Contract (verbatim from P1725 spec / demo film)
  speakerQuestion: (listenerName: string) => `How well do you think ${who(listenerName)} understands you?`,
  listenerQuestion: (speakerName: string) => `How well do you think you understand ${who(speakerName)}?`,
  answeredHidden: 'Answered · hidden',
  verifiedResult: (lower: number, gap: number, a: number, b: number) =>
    `Verified shared understanding ${lower} · ${gap} points gap · the lower of ${a} and ${b}`,
  endRound: 'End round',
  modeName: 'listening round',

  // S5 labels (drafted in site style; founder-reviewable on wording page)
  flipCard: 'Flip card', // [copy]
  tapToFlip: 'Tap your card to flip', // [copy]
  pauseGame: 'Pause game', // [copy]
  resumeGame: 'Resume game', // [copy]
  gamePaused: 'Paused', // [copy]
  gamePausedBand: 'Game paused', // [copy]
  ring: 'Ring', // [copy]
  ringBellAction: 'Ring the bell', // [copy]
  ringLabel: (name: string) => `Ring bell from ${who(name)}`, // [copy]
  ringingNotice: 'Bell rung', // [copy]
  startRound: 'Start a listening round', // [copy]
  accept: 'Accept', // [copy]
  decline: 'Decline', // [copy]
  cancelRequest: 'Cancel request', // [copy]
  askAgain: 'Ask again', // [copy]
  submitRating: 'Submit', // [copy]
  openRoundThread: 'Open round', // [copy]
  pointsButton: 'Points', // [copy]
  chatButton: 'Chat', // [copy]
  optInForCard: 'Opt in for card', // [copy]
  cardDownLabel: 'Role card', // [copy]
  pickPartnerPrompt: (role: 'speaker' | 'listener') =>
    `Starting as ${role === 'speaker' ? 'Speaker' : 'Listener'}. Tap your card to switch, or tap a partner with a card.`, // [copy]
  pickPartnerHeading: 'Choose who to play with', // [copy]
  noOptedInPartners: 'No one else in the call has opted in yet.', // [copy]
  requestPrompt: (starterName: string, otherRole: 'speaker' | 'listener') =>
    `${who(starterName)} requests you to step into the role of ${otherRole === 'speaker' ? 'Speaker' : 'Listener'}`, // [copy]
  waitingForPartner: (partnerName: string) => `Waiting for ${who(partnerName)} to accept…`, // [copy]
  waitingForOtherAnswer: (otherName: string) => `Waiting for ${who(otherName)}…`, // [copy]
  answeringNow: 'Answering…', // [copy]
  declineReasonLabel: 'Reason for declining', // [copy]
  declineReasonPlaceholder: 'Briefly say why you are declining…', // [copy]
  declinedNotice: (partnerName: string, reason: string) => `${who(partnerName)} declined: ${reason}`, // [copy]
  cancelledNotice: 'Listening round request cancelled.', // [copy]
  endedNotice: (name: string | null | undefined) =>
    name?.trim() ? `${name.trim()} ended the round` : 'The listening round ended', // [copy]
  mainChatLine: (starterName: string, partnerName: string) =>
    `${who(starterName)} started a listening round with ${who(partnerName)}`, // [copy]
  roundThreadTitle: 'Listening round', // [copy]
  checkLabel: (index: number) => `Check ${index}`, // [copy]
  pointResultHeading: 'Listening round result', // [copy]
  roundActiveBadge: 'Live', // [copy]
  roundPendingBadge: 'Requested', // [copy]
  roundPausedBadge: 'Paused', // [copy]
  roundEndedBadge: 'Ended', // [copy]
} as const;
