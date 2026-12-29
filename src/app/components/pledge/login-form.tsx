import { shownError } from '@/i18n/shown-error';
import { useLanguage } from "@/i18n/use-language";
import { Trans } from "@lingui/react/macro";
import { t } from "@lingui/core/macro";
import { SignupTermsLine } from "@/app/components/legal/signup-terms-line";
import { useState, useEffect } from "react";
import { useLocation } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CheckCircle2Icon, AlertCircleIcon } from "lucide-react";
import { signInWithEmail, checkLoginEmail, type LoginEmailCheck } from "@/app/data/api";
import { analytics } from "@/lib/mixpanel";
import { GoogleAuthButton } from "@/app/components/auth/google-auth-button";

interface LoginFormProps {
  onSwitchToSign: () => void;
  /** P76: Redirect URL after auth completes */
  redirect?: string;
  /** P76: Action to perform after auth (e.g., 'rsvp') */
  action?: string;
  /** P458: Extra params to forward through auth callback (pointId, position, etc.) */
  extraParams?: Record<string, string>;
}

export function LoginForm({ onSwitchToSign, redirect, action, extraParams }: LoginFormProps) {
  useLanguage();
  const location = useLocation();
  const [email, setEmail] = useState("");
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");

  // Reset form state when user navigates to this page (e.g., clicking "Log In" again)
  // The location.key changes on each navigation, even to the same route
  useEffect(() => {
    setIsSubmitted(false);
    setIsSubmitting(false);
    setEmail("");
    setError("");
  }, [location.key]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    // With noValidate the browser no longer reports the empty `required` field, so say it here.
    if (!email.trim()) {
      setError(t`Please enter your email address`);
      return;
    }

    // Validate email format
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email.trim())) {
      setError(t`Please enter a valid email address`);
      return;
    }

    setIsSubmitting(true);
    setError("");

    try {
      // P64: Check if email exists before sending magic link. P1511: the check is limited per IP;
      // a call that throws counts as unavailable, never as "no account".
      const check: LoginEmailCheck = await checkLoginEmail(email).catch(() => 'unavailable' as const);
      if (check === 'absent') {
        analytics.track('login_no_account', { attempted_email: email.toLowerCase().trim() });
        setError(t`No account found with this email. Sign up instead.`);
        setIsSubmitting(false);
        return;
      }

      if (check !== 'found') {
        // P1511: refused or failed check. Send the link without creating an account and show the
        // normal screen whatever the auth server answers — its refusal for an unknown address (and
        // its rate limit, which only known addresses reach) would say what the check refused to
        // say. Only a request that never reached the server (auth-js status 0) reveals nothing and
        // is shown; its 502/503/504 share the error class but come from the server, which may time
        // out sending mail to a known address only.
        const { error: sendError } = await signInWithEmail(email, 'login', {
          redirect, action, extraParams, shouldCreateUser: false,
        });
        if (sendError?.name === 'AuthRetryableFetchError' && sendError.status === 0) throw sendError;
        analytics.track('login_magic_link_sent', { account_check: check });
        setIsSubmitting(false);
        setIsSubmitted(true);
        return;
      }

      // P76: Include redirect and action params for post-auth navigation
      const { error } = await signInWithEmail(email, 'login', { redirect, action, extraParams });

      if (error) {
        analytics.track('login_magic_link_error', {
          error_type: error.message.includes('rate') ? 'rate_limited' : 'unknown',
        });
        setError(shownError(error, t`An unexpected error occurred. Please try again.`));
        setIsSubmitting(false);
      } else {
        // Magic link sent successfully
        analytics.track('login_magic_link_sent');
        setIsSubmitting(false);
        setIsSubmitted(true);
      }
    } catch {
      analytics.track('login_magic_link_error', { error_type: 'network_error' });
      setError(t`An unexpected error occurred. Please try again.`);
      setIsSubmitting(false);
    }
  };

  if (isSubmitted) {
    return (
      <div className="space-y-6 text-center">
        <div className="flex justify-center">
          <CheckCircle2Icon className="w-16 h-16 text-green-600" />
        </div>
        <div className="space-y-2">
          <h3 className="text-xl font-semibold"><Trans>Check Your Email</Trans></h3>
          <p className="text-sm text-muted-foreground">
            <Trans>We've sent a magic link to <strong>{email}</strong></Trans>
          </p>
          <p className="text-sm text-muted-foreground">
            <Trans>Click the link in your email to access your profile.</Trans>
          </p>
        </div>
        <Button
          variant="outline"
          onClick={() => setIsSubmitted(false)}
          className="w-full"
        >
          <Trans>Send Another Link</Trans>
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <SignupTermsLine verb="continuing" />
      {/* P63/P64: Google OAuth button - primary option */}
      <GoogleAuthButton context="login" source="login" redirect={redirect} action={action} extraParams={extraParams} />

      {/* P63: Divider */}
      <div className="relative">
        <div className="absolute inset-0 flex items-center">
          <span className="w-full border-t border-border" />
        </div>
        <div className="relative flex justify-center text-xs uppercase">
          <span className="bg-card px-2 text-muted-foreground"><Trans>or use magic link</Trans></span>
        </div>
      </div>

      {/* Existing magic link form */}
      {/*
        P1229 D15 follow-up: this form gained type="email" in this same branch, which made the
        browser's native validation intercept submit — so the hand-rolled emailRegex check in
        handleSubmit could never set its styled "Please enter a valid email address" message for
        malformed input. noValidate hands validation back to handleSubmit, matching the treatment
        signup-page.tsx got for D8. The inputs keep `required` for assistive tech.
      */}
      <form onSubmit={handleSubmit} className="space-y-6" noValidate>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="login-email" className="text-sm font-medium">
              <Trans>Email Address</Trans>
            </Label>
            <Input
              id="login-email"
              type="email"
              inputMode="email"
              autoComplete="email"
              placeholder="your@email.com"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setError(""); // Clear error when typing
              }}
              required
              className="w-full"
            />

            {error && (
              <div className="flex items-start gap-2 text-sm text-destructive mt-2">
                <AlertCircleIcon className="w-4 h-4 mt-0.5 flex-shrink-0" />

                <p>{error}</p>
              </div>
            )}
          </div>
        </div>

        <Button
          type="submit"
          className="w-full"
          size="lg"
          disabled={isSubmitting}
        >
          {isSubmitting ? t`Sending...` : t`Send Me a Magic Link`}
        </Button>

        <div className="text-center">
          <button
            type="button"
            onClick={onSwitchToSign}
            className="text-sm text-muted-foreground hover:text-foreground underline"
          >
            <Trans>Don't have an account? Sign up</Trans>
          </button>
        </div>
      </form>
    </div>
  );
}
