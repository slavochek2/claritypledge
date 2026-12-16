/**
 * @file sign-out.ts
 * @description Signing the current person out. Moved out of api.ts (P1711 review round 5h, quality ratchet: api.ts may
 * not grow); api.ts re-exports it, so importers are unchanged.
 */
import { supabase } from '@/lib/supabase';
import { clearLinkTokens } from '@/lib/canvas-link-token';
import { clearOfflineReadCacheWithin } from '@/lib/offline-read-cache';
import { runBeforeSignOut, whileSigningOut } from './before-sign-out';

/** P1369: longest a sign-out waits for the offline read cache to clear. */
const SIGN_OUT_CACHE_CLEAR_BOUND_MS = 2_000;
/** P1711: longest a sign-out waits for this person's calls to be ended (a cancel, a hang-up). */
const SIGN_OUT_CALLS_BOUND_MS = 2_000;

/** P1848: longest a sign-out waits for the server's answer. */
export const SIGN_OUT_ANSWER_BOUND_MS = 5_000;

export interface SignOutOptions {
  scope?: 'global' | 'local';
  whileVisible?: AbortSignal;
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
 * Signs the current user out of the application.
 * `whileVisible` (P1809) is for a sign-out nobody pressed: aborted before the request is sent, nothing is sent and nobody is signed
 * out (metered-services rule 3).
 * @returns {Promise<boolean>} false only when `whileVisible` stopped it.
 */
export async function signOut({ whileVisible, ...options }: SignOutOptions = {}): Promise<boolean> {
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
    // P1848: without an answer from the server auth-js keeps the stored session, and the next load on this device would be
    // signed in again. Sign out here at least; the other devices could not be reached. `local` removes the session
    // before it sends anything, so its own request may go unanswered too.
    const ended = await answeredWithin(supabase.auth.signOut(options.scope ? { scope: options.scope } : undefined));
    if (!ended && options.scope !== 'local') await answeredWithin(supabase.auth.signOut({ scope: 'local' }));
    return true;
  });
}
