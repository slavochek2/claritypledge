import type { User } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { announceTermsAccepted } from './terms-accepted-event';
import { recordTermsAcceptance } from '@/app/data/api';
import { CURRENT_TERMS_VERSION } from '@/lib/constants';
import { hasStoredAuthToken } from '@/auth/stored-session';

/**
 * P1768, P1781: somebody pressed a sign-up button under the terms line. This browser remembers it
 * until they are signed in. It never travels in a link, the account or the server, so nobody can
 * answer for someone else. It counts only for an account that is new, started the way that was
 * pressed (an emailed link to that address, or Google). Otherwise the popup asks.
 */
const KEY = 'cp-signup-terms-tick';
const MAX_AGE_MS = 60 * 60 * 1000; // as long as a sign-in link lives
const EMAIL_LINK_METHODS = ['otp', 'magiclink', 'email/signup'];

const GOOGLE_METHODS = ['oauth'];
const FIRST_SIGN_IN_MS = 2 * 60 * 1000;
const CLOCK_SLACK_MS = 5 * 60 * 1000; // this device's clock against the server's

/** `email` is null when they pressed the Google button: the address is not known yet. */
interface Tick { email: string | null; version: string; at: number }
interface SignInMethod { method: string; timestamp: number }

const normalize = (email: string) => email.trim().toLowerCase();

function remember(email: string | null): void {
  if (hasStoredAuthToken()) return; // somebody is signed in here: it may be them
  try {
    localStorage.setItem(KEY, JSON.stringify({ email, version: CURRENT_TERMS_VERSION, at: Date.now() }));
  } catch {
    // Storage is off: the popup asks instead.
  }
}

/** Call once the email was sent. */
export const rememberSignupTick = (email: string): void => remember(normalize(email));
/** Call when the Google button is pressed. */
export const rememberGoogleSignup = (): void => remember(null);

function storedTick(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/** Without `only`, whatever is stored. With it, just that tick, so a newer one survives. */
export function forgetSignupTick(only?: string): void {
  try {
    if (only === undefined || localStorage.getItem(KEY) === only) localStorage.removeItem(KEY);
  } catch {
    // Storage is off: there is no tick.
  }
}

/** How this session was started, as the auth server signed it into the token. */
function signInMethods(accessToken: string): SignInMethod[] {
  const payload = accessToken.split('.')[1] ?? '';
  return JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))).amr ?? [];
}

function counts(raw: string, user: User, accessToken: string): boolean {
  try {
    const tick: Tick = JSON.parse(raw);
    const google = tick.email === null;
    if (!user.email || tick.version !== CURRENT_TERMS_VERSION) return false;
    if (!google && tick.email !== normalize(user.email)) return false;
    const age = Date.now() - tick.at;
    if (!(age > -CLOCK_SLACK_MS && age < MAX_AGE_MS)) return false;
    const allowed = google ? GOOGLE_METHODS : EMAIL_LINK_METHODS;
    const methods = signInMethods(accessToken);
    // New: this sign-in is the one that confirmed the address. Both times are the server's.
    const confirmed = Date.parse(user.email_confirmed_at ?? '');
    return methods.length > 0 && methods.every((m) => {
      const signedIn = m.timestamp * 1000;
      return allowed.includes(m.method) && Math.abs(signedIn - confirmed) < FIRST_SIGN_IN_MS && signedIn >= tick.at - CLOCK_SLACK_MS;
    });
  } catch {
    return false; // unreadable: ask
  }
}

let saving: { raw: string; userId: string; done: Promise<boolean> } | null = null;

/**
 * Saves the answer this person gave in this browser. False: there is none, so ask. Throws when
 * saving fails. Used up either way: after a failed save the popup asks, and only its answer counts.
 */
export async function saveSignupTick(userId: string): Promise<boolean> {
  const raw = storedTick();
  if (!raw) return false;
  if (saving?.raw === raw && saving.userId === userId) return saving.done;
  const { data: { session } } = await supabase.auth.getSession();
  if (session?.user.id !== userId) return false;
  if (!counts(raw, session.user, session.access_token)) {
    forgetSignupTick(raw); // one try: it must not count for a later sign-in either
    return false;
  }
  if (saving?.raw === raw && saving.userId === userId) return saving.done;
  const done = recordTermsAcceptance(userId, 'notice')
    .then(() => { announceTermsAccepted(userId); return true; })
    .finally(() => { forgetSignupTick(raw); saving = null; });
  saving = { raw, userId, done };
  return done;
}
