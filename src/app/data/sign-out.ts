/**
 * @file sign-out.ts
 * @description Signing the current person out. Moved out of api.ts (P1711 review round 5h, quality ratchet: api.ts may
 * not grow); api.ts re-exports it, so importers are unchanged.
 */
import { supabase } from '@/lib/supabase';
import { clearLinkTokens } from '@/lib/canvas-link-token';
import { clearOfflineReadCacheWithin } from '@/lib/offline-read-cache';
import { authStorageKey, storedLoginUserId } from '@/auth/stored-session';
import { runBeforeSignOut, whileSigningOut } from './before-sign-out';

/** P1369: longest a sign-out waits for the offline read cache to clear. */
const SIGN_OUT_CACHE_CLEAR_BOUND_MS = 2_000;
/** P1711: longest a sign-out waits for this person's calls to be ended (a cancel, a hang-up). */
const SIGN_OUT_CALLS_BOUND_MS = 2_000;

/** P1848: longest a sign-out waits for the server's answer. */
export const SIGN_OUT_ANSWER_BOUND_MS = 5_000;

export interface SignOutOptions {
  /** P1912: always this device only; ending the other sessions is `endOtherSessions`. */
  scope?: 'local';
  whileVisible?: AbortSignal;
  /** P1912: the before-sign-out questions were already asked and agreed to; do not ask again. */
  agreed?: boolean;
}

/** The login stored on this device. auth-js discards a refresh still under way once its stored session is gone. */
function dropStoredLogin(): void {
  const key = authStorageKey();
  if (!key) return;
  try {
    localStorage.removeItem(key);
  } catch { /* storage blocked: nothing is stored either */ }
}

async function answeredWithin(request: Promise<{ error: unknown }>): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const silent = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), SIGN_OUT_ANSWER_BOUND_MS);
  });
  try {
    return await Promise.race([request.then((r) => !r?.error), silent]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Signs the current user out on this device; their other devices stay signed in (P1912).
 * `whileVisible` (P1809) is for a sign-out nobody pressed: aborted before the request is sent, nothing is sent and nobody is signed
 * out (metered-services rule 3).
 * @returns {Promise<boolean>} false only when `whileVisible` stopped it.
 */
export async function signOut({ whileVisible }: SignOutOptions = {}): Promise<boolean> {
  // P1515: a canvas link token held in this tab must not outlive the person; first, like the offline cache below, so no
  // path out of here (nav menu, account erasure with scope 'local') leaves it for the next person on this device.
  clearLinkTokens();
  // P1369: the offline read cache goes FIRST — before the network sign-out, which can hang or
  // fail offline — so no path out of here leaves the previous person's rows readable. Bounded:
  // a wedged IndexedDB must not hold the sign-out (the clear keeps running, and the next person's
  // reads are keyed by their own owner either way).
  // P1711 (review round 5h, Opus F3): the person's calls are ended meanwhile, also bounded. The network sign-out deletes
  // the login session first, and the calls server refuses any request from a session that has gone.
  // Review round 5m coverage (Gemini 5): Call and Accept do nothing until the sign-out settles.
  return whileSigningOut(async () => {
    await Promise.all([clearOfflineReadCacheWithin(SIGN_OUT_CACHE_CLEAR_BOUND_MS), runBeforeSignOut(SIGN_OUT_CALLS_BOUND_MS)]);
    if (whileVisible?.aborted) return false;
    // P1912: named on purpose: auth-js's own default is 'global', which signs the person out on every device.
    // P1848: `local` removes the stored session before it asks the server, but with a token about to expire auth-js first
    // waits for a refresh. Unanswered in time, the login is removed here, or the next load would be signed in again.
    // Not a login someone else made in another tab meanwhile.
    const whose = storedLoginUserId();
    if (!(await answeredWithin(supabase.auth.signOut({ scope: 'local' }))) && storedLoginUserId() === whose) dropStoredLogin();
    return true;
  });
}

/**
 * P1912: ends this person's sessions on every other device (a lost phone). This one stays signed in. Another device
 * notices at its next token refresh, within the hour an access token lives.
 * @returns {Promise<boolean>} true only when the server confirmed it. `auth.signOut({ scope: 'others' })` is not used: it
 * reports success for a 401, 403 or 404, when nothing was ended.
 */
export async function endOtherSessions(userId: string): Promise<boolean> {
  let gaveUp = false;
  try {
    const confirmed = await answeredWithin((async () => {
      const { data, error } = await supabase.auth.getSession();
      // Another account signed in from another tab since the button was pressed is not this person's to log out.
      if (error || data.session?.user.id !== userId) return { error: error ?? new Error('no session') };
      // The person was already told it could not be confirmed: a request sent now could end a device they sign in later.
      if (gaveUp) return { error: new Error('too late') };
      return supabase.auth.admin.signOut(data.session.access_token, 'others');
    })());
    gaveUp = !confirmed;
    return confirmed;
  } catch {
    return false;
  }
}
