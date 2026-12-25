/**
 * @file google-return.ts
 * @description P1913: after a Google sign-in, Back must not show Google's account chooser.
 *
 * Google's pages sit in the tab's history between the page that started the sign-in and /auth/callback, and a site
 * cannot delete them. It can step back over them: they become FORWARD entries, which Back never reaches.
 *
 *   1. `leaveForGoogle()` (here): pushes a copy of the current entry and stores the history
 *      length. The push cuts off any forward entries, so that length is an exact position, not a guess.
 *   2. The P1913 script in index.html, on /auth/callback: before anything reads the address, it keeps the callback
 *      address in localStorage and goes back to the entry that started the sign-in. Not sessionStorage: Chrome on Android
 *      can load the two pages in different processes, and the first one keeps an old copy (seen on a real phone, 2026-12-25).
 *      localStorage is shared by all tabs, so the address carries an id that only that history entry has.
 *   3. The same script turns that entry (reloaded by `installGoogleReturn()` if the browser restored it from memory, or the address arrived late)
 *      into /auth/callback, which then runs exactly once, as before.
 *
 * Wherever a step cannot run (storage blocked, a full history list), the callback runs in place, as it did before P1913.
 */
import { getStoreAppInfo } from '@/lib/store-app';

/** Written on departure; read by the script in index.html. */
export const GOOGLE_DEPARTURE_KEY = 'cp_google_departure';
/** The callback address on its way back to the entry that started the sign-in. */
export const GOOGLE_RETURN_KEY = 'cp_google_return';
/** On the history state of the copied entry: someone who backs out of Google skips it. */
export const GOOGLE_PAD_STATE = 'cpGooglePad';
/** On the history state of the entry that started the sign-in: the id of the address it waits for. */
export const GOOGLE_ID_STATE = 'cpGoogleId';

/** Leave for Google's address. The departure is noted in the same step, so nothing can happen between the two. */
export function leaveForGoogle(url: string): void {
  noteDeparture();
  window.location.assign(url);
}

function noteDeparture(): void {
  // In the Android app Google opens outside this page, so nothing is added to its history.
  if (getStoreAppInfo()?.shell === 'capacitor') return;
  try {
    const state = (window.history.state ?? {}) as { idx?: unknown };
    const id = Math.random().toString(36).slice(2);
    window.history.replaceState({ ...state, [GOOGLE_ID_STATE]: id }, '');
    const idx = typeof state.idx === 'number' ? { idx: state.idx + 1 } : {};
    // Always a push, also from a copy: only a push cuts off the forward entries that would falsify the length.
    window.history.pushState({ ...state, ...idx, [GOOGLE_PAD_STATE]: true }, '');
    window.sessionStorage.setItem(GOOGLE_DEPARTURE_KEY, JSON.stringify({ length: window.history.length, at: Date.now(), id }));
  } catch { /* storage or history unavailable: the callback runs in place */ }
}

/** Has the sign-in that started on this history entry come back? */
function returned(): boolean {
  const id = (window.history.state as Record<string, unknown> | null)?.[GOOGLE_ID_STATE];
  const kept = id ? window.localStorage.getItem(GOOGLE_RETURN_KEY) : null;
  return !!kept && (JSON.parse(kept) as { id?: unknown }).id === id;
}

/**
 * The script in index.html runs once per page load. A reload runs it again when it could not see the address: the browser
 * restored this page from memory, or the address reached this process after the script had looked.
 */
export function installGoogleReturn(): void {
  const pickUp = () => {
    try {
      if (!returned()) return false;
      window.location.reload();
      return true;
    } catch { return false; /* storage unavailable: nothing was kept */ }
  };
  pickUp();
  window.addEventListener('storage', (event) => { if (event.key === GOOGLE_RETURN_KEY) pickUp(); });
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    try { window.sessionStorage.removeItem(GOOGLE_DEPARTURE_KEY); } catch { /* storage unavailable: nothing was noted */ }
    // A returned sign-in comes first: leaving a copy is a move inside this same page and would never pick it up.
    if (pickUp()) return;
    if ((window.history.state as Record<string, unknown> | null)?.[GOOGLE_PAD_STATE] === true) window.history.back();
  });
}
