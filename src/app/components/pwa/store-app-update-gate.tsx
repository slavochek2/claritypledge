/**
 * @file store-app-update-gate.tsx
 * @description P1738 Solution 7: inside the Android store app, a shell older than the site supports
 * gets a full-screen "please update" screen with the Google Play link. It never covers a call (P1928): it is away
 * from the first ring until the call screen is closed, and it lies under the incoming call card (z-[80]), so a call
 * the page learns about late still shows. It stays off /live and /transcribe, as the site's own update notice does.
 * Text approved by the founder, 2026-12-26.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { useCallPresent, useCallShown } from '@/app/contexts/call-presence';
import { isStoreAppTooOld, refreshStoreAppVersion, storeListingUrl } from '@/lib/store-app';
import { handedOverCall, subscribeHandover } from '@/lib/store-app-calls';
import { useReportUpdateScreenShown } from './update-screen-shown';

export function StoreAppUpdateGate() {
  const inCall = useCallPresent();
  const callShown = useCallShown();
  // Accepted on the phone's own call screen while the page still loads: the page has no call yet.
  const handedOver = useSyncExternalStore(subscribeHandover, handedOverCall, () => null);
  const { pathname } = useLocation();
  // The Capacitor app reports its version only when asked; redraw once the answer is in.
  const [, setAsked] = useState(false);
  useEffect(() => {
    let live = true;
    void refreshStoreAppVersion().then(() => { if (live) setAsked(true); });
    return () => { live = false; };
  }, []);
  const away = inCall || callShown || handedOver !== null || /^\/(live|transcribe)(\/|$)/.test(pathname);
  const shows = !away && isStoreAppTooOld();
  useReportUpdateScreenShown(shows);
  if (!shows) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="store-app-update-title"
      className="fixed inset-0 z-[70] flex flex-col items-center justify-center gap-6 bg-white px-6 text-center"
    >
      <h1 id="store-app-update-title" className="text-2xl font-semibold text-gray-900">
        Update the app
      </h1>
      <p className="max-w-sm text-base text-gray-700">
        This version no longer works with ClarityPledge. Update it to continue. You won&apos;t lose anything.
      </p>
      <Button asChild size="lg" className="min-h-10">
        <a href={storeListingUrl()}>Update in Google Play</a>
      </Button>
    </div>
  );
}
