/** The terms steps of the sign-in callback. A version is saved only with an answer the person gave. */
import { supabase } from '@/lib/supabase';
import { consumePendingTermsAcceptance } from '@/app/data/api';
import { analytics } from '@/lib/mixpanel';
import { whenVisible } from '@/lib/visible-poll';

export interface SavedTerms {
  failed: boolean;
  version: string | null;
}

/**
 * The version on this person's profile. Never rejects. The callback's profile write replaces the
 * stored version, so a failed read must not be taken for "no version": it would wipe what a
 * returning person accepted. Two reads at most, with a random wait
 * between them, and the second only in a visible tab; after that `failed` is set and the caller must stop.
 */
export async function readSavedTerms(userId: string): Promise<SavedTerms> {
  const read = () =>
    supabase.from('profiles').select('accepted_terms_version').eq('id', userId).maybeSingle();
  const first = await read();
  if (first.error) {
    await new Promise((resolve) => setTimeout(resolve, 500 + Math.random() * 500));
    await new Promise<void>((resolve) => { whenVisible(resolve); }); // a hidden tab makes no requests
  }
  const { data, error } = first.error ? await read() : first;
  if (error) {
    analytics.track('auth_callback_failed', { reason: 'terms_read_failed' });
    console.error('❌ Could not read the accepted terms version:', error.message);
  }
  return { failed: !!error, version: data?.accepted_terms_version ?? null };
}

/**
 * P1487: a new letter reader or agreement partner accepted the terms before they had a session; the
 * server kept the version when it minted this sign-in link and put a nonce in the link, forwarded
 * here as `terms_nonce`. Record it once: only a sign-in through that link can. Non-fatal.
 */
export async function consumeTermsNonce(termsNonce: string | null): Promise<void> {
  if (!termsNonce) return;
  await consumePendingTermsAcceptance(termsNonce);
  // Spent: take it out of the address bar (and so out of any later capture of this URL).
  const cleaned = new URLSearchParams(window.location.search);
  cleaned.delete('terms_nonce');
  const qs = cleaned.toString();
  window.history.replaceState(window.history.state, '', window.location.pathname + (qs ? `?${qs}` : ''));
}
