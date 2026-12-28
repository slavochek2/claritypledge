/**
 * @file call-screen-copy.ts
 * @description P1711 D21-D25, UI Contract: the strings of the incoming card, the call screen, the strip and the ringing
 * signals. Every line marked `// [copy]` is a draft until the founder approves it on the wording page (D28); the build does
 * not wait for that, the release does.
 */

const who = (name: string | null) => name?.trim() || 'Someone'; // [copy]

/** "Ada", "Ada and Ben", "Ada and 3 others". */
const severalNames = ([first, ...rest]: string[]) => (rest.length === 0 ? first : `${first} and ${rest.length === 1 ? rest[0] : `${rest.length} others`}`); // [copy: draft] P1857 D113

export const CALL_SIGNAL_COPY = {
  tabTitle: (name: string | null) => `📞 ${who(name)} is calling…`, // [copy]
  noticeTitle: (name: string | null) => `${who(name)} is calling you`, // [copy]
  noticeBody: 'Open ClarityPledge to answer', // [copy]
} as const;

export const INCOMING_COPY = {
  who,
  audio: 'is calling you…', // [copy]
  video: 'Video call…', // [copy]
  accept: 'Accept', // [copy]
  decline: 'Decline', // [copy]
  endAndAccept: 'End and accept', // [copy]
  ended: 'The call has ended.', // [copy]
  elsewhere: 'Answered on another device.', // [copy]
  micBlocked: 'Microphone blocked. Allow it to answer.', // [copy]
  iosNotice: (name: string | null) => `${who(name)} is calling. Calls don't work on iPhone or iPad yet.`, // [copy]
  dismiss: 'Dismiss', // [copy]
  label: (name: string | null) => `Incoming call from ${who(name)}`, // [copy] screen readers
} as const;

