/**
 * @file capture-copy.ts
 * @description P1592: the capture wording that depends on whether the capture belongs to an
 * event (its words are posted to the event's channel) or to an ad-hoc /transcribe room (today's
 * text). One place, so the ⓘ, the Transcribe button's description and the consent tap cannot
 * drift apart.
 */

/** The ⓘ "Where it goes:" line. Exact founder-approved wording. */
import { follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
export function whereItGoesText(forEvent: boolean): string {
  return forEvent
    ? t`live text stays here. After each round, a clean version is posted to your round's thread, where the host and attendees can read it. Anything said outside a round is posted after the room ends. The audio is kept so the conversation can be transcribed.`
    : t`the text appears for everyone in this room, and the audio is kept so the whole conversation can be transcribed afterwards.`;
}

/** First sentence added to the event room's Transcribe button description. */
export let EVENT_TRANSCRIBE_FIRST_SENTENCE =
  follow(() => t`After each round, a clean version is posted to your round's thread, where the host and attendees can read it. Anything said outside a round is posted after the room ends.`, (words) => { EVENT_TRANSCRIBE_FIRST_SENTENCE = words; });

/**
 * P1529 D13, D24: the recording consent of a Sales Mastermind. The founder's approved wording (a factual opening: table mics capture, Google Gemini
 * transcribes, the discussed peer can use AI to draft an update from that transcript). The Terms/Privacy line under the registration's Continue
 * button was removed: terms are accepted at sign-up, and Argon found this a just-in-time notice that needs no re-acceptance. The
 * registration checkbox says it; the room's Transcribe text and the /transcribe consent reuse the same sentences.
 */
export let ROUND_UPDATE_CONSENT = follow(() => t`At the event each participant uses a microphone to capture their conversations with peers. Google Gemini turns audio into text that all attendees can access. Peers gain value by using transcribed content to improve their Clarity Canvas with AI.`, (words) => { ROUND_UPDATE_CONSENT = words; });

/** [FOUNDER DECISION: copy, proposed] When a person's clean text reaches the event's chat: the full sentence, on the live text page and behind the info icon. */
export let EVENT_TEXT_ARRIVES = follow(() => t`If you're at a table, your text reaches its chat about 2 minutes after the round ends.`, (words) => { EVENT_TEXT_ARRIVES = words; });
/** The one-line form, in the bar and after stopping (founder, solo test 2026-11-02): every event but a round event (UAT 2026-11-13 F5 keeps the round event's bar to the button and the info). */
export let EVENT_TEXT_ARRIVES_SHORT = follow(() => t`Text arrives after the round`, (words) => { EVENT_TEXT_ARRIVES_SHORT = words; });
/** [FOUNDER DECISION: copy, proposed] The ⓘ of the idle bar in a round event: the only line it says. */
export let EVENT_IDLE_INFO = follow(() => t`Your table's words appear in your round's chat thread after the round.`, (words) => { EVENT_IDLE_INFO = words; });

// ─── P1604: transcription belongs to a chat ──────────────────────────────────

/** [FOUNDER DECISION: copy, proposed] Transcribe or Join while the start is in flight (the chat's Join, the call screen's Transcribe and Join). */
export let TRANSCRIBE_STARTING = follow(() => t`Starting…`, (words) => { TRANSCRIBE_STARTING = words; });   // [copy]

/** [FOUNDER DECISION: copy, proposed] What the bar and the room page say while a recording started from a chat is running (the name links to the chat). */
export let TRANSCRIBING_INTO = follow(() => t`Transcribing into `, (words) => { TRANSCRIBING_INTO = words; });
export const transcribingInto = (chatName: string) => `${TRANSCRIBING_INTO}${chatName}`;
/** Until the chat's name is known. */
export let THIS_CHAT = follow(() => t`this chat`, (words) => { THIS_CHAT = words; });

/** [FOUNDER DECISION: copy, proposed] The one status line on the room page while all is well. */
export let LISTENING_LINE = follow(() => t`Listening. Your words appear here in a few seconds.`, (words) => { LISTENING_LINE = words; });
/** The recording bar's file did not download, so the microphone was never asked for (P1924, founder 2026-12-25). */
export let START_CONNECTION_FAILED = follow(() => t`Could not start transcribing. Check your connection and try again.`, (words) => { START_CONNECTION_FAILED = words; });

/** [FOUNDER DECISION: copy, proposed] The three-dot menu item. */
export let TRANSCRIBE_MENU_LABEL = follow(() => t`Transcribe`, (words) => { TRANSCRIBE_MENU_LABEL = words; });

/** [FOUNDER DECISION: copy, proposed] The live-session line in a chat. Its second half is kept whole when a long name is
 *  cut short (LiveSessionText). */
export let LIVE_SESSION_STATUS = follow(() => t` is transcribing`, (words) => { LIVE_SESSION_STATUS = words; });
export function liveSessionLine(name: string): string {
  return `${name}${LIVE_SESSION_STATUS}`;
}
export let LIVE_SESSION_JOIN = follow(() => t`Join`, (words) => { LIVE_SESSION_JOIN = words; });

/** [FOUNDER DECISION: copy, proposed] Session rule 7: starting in another chat stops the recording here, and says so. */
export let STOPPED_ELSEWHERE_NOTICE = follow(() => t`Stopped transcribing in your other chat. You are now transcribing here.`, (words) => { STOPPED_ELSEWHERE_NOTICE = words; });

/** [FOUNDER DECISION: copy, proposed] Session rule 5: the room ended while this person was paused. */
export let ROOM_ENDED_NOTICE = follow(() => t`This transcription ended. Start again to begin a new session.`, (words) => { ROOM_ENDED_NOTICE = words; });

/** [FOUNDER DECISION: copy, proposed] /transcribe/:code consent intro for a room that belongs to a chat. */
export let CHAT_ROOM_INTRO =
  follow(() => t`shown in this room, and posted to the chat this room belongs to as a thread about 2 minutes after the session ends, where everyone in that chat can read it, including people who are not here`, (words) => { CHAT_ROOM_INTRO = words; });

/** /transcribe: no room has that code (the join's existing message, now also shown before Join). */
export let ROOM_NOT_FOUND = follow(() => t`This room could not be found.`, (words) => { ROOM_NOT_FOUND = words; });

/** [FOUNDER DECISION: copy, proposed] NEW: /transcribe when the room check errored or timed out; Join stays closed until a retry works. */
export let ROOM_CHECK_FAILED = follow(() => t`Could not check this room. Try again.`, (words) => { ROOM_CHECK_FAILED = words; });
export let ROOM_CHECK_RETRY = follow(() => t`Try again`, (words) => { ROOM_CHECK_RETRY = words; });

/** [FOUNDER DECISION: copy, proposed] Appended to a session thread's title when someone's audio did not all arrive (decision 4). */
export let INCOMPLETE_TITLE_SUFFIX = follow(() => t`some audio missing`, (words) => { INCOMPLETE_TITLE_SUFFIX = words; });

// ─── P1604: where is my transcript? (founder live test, 2026-11-04) ───────────────────────────────────────

/** [FOUNDER DECISION: copy, proposed] What a transcription session is called in session history and on its page. */
export let TRANSCRIPT_TITLE = follow(() => t`Transcript`, (words) => { TRANSCRIPT_TITLE = words; });
/** [FOUNDER DECISION: copy, proposed] Shown in the chat where the thread will appear, and on the session's row and page. */
export let TRANSCRIPT_PROCESSING = follow(() => t`Cleaning up the transcript…`, (words) => { TRANSCRIPT_PROCESSING = words; });
/** Before the server has chosen how the transcript is made; "cleaning up" shows only once the cleanup is chosen. */
export let TRANSCRIPT_PREPARING = follow(() => t`Preparing the transcript…`, (words) => { TRANSCRIPT_PREPARING = words; });
/** [FOUNDER DECISION: copy, proposed] A job failed, or ran past its bound. The live text, if any, stays readable. */
export let TRANSCRIPT_FAILED = follow(() => t`Transcript couldn't be prepared`, (words) => { TRANSCRIPT_FAILED = words; });

/**
 * P1529 (founder 2026-11-13): ONE wording for starting capture in a round event, and for the idle state beside it. The founder picked
 * "Start transcribing" over "Start your mic"; "Not transcribing" is the idle text of every transcribe bar except a round event's (button and info only).
 */
export let START_TRANSCRIBING = follow(() => t`Start transcribing`, (words) => { START_TRANSCRIBING = words; });
export let NOT_TRANSCRIBING = follow(() => t`Not transcribing`, (words) => { NOT_TRANSCRIBING = words; });

// ─── P1631: Clarify from the live recording banner ───────────────────────────────────────────────────────

/** [FOUNDER DECISION: copy, proposed] The toast when Clarify is pressed before anything was recorded for the person's read set. */
export let RECORDING_NOTHING_YET_TOAST = follow(() => t`Nothing recorded yet`, (words) => { RECORDING_NOTHING_YET_TOAST = words; });

/** [FOUNDER DECISION: copy, proposed] The Mirror root of a recording: "Recording · up to HH:MM" in the viewer's local time. */
export function recordingRootLine(untilIso: string | null): string {
  const at = untilIso ? new Date(untilIso) : null;
  if (!at || Number.isNaN(at.getTime())) return t`Recording`;
  const two = (n: number) => String(n).padStart(2, '0');
  return t`Recording · up to ${two(at.getHours())}:${two(at.getMinutes())}`;
}
