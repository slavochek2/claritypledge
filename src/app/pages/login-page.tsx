/**
 * @file login-page.tsx
 * @description This page provides a simple interface for existing users to log in.
 * It features a form where users can enter their email to receive a magic link,
 * which is the primary method of authentication.
 * This page is essential for returning users who want to access their dashboard,
 * manage their pledge, or view their profile.
 * It's a straightforward, single-purpose page designed to get users authenticated quickly.
 */
import { useLanguage } from "@/i18n/use-language";
import { Trans } from "@lingui/react/macro";
import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { LoginForm } from "@/app/components/pledge/login-form";
import { analytics } from "@/lib/mixpanel";
import { useAuth } from "@/auth/AuthContext";
import { isSafeReturnPath } from "@/auth/redirect-allowlist";
import { profilePath } from "@/lib/profile-path";
import { toast } from "sonner";
import { takeSignInAgainNotice } from "@/lib/session-guard";
import { takeSessionExpiredNotice } from "@/auth/stored-session";
import { useHoldToOpen } from "./hold-to-open";

export function LoginPage() {
  useLanguage();
  const location = useLocation();
  const navigate = useNavigate();
  const holdHeading = useHoldToOpen(() => navigate('/demo-login'));
  const { user, sessionChecked, isLoading } = useAuth();

  // Already logged in → bounce out of /login
  useEffect(() => {
    if (!sessionChecked || isLoading) return;
    if (user) {
      const redirectParam = new URLSearchParams(location.search).get('redirect');
      // P1692: only a target the shared check accepts; anything else falls back to the person's own page.
      const safeRedirect = isSafeReturnPath(redirectParam)
        ? redirectParam
        : (user.slug ? profilePath(user.slug) : '/');
      navigate(safeRedirect, { replace: true });
    }
  }, [user, sessionChecked, isLoading, navigate, location.search]);

  // P76: Read redirect and action params for post-auth navigation
  const searchParams = new URLSearchParams(location.search);
  const redirectParam = searchParams.get('redirect');
  const actionParam = searchParams.get('action');

  // P458: Collect auth-gate params to forward through login callback
  const authGateExtraParams: Record<string, string> = {};
  for (const key of ['pointId', 'position', 'pointTitle']) {
    const val = searchParams.get(key);
    if (val) authGateExtraParams[key] = val;
  }

  // P1441: arriving here because the session was lost mid-RSVP/cancel — say so, once.
  // P1297: arriving here because a stored session ended without the person signing out — say
  // that, instead of a bare form that looks as if they had never signed in. At most one toast:
  // the seat-specific P1441 message wins when both are set.
  useEffect(() => {
    const notice = takeSignInAgainNotice();
    const expired = takeSessionExpiredNotice();
    const message = notice ?? expired;
    if (message) toast.error(message);
  }, []);

  useEffect(() => {
    analytics.track('login_page_viewed', {
      referrer: document.referrer || 'direct',
    });
  }, []);

  // P76: Preserve URL params when switching to signup
  const handleSwitchToSignup = () => {
    window.location.href = `/signup${location.search}`;
  };

  return (
    <div className="container mx-auto px-4 py-8 md:py-12 max-w-lg">
      <div className="bg-card border border-border rounded-lg shadow-sm p-6 md:p-8">
        {/* P1762: pressing and holding the heading opens the reviewers' sign-in page. Nothing visible changes. */}
        <h1 className="text-2xl md:text-3xl font-bold text-center mb-2 select-none" {...holdHeading}><Trans>Welcome Back</Trans></h1>
        <p className="text-muted-foreground text-center mb-8">
          <Trans>Enter your email to access your pledge profile</Trans>
        </p>
        <LoginForm
          onSwitchToSign={handleSwitchToSignup}
          redirect={redirectParam || undefined}
          action={actionParam || undefined}
          extraParams={Object.keys(authGateExtraParams).length > 0 ? authGateExtraParams : undefined}
        />
      </div>
    </div>
  );
}

