/**
 * @file meeting-arrival.ts
 * @description P1955: is this page a meeting, or a sign-in that comes back to one? The meeting's page is dark, so the loading screens on the
 * way to it are dark too, instead of a white flash between Google and the meeting. P1946: the same for the page behind the "call me
 * back" email, before and after its sign-in. It only picks a colour: where a sign-in may lead is decided by redirect-allowlist.ts. index.html holds the same check for the time before the app's code is there
 * (src/tests/p1955-dark-arrival.test.tsx keeps the two alike).
 */

/** `/m/<meeting code>` (MEETING_CODE_RE); the 8-digit short event links on /m/ are not meetings. */
export const MEETING_PATH_RE = /^\/m\/[A-Za-z0-9_-]{22}$/;

/** The page with the Call button, and the one its email opens for somebody who is signed out. */
const CALL_BACK_PATH_RE = /^\/(chats\/c\/[0-9a-f-]{36}\/call|auth\/call-link)$/;

const SIGN_IN_RE = /^\/auth\/(callback|verify)$/;
/** In the address itself, or inside an emailed link's `redirect_to`, which carries the callback's address encoded. */
const BACK_TO_DARK_RE = /[?&]redirect=\/(m\/[A-Za-z0-9_-]{22}|chats\/c\/[0-9a-f-]{36}\/call)(&|$)/;
/** Cancelled or refused: a light page says so, so the wait before it is light. */
const FAILED_RE = /[?&]error=/;

export function leadsToDarkPage({ pathname, search }: { pathname: string; search: string }): boolean {
  if (MEETING_PATH_RE.test(pathname) || CALL_BACK_PATH_RE.test(pathname)) return true;
  if (!SIGN_IN_RE.test(pathname)) return false;
  let plain = search;
  try {
    for (let i = 0; i < 3; i += 1) plain = decodeURIComponent(plain);
  } catch {
    // Not encoded any further: what was read so far is the answer.
  }
  return BACK_TO_DARK_RE.test(plain) && !FAILED_RE.test(plain);
}
