/**
 * @file pledge-confirmation-page.tsx
 * @description Confirmation page shown after user submits the pledge form.
 * Displays email verification instructions. Accessed via redirect from sign-pledge.
 */
import { useLanguage } from "@/i18n/use-language";
import { Trans } from "@lingui/react/macro";
import { t } from "@lingui/core/macro";
import { useEffect, useState } from "react";
import { useSearchParams, useNavigate } from "react-router-dom";
import { FocusHeader } from "@/app/components/layout/focus-header";
import { MailIcon } from "lucide-react";
import { ResendLinkSection } from "@/app/components/shared/resend-link-section";
import { signInWithEmail } from "@/app/data/api";

export function PledgeConfirmationPage() {
  useLanguage();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  // P1364: back to where the reader came from; a cold arrival goes home, never off-site.
  const email = searchParams.get("email");
  const [isResending, setIsResending] = useState(false);
  const [resendSuccess, setResendSuccess] = useState(false);
  const [resendError, setResendError] = useState("");

  const handleResendLink = async () => {
    if (!email || isResending) return;

    setIsResending(true);
    setResendError("");
    setResendSuccess(false);

    try {
      const { error } = await signInWithEmail(email);
      if (error) {
        setResendError(t`Failed to send. Please try again.`);
      } else {
        setResendSuccess(true);
      }
    } catch {
      setResendError(t`An error occurred. Please try again.`);
    } finally {
      setIsResending(false);
    }
  };

  // If no email param, redirect back to sign-pledge (in useEffect to avoid render-time navigation)
  useEffect(() => {
    if (!email) {
      navigate("/sign-pledge", { replace: true });
    }
  }, [email, navigate]);

  // Clear pending email so users aren't trapped on this page if they navigate away
  // They can always re-submit the form to get back here with a fresh magic link
  useEffect(() => {
    if (email) {
      sessionStorage.removeItem('pendingVerificationEmail');
    }
  }, [email]);

  // Show nothing while redirecting
  if (!email) {
    return null;
  }

  return (
    <div className="container mx-auto px-4 py-8 max-w-2xl">
      {/* P1512: Back renders in the shell's top bar; P1364: it returns to where the person came from. */}
      <FocusHeader fallback="/" />

      <div className="text-center">
      <div className="mb-8 flex justify-center">
        <div className="h-24 w-24 bg-green-100 dark:bg-green-900/30 rounded-full flex items-center justify-center">
          <MailIcon className="h-12 w-12 text-green-600 dark:text-green-400" />
        </div>
      </div>

      <h1 className="text-3xl md:text-4xl font-bold mb-6"><Trans>Almost Done!</Trans></h1>

      <div className="bg-muted/50 p-6 rounded-lg mb-8 border border-border">
        <p className="text-xl mb-4"><Trans>We've sent a verification link to:</Trans></p>
        <p className="text-2xl font-bold text-primary break-all">{email}</p>
      </div>

      <p className="text-lg text-muted-foreground mb-4 leading-relaxed">
        <Trans>Click the link in your email to <strong>complete your pledge</strong>{" "}
        and make your profile public.</Trans>
      </p>

      <ResendLinkSection
        resendSuccess={resendSuccess}
        isResending={isResending}
        resendError={resendError}
        onResend={handleResendLink}
        resendLabel={t`Resend verification link`}
      />

      <button
        onClick={() => navigate("/sign-pledge")}
        className="text-sm text-muted-foreground hover:text-primary hover:underline"
      >
        <Trans>Use different email</Trans>
      </button>
      </div>
    </div>
  );
}
