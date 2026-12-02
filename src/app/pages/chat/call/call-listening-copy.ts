/**
 * @file call-listening-copy.ts
 * @description P1725 (2026-12-02 redesign): user-visible strings for the Listening Game inside
 * event calls. Placeholder copy items awaiting founder sign-off carry `// [copy]`.
 */

const who = (name: string | null | undefined) => name?.trim() || 'Someone';

export const LISTENING_GAME_UI = {
  // Core questions (matches /live & P1725 UI Contract)
  speakerQuestion: (listenerName: string, hasPoint = false) =>
    hasPoint
      ? `How well do you believe ${who(listenerName)} understands your reasoning on this point?` // [copy]
      : `How well do you think ${who(listenerName)} understands you?`,
  listenerQuestion: (speakerName: string, hasPoint = false) =>
    hasPoint
      ? `How well do you believe you understand ${who(speakerName)}'s reasoning on this point?` // [copy]
      : `How well do you think you understand ${who(speakerName)}?`,
  answeredHidden: 'Answered · hidden',
  endRound: 'End round',
  endShort: 'End', // [copy]
  modeName: 'listening round',

  // CallBar & Chrome
  ring: 'Ring', // [copy]
  ringBellAction: 'Ring the bell', // [copy]
  ringLabel: (name: string) => `Ring bell from ${who(name)}`, // [copy]
  ringingNotice: 'Bell rung', // [copy]
  reviewPrinciple: 'Review principle', // [copy]
  backToCall: 'Back to call', // [copy]
  openTranscriptRoom: 'Open room', // [copy]
  transcribing: 'Transcribing', // [copy]
  clarify: 'Clarify', // [copy]
  moreControls: 'More', // [copy]

  // Card states & drafting
  startRound: 'Start a listening round', // [copy]
  cardIdleLabel: 'Role card — slide or tap strap up to start as Speaker', // [copy]
  slideStrapUp: 'Start as Speaker', // [copy]
  slideStrapDown: 'End round', // [copy]
  selectToListen: 'Select to listen', // [copy]
  selectedPartner: 'Selected listener', // [copy]
  cancel: 'Cancel', // [copy]
  accept: 'Accept', // [copy]
  decline: 'Decline', // [copy]
  submitRating: 'Submit', // [copy]
  respond: 'Respond', // [copy]

  // Mini-/live panel
  roundThreadTitle: 'Listening round', // [copy]
  backToChat: 'Chat', // [copy]
  activeRoundReturn: 'Active round · Return', // [copy]
  pendingRoundReturn: 'Pending round · Return', // [copy]
  choosePartnerHeading: 'Choose listener', // [copy]
  noOptedInPartners: 'No one else in the call has opted in yet.', // [copy]
  topicPickerHeading: 'Topic (optional)', // [copy]
  freeRoundOption: 'Free conversation', // [copy]
  requestPrompt: (speakerName: string) => `${who(speakerName)} asks you to step into the role of Listener`, // [copy]
  waitingForAccept: (listenerName: string) => `Waiting for ${who(listenerName)} to accept…`, // [copy]
  waitingForListenerRating: (listenerName: string) => `Waiting for ${who(listenerName)} to answer…`, // [copy]
  answeringNow: 'Answering…', // [copy]
  declineReasonLabel: 'Why are you declining?', // [copy]
  declineReasonPlaceholder: 'Briefly explain why…', // [copy]
  declinedNotice: (partnerName: string, reason?: string | null) =>
    reason?.trim() ? `${who(partnerName)} declined: ${reason.trim()}` : `${who(partnerName)} declined the request`, // [copy]
  cancelledNotice: 'Listening round cancelled.', // [copy]
  roundAlreadyOpenNotice: (starterName?: string | null) =>
    starterName?.trim() ? `${starterName.trim()} started a listening round` : 'A listening round is already open', // [copy]
  endedNotice: (name: string | null | undefined) =>
    name?.trim() ? `${name.trim()} ended the round` : 'The listening round ended', // [copy]
  mainChatLine: (starterName: string, partnerName: string) =>
    `${who(starterName)} started a listening round with ${who(partnerName)}`, // [copy]
  pointResultHeading: 'Listening round result', // [copy]
  roundActiveBadge: 'Live', // [copy]
  roundPendingBadge: 'Requested', // [copy]
  roundEndedBadge: 'Ended', // [copy]
  liveSlidersHeading: 'Live understanding', // [copy]
  yourSliderLabel: (isSpeaker: boolean, partnerName: string) =>
    isSpeaker
      ? `How well do you believe ${who(partnerName)} understands you?`
      : `How well do you believe you understand ${who(partnerName)}?`,
  partnerSliderLabel: (isSpeaker: boolean, partnerName: string) =>
    isSpeaker ? `${who(partnerName)}'s confidence` : `${who(partnerName)}'s belief`,
  watcherSliderHeading: 'Current understanding', // [copy]
} as const;
