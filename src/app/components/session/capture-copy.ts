/**
 * @file capture-copy.ts
 * @description P1592: the capture wording that depends on whether the capture belongs to an
 * event (its words are posted to the event's channel) or to an ad-hoc /transcribe room (today's
 * text). One place, so the ⓘ, the Transcribe button's description and the consent tap cannot
 * drift apart.
 */

/** The ⓘ "Where it goes:" line. Exact founder-approved wording. */
export function whereItGoesText(forEvent: boolean): string {
  return forEvent
    ? "live text stays here. After each round, a clean version is posted to your round's thread, where the host and attendees can read it. Anything said outside a round is posted after the room ends. The audio is kept so the conversation can be transcribed."
    : 'the text appears for everyone in this room, and the audio is kept so the whole conversation can be transcribed afterwards.';
}

/** First sentence added to the event room's Transcribe button description. */
export const EVENT_TRANSCRIBE_FIRST_SENTENCE =
  "After each round, a clean version is posted to your round's thread, where the host and attendees can read it. Anything said outside a round is posted after the room ends.";

/**
 * P1529 D13, D24: the recording consent of a Sales Mastermind. The founder's approved wording (a factual opening: table mics capture, Google Gemini
 * transcribes, the discussed peer can use AI to draft an update from that transcript). The Terms/Privacy line under the registration's Continue
 * button was removed: terms are accepted at sign-up, and Argon found this a just-in-time notice that needs no re-acceptance. The
 * registration checkbox says it; the room's Transcribe text and the /transcribe consent reuse the same sentences.
 */
export const ROUND_UPDATE_CONSENT = "At the event each participant uses a microphone to capture their conversations with peers. Google Gemini turns audio into text that all attendees can access. Peers gain value by using transcribed content to improve their Clarity Canvas with AI.";

/** [FOUNDER DECISION: copy, proposed] When a person's clean text reaches the event's chat: the full sentence, on the live text page and behind the info icon. */
export const EVENT_TEXT_ARRIVES = "If you're at a table, your text reaches its chat about 2 minutes after the round ends.";
/** The one-line form, in the bar and after stopping (founder, solo test 2026-11-02): every event but a round event (UAT 2026-11-13 F5 keeps the round event's bar to the button and the info). */
export const EVENT_TEXT_ARRIVES_SHORT = 'Text arrives after the round';
/** [FOUNDER DECISION: copy, proposed] The ⓘ of the idle bar in a round event: the only line it says. */
export const EVENT_IDLE_INFO = "Your table's words appear in your round's chat thread after the round.";

// ─── P1604: transcription belongs to a chat ──────────────────────────────────

/** [FOUNDER DECISION: copy, proposed] Transcribe or Join while the start is in flight (the chat's Join, the call screen's Transcribe and Join). */
export const TRANSCRIBE_STARTING = 'Starting…';   // [copy]

/** [FOUNDER DECISION: copy, proposed] What the bar and the room page say while a recording started from a chat is running (the name links to the chat). */
export const TRANSCRIBING_INTO = 'Transcribing into ';
export const transcribingInto = (chatName: string) => `${TRANSCRIBING_INTO}${chatName}`;
/** Until the chat's name is known. */
export const THIS_CHAT = 'this chat';

/** [FOUNDER DECISION: copy, proposed] The one status line on the room page while all is well. */
export const LISTENING_LINE = 'Listening. Your words appear here in a few seconds.';
/** The recording bar's file did not download, so the microphone was never asked for (P1924, founder 2026-12-25). */
export const START_CONNECTION_FAILED = 'Could not start transcribing. Check your connection and try again.';

/** [FOUNDER DECISION: copy, proposed] The three-dot menu item. */
export const TRANSCRIBE_MENU_LABEL = 'Transcribe';

/** [FOUNDER DECISION: copy, proposed] The live-session line in a chat. Its second half is kept whole when a long name is
 *  cut short (LiveSessionText). */
export const LIVE_SESSION_STATUS = ' is transcribing';
export function liveSessionLine(name: string): string {
  return `${name}${LIVE_SESSION_STATUS}`;
}
export const LIVE_SESSION_JOIN = 'Join';

/** [FOUNDER DECISION: copy, proposed] Session rule 7: starting in another chat stops the recording here, and says so. */
export const STOPPED_ELSEWHERE_NOTICE = 'Stopped transcribing in your other chat. You are now transcribing here.';

/** [FOUNDER DECISION: copy, proposed] Session rule 5: the room ended while this person was paused. */
export const ROOM_ENDED_NOTICE = 'This transcription ended. Start again to begin a new session.';

/** [FOUNDER DECISION: copy, proposed] /transcribe/:code consent intro for a room that belongs to a chat. */
export const CHAT_ROOM_INTRO =
  "shown in this room, and posted to the chat this room belongs to as a thread about 2 minutes after the session ends, where everyone in that chat can read it, including people who are not here";

/** /transcribe: no room has that code (the join's existing message, now also shown before Join). */
export const ROOM_NOT_FOUND = 'This room could not be found.';

/** [FOUNDER DECISION: copy, proposed] NEW: /transcribe when the room check errored or timed out; Join stays closed until a retry works. */
export const ROOM_CHECK_FAILED = 'Could not check this room. Try again.';
export const ROOM_CHECK_RETRY = 'Try again';

/** [FOUNDER DECISION: copy, proposed] Appended to a session thread's title when someone's audio did not all arrive (decision 4). */
export const INCOMPLETE_TITLE_SUFFIX = 'some audio missing';

// ─── P1604: where is my transcript? (founder live test, 2026-11-04) ───────────────────────────────────────

/** [FOUNDER DECISION: copy, proposed] What a transcription session is called in session history and on its page. */
export const TRANSCRIPT_TITLE = 'Transcript';
/** [FOUNDER DECISION: copy, proposed] Shown in the chat where the thread will appear, and on the session's row and page. */
export const TRANSCRIPT_PROCESSING = 'Cleaning up the transcript…';
/** Before the server has chosen how the transcript is made; "cleaning up" shows only once the cleanup is chosen. */
export const TRANSCRIPT_PREPARING = 'Preparing the transcript…';
/** [FOUNDER DECISION: copy, proposed] A job failed, or ran past its bound. The live text, if any, stays readable. */
export const TRANSCRIPT_FAILED = "Transcript couldn't be prepared";

/**
 * P1529 (founder 2026-11-13): ONE wording for starting capture in a round event, and for the idle state beside it. The founder picked
 * "Start transcribing" over "Start your mic"; "Not transcribing" is the idle text of every transcribe bar except a round event's (button and info only).
 */
export const START_TRANSCRIBING = 'Start transcribing';
export const NOT_TRANSCRIBING = 'Not transcribing';

// ─── P1631: Clarify from the live recording banner ───────────────────────────────────────────────────────

/** [FOUNDER DECISION: copy, proposed] The toast when Clarify is pressed before anything was recorded for the person's read set. */
export const RECORDING_NOTHING_YET_TOAST = 'Nothing recorded yet';

/** [FOUNDER DECISION: copy, proposed] The Mirror root of a recording: "Recording · up to HH:MM" in the viewer's local time. */
export function recordingRootLine(untilIso: string | null): string {
  const at = untilIso ? new Date(untilIso) : null;
  if (!at || Number.isNaN(at.getTime())) return 'Recording';
  const two = (n: number) => String(n).padStart(2, '0');
  return `Recording · up to ${two(at.getHours())}:${two(at.getMinutes())}`;
}
