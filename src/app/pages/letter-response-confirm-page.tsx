/**
 * @file letter-response-confirm-page.tsx
 * @description P684 State 7-9: Confirm route for one-to-many letter response.
 * Route: /letter/:letterId/confirm
 *
 * When arriving via magic link email, the URL contains ?token_hash=... which
 * this page exchanges for a session via verifyOtp (same pattern as create-and-sign P527).
 * This avoids the implicit-grant #access_token race that caused "Sign in required" flashes.
 *
 * P1923: the same token is sent with the save. A stored response is saved only for the person holding the email it
 * went out with; being signed in is not enough. The token stays in this tab until the save succeeds, so a reload works.
 *
 * AD4.1 anti-flash invariants (P692 + P693 KDDs):
 * - Gate on !!session, NOT !!currentUser. currentUser lags session by ~200ms
 *   during profile fetch — gating on currentUser causes a "Sign in" flash.
 * - P1586: State 7 shows the one page loader (nothing of this page is drawn yet), not a page-local
 *   mark; "Saving your responses…" stays for screen readers as a status line.
 */

import { shownError } from '@/i18n/shown-error';
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useEffect, useState, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useAuth } from '@/auth';
import { supabase } from '@/lib/supabase';
import { ClarityPageLoader } from '@/components/ui/clarity-loader';
import { CheckCircle2 } from 'lucide-react';
import {
  confirmLetterResponse,
  getLetterForPublicReading,
} from '@/app/data/letters-service';

// ============================================================================
// TYPES
// ============================================================================

type PageState =
  | 'waiting-for-session'   // State 7a: Session not yet established — spinner only
  | 'confirming'            // State 7b: confirmLetterResponse in flight — "Saving…"
  | 'complete'              // State 8: Confirmation succeeded
  | 'expired'               // State 9: Pending row missing or expired
  | 'unauthenticated'       // Unexpected: session never arrived
  | 'error';                // Generic error

// ============================================================================
// THE EMAILED TOKEN
// ============================================================================

const tokenKey = (letterId: string) => `letter-response-token-${letterId}`;

/** The link's token, taken out of the address (so it stays out of history and logs) and kept for a reload. */
function takeEmailedToken(letterId: string): string | null {
  const fromLink = new URLSearchParams(window.location.search).get('token_hash');
  if (fromLink) window.history.replaceState(null, '', window.location.pathname);
  try {
    if (fromLink) sessionStorage.setItem(tokenKey(letterId), fromLink);
    return fromLink ?? sessionStorage.getItem(tokenKey(letterId));
  } catch {
    return fromLink;
  }
}

const redeem = (tokenHash: string) => supabase.auth.verifyOtp({ token_hash: tokenHash, type: 'magiclink' });

function drop(key: string) {
  try { sessionStorage.removeItem(key); } catch { /* storage is off, so nothing is there */ }
}

async function hasCompletedDelivery(letterId: string, userId: string): Promise<boolean> {
  const { data } = await supabase
    .from('letter_deliveries')
    .select('id')
    .eq('letter_id', letterId)
    .eq('receiver_profile_id', userId)
    .eq('status', 'completed')
    .maybeSingle();
  return !!data;
}

// ============================================================================
// COMPONENT
// ============================================================================

