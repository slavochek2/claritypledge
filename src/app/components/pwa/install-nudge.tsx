/**
 * @file install-nudge.tsx
 * @description P1593: the one unprompted install offer. A strip in the mobile bottom bar's
 * "Today's event" slot, shown from the 2nd visit on. The bar renders it only when there is no
 * today's-event strip (one primary per view, P1433 D2). Two sibling controls, never nested.
 * P1901: on Android it leads to Google Play once the app is public.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useLocation } from 'react-router-dom';
import { SmartphoneIcon, XIcon } from 'lucide-react';
import { analytics } from '@/lib/mixpanel';
import { storeListingUrl } from '@/lib/store-app';
import { usePwaInstall } from '@/hooks/use-pwa-install';

const OFFER =
  'flex min-w-0 flex-1 items-center justify-center gap-2 px-2 transition-colors hover:bg-blue-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring dark:hover:bg-blue-900';

export function InstallNudge() {
  useLanguage();
  const { openInstall, dismiss, offersStoreApp } = usePwaInstall();
  if (useLocation().pathname === '/app') return null; // P1901: that page is the offer
  return (
    <div
      data-testid="install-nudge"
      className="flex h-10 items-stretch border-b border-blue-200 bg-blue-50 text-sm font-semibold text-blue-700 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-200"
    >
      {offersStoreApp ? (
        <a
          href={storeListingUrl()}
          onClick={() => analytics.track('pwa_install_prompted', { source: 'return_nudge', via: 'google_play' })}
          className={OFFER}
        >
          <SmartphoneIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="truncate"><Trans>Get the app</Trans></span>
        </a>
      ) : (
        <button type="button" onClick={() => { void openInstall('return_nudge'); }} className={OFFER}>
          <SmartphoneIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="truncate"><Trans>Add ClarityPledge to your home screen</Trans></span>
        </button>
      )}
      <button
        type="button"
        onClick={() => dismiss('return_nudge')}
        aria-label={t`Dismiss`}
        className="flex h-10 w-10 shrink-0 items-center justify-center transition-colors hover:bg-blue-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring dark:hover:bg-blue-900"
      >
        <XIcon className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
