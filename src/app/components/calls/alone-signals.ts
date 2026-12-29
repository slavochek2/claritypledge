/**
 * @file alone-signals.ts
 * @description P1965: how the open question "Are you still there?" reaches a person who is not looking at the call: a sound as
 * it opens and one more at 30 seconds left, and a notification for as long as they are away. One run per open question; the
 * call it returns ends everything at once, whatever closed the question.
 *
 * - In a browser the page plays both sounds and the notification is silent.
 * - In the Android app the app shows the notification, with the phone's sound. The page leaves its own sounds out only once the
 *   app has answered that it did; an app that cannot, or does not answer, leaves them to the page.
 * Nothing here is a Stay, and nothing here can stop the question or the call: every refusal is swallowed where it happens.
 */
import { playStillThere } from '@/lib/calls/call-sounds';
import { answerWhoHoldsTheCall, closeStillThere, showStillThere } from '@/lib/calls/still-there-notice';
import { isStoreApp } from '@/lib/store-app';
import { setAppStillThere } from '@/lib/store-app-still-there';
import { ALONE_COPY } from './alone-question-copy';
import { watchAway } from './at-the-call';

/** The second sound, at this many seconds left. */
export const SECOND_SOUND_AT_S = 30;
/** An app that has not answered by then plays nothing the page can count on. */
export const APP_ANSWER_MS = 2_000;

export function startAloneSignals({ conversationId, endsAt }: { conversationId: string; endsAt: number }): () => void {
  let over = false;
  let away = false;
  /** Bumped at every change, so an answer of the app to an older question is not acted on. */
  let turn = 0;
  let firstOwed = true;
  let stopSounds: () => void = () => {};
  let waiting: ReturnType<typeof setTimeout> | undefined;
  const secondsLeft = () => (endsAt - Date.now()) / 1000;

  /** The page's own sounds from now on: the first if it has not sounded anywhere, and the second in its time. */
  const pageSounds = () => {
    stopSounds();
    const until = secondsLeft() - SECOND_SOUND_AT_S;
    stopSounds = playStillThere([...(firstOwed ? [0] : []), ...(until > 0 ? [until] : [])]);
    firstOwed = false;
  };

  const askApp = async () => {
    const mine = ++turn;
    clearTimeout(waiting);
    if (firstOwed) waiting = setTimeout(() => { if (mine === turn && !over) pageSounds(); }, APP_ANSWER_MS);
    const sounded = await setAppStillThere(Math.max(1, Math.round(secondsLeft())), !firstOwed);
    if (mine !== turn || over) return;
    clearTimeout(waiting);
    if (sounded) {
      firstOwed = false;
      stopSounds(); // the app sounds the second one too
    } else if (firstOwed) {
      pageSounds();
    }
  };
  const backInApp = () => {
    turn += 1;
    clearTimeout(waiting);
    void setAppStillThere(null);
    pageSounds();
  };
  const notice = () => {
    if (isStoreApp()) return;
    if (away) void showStillThere({ conversationId, title: ALONE_COPY.title, body: ALONE_COPY.notice, url: `/chats/c/${conversationId}` });
    else void closeStillThere(conversationId);
  };

  const stopWatching = watchAway((next, first) => {
    away = next;
    if (isStoreApp()) {
      if (away) void askApp();
      else if (first) pageSounds();
      else backInApp();
      return;
    }
    if (first) pageSounds();
    if (away || !first) notice();
  });
  const stopAnswering = answerWhoHoldsTheCall(conversationId);

  const stop = () => {
    if (over) return;
    over = true;
    turn += 1;
    clearTimeout(waiting);
    window.removeEventListener('pagehide', stop);
    stopWatching();
    stopAnswering();
    stopSounds();
    if (isStoreApp()) void setAppStillThere(null);
    else void closeStillThere(conversationId);
  };
  window.addEventListener('pagehide', stop); // a closed or reloaded page takes its notification along
  return stop;
}
