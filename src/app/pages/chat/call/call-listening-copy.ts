/**
 * @file call-listening-copy.ts
 * @description P1725 (2026-12-02 redesign): user-visible strings for the Listening Game inside
 * event calls. Placeholder copy items awaiting founder sign-off carry `// [copy]`.
 */

import { getFirstName } from '@/app/components/partners/utils';

const who = (name: string | null | undefined) => name?.trim() || 'Someone';

/** What a round is about; null = nothing attached. */
export type RoundTopicKind = 'point' | 'story' | null;

const QUESTION = 'text-left text-lg font-semibold leading-snug text-foreground';
const QUESTION_SHORT_PHONE = '[@media(max-height:700px)]:text-base max-[340px]:[@media(max-height:700px)]:text-sm';
/** About a point or story the question is twice as long: at the normal size it pushed the point off a short phone. */
const LONG_QUESTION_SHORT_PHONE = '[@media(max-height:700px)]:text-sm';

/** The question is the panel's main line (founder, P1767); a short phone gets one size less, two for a long question. */
export const questionClass = (kind: RoundTopicKind) => `${QUESTION} ${kind ? LONG_QUESTION_SHORT_PHONE : QUESTION_SHORT_PHONE}`;

export const roundTopicKind = (pointId: string | null | undefined, storyId: string | null | undefined): RoundTopicKind =>
  pointId ? 'point' : storyId ? 'story' : null;

const first = (name: string | null | undefined) => getFirstName(who(name));

const topicObject = (whose: string, topic: RoundTopicKind, storyWhose = whose) => {
  if (topic === 'point') return `the experience or reasoning behind ${whose} position on this point`;
  return topic === 'story' ? `${whose} intended meaning behind ${storyWhose} story` : `${whose} intended meaning`;
};

