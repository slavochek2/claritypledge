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
      : `How well do you believe you understand the experience or reasoning that led ${who(speakerName)} to their position?`, // founder UAT 3
  answeredHidden: 'Answered · hidden',
  endRound: 'End round',
  endRoundConfirm: 'End this round for both of you?', // UAT 3 confirmation [copy]
  keepGoing: 'Keep going', // [copy]
  endShort: 'End', // [copy]
  modeName: 'listening round',

  // CallBar & Chrome
  ring: 'Ring', // [copy]
  ringBellAction: 'Ring the bell', // [copy]
  ringLabel: (name: string) => `Ring bell from ${who(name)}`, // [copy]
  ringingNotice: 'Bell rung', // [copy]
  reviewPrinciple: 'Review principle', // [copy]
  principleDone: 'Principle ✓', // founder UAT 3: the same button, quiet, once opted in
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
  pullUpToSpeak: 'Request to listen', // founder UAT 3
  pullUp: 'Pull up', // [copy]
  pullUpToListen: 'Pull your strap up to listen', // [copy]
  incomingAsk: (speakerName: string) => `${who(speakerName)} asks you to listen`, // [copy]
  notNow: 'Not now', // [copy]
  /** Sent as the pair-only decline reason, which the server requires to be non-empty. */
  notNowReason: 'Not now',
  sayWhyOutLoud: 'Say why out loud', // [copy]
  nobodyElseOptedIn: 'Only you opted in so far.', // founder UAT 3
  pickNumberFirst: 'Pick a number first', // [copy]
  chooseListenerHint: 'Tap the person you want to listen', // [copy]
  listenerLabel: 'Listener', // [copy]
  addTopic: 'Add a point or story', // [copy]
  changeTopic: 'Change', // [copy]
  removeTopic: 'Remove', // [copy]
  searchTopics: 'Search points and stories', // [copy]
  noTopicsFound: 'Nothing matches', // [copy]
  loadingTopics: 'Loading points and stories…', // [copy]
  adjust: 'Adjust', // [copy]
  waitingForPullUp: (listenerName: string) => `Waiting for ${who(listenerName)} to pull up their card…`, // [copy]
  waitingAsListener: (speakerName: string) => `${who(speakerName)} asks you to listen. Pull your card up to answer.`, // [copy]
  waitingAsListenerOutsideCall: (speakerName: string) => `${who(speakerName)} asks you to listen. Open the call and pull your card up to answer.`, // [copy]
  journeyNow: 'Now', // [copy]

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
    reason?.trim() === 'Not now'
      ? `${who(partnerName)}: not now`
      : reason?.trim() ? `${who(partnerName)} declined: ${reason.trim()}` : `${who(partnerName)} declined the request`, // [copy]
  cancelledNotice: 'Listening round cancelled.', // [copy]
  roundAlreadyOpenNotice: (starterName?: string | null) =>
    starterName?.trim() ? `${starterName.trim()} started a listening round` : 'A listening round is already open', // [copy]
  endedNotice: (name: string | null | undefined) =>
    name?.trim() ? `${name.trim()} ended the round` : 'The listening round ended', // [copy]
  mainChatLine: (starterName: string, partnerName: string) =>
    `${who(starterName)} started a listening round with ${who(partnerName)}`, // [copy]
  pointResultHeading: 'Listening round', // [copy]
  roundActiveBadge: 'Live', // [copy]
  roundPendingBadge: 'Requested', // [copy]
  roundEndedBadge: 'Ended', // [copy]
  liveSlidersHeading: 'Live understanding', // [copy]
  yourSliderLabel: (isSpeaker: boolean, partnerName: string) =>
    isSpeaker
      ? `How well do you believe ${who(partnerName)} understands you?`
      : `How well do you believe you understand the experience or reasoning that led ${who(partnerName)} to their position?`, // founder UAT 3
  partnerSliderLabel: (isSpeaker: boolean, partnerName: string) =>
    isSpeaker ? `${who(partnerName)}'s confidence` : `${who(partnerName)}'s belief`,
  watcherSliderHeading: 'Current understanding', // [copy]
} as const;
