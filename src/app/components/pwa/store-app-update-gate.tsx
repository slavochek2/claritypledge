/**
 * @file store-app-update-gate.tsx
 * @description P1738 Solution 7: inside the Android store app, a shell older than the site supports
 * gets a full-screen "please update" screen with the Google Play link. It never shows while a call
 * is on (useCallPresent): it disappears when a call starts and comes back when the call ends.
 * [DRAFT COPY: awaiting founder approval.]
 */
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useCallPresent } from '@/app/contexts/call-presence';
import { isStoreAppTooOld, refreshStoreAppVersion, storeListingUrl } from '@/lib/store-app';

export function StoreAppUpdateGate() {
  const inCall = useCallPresent();
  // The Capacitor app reports its version only when asked; redraw once the answer is in.
  const [, setAsked] = useState(false);
  useEffect(() => {
    let live = true;
    void refreshStoreAppVersion().then(() => { if (live) setAsked(true); });
    return () => { live = false; };
  }, []);
  if (inCall || !isStoreAppTooOld()) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="store-app-update-title"
      className="fixed inset-0 z-[10000] flex flex-col items-center justify-center gap-6 bg-white px-6 text-center"
    >
      <h1 id="store-app-update-title" className="text-2xl font-semibold text-gray-900">
        Update the app
      </h1>
      <p className="max-w-sm text-base text-gray-700">
        This version is no longer supported.
      </p>
      <Button asChild size="lg" className="min-h-10">
        <a href={storeListingUrl()}>Update in Google Play</a>
      </Button>
    </div>
  );
}
