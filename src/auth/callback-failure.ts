/**
 * @file callback-failure.ts
 * Why /auth/callback ended without a session (P1011, P1228). Extracted from AuthCallbackPage.
 */
import * as Sentry from "@sentry/react";
import { supabase } from "@/lib/supabase";
import { analytics } from "@/lib/mixpanel";

export interface CallbackFailure {
  supabaseError: string | null;
  supabaseErrorDescription: string | null;
  isExpectedExpiredLink: boolean;
}

export async function classifyCallbackFailure(): Promise<CallbackFailure> {
  // Supabase appends its reason to the callback URL — in the hash for the
  // implicit flow, in the query string for PKCE — so read both.
  // Both halves read from `window.location` deliberately: this parses the
  // real callback URL the identity provider redirected to, which is a
  // browser-level fact. Mixing in React Router's `location` would read a
  // different source for the query half than for the hash half.
  // P1228: the hash wins only when it carries an error — a bare fragment such as `#_=_` must
  // not hide a query-string error.
  const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const hashHasError = ['error', 'error_code', 'error_description'].some((k) => hashParams.has(k));
  const errorParams = hashHasError ? hashParams : new URLSearchParams(window.location.search);
  const urlError =
    errorParams.get('error_code') ?? errorParams.get('error');
  // P1228: a ?code= that GoTrue REJECTS (HTTP 400/422: the code was already used, the
  // flow state expired, the verifier does not match) never reaches the URL. auth-js
  // exchanges the code while the client is constructed, removes the session on failure,
  // and returns the error from initialize() — cached, so awaiting it here sends nothing.
  // Without this every rejected exchange was reported as "unexplained" (JAVASCRIPT-REACT-31).
  // Only when THIS URL carries a ?code=: initialize() is cached for the client's lifetime, so
  // without the check a stale error from an earlier page load would classify a later arrival.
  // auth-js strips ?code= only on success, so a rejected one is still here.
  const hasCode = new URLSearchParams(window.location.search).has('code');
  const exchangeError = urlError || !hasCode ? null : await readExchangeError();
  // An error with no GoTrue code (network failure, 5xx, client-side PKCE error) is named by
  // its class, so it is never confused with a truly unexplained no-session.
  const exchangeCode = exchangeError
    ? (('code' in exchangeError && (exchangeError.code as string | undefined)) || exchangeError.name || 'exchange_error')
    : undefined;
  const supabaseError = urlError ?? exchangeCode ?? null;
  const supabaseErrorDescription =
    errorParams.get('error_description') ?? exchangeError?.message ?? null;

  // `error_code` is read FIRST and this is load-bearing. Supabase sends an
  // expired link as `error=access_denied&error_code=otp_expired`, so the
  // specific code wins the match. The other causes that also use the generic
  // `access_denied` (signups disabled, a banned user, a denied provider
  // consent) carry their OWN error_code — `signups_not_allowed` and friends
  // — so they never match here and are still captured.
  //
  // Only a BARE `access_denied` with no error_code is treated as expected,
  // which decisions.md 2026-03-07 (P483+P488) records as precisely the
  // expired-magic-link redirect this app already handles gracefully on the
  // accept page ("expired links redirect with #error=access_denied").
  // P1228: a rejected code exchange is the same user situation — an already-used or
  // stale sign-in link — so it is tracked, not reported. GoTrue error codes.
  const isExpectedExpiredLink =
    supabaseError === 'otp_expired' || supabaseError === 'access_denied' ||
    supabaseError === 'flow_state_not_found' || supabaseError === 'flow_state_expired';
  // `bad_code_verifier` stays REPORTED: auth-js keeps one verifier per storage, so a second
  // sign-in started in another tab overwrites it — that can be our bug, not a stale link.
  return { supabaseError, supabaseErrorDescription, isExpectedExpiredLink };
}

/** initialize() resolves with `{ error }` and is documented never to throw; guarded anyway, since a throw here would leave the page on its spinner. */
async function readExchangeError(): Promise<Error | null> {
  try {
    return (await supabase.auth.initialize()).error;
  } catch (e) {
    return e instanceof Error ? e : new Error(String(e));
  }
}

/** Report a no-session callback: Sentry for anything unexpected, Mixpanel always. */
export async function reportCallbackFailure(state: { isLoading: boolean; sessionChecked: boolean; hasUser: boolean }): Promise<void> {
  const { supabaseError, supabaseErrorDescription, isExpectedExpiredLink } = await classifyCallbackFailure();
  if (!isExpectedExpiredLink) {
    // Keeps `url` — the one field that separates the causes above. The
    // Mixpanel event below cannot stand in for it: it carries only the
    // reason string, and analytics.track no-ops entirely when the Mixpanel
    // CDN global is missing (src/lib/mixpanel.ts) — i.e. for every user
    // running a tracker blocker.
    Sentry.captureMessage('Auth callback: no session, unexplained', {
      level: 'error',
      tags: { component: 'AuthCallbackPage', reason: supabaseError ?? 'no_session' },
      extra: { ...state, supabaseError, supabaseErrorDescription, url: window.location.href },
    });
  }
  // `description` rides along even on the suppressed path: it is the only
  // remaining way to tell a genuinely-expired link from a bare access_denied
  // arriving for some other reason, now that the Sentry capture is skipped.
  analytics.track('auth_callback_failed', {
    reason: supabaseError ?? 'no_session',
    description: supabaseErrorDescription ?? undefined,
  });
}
