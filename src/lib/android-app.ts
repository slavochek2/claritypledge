/**
 * @file android-app.ts
 * @description P1901: whether a browser should offer the Android app. Not about running inside it (see store-app.ts).
 */
import { STORE_APP_PACKAGE } from '@/lib/store-app';

type RelatedApp = { platform: string; id?: string };
type NavigatorWithRelated = Navigator & { getInstalledRelatedApps?: () => Promise<RelatedApp[]> };

/** No Google Play link is shown anywhere until the build setting says the app is public (off by default). */
export const isAndroidAppPublic = (): boolean => import.meta.env.VITE_ANDROID_APP_PUBLIC === 'true';

export const isAndroidDevice = (): boolean => typeof navigator !== 'undefined' && /Android/.test(navigator.userAgent);

/** True once the browser reports the store app installed; false where it cannot answer. */
export async function storeAppInstalled(): Promise<boolean> {
  const nav = navigator as NavigatorWithRelated;
  if (typeof nav.getInstalledRelatedApps !== 'function') return false;
  try {
    const apps = await nav.getInstalledRelatedApps();
    return apps.some((a) => a.platform === 'play' && a.id === STORE_APP_PACKAGE);
  } catch {
    return false;
  }
}
