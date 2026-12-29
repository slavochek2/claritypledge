/**
 * @file app-page.tsx
 * @description P1761: claritypledge.com/app. The same page on every device (founder, 2026-12-22): three matching
 * cards side by side (stacked on phones) for Android, iPhone and a computer. Android is a "coming soon" card
 * until the app is public.
 */
import { useLanguage } from '@/i18n/use-language';
import { copyOf } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Laptop } from 'lucide-react';
import { analytics } from '@/lib/mixpanel';
import { Button } from '@/components/ui/button';
import { IosInstallDrawer } from '@/app/components/pwa/ios-install-drawer';
import { cn } from '@/lib/utils';
import { storeListingUrl } from '@/lib/store-app';
import { isAndroidAppPublic } from '@/lib/android-app';
import { usePwaInstall } from '@/hooks/use-pwa-install';

// Copy approved by the founder, 2026-12-22.
// eslint-disable-next-line react-refresh/only-export-components
export const APP_PAGE_COPY = copyOf(() => ({
  title: 'ClarityPledge',
  reason: t`Keep your high-stakes meetings from getting stuck. Make sure everyone is understood the way they mean it.`,
  androidName: t`Android`,
  androidAction: t`Get it on Google Play`,
  comingSoon: t`Coming soon`,
  iosName: 'iPhone', // i18n-ignore: a product name
  iosAction: t`Add to your Home Screen`,
  computerName: t`Computer`,
  computerAction: t`Use it in your browser`,
  computerInstall: t`Install on your computer`,
  credit: t`Android robot: Google, CC BY 3.0.`,
}));

const LINE_ICON = {
  viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2,
  strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
} as const;

/** A plain phone (lucide's Smartphone is wide enough to read as a tablet). Deliberately not a drawing of an iPhone. */
function PhoneIcon() {
  return (
    <svg {...LINE_ICON}>
      <rect x="6.5" y="2" width="11" height="20" rx="2.5" />
      <path d="M11 18.5h2" />
    </svg>
  );
}

const CARD =
  'flex h-auto w-full items-center justify-start gap-4 whitespace-normal rounded-xl px-5 py-4 text-left sm:flex-col sm:justify-center sm:gap-3 sm:px-4 sm:py-8 sm:text-center [&_svg]:size-9 sm:[&_svg]:size-12 [&_svg]:shrink-0';

function CardText({ icon, name, action }: { icon: ReactNode; name: string; action: string }) {
  return (
    <>
      {icon}
      <span className="flex flex-col gap-0.5">
        <span className="text-lg font-semibold leading-tight">{name}</span>
        <span className="text-sm font-normal">{action}</span>
      </span>
    </>
  );
}

/** The Android robot's head in the same line style; shown with copy.credit, which its licence requires. */
function AndroidIcon() {
  return (
    <svg {...LINE_ICON}>
      <path d="M3 18a9 9 0 0 1 18 0Z" />
      <path d="m7.5 10.5-2-3.5M16.5 10.5l2-3.5M8 14.5h.01M16 14.5h.01" />
    </svg>
  );
}

export function AppPage() {
  useLanguage();
  const copy = APP_PAGE_COPY;
  const { isDesktop, canPrompt, promptInstall } = usePwaInstall();
  const [iosSteps, setIosSteps] = useState(false);
  const playTapped = () => analytics.track('pwa_install_prompted', { source: 'app_page', via: 'google_play' });
  const installOnComputer = () => {
    analytics.track('pwa_install_prompted', { source: 'app_page', via: 'browser' });
    void promptInstall('app_page');
  };
  const showIosSteps = () => {
    analytics.track('pwa_ios_instructions_shown', { source: 'app_page' });
    setIosSteps(true);
  };

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col items-center px-4 py-10 text-center sm:py-16">
      <img src="/icons/icon-192.png" alt="" width={80} height={80} className="rounded-2xl" data-testid="app-icon" />
      <h1 className="mt-5 text-3xl font-bold">{copy.title}</h1>
      <p className="mt-3 max-w-md text-balance text-muted-foreground">{copy.reason}</p>

      <div className="mt-8 grid w-full gap-3 sm:mt-10 sm:grid-cols-3 sm:gap-4">
        {isAndroidAppPublic() ? (
          <Button asChild variant="outline" className={CARD}>
            <a href={storeListingUrl()} onClick={playTapped}>
              <CardText icon={<AndroidIcon />} name={copy.androidName} action={copy.androidAction} />
            </a>
          </Button>
        ) : (
          /* Same shape, but a status rather than a button: no border, no blue, not focusable. */
          <div data-testid="app-coming-soon" className={cn(CARD, 'border border-transparent bg-muted text-zinc-600 dark:text-zinc-300')}>
            <CardText icon={<AndroidIcon />} name={copy.androidName} action={copy.comingSoon} />
          </div>
        )}
        <Button variant="outline" className={CARD} onClick={showIosSteps}>
          <CardText icon={<PhoneIcon />} name={copy.iosName} action={copy.iosAction} />
        </Button>
        {/* P1901: the browser's own install, only on a computer whose browser offers one. */}
        {isDesktop && canPrompt ? (
          <Button variant="outline" className={CARD} onClick={installOnComputer}>
            <CardText icon={<Laptop aria-hidden="true" />} name={copy.computerName} action={copy.computerInstall} />
          </Button>
        ) : (
          <Button asChild variant="outline" className={CARD}>
            <Link to="/">
              <CardText icon={<Laptop aria-hidden="true" />} name={copy.computerName} action={copy.computerAction} />
            </Link>
          </Button>
        )}
      </div>

      <p className="mt-6 text-xs text-muted-foreground">{copy.credit}</p>

      <IosInstallDrawer open={iosSteps} onClose={() => setIosSteps(false)} />
    </div>
  );
}

export default AppPage;
