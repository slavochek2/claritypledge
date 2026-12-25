import { analytics } from '@/lib/mixpanel';
import { CURRENT_TERMS_VERSION } from '@/lib/constants';
// Through api, as the gate does: that is the seam its tests replace.
import { needsTermsAcceptance, recordTermsAcceptance } from './api';
import { announceTermsAccepted } from './terms-accepted-event';
import { forgetTermsAnswer, pendingTermsAnswer, rememberTermsAnswer, type TermsAnswerMode } from './terms-answer-pending';
import { saveSignupTick } from './signup-tick';

/** The latest save on this page per account: a check while one is on its way waits for it instead of starting another. */
const inFlight = new Map<string, Promise<boolean>>();

function share(userId: string, done: Promise<boolean>): Promise<boolean> {
  inFlight.set(userId, done);
  void done.finally(() => { if (inFlight.get(userId) === done) inFlight.delete(userId); }).catch(() => {});
  return done;
}

/**
 * After a save returned: true once the profile is seen current, and only then is this tap forgotten. The profile
 * update reports no error when it changes nothing (signed out mid-save, another writer between its read and write),
 * so a save that "worked" is not proof. Unreadable or still behind: kept, and the next opening finishes it.
 */
async function confirmSaved(userId: string, token: string): Promise<boolean> {
  if (await needsTermsAcceptance(userId)) return false;
  forgetTermsAnswer(userId, token);
  return true;
}

/**
 * P1926: a tap on Continue or Agree. Call it synchronously from the tap's handler: the answer is on this device before
 * anything awaits, so an app closed mid-save is finished on the next opening instead of asked again. Resolves when the
 * save returns, as before; the confirming read runs after it, shared with any check on this page.
 *
 * On failure: a popup (`explicit`) shows "Could not save" and stays open to try again, so that answer ends there and is
 * never saved later behind the person's back. The notice hides either way and says nothing, so its tap is kept.
 */
export function answerTerms(userId: string, mode: TermsAnswerMode = 'explicit'): Promise<void> {
  const token = rememberTermsAnswer(userId, mode);
  const recorded = recordTermsAcceptance(userId, mode);
  share(userId, recorded.then(() => confirmSaved(userId, token)).catch(() => false));
  return recorded.catch((err: unknown) => {
    if (mode === 'explicit') forgetTermsAnswer(userId, token);
    throw err;
  });
}

/**
 * Finish the save of a tap this account made on this device whose outcome never came back (the app was closed).
 * True: saved and seen saved. False: nothing to finish, or the profile is still behind, so the caller asks. Throws when
 * the save fails (offline on reopening): the tap stays remembered for the next opening, and the caller asks meanwhile.
 */
export function finishPendingTermsAnswer(userId: string): Promise<boolean> {
  const running = inFlight.get(userId);
  if (running) return running;
  const pending = pendingTermsAnswer(userId);
  if (!pending) return Promise.resolve(false);
  // Announced below, only once the profile is seen saved: the recorder's own announce would close a popup first.
  return share(userId, recordTermsAcceptance(userId, pending.mode, false)
    .then(() => confirmSaved(userId, pending.token))
    .then((saved) => {
      if (saved) {
        analytics.track('tos_accepted', { terms_version: CURRENT_TERMS_VERSION, mode: pending.mode === 'explicit' ? 'block' : 'notice', finished_after_close: true });
        announceTermsAccepted(userId); // closes a popup already open on this page, whatever the mode
      }
      return saved;
    }));
}

/**
 * An answer this person already gave on this device, saved now: a tap whose save was cut off (P1926), else the
 * sign-up line they pressed (P1768, P1781). True: saved, do not ask. False: there is none, ask. Throws when a save
 * fails, so the caller reports it and asks.
 */
export async function saveAnswerGivenHere(userId: string): Promise<boolean> {
  return (await finishPendingTermsAnswer(userId)) || saveSignupTick(userId);
}
