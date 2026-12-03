/**
 * @file call-notify-card-state.ts
 * @description P1770: what the call-notification card remembers. "A call ended" lives for this page and one account, so a
 * reload brings the card back only after another call. "Closed" is kept in this browser (the key P1711's strip used, so a
 * close there still counts); where storage is blocked it is kept for the page.
 */

const HIDDEN_KEY = 'cp.callNotifyBanner.hidden';
const CHANGED = 'cp:call-notify-changed';

let endedFor: string | null = null;
let hiddenHere = false;

/** Test seam: the in-memory half lives for the page, so each test starts without it. */
export function resetCardMemory(): void {
  endedFor = null;
  hiddenHere = false;
}

function hidden(): boolean {
  if (hiddenHere) return true;
  try {
    return localStorage.getItem(HIDDEN_KEY) === '1';
  } catch {
    return false;
  }
}

/** The account whose connected call ended in this page, or null once the card was closed for good. */
export const offerAccount = (): string | null => (hidden() ? null : endedFor);

/** A connected call ended in this tab. */
export function noteCallEnded(account: string): void {
  endedFor = account;
  window.dispatchEvent(new Event(CHANGED));
}

/** Closed for good in this browser; other tabs hear it through the storage event. */
export function hideCard(): void {
  hiddenHere = true;
  try {
    localStorage.setItem(HIDDEN_KEY, '1');
  } catch {
    // storage full or blocked: kept for this page
  }
  window.dispatchEvent(new Event(CHANGED));
}

function isLocalStorage(area: Storage | null): boolean {
  try {
    return area === localStorage;
  } catch {
    return false;
  }
}

export function subscribeCard(listener: () => void): () => void {
  try {
    localStorage.removeItem('cp.calls.used'); // P1711's flag, no longer read
  } catch {
    // storage blocked: nothing was kept
  }
  // Only this card's key, or storage cleared (no key): other tabs write storage often (P1711 review round 50).
  const onStorage = (e: StorageEvent) => {
    if (isLocalStorage(e.storageArea) && (e.key === null || e.key === HIDDEN_KEY)) listener();
  };
  window.addEventListener(CHANGED, listener);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(CHANGED, listener);
    window.removeEventListener('storage', onStorage);
  };
}