export const LISTENING_GAME_UI = {
  // Core questions (matches /live & P1725 UI Contract)
  // One question per topic, worded the same for both people, before the answers and while the sliders move
  // (founder, P1767). The first name only, so the sealed question and the live one read alike.
  speakerQuestion: (listenerName: string, topic: RoundTopicKind = null) =>
    `How well do you believe ${first(listenerName)} understands ${topicObject('your', topic)}?`,
  listenerQuestion: (speakerName: string, topic: RoundTopicKind = null) =>
    `How well do you believe you understand ${topicObject(`${first(speakerName)}'s`, topic, 'their')}?`,
  answeredHidden: 'Answered · hidden',
  // P1778 UAT 1: why no badge at 10/10. The Speaker's screen names the Listener; the Listener's own screen speaks to them.
  badgeReasonForSpeaker: {
    no_position: (listener: string) => `No badge point: ${first(listener)} hasn't agreed with this point yet`,
    disagrees: (listener: string) => `No badge point: ${first(listener)} doesn't agree with this point`,
    already_earned: (listener: string) => `${first(listener)} already has this badge point`,
  },
  badgeReasonForListener: {
    no_position: "No badge point: you haven't agreed with this point yet",
    disagrees: "No badge point: you don't agree with this point",
    already_earned: 'You already have this badge point',
  },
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
  optedInToast: "You're in: you can start or join listening rounds", // [copy] P1772 (founder UAT)
  optedOutToast: "You're out of listening rounds. You can opt in again any time.", // [copy] P1772 (founder UAT)
  openTranscriptRoom: 'Open room', // [copy]
  transcribing: 'Transcribing', // [copy]
  clarify: 'Clarify', // [copy]
  moreControls: 'More', // [copy]

  cancel: 'Cancel', // [copy]
  accept: 'Accept', // [copy]
  decline: 'Decline', // [copy]
  submitRating: 'Submit', // [copy]
  respond: 'Respond', // [copy]
  pullUpToSpeak: 'Request to listen', // founder UAT 3
  /** P1857 D40 (founder, round 3: "Opt in to ask" read as "opt in to be asked"): the same button for someone who has not
   *  opted in. The principle screen it opens says the rest ("Opt in and ask"). */
  optInToAsk: 'Opt in',
  pullUpToListen: 'Accept to listen', // founder, P1767
  // P1857: asking in one tap. Sentences from the approved prototype unless marked.
  whoShouldListen: 'Who should listen?',
  sendRequest: 'Send request',
  understoodYou: (name: string) => `${name} understood you perfectly!`,
  youUnderstood: (name: string) => `You understood ${name} perfectly!`,
  /** P1857 D41: the call tiles' card. Your own says "I am" and your role; the other person's says your job. */
  cardIAm: 'I am',
  cardYourJob: 'Your job:',
  optedInMark: 'Opted in',
  /** P1857 D40 (founder, round 3: "undecided, and then opted in or opted out"): the word on each picture. */
  undecidedMark: 'Undecided',
  optedOutMark: 'Opted out',
  /** P1857 D23 (founder, 2026-12-17): Opt in on the principle page opened by accepting a request. */
  optInAndListen: 'Opt in and listen',
  /** [FOUNDER DECISION: wording] P1857 D40: Opt in on the principle page opened by the ask button; the press sends the request. Drafted. */
  optInAndAsk: 'Opt in and ask',
  /** P1857 D26 (founder, 2026-12-17: "Listening round · 6/10", "Listening round · waiting", the same pattern for the rest). */
  roundBar: (state: string) => `Listening round · ${state}`,
  roundBarWaiting: 'waiting',
  roundBarAnswered: 'answered',
  roundBarPair: (speaker: string, listener: string) => `${speaker} and ${listener}`,
  /** [FOUNDER DECISION: wording] P1857 D23: on the request card of someone not opted in, the order before they tap. Drafted. */
  acceptOrder: 'Accept opens the principle first. Opt in there and the round starts.',
  /** Each starts with the visible word (D40), so the button's name contains what it shows. */
  optedInMarkMine: 'Opted in: you opted in. Tap to read the principle, or to opt out.',
  notOptedInMarkMine: 'Undecided: you have not opted in yet. Tap to read the principle.',
  optedOutMarkMine: 'Opted out: you are out of listening rounds. Tap to read the principle, or to opt in.',
  seesPrincipleOnAccept: 'Sees the principle when they accept',
  notInCall: (name: string | null | undefined) => `${first(name)} is not in the call`,
  askToListenAbout: (name: string | null | undefined) => (name?.trim() ? `Ask ${first(name)} to listen about this` : 'Ask someone to listen about this'),
  /** The chat's way to today's picker (your own stories, canvas points). Wording kept by the founder (P1857 round 2). */
  askAboutTopic: 'Ask about a point or story',
  /** Accepting a request that was cancelled meanwhile. */
  requestGone: 'This listening round is no longer open.',
  /** Under the asker's waiting line after 30 s: an old page does not show the request. Wording kept by the founder (P1857 round 2). */
  mayNeedReload: (name: string | null | undefined) => `If ${first(name)} doesn't see your request, they may need to reload the page.`,
  nextStep: 'Next step',
  someone: 'Someone',
  roundNotLoaded: 'The round could not be shown. Reload the page to see it.',
  myRounds: 'My rounds',
  noRounds: 'No finished rounds in this call yet.',
  understands: (listener: string, speaker: string) => `${listener} understands ${speaker}`,
  youSuffix: '(you)',
  othersHere: 'Everyone else in the call',
  roundWith: (name: string) => `Round with ${name}`,
  numberNeeded: 'Your number is needed',
  numberNeededInLine: 'your number is needed',
  roundAtReturn: (shared: number) => `Round ${shared}/10 · Return`,
  openFolded: 'Open',
  foldRound: 'Hide the round',
  backToRound: 'Listening round · back to it',
  othersRound: (a: string, b: string) => `${a} and ${b} are in a listening round`,
  othersRoundBody: 'You can ask someone to listen when it ends.',
  watchRound: 'Watch the round',
  clarifyNeedsTranscript: 'Clarify reads the transcript of what was just said. Nobody is transcribing yet.',
  clarifyWaits: 'Clarify comes back when your transcript is running again.', // [copy]
  /** P1857 D32 (founder's words, read from "yes to all", 2026-12-17; confirmed before ship). */
  startTranscribing: 'Start AI transcription for everyone',
  /** [FOUNDER DECISION: wording] P1857 D31: Your Mirror once transcription runs, before any Clarify. Drafted. */
  mirrorIntro: 'Clarify reads what was just said in the transcript and tells you what it understood. Use it whenever you want to check you heard it right.',
  incomingAsk: (speakerName: string) => `${who(speakerName)} asks you to listen`, // [copy]
  notNow: 'Not now', // [copy]
  /** Sent as the pair-only decline reason, which the server requires to be non-empty. */
  notNowReason: 'Not now',
  sayWhyOutLoud: 'Say why out loud', // [copy]
  pickNumberFirst: 'Pick a number first', // [copy]
  addTopic: 'Add a point or story', // [copy]
  changeTopic: 'Change', // [copy]
  closeSearch: 'Close search', // [copy]
  removeTopic: 'Remove', // [copy]
  searchTopics: 'Search points and stories', // [copy]
  noTopicsFound: 'Nothing matches', // [copy]
  loadingTopics: 'Loading points and stories…', // [copy]
  // P1779: canvas points in the picker.
  /** P1779 founder UAT: in the score's own place, until the Speaker takes a position on the picked canvas point. */
  canvasNumberWaits: 'Set your position on the point above to proceed.', // [copy]
  canvasPositionFailed: 'Could not save your position. Try again.', // [copy]
  moreCanvasPoints: 'Show more canvas points', // [copy]
  canvasPointsFailed: 'Could not load canvas points.', // [copy]
  canvasPointsRetry: 'Try again', // [copy]
  waitingForPullUp: (listenerName: string) => `Waiting for ${who(listenerName)} to accept…`, // [copy]
  waitingAsListenerOutsideCall: (speakerName: string) => `${who(speakerName)} asks you to listen. Open the call to accept.`, // [FOUNDER DECISION: wording] P1857: there is no card on your video any more
  you: 'You',

  // Mini-/live panel
  roundThreadTitle: 'Listening round', // [copy]
  backToChat: 'Chat', // [copy]
  /** P1857 D42 (founder: "chat has to be a back button"): the round panel's own way back, its own wording, not the
   *  shared "Chat" that Points and the other panels use. The label names where it goes. */
  roundBack: 'Back',
  roundBackLabel: 'Back to the chat',
  activeRoundReturn: 'Active round · Return', // [copy]
  pendingRoundReturn: 'Pending round · Return', // [copy]
  choosePartnerHeading: 'Choose listener', // [copy]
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
  sharedUnderstanding: 'Shared understanding', // founder, P1767: the lower of the two numbers
  // P1783 (founder, 2026-12-04): the ⓘ next to Shared understanding. Short answer first, longer text on "Why?".
  sharedInfoLabel: 'What is shared understanding?',
  // Founder-approved wording (2026-12-04), the same for players and watchers. The longer text is one paragraph per entry.
  sharedInfoShort:
    "Shared understanding is the lower of the listener's and the speaker's numbers. It's verified once both have given their number after the listener explained it back.",
  sharedInfoLong: [
    'Assumed shared understanding: each believes the listener understands, but nobody has checked.',
    "Verified shared understanding: the listener explained the experience or reasoning behind the speaker's story back in their own words, and both then gave a number.",
    'If the listener says 9 and the speaker says 3, their shared understanding is 3, the lower of the two numbers.',
    "Why the lower one? Because it's the only level that's common knowledge: both know it, and both know that they both know it. The listener can't claim that for 9, because the speaker said 3.",
  ],
  sharedInfoMore: 'Why?',
  sharedInfoLess: 'Less',
  journeyRowName: (label: string, start: number, now: number) => `${label}: started at ${start}, now ${now} out of 10`,
  watcherSliderHeading: 'Current understanding', // [copy]
} as const;
