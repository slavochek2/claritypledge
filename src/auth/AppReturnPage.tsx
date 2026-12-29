/**
 * @file AppReturnPage.tsx
 * @description P1738: where Google sends someone who started "Sign in with Google" inside the store app.
 *
 * Google's sign-in runs in Chrome and returns here. Chrome hands neither a forwarded page nor a link to the same
 * site over to the app (tested on the phone: the button stayed in Chrome), so the button is an Android intent
 * link that names the app package. The app opens on this same address and passes the sign-in on to /auth/callback. The one-time code works only there: the secret that goes with it
 * was kept by the app when the sign-in started (PKCE).
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { getStoreAppInfo } from '@/lib/store-app';
import { backToAppHref } from '@/auth/app-return-link';

export function AppReturnPage() {
  useLanguage();
  const navigate = useNavigate();
  const inApp = getStoreAppInfo()?.shell === 'capacitor';

  useEffect(() => {
    if (inApp) navigate(`/auth/callback${window.location.search}${window.location.hash}`, { replace: true });
  }, [inApp, navigate]);

  if (inApp) return null;
  const failed = /(^|[?&#])error=/.test(window.location.search + window.location.hash);
  // [FOUNDER DECISION: copy — draft; founder asked for success feedback, centred, visual, mobile-first]
  return (
    <div className="mx-auto flex min-h-[70vh] max-w-sm flex-col items-center justify-center gap-6 px-6 py-12 text-center">
      {failed ? (
        <XCircle aria-hidden="true" className="h-16 w-16 text-muted-foreground" />
      ) : (
        <CheckCircle2 aria-hidden="true" className="h-16 w-16 text-green-600" />
      )}
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-bold">{failed ? t`Sign-in did not finish` : t`Signed in with Google`}</h1>
        <p className="text-muted-foreground">{failed ? t`Go back to the app and try again.` : t`Tap below to finish in the app.`}</p>
      </div>
      <Button asChild className="h-12 w-full text-base">
        <a href={backToAppHref(window.location.href)}><Trans>Open ClarityPledge</Trans></a>
      </Button>
    </div>
  );
}