export const CALL_SCREEN_COPY = {
  calling: 'Calling…', // [copy]
  ringing: 'Ringing…', // [copy]
  connecting: 'Connecting…', // [copy]
  declined: 'Call declined', // [copy]
  busy: 'Busy', // [copy]
  noAnswer: 'No answer', // [copy]
  callAgain: 'Call again', // [copy]
  /** P1805 S4: a too_many refusal with a time, while it runs: the announced part, then the countdown ({m:ss}, rounded
   *  up) shown after it. Read together: "Too many calls in a few minutes. You can call again in 2:06."
   *  [FOUNDER DECISION: copy] */
  tooManyLead: 'Too many calls in a few minutes.', // [copy]
  tooManyWait: (left: string) => `You can call again in ${left}.`, // [copy]
  /** P1805 S4: the same refusal once its time is up, next to Call again. [FOUNDER DECISION: copy] */
  tooManyReady: 'You can call again now.', // [copy]
  close: 'Close', // [copy]
  cancel: 'Cancel', // [copy]
  minimise: 'Minimise', // [copy]
  hideControls: 'Hide controls', // founder, P1909: screen readers and keyboards only
  showControls: 'Show controls', // founder, P1909
  /** P1796: opens the floating call window that stays on top of other tabs and apps. */
  popOut: 'Pop out', // [copy]
  /** P1796: the floating window while nobody else is in the call (founder, 2026-12-08). */
  waitingForOthers: 'Waiting for others to join',
  chat: 'Chat', // [copy]
  closeChat: 'Close chat', // [copy]
  closePeople: 'Close people', // [copy]
  peopleInCall: (count: number) => `People in the call (${count})`, // [copy]
  // The browser keeps a failed download for the page, so reopening the panel cannot fix it; a reload would end the call
  // (review round 22, Codex 3 and Gemini 4).
  // [copy] Close and reopen first: reopening tries again, and a reload would end the call (review round 24, Codex 5).
  chatNotLoaded: 'The chat could not load. Close it and open it again. If it still does not load, reload the page after the call.',
  chatSlow: 'The chat is taking longer than usual to load.', // [copy] the panel's wait passed its 10 s deadline (P1586)
  chatLoading: 'Loading the chat', // [copy] the screen-reader name of the panel's wait (review round 23, Gemini 3)
  /** P1857: the approved words of More. */
  more: 'More',
  someone: 'Someone',
  /** P1857 D32 (founder's words; confirmed before ship): the call screen says the transcription is by AI. */
  transcription: 'AI transcription',
  aiTranscribe: 'AI transcribe',
  /** P1857 D33 (b), read from the founder's "yes to all" (2026-12-17; confirmed before ship); reverses P1853's
   *  "Ada is transcribing": what happens to everyone first, then who started it. */
  transcribingEveryone: 'Transcribing everyone · started by ',
  startedByYou: 'you',
  /** P1857 round 12, D128: asked of whoever would start it, as recording asks. */
  startTranscribingTitle: 'Start AI transcription for everyone?',
  /** [FOUNDER DECISION: wording] Drafted after recording's line; shown before ship. */
  startTranscribingBody: 'Everyone in the call is told. Ask them before you start.',
  start: 'Start',
  /** D128: what everyone else in the call is told. */
  startedTranscribing: (name: string) => `${name} started AI transcription`,
  /** [FOUNDER DECISION: wording] P1857 D35: More's row on a desktop call of two. Drafted; shown before ship. */
  sideBySide: 'Side by side',
  on: 'On',
  off: 'Off',
  devices: 'Mic, camera, speaker',
  camera: 'Camera',
  meetingChat: 'Meeting chat',
  yourMirror: 'Your Mirror',
  leave: 'Leave', // [copy]
  /** P1920 D1: the red button of an answered one-on-one, which ends it for both (P1711 D23's word). Other calls: leave. */
  endCall: 'End call', // [copy]
  /** P1793: the person who stays in a one-on-one, after the other pressed Leave or closed their page. */
  otherLeft: (name: string) => `${name} left the call. You're the only one here.`, // [FOUNDER DECISION: copy, proposed]
  /** P1793: the person who stays in a one-on-one, after the other's connection dropped (founder's proposed wording). */
  otherDropped: (name: string) => `${name}'s connection dropped. Waiting for them to reconnect…`, // [FOUNDER DECISION: copy, proposed]
  /** Someone, or several at once, came into or left a call of a group. */
  joinedCall: (names: string[]) => `${severalNames(names)} joined`, // [copy: draft] P1857 D113
  leftCall: (names: string[]) => `${severalNames(names)} left`, // [copy: draft] P1857 D113
  reconnecting: 'Reconnecting…', // [copy]
  cameraRefused: 'The camera was refused, so your camera is off.', // [copy]
  newMessage: 'New message', // [copy] screen readers, the Chat button's dot
  notifyOffer: 'Get a notification when someone calls and this tab is hidden?', // P1770, founder 2026-12-03
  newMessages: (n: number) => `${n} new messages`, // [copy]
  notifyTurnOn: 'Turn on', // [copy]
  onlyWhileOpen: 'Without notifications, calls ring only while ClarityPledge is open in a browser tab.', // [copy]
  notifyNotNow: 'Not now', // P1770
  notifyClose: 'Close', // [copy]
  stopTranscribing: 'Stop transcribing', // [copy] the call screen's Transcribe while it is on
  /** Founder, 2026-11-26 ("Stop with the call"): shown to both people when the call ends with a transcript running. */
  transcriptStopped: 'Transcript stopped with the call. It will appear in the chat.', // [copy]
  transcriptStoppedGuest: 'Transcript stopped with the call.', // [copy] P1809: a guest has no chat once the call is over
} as const;

export const CALL_HEADER_COPY = {
  call: 'Call', // [copy] icon button label
  videoCall: 'Video call', // [copy] icon button label
  returnToCall: 'Return to call', // [copy]
  switchToThis: 'Switch to this call', // [copy]
} as const;

export const CALL_LIST_COPY = {
  running: 'Call in progress', // [copy] screen readers, the chat list's phone mark
} as const;

export const GROUP_BAR_COPY = {
  inProgress: (n: number | null) => (n && n > 0 ? `Call in progress · ${n} in call` : 'Call in progress'), // [copy]
  join: 'Join', // [copy]
} as const;

/** P1805 S4: the wait left before calling again, m:ss, rounded UP to the second so it never reads 0:00 early. */
export function formatWaitLeft(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** mm:ss (or h:mm:ss past an hour) for the timer. */
export function formatCallTimer(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** D33, read aloud and in tooltips: the same words as the label (review round 1, Opus: those still said "Ada is transcribing"). */
export function transcribingEveryoneLine(by: string): string {
  return `${CALL_SCREEN_COPY.transcribingEveryone}${by}`;
}
