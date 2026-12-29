/**
 * @file session-end.ts
 * @description What AuthProvider does when a session ends: the P1240 measurement of a loss the
 * person did not choose, and the per-person state every session end must clear (P1369, P1421,
 * P1545, P1515). Module-level: none of it reads provider state beyond what the caller passes.
 */
import { forgetTranslations } from '@/app/data/kept-translations';
import { analytics } from '@/lib/mixpanel';
import { clearOfflineReadCache } from '@/lib/offline-read-cache';
import { clearLinkTokens, clearLinkTokensExceptThisLoad } from '@/lib/canvas-link-token';
import { clearArtifactAttachmentCache } from '@/app/pages/chat/artifact-attachment-cache';
import { clearAllNavVerifiedHints } from '@/lib/nav-verified-hint';
import { lastRefreshRefusal } from '@/lib/auth-refresh-limit';
import {
  authTokenStoredAtBoot, hasStoredAuthToken, readStoredAuthTokenOrThrow, recentDeliberateSignOut, setSessionExpiredNotice,
} from './stored-session';

/**
 * P1240: a session vanished that the person did not end. `reason` (P1912) tells the causes apart:
 * - refresh_refused: the server refused this tab's refresh; `refresh_status` and `refresh_code` say why.
 * - token_gone: no refusal seen here. Storage was cleared, or another tab of this browser met the refusal.
 * - token_kept: the token is still on disk, so the client dropped the session.
 * - storage_unreadable: private mode, blocked site data.
 * `stored_token_present` alone cannot: auth-js removes the token before it reports a refused refresh.
 */
export function trackUnexplainedSessionLoss(authEvent: string): void {
  let storedToken: string | null = null;
  try {
    // Index API, not Object.keys(localStorage) — see readStoredAuthTokenOrThrow. That is the one
    // field this whole measurement turns on, so it must not depend on which Storage
    // implementation is underneath.
    storedToken = readStoredAuthTokenOrThrow();
  } catch {
    // Storage can throw outright (private mode, blocked site data) — that IS a candidate cause,
    // so record it rather than swallowing it.
    storedToken = '__storage_threw__';
  }
  const refusal = storedToken ? null : lastRefreshRefusal();
  const reason = storedToken === '__storage_threw__' ? 'storage_unreadable'
    : storedToken ? 'token_kept'
      : refusal ? 'refresh_refused' : 'token_gone';
  const hasDocument = typeof document !== 'undefined';
  analytics.track('session_lost_unexplained', {
    auth_event: authEvent,
    reason,
    refresh_status: refusal?.status ?? null,
    refresh_code: refusal?.code ?? null,
    stored_token_present: storedToken === '__storage_threw__' ? 'threw' : !!storedToken,
    visibility: hasDocument ? document.visibilityState : 'unknown',
    was_hidden: hasDocument ? document.hidden : null,
    online: typeof navigator !== 'undefined' ? navigator.onLine : null,
    path: typeof window !== 'undefined' ? window.location.pathname : null,
  });
}

/**
 * P1297: a token was stored at boot and auth-js has since dropped it (its refresh was refused, possibly inside the boot
 * getSession(), which then returns an error). That is an expired session, not a person who never signed in: say so on /login.
 * P1912: and count it. This is the usual phone case, and the auth listener sees no session disappear.
 */
export function noteSessionLostBeforeBoot(): void {
  if (!authTokenStoredAtBoot || hasStoredAuthToken() || recentDeliberateSignOut()) return;
  setSessionExpiredNotice();
  trackUnexplainedSessionLoss('BOOT');
}

/**
 * P1369: every way a session ENDS — our signOut, a sign-out in another tab, supabase-js dropping a
 * revoked session — clears the offline read cache. api.ts signOut already cleared it for the
 * deliberate path; this covers the rest.
 *
 * P1515 `keepThisLoadsLinkToken`: true only during auth initialization (boot recovery: an expired,
 * unrefreshable stored session is dropped at startup) for a tab that never held a session — the
 * token the head script has just taken from the address must survive; tokens left by EARLIER loads
 * of this tab are the previous person's and go. Any other session loss clears ALL of them.
 */
export function clearSessionScopedState(keepThisLoadsLinkToken: boolean): void {
  void clearOfflineReadCache();
  // P1421: the nav's "this user was verified here" marker.
  clearAllNavVerifiedHints();
  // P1545: the chat artifact cards' answers, judged for the person who just left.
  clearArtifactAttachmentCache();
  // P1945: translations of letters, messages and private stories this device kept for them.
  forgetTranslations();
  // P1515: the canvas link tokens held in this tab (expiry, a sign-out in another tab and
  // revocation never go through api.signOut, and must not leave them for the next person).
  if (keepThisLoadsLinkToken) clearLinkTokensExceptThisLoad();
  else clearLinkTokens();
}

/**
 * P1297: a session ended that the person did not end — the server refused a refresh, or storage was cleared underneath us —
 * while this tab held one or was waiting on a restore: tell them on /login instead of showing a bare form, and (P1240) count
 * it. `chosen`: a sign-out they chose, here or in any other tab of this browser (P1912), is not that.
 */
export function noteSessionEnd(e: {
  event: string;
  hadSession: boolean;
  hasSession: boolean;
  restorePending: boolean;
  chosen: boolean;
}): void {
  if (e.chosen) return;
  const signedOut = e.event === 'SIGNED_OUT' && (e.hadSession || e.restorePending);
  if (signedOut) setSessionExpiredNotice();
  if (signedOut || (e.hadSession && !e.hasSession)) trackUnexplainedSessionLoss(e.event);
}
