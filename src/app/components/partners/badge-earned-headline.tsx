/**
 * @file badge-earned-headline.tsx
 * @description The line that says a round earned a badge point, on /live (free-mode-success.tsx) and in a call's round.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { Award } from 'lucide-react';
import { Link } from 'react-router-dom';

export function BadgeEarnedHeadline({ count, full, href, verifiedName }: {
  count?: number;
  full?: boolean;
  /** P1778: where the headline links (an in-app route). Without it the headline is plain text, as on /live. */
  href?: string;
  /** Set for the person who verified it: whom they verified. */
  verifiedName?: string;
}) {
  useLanguage();
  const headline = full
    ? t`Full badge earned! 9/9 clarity points verified`
    : t`Badge point earned! ${Math.min(count ?? 0, 9)}/9 clarity points verified`;
  return (
    <div className="text-center">
      <Award className="h-6 w-6 text-green-600 mx-auto mb-1" aria-hidden />
      <h2 className="text-green-700 font-semibold">
        {href ? (
          <Link to={href} data-testid="badge-earned-link" className="inline-flex min-h-10 items-center underline underline-offset-2">
            {headline}
          </Link>
        ) : headline}
      </h2>
      {verifiedName !== undefined && (
        <p className="text-sm text-green-600 mt-1">
          <Trans>You verified {verifiedName} on a clarity point</Trans>
        </p>
      )}
    </div>
  );
}
