import { MEETING_PATH_RE } from "@/lib/meeting-arrival";
import { isSafeRedirectPath } from "./redirect-allowlist";

/**
 * P1325: the way out of a dead link keeps the post-auth intent. A failed SIGNUP goes back to
 * /signup and a failed pledge back to /sign-pledge — /login refuses anyone without a profile
 * ("No account found"), which is exactly the person whose confirmation just failed. Only an
 * allowlisted redirect is carried; /sign-pledge reads none, so it gets none.
 * P1955: a meeting link goes back to the meeting itself, for any source: its first screen offers Google, email and guest, and
 * someone who cancelled at Google would otherwise have no way back to it.
 * P1228: shared with the /auth/callback failure page (SignInDidNotFinish).
 */
export function recoveryHref(forwarded: URLSearchParams): string {
  const source = forwarded.get('source');
  if (source === 'pledge') return '/sign-pledge';
  const base = source === 'signup' ? '/signup' : '/login';
  const redirect = forwarded.get('redirect');
  if (redirect && MEETING_PATH_RE.test(redirect)) return redirect;
  if (!isSafeRedirectPath(redirect)) return base;
  const out = new URLSearchParams({ redirect });
  // action + the auth-gate params the signup and login pages read back (P458).
  for (const key of ['action', 'pointId', 'position', 'pointTitle', 'letterId']) {
    const value = forwarded.get(key);
    if (value) out.set(key, value);
  }
  return `${base}?${out.toString()}`;
}
