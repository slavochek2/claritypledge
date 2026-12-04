/**
 * @file AppReturnPage.tsx
 * @description P1738: where Google sends someone who started "Sign in with Google" inside the store app.
 *
 * Google's sign-in runs in Chrome and returns here. Chrome does not hand a page it was forwarded to over to
 * the app, only a link the person taps, so in Chrome this page shows one button, "Back to the app", linking
 * to this same address. The app claims this path (App Links), so the tap opens the app on this page, which
 * passes the sign-in on to /auth/callback. The one-time code works only there: the secret that goes with it
 * was kept by the app when the sign-in started (PKCE).
 */
import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { getStoreAppInfo } from '@/lib/store-app';
import { safeLinkHref } from '@/app/prototypes/events/location-utils';

export function AppReturnPage() {
  const navigate = useNavigate();
  const inApp = getStoreAppInfo()?.shell === 'capacitor';

  useEffect(() => {
    if (inApp) navigate(`/auth/callback${window.location.search}${window.location.hash}`, { replace: true });
  }, [inApp, navigate]);

  if (inApp) return null;
  return (
    <div className="mx-auto flex max-w-sm flex-col items-center px-6 py-16">
      <Button asChild className="w-full">
        <a href={safeLinkHref(window.location.href)}>Back to the app</a>
      </Button>
    </div>
  );
}
