/**
 * @file signup-page.tsx
 * @description P64: Standalone signup page for creating an account without pledging.
 * Users who just want to try /live or explore the platform can create an account here.
 * This creates a profile with has_pledged=false.
 */
import { shownError } from '@/i18n/shown-error';
import { useLanguage } from "@/i18n/use-language";
import { Trans } from "@lingui/react/macro";
import { t } from "@lingui/core/macro";
import { SignupTermsLine } from "@/app/components/legal/signup-terms-line";
import { useState, useEffect } from "react";
import { useLocation, useNavigate, Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CheckCircle2Icon, InfoIcon, RefreshCwIcon } from "lucide-react";
import { signInWithEmail } from "@/app/data/api";
import { rememberSignupTick } from "@/app/data/signup-tick";
import { analytics } from "@/lib/mixpanel";
import { GoogleAuthButton } from "@/app/components/auth/google-auth-button";
import { useAuth } from "@/auth";
import { isSafeReturnPath } from "@/auth/redirect-allowlist";
import { profilePath } from "@/lib/profile-path";
import { LetterReplySaving } from "./letter-reply-saving";
import { useLetterReplySave } from "./use-letter-reply-save";
import { isLetterReply, resendSignupLink, sendLetterReplyLink } from "./send-letter-reply-link";

function readAuthGateParams(searchParams: URLSearchParams) {
  const found: Record<string, string> = {};
  for (const key of ['pointId', 'position', 'pointTitle', 'letterId']) {
    const val = searchParams.get(key);
    if (val) found[key] = val;
  }
  return found;
}

/** What the person was doing when the position gate sent them here: one whole sentence per position. */
function PendingPosition({ position, title }: { position: string; title: string }) {
  useLanguage();
  switch (position) {
    case 'agree': return <Trans>You were about to agree with: <strong>{title}</strong>. Create an account to save your position.</Trans>;
    case 'disagree': return <Trans>You were about to disagree with: <strong>{title}</strong>. Create an account to save your position.</Trans>;
    case 'neutral': return <Trans>You were about to mark as unsure on: <strong>{title}</strong>. Create an account to save your position.</Trans>;
    default: return <Trans>You were about to take a position on: <strong>{title}</strong>. Create an account to save your position.</Trans>;
  }
}

/** Under the title when the account is being made to send a letter reply. */
function LetterReplyNote({ senderParam }: { senderParam: string | null }) {
  useLanguage();
  return (
    <p className="text-sm text-muted-foreground text-center mb-6">
      {senderParam ? (
        <Trans>One last step so <strong className="text-foreground">{senderParam}</strong> can see your responses.</Trans>
      ) : (
        t`One last step so the sender can see your responses.`
      )}
    </p>
  );
}

function buildSignupLinkOptions(redirect: string | null, action: string | null, name: string, extraParams: Record<string, string>) {
  return {
    redirect: redirect || undefined,
    action: action || undefined,
    name: name.trim(),
    extraParams: Object.keys(extraParams).length > 0 ? extraParams : undefined,
  };
}

// P955 (P1229 D8): the submit button is always enabled, so every incomplete state has
// to name itself here — a bare `return` would look like a dead button.
function findSignupProblem(name: string, email: string): string | null {
  if (!name) return t`Please enter your name`;
  if (!email) return t`Please enter your email address`;
  if (name.length < 2) return t`Please enter your name`;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return t`Please enter a valid email address`;
  return null;
}

/** After each email that was sent, from the form under the terms line. It counts as long as that link lives. */
function noteLinkSent(email: string, event: string, detail?: { source: string }) {
  rememberSignupTick(email);
  analytics.track(event, detail);
}

// P935: An authenticated user must never see the anonymous "Save your responses"
// gate. login-page.tsx bounces logged-in users out of /login; this is the /signup
// equivalent. For a letter-response gate, submit the buffered draft directly
// (mirrors letter-reading-page's authenticated path) and forward to the confirm
// page — never re-render the create-account form, which would silently drop the
// user's responses. A failed save stays here with a retry (P1842).
function useSignedInExit() {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, sessionChecked, isLoading } = useAuth();
  const { save, failed, retry, attempt } = useLetterReplySave();

  useEffect(() => {
    if (!sessionChecked || isLoading || !user) return;
    const params = new URLSearchParams(location.search);
    if (save(params)) return;

    // Non-letter signup: bounce out the same way login-page.tsx does.
    // P1692: only a target the shared check accepts; anything else falls back to the person's own page.
    const redirect = params.get('redirect');
    navigate(
      isSafeReturnPath(redirect) ? redirect : user.slug ? profilePath(user.slug) : '/',
      { replace: true },
    );
  }, [user, sessionChecked, isLoading, location.search, navigate, save, attempt]);

  return { failed, retry };
}

