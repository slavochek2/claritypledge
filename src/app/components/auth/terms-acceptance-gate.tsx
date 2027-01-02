import { useLanguage } from '@/i18n/use-language';
import { t } from '@lingui/core/macro';
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { reportUnlessBlip } from '@/lib/report-unless-blip';
import { useAuth } from '@/auth/AuthContext';
import { HeldSessionGate } from '@/app/components/guest/HeldSessionGate';
import { isHeldSession } from '@/app/data/guest-account';
import { needsTermsAcceptance } from '@/app/data/api';
import { getAcceptedTermsVersion } from '@/app/data/terms-accepted';
import { useOnTermsAccepted } from '@/app/data/terms-accepted-event';
import { forgetSignupTick } from '@/app/data/signup-tick';
import { answerTerms, saveAnswerGivenHere } from '@/app/data/terms-answer-given-here';
import { forgetEveryTermsAnswer, forgetTermsAnswer } from '@/app/data/terms-answer-pending';
import { CURRENT_TERMS_VERSION } from '@/lib/constants';
import { isTermsBehind } from '@/lib/terms-version';
import type { TermsPrompt } from '@/app/content/terms-prompt';
import { analytics } from '@/lib/mixpanel';
import { loadTermsDialogModule, loadTermsNoticeModule, loadTermsPromptModule } from '@/app/data/load-on-demand';
import { deferredPart, useDeferredPart } from '@/app/hooks/use-deferred-component';

// P1987: the notice and the popup carry every terms change's text and show only to somebody who is behind, so they stay
// out of the file every opening downloads (P1587) and download once they are due. A failed download draws nothing and
// is tried again by itself; Safari keeps the failure until the page is loaded again, so there the next opening asks.
// The service worker keeps both files (FRAME_PART_MODULES in src/pwa/workbox-config.ts).
const dialogPart = deferredPart(() => loadTermsDialogModule().then((m) => ({ default: m.TermsUpdateDialog })));
const noticePart = deferredPart(() => loadTermsNoticeModule().then((m) => ({ default: m.TermsNoticeBanner })));

type Shown = { onShown: () => void };

function DueTermsDialog({ onShown, ...props }: Shown & ComponentProps<NonNullable<typeof dialogPart.loaded>>) {
  const Dialog = useDeferredPart(dialogPart, { now: true });
  useTellWhenShown(Dialog !== null, onShown);
  return Dialog && <Dialog {...props} />;
}

function DueTermsNotice({ onShown, ...props }: Shown & ComponentProps<NonNullable<typeof noticePart.loaded>>) {
  const Notice = useDeferredPart(noticePart, { now: true });
  useTellWhenShown(Notice !== null, onShown);
  return Notice && <Notice {...props} />;
}

function useTellWhenShown(shown: boolean, tell: () => void) {
  useEffect(() => {
    if (shown) tell();
    // once, when it is drawn
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown]);
}

interface TermsAcceptanceGateProps {
  children: ReactNode;
}

// Paths where the gate must stay dormant. /auth/* is the OAuth landing where
// the profile row is being created/updated — firing the gate there races with
// the upsert and can flash the modal on top of a callback page that's about
// to navigate away.
const GATE_EXEMPT_PREFIXES = ['/auth/'];

// The two legal documents are the pages the modal links and asks the user to
// accept (P1300). The user opening one is the same stale-terms user, so without
// this exemption the modal re-opens over the very text they are trying to read.
// The gate overlays rather than blocks rendering, so exempting changes what the
// user can read, not what is processed. Exact routes, not prefixes: a look-alike
// such as /privacy-policy-preview must stay gated.
const GATE_EXEMPT_EXACT_PATHS = ['/terms-of-service', '/privacy-policy'];

function reportAcceptFailure(err: unknown) {
  reportUnlessBlip(err, {
    context: 'terms-acceptance-gate',
    tags: { area: 'terms-acceptance-gate' },
  });
}

function isGateExempt(pathname: string): boolean {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  return (
    GATE_EXEMPT_PREFIXES.some((p) => pathname.startsWith(p)) ||
    GATE_EXEMPT_EXACT_PATHS.includes(normalized)
  );
}

