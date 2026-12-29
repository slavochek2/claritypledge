/**
 * @file use-pwa-install.ts
 * @description P493: Core hook for PWA install prompt management.
 * Captures beforeinstallprompt, detects installed state, handles dismiss cooldown.
 */
import { useLanguage } from '@/i18n/use-language';
import { useState, useEffect, useCallback, createContext, useContext, useRef, type ReactNode } from 'react';
import { analytics } from '@/lib/mixpanel';
import { isStoreApp } from '@/lib/store-app';
import { isAndroidAppPublic, isAndroidDevice, storeAppInstalled } from '@/lib/android-app';
import { useDeferredComponent } from '@/app/hooks/use-deferred-component';
import { isIOSDevice } from '@/lib/device/is-ios';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface PwaInstallContextValue {
  /** Whether the app is already installed (standalone mode) */
  isInstalled: boolean;
  /** Whether the browser supports install prompt (Android/Chrome/Edge) */
  canPrompt: boolean;
  /** Whether the device is iOS (needs manual instructions) */
  isIOS: boolean;
  /** Whether the user dismissed the prompt within the last 30 days */
  isDismissed: boolean;
  /** Whether the browser is desktop */
  isDesktop: boolean;
  /** Trigger the native install prompt (Android/Chrome). Resolves false when there was none or it failed. */
  promptInstall: (source: InstallSource) => Promise<boolean>;
  /** Record a dismiss and start 30-day cooldown */
  dismiss: (source: InstallSource) => void;
  /** P1593: whether an install action exists here (true whenever the app is not installed; founder call, no longer gated on a captured prompt) */
  canOffer: boolean;
  /** P1593: the native prompt if captured, else the iOS or generic instruction drawer (mounted once, here) */
  openInstall: (source: InstallSource) => Promise<void>;
  /** P1593: 2nd or later visit on this device (a visit = 30+ minutes since the last activity) */
  isReturnVisit: boolean;
  /** P1901: an Android browser while the app is public, so the strip leads to Google Play */
  offersStoreApp: boolean;
  /** P1901: whether the browser reports the Android app installed; null until it has answered */
  hasStoreApp: boolean | null;
}

export type InstallSource = 'app_page' | 'return_nudge';

const DISMISS_KEY = 'pwa_install_dismissed_at';
const COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
// P1593: visit counting. A visit starts when 30+ minutes have passed since the last recorded activity.
const VISIT_COUNT_KEY = 'pwa_visit_count';
const LAST_ACTIVITY_KEY = 'pwa_last_activity_at';
const VISIT_GAP_MS = 30 * 60 * 1000;
const ACTIVITY_THROTTLE_MS = 60 * 1000;

const PwaInstallContext = createContext<PwaInstallContextValue | null>(null);

const getIsIOS = isIOSDevice;

function getIsDesktop(): boolean {
  if (typeof navigator === 'undefined') return false;
  if (/Android|iPhone|iPad|iPod/.test(navigator.userAgent)) return false;
  // iPadOS 13+ presents as Macintosh but has touch
  if (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1) return false;
  return true;
}

function getIsInstalled(): boolean {
  if (typeof window === 'undefined') return false;
  // P1738: a TWA already reports standalone; a Capacitor WebView does not.
  if (isStoreApp()) return true;
  // Check standalone display mode (works on all platforms)
  if (window.matchMedia('(display-mode: standalone)').matches) return true;
  // iOS standalone check
  if ((navigator as unknown as Record<string, boolean>).standalone === true) return true;
  return false;
}

function getIsDismissed(): boolean {
  try {
    const dismissedAt = localStorage.getItem(DISMISS_KEY);
    if (!dismissedAt) return false;
    const elapsed = Date.now() - parseInt(dismissedAt, 10);
    return elapsed < COOLDOWN_MS;
  } catch {
    return false;
  }
}

