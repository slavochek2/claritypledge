import { supabase } from '@/lib/supabase';
import { recordTermsAcceptance } from '@/app/data/api';
import { CURRENT_TERMS_VERSION } from '@/lib/constants';
import { hasStoredAuthToken } from '@/auth/stored-session';

/**
 * P1768: the terms box ticked on the sign-up form, remembered by THIS browser until the person is
 * signed in. It never travels in a link, the account or the server, so nobody can tick it for
 * someone else. It counts only for a person who then came in through an emailed link: on a shared
 * computer, somebody else may have typed their address. Otherwise the popup asks.
 */
const KEY = 'cp-signup-terms-tick';
const MAX_AGE_MS = 60 * 60 * 1000; // as long as a sign-in link lives
const EMAIL_LINK_METHODS = ['otp', 'magiclink', 'email/signup'];

interface Tick { email: string; version: string; at: number }
interface SignInMethod { method: string; timestamp: number }

const normalize = (email: string) => email.trim().toLowerCase();

/** Call once the email was sent: that form cannot be sent without the box. Not while somebody is signed in here: it may be them. */
export function rememberSignupTick(email: string): void {
  if (hasStoredAuthToken()) return;
  try {
    localStorage.setItem(KEY, JSON.stringify({ email: normalize(email), version: CURRENT_TERMS_VERSION, at: Date.now() }));
  } catch {
    // Storage is off: the popup asks instead.
  }
}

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

function counts(raw: string, email: string | undefined, accessToken: string): boolean {
  try {
    const tick: Tick = JSON.parse(raw);
    const age = Date.now() - tick.at;
    if (!email || tick.email !== normalize(email) || tick.version !== CURRENT_TERMS_VERSION) return false;
    if (!(age >= 0 && age < MAX_AGE_MS)) return false;
    const methods = signInMethods(accessToken);
    return methods.length > 0 && methods.every((m) => EMAIL_LINK_METHODS.includes(m.method) && m.timestamp >= Math.floor(tick.at / 1000));
  } catch {
    return false; // unreadable: ask
  }
}

let saving: { raw: string; userId: string; done: Promise<boolean> } | null = null;

/**
 * Saves the answer this person ticked in this browser. False: there is none, so ask. Throws when
 * saving fails. Used up either way: after a failed save the popup asks, and only its answer counts.
 */
export async function saveSignupTick(userId: string): Promise<boolean> {
  const raw = storedTick();
  if (!raw) return false;
  if (saving?.raw === raw && saving.userId === userId) return saving.done;
  const { data: { session } } = await supabase.auth.getSession();
  if (session?.user.id !== userId) return false;
  if (!counts(raw, session.user.email, session.access_token)) {
    forgetSignupTick(raw); // one try: it must not count for a later sign-in either
    return false;
  }
  if (saving?.raw === raw && saving.userId === userId) return saving.done;
  const done = recordTermsAcceptance(userId)
    .then(() => true)
    .finally(() => { forgetSignupTick(raw); saving = null; });
  saving = { raw, userId, done };
  return done;
}
