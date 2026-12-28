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
const QUESTION_SHORT_PHONE = '[@media(max-height:700px)]:text-base max-[340px]:[@media(max-height:700px)]:text-sm [@media(max-height:500px)]:!text-sm';
/** About a point or story the question is twice as long: at the normal size it pushed the point off a short phone. */
const LONG_QUESTION_SHORT_PHONE = 'max-lg:[@media(min-height:701px)_and_(max-height:760px)]:text-base [@media(max-height:700px)]:text-sm';

/** P1857 round 9, D112: a small text button that reads as pressable (Cancel while waiting, End round). */
export const TEXT_BUTTON = 'font-medium text-blue-700 hover:text-blue-800';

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
  pullUpToListen: 'Accept to listen', // founder, P1767
  // P1857: asking in one tap. Sentences from the approved prototype unless marked.
  whoShouldListen: 'Who should listen?',
  sendRequest: 'Send listening request',
  /** D63: a request may be about nothing; there is no row for it, Send works with nothing picked. */
  whatAbout: 'What about? (optional)', // [copy]
  understoodYou: (name: string) => `${name} understood you perfectly!`,
  youUnderstood: (name: string) => `You understood ${name} perfectly!`,
  optedInMark: 'Opted in',
  /** P1857 D40 (founder, round 3: "undecided, and then opted in or opted out"): the word on each picture. */
  undecidedMark: 'Undecided',
  optedOutMark: 'Opted out',
  /** P1857 D23 (founder, 2026-12-17): Opt in on the principle page opened by accepting a request. */
  optInAndListen: 'Opt in and listen',
  /** [FOUNDER DECISION: wording] P1857 D40, D47: Opt in on the principle page where that press also sends the request. Drafted. */
  optInAndAsk: 'Opt in and ask',
  /** P1857 D26 (founder, 2026-12-17: "Listening round · 6/10", "Listening round · waiting", the same pattern for the rest). */
  roundBar: (state: string) => `Listening round · ${state}`,
  roundBarWaiting: 'waiting',
  roundBarAnswered: 'answered',
  roundBarPair: (speaker: string, listener: string) => `${speaker} and ${listener}`,
  /** Each starts with the visible word (D40), so the button's name contains what it shows. */
  optedInMarkMine: 'Opted in: you opted in. Tap to read the principle, or to opt out.',
  notOptedInMarkMine: 'Undecided: you have not opted in yet. Tap to read the principle.', // P1857 D121
  optedOutMarkMine: 'Opted out: you are out of listening rounds. Tap to read the principle, or to opt in.', // P1857 D121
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
  /** D73: the founder was shown "Rate your understanding", but the Speaker rates the other person's. */
  ratingNeeded: 'your rating is needed',
  openFolded: 'Open',
  /** D65: hides the round or the waiting request; it never ends or withdraws it. */
  hideRound: 'Hide',
  /** D69: above a desktop's tray, followed by where the round stands. */
  backToRound: 'Back to round',
  othersRound: (a: string, b: string) => `${a} and ${b} are in a listening round`,
  /** D117: between the two names, where a phone's line shows them alone. */
  and: ' and ', // [copy: draft] P1857 D117
  /** P1857 round 7, D99, all draft words until the founder approves them: the bell is a role reminder. */
  seeRound: 'See the round', // [copy: draft, was "Watch the round"]
  remindRoles: 'Remind roles', // [copy: draft]
  remindHint: (a: string, b: string) => `Remind ${a} and ${b} to stay in their roles`, // [copy: draft]
  remindHintPair: 'Remind you both to stay in your roles', // [copy: draft]
  remindedPair: (name: string) => `${name} reminds you both of your roles.`, // [copy: draft]
  remindedOthers: (name: string, a: string, b: string) => `${name} reminds ${a} and ${b} of their roles.`, // [copy: draft]
  reminderSent: 'Reminder sent.', // [copy: draft]
  /** P1857 D114: Clarify pressed with no live text yet: the press starts it, and Your Mirror says what is happening. */
  clarifyStartsText: 'Starts AI transcription for everyone in the call', // [copy: draft] P1857 D114, a desktop button's hint
  clarifyStarting: 'Starting AI transcription for everyone in the call…', // [copy: draft] P1857 D114
  clarifyListening: 'Listening. AI transcription is on for everyone in the call. When the first words are in, you can use Clarify.', // [copy: draft] P1857 D114
  clarifyListeningMuted: 'AI transcription is on for everyone in the call. Unmute, and when the first words are in, you can use Clarify.', // [copy: draft] P1857 D114
  clarifyStartFailed: 'AI transcription did not start.', // [copy: draft] P1857 D114
  tryAgain: 'Try again', // [copy: draft] P1857 D114
  clarifyNeedsTranscript: 'Clarify reads the transcript of what was just said. Nobody is transcribing yet.',
  clarifyWhenUnmuted: 'Your words are added to the transcript when you unmute. Then you can use Clarify.', // [copy] P1857 D85
  clarifyWaits: 'Clarify comes back when your transcript is running again.', // [copy]
  /** P1857 D32 (founder's words, read from "yes to all", 2026-12-17; confirmed before ship). */
  startTranscribing: 'Start AI transcription for everyone',
  /** [FOUNDER DECISION: wording] P1857 D89: Your Mirror's empty list while somebody transcribes. Drafted. */
  mirrorIntro: 'Clarify tells you what it understood from what was just said.',
  /** D107: what opens the point or story inside the request notice, where none of its text shows yet. */
  seeThePoint: 'See the point', // [copy: draft] P1857 D107
  seeTheStory: 'See the story', // [copy: draft] P1857 D107
  /** A point or story kept in the choice while its text is not there. */
  aboutStory: 'About a story',
  aboutPoint: 'About a point',
  /** P1857 round 7, D94: beside the arrow that opens a point or story to its full text. */
  showAll: 'Show all',
  /** Round 7, D94: the choice list's headings, each shown only when it has something; then each canvas by its name. */
  topicsInThisChat: 'In this chat',
  topicsYourStories: 'Your stories',
  topicsYourPoints: 'Your points',
  showLess: 'Show less',
  /** D70: the Mirror's Clarifies from before this call, under one line. */
  earlierClarifies: (n: number | null) => (n === null ? 'Earlier' : `Earlier (${n})`),
  incomingAsk: (speakerName: string) => `${who(speakerName)} asks you to listen`, // [copy]
  /** The same sentence after the name, which is cut first where it is long. */
  asksYouToListen: ' asks you to listen',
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
  /** D64: both sources loaded and empty / the chat's or your own read failed (its Try again is canvasPointsRetry). */
  noTopicsYet: 'You have no stories or points yet', // [copy]
  topicsFailed: 'Your points and stories could not be loaded.', // [copy]
  waitingForPullUp: (listenerName: string) => `Waiting for ${who(listenerName)} to accept…`, // [copy]
  waitingAsListenerOutsideCall: (speakerName: string) => `${who(speakerName)} asks you to listen. Open the call to accept.`, // [FOUNDER DECISION: wording] P1857: there is no card on your video any more
  you: 'You',

  // Mini-/live panel
  roundThreadTitle: 'Listening round', // [copy]
  backToChat: 'Chat', // [copy]
  /** From a thread of Your Mirror to its list. */
  roundBack: 'Back',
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
  // P1950: beside your slider while the last try to store your number failed
  sliderNotSaved: 'Not saved', // [copy]
  sliderNotSavedYet: 'yet', // [copy] left out where there is no room (a screen 700 px high or less)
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
