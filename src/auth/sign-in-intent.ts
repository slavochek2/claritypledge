/**
 * @file sign-in-intent.ts
 * @description P1923: what the sign-in now finishing was started for. The callback's address names an action (the pledge,
 * a group join, an event registration, a position), but anyone can write an address. The callback performs the action only
 * when one of these two records says that this person started it:
 *
 *   - Google: `rememberGoogleIntent()` when the button is pressed. It counts only for a Google sign-in newer than the
 *     one this browser already had, if any: both times are the server's, so a wrong device clock does not
 *     matter. In localStorage: Chrome on Android can show the return page an old sessionStorage (P1913).
 *   - Email: `rememberEmailIntent()` when /auth/verify has redeemed the link's one-time token, for the account it signed in.
 *     Nothing is needed from the browser that asked for the email, so a link works anywhere (P1325). Also kept in memory:
 *     the callback follows without a page load, so it works with storage off.
 */
import type { Session } from '@supabase/supabase-js';
import { GOOGLE_METHODS, signInMethods } from '@/lib/sign-in-methods';

const GOOGLE_KEY = 'cp_google_sign_in_intent';
const EMAIL_KEY = 'cp_email_sign_in_intent';
const MAX_AGE_MS = 60 * 60 * 1000; // as long as a sign-in link lives
const FIELDS = ['source', 'action', 'redirect', 'pointId', 'position'] as const;
const ACTIONS = ['rsvp', 'join-org', 'set-position'];

/** `userId` for a mailed link; `after` for Google, where the account is not known when the button is pressed. */
interface StartedSignIn { intent: string; at: number; userId?: string; after?: number }

let emailInMemory: string | null = null;

/** The parts of a callback address that decide what is done, or null when it asks for nothing. */
function intentOf(params: URLSearchParams): string | null {
  if (params.get('source') !== 'pledge' && !ACTIONS.includes(params.get('action') ?? '')) return null;
  return JSON.stringify(FIELDS.map((field) => params.get(field)));
}

function record(params: URLSearchParams, proof: { userId: string } | { after: number }): string | null {
  const intent = intentOf(params);
  return intent && JSON.stringify({ intent, at: Date.now(), ...proof } satisfies StartedSignIn);
}

/** When this session last signed in with Google, in the server's seconds; 0 for never. */
function googleSignInTime(session: Session | null): number {
  if (!session) return 0;
  try {
    return Math.max(0, ...signInMethods(session.access_token).filter((m) => GOOGLE_METHODS.includes(m.method)).map((m) => m.timestamp));
  } catch {
    return 0;
  }
}

/** Call when the browser is about to leave for Google. `current` is the session it has now, if any. */
export function rememberGoogleIntent(params: URLSearchParams, current: Session | null): void {
  const raw = record(params, { after: googleSignInTime(current) });
  try {
    if (raw) localStorage.setItem(GOOGLE_KEY, raw);
    else localStorage.removeItem(GOOGLE_KEY);
  } catch { /* storage is off, and so is Google sign-in: its library keeps its secret there */ }
}

/** Call when an emailed link's token was accepted, never before. */
export function rememberEmailIntent(params: URLSearchParams, userId: string | undefined): void {
  emailInMemory = userId ? record(params, { userId }) : null;
  try {
    if (emailInMemory) sessionStorage.setItem(EMAIL_KEY, emailInMemory); // survives a reload half way
    else sessionStorage.removeItem(EMAIL_KEY);
  } catch { /* storage is off: the copy in memory is enough */ }
}

function read(raw: string | null, intent: string): StartedSignIn | null {
  try {
    const started = JSON.parse(raw ?? 'null') as StartedSignIn | null;
    const age = started ? Date.now() - started.at : NaN;
    return started?.intent === intent && age >= 0 && age < MAX_AGE_MS ? started : null;
  } catch {
    return null;
  }
}

function stored(storage: () => Storage, key: string): string | null {
  try {
    return storage().getItem(key);
  } catch {
    return null;
  }
}

/** Did this signed-in person start the sign-in that this callback address belongs to? */
export function startedByThisPerson(params: URLSearchParams, session: Session): boolean {
  const intent = intentOf(params);
  if (!intent) return false;
  const email = read(emailInMemory ?? stored(() => sessionStorage, EMAIL_KEY), intent);
  if (email && email.userId === session.user.id) return true;
  const google = read(stored(() => localStorage, GOOGLE_KEY), intent);
  return typeof google?.after === 'number' && googleSignInTime(session) > google.after;
}

/** The callback is done with this address: it must not count again. A record of another sign-in is left alone. */
export function forgetStartedSignIn(params: URLSearchParams): void {
  const intent = intentOf(params);
  if (!intent) return;
  if (read(emailInMemory, intent)) emailInMemory = null;
  for (const [storage, key] of [[() => sessionStorage, EMAIL_KEY], [() => localStorage, GOOGLE_KEY]] as const) {
    if (!read(stored(storage, key), intent)) continue;
    try { storage().removeItem(key); } catch { /* storage is off */ }
  }
}
