/**
 * @file guest-scope.ts
 * @description P1809 D4: where a held account may be. Everything inside its meeting, nothing outside it. The server is the
 * boundary (it refuses a held account outside a meeting); this list only decides which screens the browser shows.
 * D11: their one page inside the meeting is the meeting link, with the call screen over it. They have no chat page.
 */

const ALLOWED_EXACT = ['/terms-of-service', '/privacy-policy', '/login', '/signup'];
const ALLOWED_PREFIXES = ['/m/', '/auth/'];

const trimSlash = (p: string) => p.replace(/\/+$/, '') || '/';

/** True when a held account may see this route. A meeting link, the legal pages and sign-in. */
export function isHeldAllowedPath(pathname: string): boolean {
  const path = trimSlash(pathname);
  return ALLOWED_EXACT.includes(path) || ALLOWED_PREFIXES.some((p) => path.startsWith(p) && path.length > p.length);
}

/** The meeting link code of a `/m/:code` path, or null. */
export function meetingCodeOfPath(pathname: string): string | null {
  const m = /^\/m\/([^/]+)\/*$/.exec(pathname);
  try {
    return m?.[1] ? decodeURIComponent(m[1]) : null;
  } catch {
    return null; // a malformed address, such as one typed in a chat message
  }
}

const CODE_KEY = 'cp-guest-meeting-code';

/** This tab's meeting. It comes before the stored one: another tab may have opened another meeting, and storage may be off. */
let tabCode: string | null = null;

/** The meeting a guest is at: where Back, a finished sign-up and a normal sign-in go to. */
export function rememberGuestCode(code: string): void {
  tabCode = code;
  try {
    localStorage.setItem(CODE_KEY, code);
  } catch {
    // Storage is off: after a page load (a sign-in trip) the way back is the feed instead.
  }
}

/** Tests only: this tab and this browser have met no meeting. */
export function forgetGuestCode(): void {
  tabCode = null;
  localStorage.removeItem(CODE_KEY);
}

export function lastGuestCode(): string | null {
  if (tabCode) return tabCode;
  try {
    return localStorage.getItem(CODE_KEY);
  } catch {
    return null;
  }
}

/** A guest's tap on an address of the app, in the call's chat: through this tab, under the call, when it leads outside (the gate brings
 *  them back with "Sign up to continue") or to the meeting they are at (a second tab would take the call over). Anything else, a legal
 *  page or another meeting, opens a new tab: here it would open unseen behind the call. */
export function guestTapStaysInTab(to: string, at: string): boolean {
  const path = to.split(/[?#]/)[0] ?? '';
  return !isHeldAllowedPath(path) || (meetingCodeOfPath(path) !== null && meetingCodeOfPath(path) === meetingCodeOfPath(at));
}

/** Where a guest goes back to, and where a signed-up one lands: the meeting link (it opens the meeting for a member), else the feed. */
export function heldReturnPath(): string {
  const code = lastGuestCode();
  return code ? `/m/${code}` : '/feed';
}