export function LetterResponseConfirmPage() {
  useLanguage();
  const { letterId } = useParams<{ letterId: string }>();
  const navigate = useNavigate();
  const { session, sessionChecked } = useAuth();

  const [pageState, setPageState] = useState<PageState>('waiting-for-session');
  const [senderName, setSenderName] = useState<string>(t`Someone`);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Guard: only run confirm once per mount, even if session re-fires
  const confirmedRef = useRef(false);

  // Load sender name in parallel (used in State 8 completion message).
  // Fire once on mount — does not depend on session; uses SECURITY DEFINER RPC.
  useEffect(() => {
    if (!letterId) return;
    getLetterForPublicReading(letterId)
      .then((data) => {
        // RPC returns { letter: { sender_display_name, ... }, snapshots, predictions }
        const name = data?.letter?.sender_display_name;
        if (typeof name === 'string' && name) {
          setSenderName(name);
        }
      })
      .catch(() => {
        // Non-critical — fall back to "Someone"
      });
  }, [letterId]);

  // Redirect to letter results after success (brief pause so user sees confirmation)
  useEffect(() => {
    if (pageState !== 'complete' || !letterId) return;
    const timer = setTimeout(() => navigate(`/letter/${letterId}`, { replace: true, state: { skipToComplete: true } }), 2000);
    return () => clearTimeout(timer);
  }, [pageState, letterId, navigate]);

  // Set once this page has tried to redeem the token: it works once
  const verifyingRef = useRef(false);
  const tokenRef = useRef<string | null>(null);

  // Main confirm flow: wait for session, then call confirmLetterResponse once.
  useEffect(() => {
    if (!sessionChecked) return;         // Auth hasn't settled yet
    if (!letterId) return;
    tokenRef.current ??= takeEmailedToken(letterId);
    const tokenHash = tokenRef.current;

    // If arriving via magic link email, exchange token_hash for session first.
    // Same pattern as create-and-sign (P527) — no redirect race, works cross-browser.
    if (!session) {
      if (tokenHash && !verifyingRef.current) {
        verifyingRef.current = true;
        redeem(tokenHash)
          .then(({ error }) => {
            if (error) {
              console.error('[letter-response-confirm] verifyOtp failed:', error.message);
              setPageState('unauthenticated');
            }
            // On success: onAuthStateChange fires → session updates → effect re-runs
          });
        return; // Wait for session from verifyOtp
      }

      if (!tokenHash) {
        setPageState('unauthenticated');
      }
      return;
    }

    if (confirmedRef.current) return;    // Already ran — don't re-fire on re-render
    confirmedRef.current = true;

    setPageState('confirming');

    // Google readers have no stored reply: the server answers `expired` and the sign-up page
    // submits their draft (P714, P935).
    const run = async () => {
      let result = await confirmLetterResponse(letterId, tokenHash);
      let done = false;
      if ('error' in result && result.error === 'expired') {
        let readerId = session.user.id;
        // P1923: signed in already, maybe as someone else, so the link may still be unused. Use it and ask once more.
        // If it was used or is too old, the session stays as it is.
        if (tokenHash && !verifyingRef.current) {
          verifyingRef.current = true;
          const { data, error } = await redeem(tokenHash);
          if (!error && data.user) {
            // Unsent answers in this tab belong to the reader who was signed in; they must never be saved as this one's.
            if (data.user.id !== readerId) drop(`letter-response-draft-${letterId}`);
            readerId = data.user.id;
            result = await confirmLetterResponse(letterId, tokenHash);
          }
        }
        // P696: a second click on a used link opens the results instead of asking again.
        if ('error' in result) done = await hasCompletedDelivery(letterId, readerId);
      }
      if ('ok' in result && result.ok) {
        drop(`letter-response-draft-${letterId}`);
        drop(tokenKey(letterId));
      }
      return { result, done };
    };

    run()
      .then(({ result, done }) => {
        if ('ok' in result && result.ok) {
          setPageState('complete');
        } else if (done) {
          navigate(`/letter/${letterId}`, { replace: true, state: { skipToComplete: true } });
        } else {
          const err = (result as { error: string; message?: string }).error;
          if (err === 'expired' || err === 'invalid' || err === 'not_found') {
            setPageState('expired');
          } else if (err === 'unauthenticated') {
            setPageState('unauthenticated');
          } else {
            setErrorMessage(shownError((result as { error: string; message?: string }).message, '') || null);
            setPageState('error');
          }
        }
      })
      .catch((err: unknown) => {
        console.error('[letter-response-confirm] confirmLetterResponse error:', err);
        setPageState('error');
      });
  }, [sessionChecked, session, letterId, navigate]);

  // P714: When expired, navigate to signup-page "Save your responses" recovery.
  // Must be before early returns (rules-of-hooks). useEffect ensures no side-effect in
  // render and waits for senderName to resolve before navigating.
  useEffect(() => {
    if (pageState !== 'expired') return;
    // P1842: with no answers in this tab the sign-up page has nothing to save and would send the
    // reader straight back here, forever. Open the letter instead, so they can answer it.
    if (letterId && !sessionStorage.getItem(`letter-response-draft-${letterId}`)) {
      navigate(`/letter/${letterId}`, { replace: true });
      return;
    }
    // P935: carry redirect so an authenticated user (or one who logs in from the
    // gate) is forwarded back to the confirm page rather than stranded on the gate.
    const confirmRedirect = letterId ? `/letter/${letterId}/confirm` : '/';
    const recoveryUrl = `/signup?source=letter-response&letterId=${encodeURIComponent(letterId ?? '')}&senderName=${encodeURIComponent(senderName)}&redirect=${encodeURIComponent(confirmRedirect)}`;
    navigate(recoveryUrl, { replace: true });
  }, [pageState, letterId, senderName, navigate]);

  // ---- State 7a / 7b: Loading / Saving ----
  if (pageState === 'waiting-for-session' || pageState === 'confirming') {
    return (
      <>
        <ClarityPageLoader />
        {/* P1586: the visible line is dropped for the one loader; the screen-reader status stays. */}
        {pageState === 'confirming' && (
          <p role="status" className="sr-only"><Trans>Saving your responses…</Trans></p>
        )}
      </>
    );
  }

  // ---- State 8: Complete — brief success message, then redirect to letter results ----
  if (pageState === 'complete') {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 px-4">
        <CheckCircle2 className="w-12 h-12 text-green-600" />
        <p className="text-lg font-semibold text-center text-[#1A1A1A]">
          <Trans>Your responses have been shared with {senderName}.</Trans>
        </p>
        <p className="text-sm text-muted-foreground text-center">
          <Trans>Redirecting to your results…</Trans>
        </p>
      </div>
    );
  }

  // ---- State 9: Expired / pending row missing ----
  if (pageState === 'expired') return null;

  // ---- Unauthenticated (should not happen post-verifyOtp, defensive only) ----
  if (pageState === 'unauthenticated') {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4 px-4 text-center">
        <h1 className="text-lg font-semibold text-[#1A1A1A]"><Trans>Sign in required</Trans></h1>
        <p className="text-sm text-muted-foreground">
          <Trans>Your sign-in link may have expired. Please open the letter again to re-submit.</Trans>
        </p>
      </div>
    );
  }

  // ---- Generic error ----
  return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-4 px-4 text-center">
      <h1 className="text-lg font-semibold text-[#1A1A1A]"><Trans>Something went wrong</Trans></h1>
      <p className="text-sm text-muted-foreground">
        {errorMessage ?? t`Please check your connection and try again.`}
      </p>
      <button
        type="button"
        onClick={() => {
          confirmedRef.current = false;
          setPageState('confirming');
        }}
        className="text-sm text-blue-600 hover:underline mt-2"
      >
        <Trans>Try again</Trans>
      </button>
    </div>
  );
}
