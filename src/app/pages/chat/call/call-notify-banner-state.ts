/**
 * @file call-notify-banner-state.ts
 * @description P1711: what the chats list's notification offer remembers in this browser. It shows only to someone who has
 * been in a call here (calls are open in few chats, and the offer means nothing to someone who has none), and never again
 * once dismissed. Browser storage only: a private window or blocked storage forgets both, and the offer shows again then.
 */

const HIDDEN_KEY = 'cp.callNotifyBanner.hidden';
const USED_KEY = 'cp.calls.used';
const USED_EVENT = 'cp:calls-used';

/** What could not be written (storage full or blocked): kept for this page, so a close still closes (review round 2, Codex 8). */
const unsaved = new Set<string>();

/** Test seam: the in-memory half lives for the page, so each test starts without it (review round 3, Codex 5). */
export function resetBannerMemory(): void {
  unsaved.clear();
}

function read(key: string): boolean {
  if (unsaved.has(key)) return true;
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function write(key: string): void {
  try {
    localStorage.setItem(key, '1');
  } catch {
    unsaved.add(key); // forgotten with the page
  }
}

export const bannerHidden = () => read(HIDDEN_KEY);
export const callsUsed = () => read(USED_KEY);
/** The offer may show: a call was up here and it was never closed. Both read together, so the list hears either change. */
export const offerWanted = () => callsUsed() && !bannerHidden();

/** Closed for good here; every list in this tab hears it at once, other tabs through the storage event. */
export function hideBanner(): void {
  write(HIDDEN_KEY);
  window.dispatchEvent(new Event(USED_EVENT));
}

/** A call was up in this tab: the offer may show from now on (the list hears it at once, without a reload). */
export function markCallsUsed(): void {
  if (read(USED_KEY)) return;
  write(USED_KEY);
  window.dispatchEvent(new Event(USED_EVENT));
}

function isLocalStorage(area: Storage | null): boolean {
  try {
    return area === localStorage;
  } catch {
    return false; // storage blocked: no other tab can have written a flag here either
  }
}

export function subscribeCallsUsed(listener: () => void): () => void {
  // Another tab's first call, or its close (review, Gemini 6). Only this offer's keys, or storage cleared (no key), wake
  // the list; other tabs write storage often, the sign-in token among them (review round 50, Gemini 1). Only this browser's
  // local storage, where the two flags live, never session storage (round 51, Codex 4).
  const onStorage = (e: StorageEvent) => {
    if (!isLocalStorage(e.storageArea)) return;
    if (e.key === null || e.key === HIDDEN_KEY || e.key === USED_KEY) listener();
  };
  window.addEventListener(USED_EVENT, listener);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(USED_EVENT, listener);
    window.removeEventListener('storage', onStorage);
  };
}
