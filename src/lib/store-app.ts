/**
 * @file store-app.ts
 * @description P1738: true only inside the Android store app (a TWA or a Capacitor shell), false in
 * every browser and in the home-screen web app.
 *
 * This is a DISPLAY GATE only: it hides buttons (the install offer, Stripe purchase and donation).
 * It is never an authorization check. Editing sessionStorage can only hide buttons for the person
 * doing it.
 */

import storeAppMinimum from './store-app-minimum.json';

export const STORE_APP_PACKAGE: string = import.meta.env.VITE_STORE_APP_PACKAGE || 'com.claritypledge.app';
const STORAGE_KEY = 'cp_store_app';

export type StoreAppInfo = { shell: 'twa' | 'capacitor'; version: string | null };

const VERSION_RE = /^[0-9]+(\.[0-9]+){0,3}$/;

/**
 * P1738 Solution 7: the oldest shell the site supports. Never edit the file by hand: `scripts/android-release.sh`
 * raises it once Google has published the newer version, or people are stuck with nothing to update to (P1928).
 */
export const MIN_STORE_APP_VERSION: string = storeAppMinimum.minimum;

/** Numeric per-part compare; a missing part is 0 ("1.2" equals "1.2.0"). Returns -1, 0 or 1. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseStored(raw: string | null): StoreAppInfo | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as unknown;
    if (typeof v !== 'object' || v === null) return null;
    const { shell, version } = v as Record<string, unknown>;
    if (shell !== 'twa' && shell !== 'capacitor') return null;
    if (version !== null && (typeof version !== 'string' || !VERSION_RE.test(version))) return null;
    return { shell, version };
  } catch {
    return null;
  }
}

function persist(info: StoreAppInfo): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(info));
  } catch { /* storage unavailable: the check still works for this page load */ }
}

export function detectStoreApp(): StoreAppInfo | null {
  if (typeof window === 'undefined') return null;

  try {
    const stored = parseStored(sessionStorage.getItem(STORAGE_KEY));
    if (stored) return stored;
  } catch { /* storage unavailable: fall through to live detection */ }

  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  if (cap?.isNativePlatform?.() === true) {
    const info: StoreAppInfo = { shell: 'capacitor', version: null };
    persist(info);
    return info;
  }

  const referrerRe = new RegExp(`^android-app://${escapeRegExp(STORE_APP_PACKAGE)}(/|$)`);
  if (referrerRe.test(document.referrer)) {
    let version: string | null = null;
    try {
      const v = new URLSearchParams(window.location.search).get('app_version');
      if (v !== null && VERSION_RE.test(v)) version = v;
    } catch { /* unreadable query: version stays null */ }
    const info: StoreAppInfo = { shell: 'twa', version };
    persist(info);
    return info;
  }

  return null;
}

let cached: StoreAppInfo | null | undefined;
const listeners = new Set<() => void>();

/** Tells when the app has named its version (P1928): what depends on it is drawn again. */
export function subscribeStoreApp(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function getStoreAppInfo(): StoreAppInfo | null {
  if (cached === undefined) cached = detectStoreApp();
  return cached;
}

export function isStoreApp(): boolean {
  return getStoreAppInfo() !== null;
}

type StoreShellPlugin = { getInfo?: () => Promise<{ version?: unknown }> };

/**
 * Inside the Capacitor app, asks the app for its version (the StoreShell plugin), so Solution 7's
 * "please update" check has a number to compare. Any failure leaves the version null, which never blocks.
 */
export async function refreshStoreAppVersion(): Promise<StoreAppInfo | null> {
  const info = getStoreAppInfo();
  if (!info || info.shell !== 'capacitor') return info;
  const cap = (window as unknown as { Capacitor?: { Plugins?: { StoreShell?: StoreShellPlugin } } }).Capacitor;
  try {
    const got = await cap?.Plugins?.StoreShell?.getInfo?.();
    const version = got?.version;
    if (typeof version === 'string' && VERSION_RE.test(version)) {
      cached = { shell: 'capacitor', version };
      persist(cached);
      listeners.forEach((l) => l());
    }
  } catch { /* plugin refused or missing: version stays as it was */ }
  return getStoreAppInfo();
}

export function __resetStoreAppForTests(): void {
  cached = undefined;
}

/** True only in the store app with a reported version below the minimum. No version (proof builds) is never blocked. */
export function isStoreAppTooOld(
  info: StoreAppInfo | null = getStoreAppInfo(),
  min: string = MIN_STORE_APP_VERSION,
): boolean {
  if (!info || info.version === null) return false;
  return compareVersions(info.version, min) < 0;
}

export function storeListingUrl(): string {
  return `https://play.google.com/store/apps/details?id=${STORE_APP_PACKAGE}`;
}
