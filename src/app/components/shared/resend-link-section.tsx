import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { RefreshCwIcon, CheckCircle2Icon } from 'lucide-react';

interface ResendLinkSectionProps {
  resendSuccess: boolean;
  isResending: boolean;
  resendError: string;
  onResend: () => void;
  /** The button's text while nothing is being sent. */
  resendLabel: string;
}

/** Under "we've sent you a link": how long it lives, and sending it again. */
export function ResendLinkSection({ resendSuccess, isResending, resendError, onResend, resendLabel }: ResendLinkSectionProps) {
  useLanguage();
  return (
    <>
      <p className="text-sm text-muted-foreground mb-8">
        <Trans>The link expires in <strong>1 hour</strong>. Check your spam folder if you don't see it.</Trans>
      </p>

      {/* Resend section */}
      <div className="mb-8 p-4 bg-muted/30 rounded-lg border border-border">
        <p className="text-sm text-muted-foreground mb-3">
          <Trans>Didn't receive the email?</Trans>
        </p>
        {resendSuccess ? (
          <div className="flex items-center justify-center gap-2 text-green-600 dark:text-green-400">
            <CheckCircle2Icon className="w-4 h-4" />
            <span className="text-sm font-medium"><Trans>New link sent!</Trans></span>
          </div>
        ) : (
          <button
            onClick={onResend}
            disabled={isResending}
            className="inline-flex items-center justify-center gap-2 text-sm font-medium text-primary hover:text-primary/80 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <RefreshCwIcon className={`w-4 h-4 ${isResending ? 'animate-spin' : ''}`} />
            {isResending ? t`Sending...` : resendLabel}
          </button>
        )}
        {resendError && (
          <p className="text-sm text-destructive mt-2">{resendError}</p>
        )}
      </div>
    </>
  );
}
