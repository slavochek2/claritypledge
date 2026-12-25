/**
 * @file guest-account.ts
 * @description P1809: the held account a guest gets at a meeting's door, and the way it becomes a normal account.
 * A held account is a Supabase anonymous user (no email, no password). It is created with `signInAnonymously`, given a
 * profile and a terms acceptance by the server function `guest_enter`, and later gains a login by LINKING one to the SAME
 * account id (`linkIdentity` for Google, `updateUser` for an email). `signInWithOtp`, `signUp` and `signInWithOAuth` are
 * never used from a held session: each of them makes a second account.
 */
import { leaveForGoogle } from '@/lib/google-return';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { CURRENT_TERMS_VERSION } from '@/lib/constants';

export const GUEST_NAME_MAX = 60;

/** A held account: a signed-in session of an anonymous user. */
export function isHeldSession(session: Session | null | undefined): boolean {
  return session?.user?.is_anonymous === true;
}

/** The placeholder handle guest_enter gives a held account's profile. */
export function isGuestSlug(slug: string): boolean {
  return /^guest-[0-9a-f]{12}$/.test(slug);
}

/** The name the server will keep: trimmed, 1 to 60 characters. Null when it is empty. */
export function cleanGuestName(raw: string): string | null {
  const name = raw.trim().slice(0, GUEST_NAME_MAX).trim();
  return name.length > 0 ? name : null;
}

// One door entry at a time: a second press while the first runs gets the same promise, never a second account.
let entering: Promise<void> | null = null;

async function enter(name: string): Promise<void> {
  const { data } = await supabase.auth.getSession();
  if (!data.session) {
    const { error } = await supabase.auth.signInAnonymously();
    if (error) throw error;
  } else if (!isHeldSession(data.session)) {
    // A registered person never goes through the door; creating a held account over theirs would sign them out.
    throw new Error('guest-enter: a registered account is signed in');
  }
  // A retry after a failure here reuses the session above: `getSession` finds it and no new account is made.
  const { error } = await supabase.rpc('guest_enter', { p_name: name, p_terms_version: CURRENT_TERMS_VERSION });
  if (error) throw error;
}

/**
 * The door's one step: make (or reuse) the held account, give it its profile and its accepted terms.
 * Safe to call again after a failure and while a first call is still running.
 */
export function enterAsGuest(rawName: string): Promise<void> {
  const name = cleanGuestName(rawName);
  if (!name) return Promise.reject(new Error('guest-enter: name is empty'));
  if (!entering) {
    entering = enter(name).finally(() => {
      entering = null;
    });
  }
  return entering;
}

export type HeldSignUpResult =
  | { kind: 'redirecting' } // Google: the browser is leaving for Google
  | { kind: 'check_email' } // email: a link was mailed; the account keeps its id when it is opened
  | { kind: 'taken' } // the Google identity or the email already belongs to another account: offer "Sign in"
  | { kind: 'error' };

/** Codes auth-js gives when the login being added already belongs to another account. */
const TAKEN_CODES = new Set(['identity_already_exists', 'email_exists']);

function isTaken(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  if (error.code && TAKEN_CODES.has(error.code)) return true;
  return /already (been )?(registered|linked|exists)/i.test(error.message ?? '');
}

/** The callback the normal Google sign-up uses (source=signup), then back to the meeting's chat. */
export function heldSignUpCallback(returnTo: string, origin: string = window.location.origin): string {
  const params = new URLSearchParams({ source: 'signup', redirect: returnTo });
  return `${origin}/auth/callback?${params.toString()}`;
}

/** Add Google to the held account. On success the browser leaves for Google; it comes back to the callback. */
export async function linkGoogleToHeld(returnTo: string): Promise<HeldSignUpResult> {
  const { data, error } = await supabase.auth.linkIdentity({
    provider: 'google',
    options: { skipBrowserRedirect: true, redirectTo: heldSignUpCallback(returnTo), queryParams: { prompt: 'select_account' } },
  });
  if (isTaken(error)) return { kind: 'taken' };
  if (error || !data?.url) return { kind: 'error' };
  leaveForGoogle(data.url); // P1913: Back after sign-in skips Google's pages
  return { kind: 'redirecting' };
}

/** Add an email to the held account: a link is mailed; opening it confirms the address on the SAME account. */
export async function addEmailToHeld(email: string, returnTo: string): Promise<HeldSignUpResult> {
  const { error } = await supabase.auth.updateUser({ email: email.trim() }, { emailRedirectTo: heldSignUpCallback(returnTo) });
  if (isTaken(error)) return { kind: 'taken' };
  return error ? { kind: 'error' } : { kind: 'check_email' };
}
