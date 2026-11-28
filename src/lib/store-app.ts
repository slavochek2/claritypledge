/**
 * @file store-app.ts
 * @description P1738: true only inside the Android store app (a TWA or a Capacitor shell), false in
 * every browser and in the home-screen web app.
 *
 * This is a DISPLAY GATE only: it hides buttons (the install offer, Stripe purchase and donation).
 * It is never an authorization check. Editing sessionStorage can only hide buttons for the person
 * doing it.
 */

const STORE_APP_PACKAGE: string = import.meta.env.VITE_STORE_APP_PACKAGE || 'com.claritypledge.app';
const STORAGE_KEY = 'cp_store_app';

export type StoreAppInfo = { shell: 'twa' | 'capacitor'; version: string | null };

const VERSION_RE = /^[0-9]+(\.[0-9]+){0,3}$/;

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

export function getStoreAppInfo(): StoreAppInfo | null {
  if (cached === undefined) cached = detectStoreApp();
  return cached;
}

export function isStoreApp(): boolean {
  return getStoreAppInfo() !== null;
}

export function __resetStoreAppForTests(): void {
  cached = undefined;
}