export function TermsAcceptanceGate({ children }: TermsAcceptanceGateProps) {
  useLanguage();
  const { user, session, isLoading, signOut } = useAuth();
  // P1809: a held account accepted the current terms at the door (guest_enter); the server refuses it everything else.
  const held = isHeldSession(session);
  const location = useLocation();
  const [showDialog, setShowDialog] = useState(false);
  // `askedOf`: whose question this is. A direct account switch during the download must not show it to the next person.
  const [prompt, setPrompt] = useState<TermsPrompt & { askedOf: string | null }>({ mode: 'block', missed: [], askedOf: null });
  const [isAccepting, setIsAccepting] = useState(false);
  const [acceptError, setAcceptError] = useState<string | null>(null);
  const gateShownTrackedRef = useRef<string | null>(null);
  const answeredRef = useRef(false);

  const isExemptPath = isGateExempt(location.pathname);

  useEffect(() => {
    // Once the dialog is open, only an explicit accept or signOut closes it.
    // Don't react to transient auth churn (session re-validation flips isLoading
    // back to true mid-flight) — that would make the modal disappear before the
    // user can act.
    if (isLoading || isExemptPath || held) return;
    if (!user) {
      setShowDialog(false);
      gateShownTrackedRef.current = null;
      return;
    }
    const userId = user.id;
    let cancelled = false;
    answeredRef.current = false;
    needsTermsAcceptance(userId).then(async (needs) => {
      if (!needs) return forgetTermsAnswer(userId); // saved: nothing left to finish
      // P1926, P1768: they already answered on this device (a tap cut off by closing the app, or the sign-up line). Not saved? Then ask, below.
      if (await saveAnswerGivenHere(userId).catch((err) => { reportAcceptFailure(err); return false; })) return;
      const accepted = await getAcceptedTermsVersion(userId);
      if (!isTermsBehind(accepted)) return; // accepted between the two reads
      // P1587: the terms history loads when a prompt is worked out, keeping it out of the file every opening downloads.
      const next = (await loadTermsPromptModule()).termsPrompt(accepted);
      // Guard against user-switch races: if the user changed while the query
      // was in flight, discard the result rather than apply it to the wrong user.
      if (!cancelled && !answeredRef.current && user.id === userId) {
        setPrompt({ ...next, askedOf: userId });
        setShowDialog(true);
      }
    }).catch(reportAcceptFailure); // nothing shown on this load; the next load asks again
    return () => {
      cancelled = true;
    };
  }, [user, isLoading, isExemptPath, held]);

  // Answered in another popup on this page. A read still on its way must not open this one again.
  useOnTermsAccepted(user?.id, () => {
    answeredRef.current = true;
    setShowDialog(false);
  });

  // P1893: left open here, answered on another device. Look again when the person comes back to this screen.
  const userId = user?.id;
  useEffect(() => {
    if (!showDialog || !userId) return;
    let cancelled = false;
    const recheck = () => {
      if (document.visibilityState !== 'visible') return;
      needsTermsAcceptance(userId)
        .then((needs) => {
          if (needs || cancelled) return;
          answeredRef.current = true; // a slower first check must not open it again
          setShowDialog(false);
        })
        .catch(reportAcceptFailure); // stays open: the person can still answer
    };
    document.addEventListener('visibilitychange', recheck);
    window.addEventListener('focus', recheck); // two windows side by side never change visibility
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', recheck);
      window.removeEventListener('focus', recheck);
    };
  }, [showDialog, userId]);

  const trackShown = () => {
    if (gateShownTrackedRef.current === prompt.askedOf) return;
    gateShownTrackedRef.current = prompt.askedOf;
    analytics.track('tos_gate_shown', { terms_version: CURRENT_TERMS_VERSION, mode: prompt.mode });
  };

  const handleAccept = async () => {
    if (!user) return;
    setIsAccepting(true);
    setAcceptError(null);
    try {
      await answerTerms(user.id);
      analytics.track('tos_accepted', { terms_version: CURRENT_TERMS_VERSION, mode: prompt.mode });
      setShowDialog(false);
    } catch (err) {
      reportAcceptFailure(err);
      setAcceptError(
        t`Could not save your acceptance. Check your connection and try again.`
      );
    } finally {
      setIsAccepting(false);
    }
  };

  // Notice mode: dismissing records acceptance (continued use). If saving fails,
  // hide it anyway for this page load rather than trap the user in a banner. The
  // tap stays remembered on this device (P1926), so the next load finishes the save.
  const handleDismissNotice = async () => {
    if (!user) return;
    setIsAccepting(true);
    try {
      await answerTerms(user.id, 'notice');
      analytics.track('tos_accepted', { terms_version: CURRENT_TERMS_VERSION, mode: prompt.mode });
    } catch (err) {
      reportAcceptFailure(err);
    } finally {
      setIsAccepting(false);
      setShowDialog(false);
    }
  };

  // Sign out first, then let the effect drop the dialog when `user` flips null.
  // Doing the dialog flip up front would re-render children with an authed user
  // for the duration of the signOut round-trip.
  const handleCancel = async () => {
    forgetSignupTick(); // a "no" here outweighs an earlier tick
    if (user) forgetEveryTermsAnswer(user.id); // and this account's answer remembered on this device (never another account's)
    await signOut();
  };

  // The session, not `user`: the profile is away for a moment while the session is re-checked (the question stays up) and
  // while the next account's profile loads (the previous person's question must already be gone).
  const due = showDialog && !isExemptPath && prompt.askedOf === (session?.user?.id ?? user?.id);

  return (
    <>
      {/* P1809 D4: a guest's held account sees "Sign up to continue" on any route outside its meeting. */}
      <HeldSessionGate>{children}</HeldSessionGate>
      {/* The banner is fixed, so an in-app link to a legal page would otherwise carry it along. */}
      {prompt.mode === 'notice' && due && (
        <DueTermsNotice onShown={trackShown} onDismiss={handleDismissNotice} isLoading={isAccepting} />
      )}
      {prompt.mode === 'block' && due && (
        <DueTermsDialog
          onShown={trackShown}
          open
          missed={prompt.missed}
          onAccept={handleAccept}
          onCancel={handleCancel}
          isLoading={isAccepting}
          dismissible={false}
          errorMessage={acceptError}
          cancelLabel={t`Decline and log out`}
        />
      )}
    </>
  );
}