export function SignupPage() {
  useLanguage();
  const location = useLocation();
  const { user, sessionChecked, isLoading } = useAuth();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [isResending, setIsResending] = useState(false);
  const [resendSuccess, setResendSuccess] = useState(false);
  const [resendError, setResendError] = useState("");
  const letterReply = useSignedInExit();

  // Check for message param (e.g., redirected from login with no account)
  const searchParams = new URLSearchParams(location.search);
  const message = searchParams.get('message');
  // P76: Read redirect and action params for post-auth navigation
  const redirectParam = searchParams.get('redirect');
  const actionParam = searchParams.get('action');

  // P458 / P684: Collect auth-gate params to forward through OAuth/magic-link callback
  const authGateExtraParams = readAuthGateParams(searchParams);

  useEffect(() => {
    analytics.track('signup_page_viewed', {
      referrer: document.referrer || 'direct',
      has_message: !!message,
      message_type: message,
    });
  }, [message]);

  // Reset form state when user navigates to this page
  useEffect(() => {
    setIsSubmitted(false);
    setIsSubmitting(false);
    setName("");
    setEmail("");
    setError("");
  }, [location.key]);

  const signupLinkOptions = () => buildSignupLinkOptions(redirectParam, actionParam, name, authGateExtraParams);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const problem = findSignupProblem(name.trim(), email.trim());
    if (problem) {
      setError(problem);
      return;
    }

    setIsSubmitting(true);
    setError("");

    try {
      if (isLetterReply(searchParams)) {
        await sendLetterReplyLink(searchParams, name, email);
        noteLinkSent(email, 'signup_magic_link_sent', { source: 'letter-response' });
        setIsSubmitted(true);
      } else {
        // Standard signup: PKCE magic link
        const { error } = await signInWithEmail(email, 'signup', signupLinkOptions());

        if (error) {
          analytics.track('signup_magic_link_error', {
            error_type: error.message.includes('rate') ? 'rate_limited' : 'unknown',
          });
          setError(shownError(error, t`An unexpected error occurred. Please try again.`));
        } else {
          noteLinkSent(email, 'signup_magic_link_sent');
          setIsSubmitted(true);
        }
      }
    } catch (err: unknown) {
      analytics.track('signup_magic_link_error', { error_type: 'network_error' });
      setError(shownError(err, t`An unexpected error occurred. Please try again.`));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResendLink = async () => {
    if (!email || isResending) return;
    setIsResending(true);
    setResendError("");
    setResendSuccess(false);
    try {
      const { error } = await resendSignupLink(searchParams, name, email, signupLinkOptions());
      if (error) {
        setResendError(t`Failed to send. Please try again.`);
      } else {
        noteLinkSent(email, 'signup_magic_link_resent');
        setResendSuccess(true);
      }
    } catch {
      setResendError(t`An error occurred. Please try again.`);
    } finally {
      setIsResending(false);
    }
  };

  // P935: An authenticated user is being redirected by useSignedInExit —
  // render a loader instead of the anonymous gate so the create-account form never
  // flashes (and a logged-in user never sees a "Continue with Google" prompt).
  if (sessionChecked && !isLoading && user) {
    return <LetterReplySaving failed={letterReply.failed} onRetry={letterReply.retry} />;
  }

  if (isSubmitted) {
    return (
      <div className="container mx-auto px-4 py-8 md:py-12 max-w-lg">
        <div className="bg-card border border-border rounded-lg shadow-sm p-6 md:p-8">
          <div className="space-y-6 text-center">
            <div className="flex justify-center">
              <CheckCircle2Icon className="w-16 h-16 text-green-600" />
            </div>
            <div className="space-y-2">
              <h3 className="text-xl font-semibold"><Trans>Check Your Email</Trans></h3>
              <p className="text-sm text-muted-foreground">
                <Trans>We've sent a verification link to <strong>{email}</strong></Trans>
              </p>
              <p className="text-sm text-muted-foreground">
                <Trans>Click the link in your email to create your account.</Trans>
              </p>
            </div>
            <div className="bg-muted/30 rounded-lg border border-border p-4 space-y-3">
              <p className="text-sm text-muted-foreground"><Trans>Didn't receive the email?</Trans></p>
              {resendSuccess ? (
                <div className="flex items-center justify-center gap-2">
                  <CheckCircle2Icon className="w-4 h-4 text-green-600" />
                  <span className="text-sm text-green-600"><Trans>New link sent!</Trans></span>
                </div>
              ) : (
                <Button
                  variant="outline"
                  onClick={handleResendLink}
                  disabled={isResending}
                  className="w-full"
                >
                  <RefreshCwIcon className={`w-4 h-4 mr-2 ${isResending ? "animate-spin" : ""}`} />
                  {isResending ? t`Sending...` : t`Resend Link`}
                </Button>
              )}
              {resendError && (
                <p className="text-sm text-red-600 text-center">{resendError}</p>
              )}
            </div>
            <Button
              variant="outline"
              onClick={() => {
                setIsSubmitted(false);
                setResendSuccess(false);
                setResendError("");
              }}
              className="w-full"
            >
              <Trans>Use Different Email</Trans>
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="container mx-auto px-4 py-8 md:py-12 max-w-lg">
      <div className="bg-card border border-border rounded-lg shadow-sm p-6 md:p-8">
        <h1 className="text-2xl md:text-3xl font-bold text-center mb-2">
          {searchParams.get('source') === 'letter-response' ? t`Save your responses` : t`Create Account`}
        </h1>
        {searchParams.get('source') === 'letter-response' && <LetterReplyNote senderParam={searchParams.get('senderName')} />}

        {/* P64: Show message if redirected from login */}
        {message === 'no-account' && (
          <div className="flex items-start gap-2 p-3 mb-6 bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 rounded-lg">
            <InfoIcon className="w-5 h-5 text-blue-600 dark:text-blue-400 mt-0.5 flex-shrink-0" />
            <p className="text-sm text-blue-800 dark:text-blue-200">
              <Trans>No account found with that email. Create one below.</Trans>
            </p>
          </div>
        )}

        {/* P458: Context banner for position-gate redirects */}
        {actionParam === 'set-position' && searchParams.get('position') && (
          <div role="alert" className="flex items-start gap-2 p-3 mb-6 bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 rounded-lg">
            <InfoIcon className="w-5 h-5 text-blue-600 dark:text-blue-400 mt-0.5 flex-shrink-0" />
            <p className="text-sm text-blue-800 dark:text-blue-200">
              <PendingPosition position={searchParams.get('position') || ''} title={searchParams.get('pointTitle') || t`a point`} />
            </p>
          </div>
        )}

        {/* P458: Context banner for start-story redirects */}
        {actionParam === 'start-story' && (
          <div role="alert" className="flex items-start gap-2 p-3 mb-6 bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 rounded-lg">
            <InfoIcon className="w-5 h-5 text-blue-600 dark:text-blue-400 mt-0.5 flex-shrink-0" />
            <p className="text-sm text-blue-800 dark:text-blue-200">
              <Trans>Create an account to share your story.</Trans>
            </p>
          </div>
        )}

        <div className="space-y-6">
          <SignupTermsLine />
          {/* Google OAuth button */}
          <GoogleAuthButton
            context="signup"
            source="signup"
            redirect={redirectParam || undefined}
            action={actionParam || undefined}
            extraParams={Object.keys(authGateExtraParams).length > 0 ? authGateExtraParams : undefined}
          />

          {/* Divider */}
          <div className="relative">
            <div className="absolute inset-0 flex items-center">
              <span className="w-full border-t border-border" />
            </div>
            <div className="relative flex justify-center text-xs uppercase">
              <span className="bg-card px-2 text-muted-foreground"><Trans>or use email</Trans></span>
            </div>
          </div>

          {/* Email form.
              P1229 D8: noValidate — the inputs keep `required` for assistive tech, but native
              constraint validation must not intercept submit. It did: the browser blocked the
              event on an empty form and showed its own "Please fill out this field." bubble, so
              the handler's empty-name and empty-email branches never ran. handleSubmit already
              checks presence, name length and email format, so nothing is lost by routing every
              incomplete state through the one inline error the rest of the form uses. */}
          <form onSubmit={handleSubmit} className="space-y-6" noValidate>
            <div className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="signup-name" className="text-sm font-medium">
                  <Trans>Full Name</Trans>
                </Label>
                <Input
                  id="signup-name"
                  type="text"
                  placeholder={t`John Smith`}
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    setError("");
                  }}
                  required
                  className="w-full"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="signup-email" className="text-sm font-medium">
                  <Trans>Email Address</Trans>
                </Label>
                <Input
                  id="signup-email"
                  type="email"
                  placeholder="your@email.com"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setError("");
                  }}
                  required
                  className="w-full"
                />
              </div>

              {error && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-md mt-2">
                  <p className="text-sm text-red-600">{error}</p>
                </div>
              )}
            </div>

            <Button
              type="submit"
              className="w-full"
              size="lg"
              disabled={isSubmitting}
            >
              {isSubmitting ? t`Sending...` : searchParams.get('source') === 'letter-response' ? t`Save my responses` : t`Create Account`}
            </Button>

            <div className="text-center">
              <Link
                to={`/login${location.search}`}
                className="text-sm text-muted-foreground hover:text-foreground underline"
              >
                <Trans>Already have an account? Log in</Trans>
              </Link>
            </div>
          </form>

        </div>
      </div>
    </div>
  );
}
