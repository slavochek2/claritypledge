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

/**
 * Signs the current user out of the application.
 * @returns {Promise<void>}
 */
export async function signOut(options: { scope?: 'global' | 'local' } = {}) {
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
  await whileSigningOut(async () => {
    await Promise.all([clearOfflineReadCacheWithin(SIGN_OUT_CACHE_CLEAR_BOUND_MS), runBeforeSignOut(SIGN_OUT_CALLS_BOUND_MS)]);
    await supabase.auth.signOut(options.scope ? { scope: options.scope } : undefined);
  });
}
