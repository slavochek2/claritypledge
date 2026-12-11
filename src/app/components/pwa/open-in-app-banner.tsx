/**
 * @file open-in-app-banner.tsx
 * @description P1738 Solution 11 (D19). In Chrome on a phone that has the store app, a signed-out page tells the
 * person they are signed in in the app and offers to open this address there. Shows only when all of these hold:
 * signed out in this browser, not inside the store app, a browser tab (not the home-screen web app), the browser
 * reports the store app installed, and the address first opened is not a sign-in, payment or hand-back page.
 * It lasts until the person moves to another page by their own choice (a link, a button, Back), not the site's own
 * forwarding on arrival, and the close button hides it for this tab.
 */
import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useLocation, useNavigationType } from 'react-router-dom';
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

/**
 * Set once the person moves to another page by their own choice (a new path; a query or hash change is not a move). A link, a button that navigates and Back are PUSH or
 * POP navigations; the site's own forwarding on arrival is always a REPLACE (every <Navigate> in src uses replace).
 * A REPLACE after the person's first click or key is theirs too (a button may navigate with replace).
 */
function useChoseToNavigate(): boolean {
  const location = useLocation();
  const type = useNavigationType();
  const [moved, setMoved] = useState(false);
  // The page the person is on once the site's own forwarding is done. Before they touch anything, a REPLACE is that
  // forwarding and moves the page; any other move, or any move after their first tap or key, ends the banner.
  const page = useRef(location.pathname);
  const touched = useRef(false);
  useEffect(() => {
    const mark = () => { touched.current = true; };
    // A click or a key, not a touch: a finger scrolling while the page still forwards is not a choice.
    window.addEventListener('click', mark, true);
    window.addEventListener('keydown', mark, true);
    return () => {
      window.removeEventListener('click', mark, true);
      window.removeEventListener('keydown', mark, true);
    };
  }, []);
  useEffect(() => {
    if (location.pathname === page.current) return; // a query, hash or tab change on the same page is not a move
    if (type === 'REPLACE' && !touched.current) page.current = location.pathname;
    else setMoved(true);
  }, [location.pathname, type]);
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
  const eligible = !!start && !isStoreApp() && !isInstalled && !isBannerSkipped(start.pathname, start.search);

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

  // Above the site's fixed top nav (z-50, later in the page), which otherwise paints over it.
  return (
    <div
      role="region"
      aria-label="Open in the app"
      className="fixed inset-x-0 top-0 z-[60] border-b border-blue-200 bg-blue-50 px-4 pb-3 pt-[calc(env(safe-area-inset-top)+0.75rem)] shadow-sm"
    >
      <div className="mx-auto flex max-w-2xl items-center gap-3">
        <p className="min-w-0 flex-1 text-sm text-gray-900">You're signed in in the app. Open there.</p>
        <Button asChild size="sm" className="shrink-0">
          <a href={appIntentUrl(start, STORE_APP_PACKAGE, window.location.href)}>Open the app</a>
        </Button>
        <Button type="button" variant="ghost" size="icon" onClick={close} aria-label="Close" className="h-10 w-10 shrink-0">
          <X className="h-5 w-5" aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}