/**
 * Stamps activity and returns the visit count. A visit is any activity after 30+ minutes without activity;
 * reloads and route changes inside a visit leave the count alone.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function recordActivity(now = Date.now()): number {
  try {
    const last = parseInt(localStorage.getItem(LAST_ACTIVITY_KEY) ?? '', 10);
    let count = parseInt(localStorage.getItem(VISIT_COUNT_KEY) ?? '', 10);
    if (!Number.isFinite(count)) count = 0;
    if (!Number.isFinite(last) || now - last >= VISIT_GAP_MS) {
      count += 1;
      localStorage.setItem(VISIT_COUNT_KEY, String(count));
    }
    localStorage.setItem(LAST_ACTIVITY_KEY, String(now));
    return count;
  } catch {
    return 0; // storage unavailable: never count a return visit
  }
}

export function PwaInstallProvider({ children }: { children: ReactNode }) {
  const deferredPrompt = useRef<BeforeInstallPromptEvent | null>(null);
  const [canPrompt, setCanPrompt] = useState(false);
  const [isInstalled, setIsInstalled] = useState(getIsInstalled);
  const [isDismissed, setIsDismissed] = useState(getIsDismissed);
  const [instructions, setInstructions] = useState<'ios' | 'generic' | null>(null);
  const [visitCount, setVisitCount] = useState(() => recordActivity());

  const isIOS = getIsIOS();
  const isDesktop = getIsDesktop();
  const offersStoreApp = isAndroidDevice() && isAndroidAppPublic() && !isInstalled;
  const [hasStoreApp, setHasStoreApp] = useState<boolean | null>(null);

  useEffect(() => {
    if (!offersStoreApp) return;
    let live = true;
    const check = () => {
      if (document.visibilityState === 'hidden') return;
      void storeAppInstalled().then((yes) => { if (live) setHasStoreApp(yes); });
    };
    check();
    document.addEventListener('visibilitychange', check); // back from Google Play: ask again
    return () => { live = false; document.removeEventListener('visibilitychange', check); };
  }, [offersStoreApp]);

  // Capture the beforeinstallprompt event
  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      deferredPrompt.current = e as BeforeInstallPromptEvent;
      setCanPrompt(true);
    };

    window.addEventListener('beforeinstallprompt', handler);

    // Listen for successful install
    const installHandler = () => {
      setIsInstalled(true);
      deferredPrompt.current = null;
      setCanPrompt(false);
    };
    window.addEventListener('appinstalled', installHandler);

    return () => {
      window.removeEventListener('beforeinstallprompt', handler);
      window.removeEventListener('appinstalled', installHandler);
    };
  }, []);

  // Listen for display-mode changes (e.g., user installs via browser UI)
  useEffect(() => {
    const mq = window.matchMedia('(display-mode: standalone)');
    const handler = (e: MediaQueryListEvent) => {
      if (e.matches) setIsInstalled(true);
    };
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  // P1593: activity (returning to the tab, or a tap/key at most once a minute) counts a new visit after a
  // 30+ minute gap and otherwise keeps the stamp fresh, so long continuous use stays one visit.
  // Nothing is stamped on leaving: an absence must stay measurable.
  useEffect(() => {
    let lastStamp = Date.now();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') return;
      lastStamp = Date.now();
      setVisitCount(recordActivity(lastStamp));
    };
    const onInteraction = () => {
      const now = Date.now();
      if (now - lastStamp < ACTIVITY_THROTTLE_MS) return;
      lastStamp = now;
      setVisitCount(recordActivity(now));
    };
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('pointerdown', onInteraction, true);
    document.addEventListener('keydown', onInteraction, true);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('pointerdown', onInteraction, true);
      document.removeEventListener('keydown', onInteraction, true);
    };
  }, []);

  const promptInstall = useCallback(async (source: InstallSource): Promise<boolean> => {
    const deferred = deferredPrompt.current;
    if (!deferred) return false;
    // A captured prompt can be used once; clear it whatever happens.
    deferredPrompt.current = null;
    try {
      await deferred.prompt();
      const { outcome } = await deferred.userChoice;
      if (outcome === 'accepted') {
        analytics.track('pwa_install_accepted', { source });
        setIsInstalled(true);
      } else {
        analytics.track('pwa_install_dismissed', { source, via: 'native_prompt' });
      }
      return true;
    } catch {
      return false; // the browser refused the prompt: the caller falls back to instructions
    } finally {
      setCanPrompt(false); // only once answered, so a pressed control does not change under the pointer
    }
  }, []);

  const dismiss = useCallback((source: InstallSource) => {
    analytics.track('pwa_install_dismissed', { source });
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch { /* localStorage full — ignore */ }
    setIsDismissed(true);
  }, []);

  const canOffer = !isInstalled;

  const openInstall = useCallback(async (source: InstallSource) => {
    analytics.track('pwa_install_prompted', { source });
    if (await promptInstall(source)) return;
    if (isIOS) {
      analytics.track('pwa_ios_instructions_shown', { source });
      setInstructions('ios');
    } else {
      analytics.track('pwa_install_instructions_shown', { source });
      setInstructions('generic');
    }
  }, [isIOS, promptInstall]);

  return (
    <PwaInstallContext.Provider
      value={{
        isInstalled, canPrompt, isIOS, isDismissed, isDesktop, promptInstall, dismiss,
        canOffer, openInstall, isReturnVisit: visitCount >= 2, offersStoreApp, hasStoreApp,
      }}
    >
      {children}
      <DeferredInstallDrawer open={instructions !== null} variant={instructions ?? 'generic'} onClose={() => setInstructions(null)} />
    </PwaInstallContext.Provider>
  );
}

type InstallDrawerProps = { open: boolean; variant: 'ios' | 'generic'; onClose: () => void };

/** P1587: the install steps (vaul's drawer) load after the app opens, or at the tap, not with every opening. */
function DeferredInstallDrawer(props: InstallDrawerProps) {
  useLanguage();
  const Drawer = useDeferredComponent<InstallDrawerProps>(
    () => import('@/app/components/pwa/ios-install-drawer').then((m) => ({ default: m.IosInstallDrawer })),
    { now: props.open },
  );
  return Drawer ? <Drawer {...props} /> : null;
}

// eslint-disable-next-line react-refresh/only-export-components
export function usePwaInstall(): PwaInstallContextValue {
  const ctx = useContext(PwaInstallContext);
  if (!ctx) {
    throw new Error('usePwaInstall must be used within PwaInstallProvider');
  }
  return ctx;
}

/** P1901: whether the account menus show "Get the app". False once installed, in the store app, or with no provider mounted. */
// eslint-disable-next-line react-refresh/only-export-components
export function useGetAppRowVisible(): boolean {
  return useContext(PwaInstallContext)?.canOffer ?? false;
}

/** P1593: return-visit nudge rules (mobile only; the bottom bar adds "no today's event"). False with no provider. */
// eslint-disable-next-line react-refresh/only-export-components
export function useInstallNudgeVisible(): boolean {
  const ctx = useContext(PwaInstallContext);
  if (!ctx || ctx.isDesktop || !ctx.canOffer || ctx.isDismissed || !ctx.isReturnVisit) return false;
  // P1901: wait for the browser's answer, so the strip never appears and then vanishes.
  return !ctx.offersStoreApp || ctx.hasStoreApp === false;
}
