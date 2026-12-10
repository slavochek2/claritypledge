/**
 * @file open-in-app-banner.tsx
 * @description P1738 Solution 11 (D19). In Chrome on a phone that has the store app, a signed-out page tells the
 * person they are signed in in the app and offers to open this address there. Shows only when all of these hold:
 * signed out in this browser, not inside the store app, a browser tab (not the home-screen web app), the browser
 * reports the store app installed, and the address first opened is not a sign-in, payment or hand-back page.
 * It lasts until the person moves to another page by their own choice (a link or Back), not the site's own
 * forwarding on arrival, and the close button hides it for this tab.
 */
import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import { usePwaInstall } from '@/hooks/use-pwa-install';
import { isStoreApp, STORE_APP_PACKAGE } from '@/lib/store-app';
import { appIntentUrl, firstAddress, isBannerSkipped } from '@/lib/app-link-rules';
import { Button } from '@/components/ui/button';

const DISMISSED_KEY = 'p1738.openInAppDismissed';

type RelatedApp = { platform: string; id?: string };
type NavigatorWithRelated = Navigator & { getInstalledRelatedApps?: () => Promise<RelatedApp[]> };

/** True once the browser reports the store app installed; false where it cannot answer. */
async function storeAppInstalled(): Promise<boolean> {
  const nav = navigator as NavigatorWithRelated;
  if (typeof nav.getInstalledRelatedApps !== 'function') return false;
  try {
    const apps = await nav.getInstalledRelatedApps();
    return apps.some((a) => a.platform === 'play' && a.id === STORE_APP_PACKAGE);
  } catch {
    return false;
  }
}

/** Set once the person chooses to move: a click on a link, or Back/Forward. The site's own redirects set nothing. */
function useChoseToNavigate(): boolean {
  const location = useLocation();
  const [armed, setArmed] = useState(false);
  const [moved, setMoved] = useState(false);
  const [at, setAt] = useState(location.key);
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if ((e.target as Element | null)?.closest?.('a[href]')) setArmed(true);
    };
    const onPop = () => setArmed(true);
    document.addEventListener('click', onClick, true);
    window.addEventListener('popstate', onPop);
    return () => {
      document.removeEventListener('click', onClick, true);
      window.removeEventListener('popstate', onPop);
    };
  }, []);
  if (location.key !== at) {
    setAt(location.key);
    if (armed) setMoved(true);
  }
  return moved;
}

export function OpenInAppBanner() {
  const { session, sessionChecked } = useAuth();
  const { isInstalled } = usePwaInstall();
  const moved = useChoseToNavigate();
  const [installed, setInstalled] = useState(false);
  const [dismissed, setDismissed] = useState(() => {
    try {
      return sessionStorage.getItem(DISMISSED_KEY) === '1';
    } catch {
      return false;
    }
  });
  const start = firstAddress();
  const eligible = !!start && !isStoreApp() && !isInstalled && !isBannerSkipped(start.pathname);

  useEffect(() => {
    if (!eligible) return;
    let live = true;
    void storeAppInstalled().then((yes) => {
      if (live) setInstalled(yes);
    });
    return () => {
      live = false;
    };
  }, [eligible]);

  if (!eligible || !start || !installed || !sessionChecked || session || moved || dismissed) return null;

  const close = () => {
    setDismissed(true);
    try {
      sessionStorage.setItem(DISMISSED_KEY, '1');
    } catch {
      // private mode: hidden for this page only
    }
  };

  return (
    <div
      role="region"
      aria-label="Open in the app"
      className="fixed inset-x-0 top-0 z-50 border-b border-blue-200 bg-blue-50 px-4 py-3 shadow-sm"
    >
      <div className="mx-auto flex max-w-2xl items-center gap-3">
        <p className="min-w-0 flex-1 text-sm text-gray-900">You're signed in in the app. Open there.</p>
        <Button asChild size="sm" className="shrink-0">
          <a href={appIntentUrl(start, STORE_APP_PACKAGE, window.location.href)}>Open the app</a>
        </Button>
        <button
          type="button"
          onClick={close}
          aria-label="Close"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-gray-600 hover:bg-blue-100"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
