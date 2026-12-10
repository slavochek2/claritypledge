/**
 * @file callback-failure.ts
 * Why /auth/callback ended without a session (P1011, P1228). Extracted from AuthCallbackPage.
 */
import { supabase } from "@/lib/supabase";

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
  const errorParams = new URLSearchParams(
    window.location.hash.replace(/^#/, '') || window.location.search
  );
  const urlError =
    errorParams.get('error_code') ?? errorParams.get('error');
  // P1228: a ?code= that GoTrue REJECTS (HTTP 400/422: the code was already used, the
  // flow state expired, the verifier does not match) never reaches the URL. auth-js
  // exchanges the code while the client is constructed, removes the session on failure,
  // and returns the error from initialize() — cached, so awaiting it here sends nothing.
  // Without this every rejected exchange was reported as "unexplained" (JAVASCRIPT-REACT-31).
  const exchangeError = urlError ? null : (await supabase.auth.initialize()).error;
  const exchangeCode =
    exchangeError && 'code' in exchangeError ? (exchangeError.code as string | undefined) : undefined;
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
  // stale sign-in link — so it is classified, not reported. GoTrue error codes.
  const isExpectedExpiredLink =
    supabaseError === 'otp_expired' || supabaseError === 'access_denied' ||
    supabaseError === 'flow_state_not_found' || supabaseError === 'flow_state_expired' ||
    supabaseError === 'bad_code_verifier';
  return { supabaseError, supabaseErrorDescription, isExpectedExpiredLink };
}
