import { supabase } from '@/lib/supabase';
import { CURRENT_TERMS_VERSION } from '@/lib/constants';
import { hashIP, isValidUUID } from './consent-helpers';
import { announceTermsAccepted } from './terms-accepted-event';

/**
 * P1487: record, once, a terms acceptance the user made before they had a session (a new letter
 * reader or agreement partner who accepted, then proved their address through the emailed
 * sign-in link). `termsNonce` is the value that link carried; the version recorded comes from
 * intent the server stored when it minted that link — the client chooses nothing. Without the
 * nonce of that very link nothing is recorded. Non-fatal: a failure is logged, never thrown.
 */
export async function consumePendingTermsAcceptance(termsNonce: string): Promise<void> {
  // Whose link this is. Another account may sign in, in another tab, before the answer is saved.
  const account = async () => (await supabase.auth.getSession()).data.session?.user.id;
  const userId = await account();
  const { data: version, error } = await supabase.rpc('consume_pending_terms_acceptance', { p_nonce: termsNonce });
  if (error) {
    console.error('Failed to record pending terms acceptance:', error.message);
    return;
  }
  // Nothing was recorded, or not for these terms: the profile must not say otherwise.
  if (version !== CURRENT_TERMS_VERSION) return;
  // P1768: the function writes the record; the profile's version goes with it.
  if (!userId || (await account()) !== userId) return;
  const { error: profileError } = await supabase
    .from('profiles')
    .update({ accepted_terms_version: version })
    .eq('id', userId);
  if (profileError) console.error('Failed to save the accepted terms version:', profileError.message);
}

/**
 * Record terms acceptance for a user.
 * Updates profile and creates audit trail entry.
 * @param userId - The user's UUID
 * @param mode - 'explicit' (clicked Agree and continue on the blocking popup) or 'notice'
 *   (clicked Continue on the non-blocking banner; continued use is acceptance)
 */
export async function recordTermsAcceptance(
  userId: string,
  mode: 'explicit' | 'notice' = 'explicit'
): Promise<void> {
  if (!isValidUUID(userId)) {
    throw new Error('Invalid userId format');
  }

  const ipHash = await hashIP();

  // P1768: the record first, then the profile, so a profile never says "accepted" without one.
  const { error: auditError } = await supabase
    .from('terms_acceptances')
    .insert({
      user_id: userId,
      terms_version: CURRENT_TERMS_VERSION,
      ip_hash: ipHash,
      user_agent: navigator.userAgent,
      acceptance_mode: mode,
    });

  // 23505: this person already has a record for this version (an earlier try got this far).
  if (auditError && auditError.code !== '23505') {
    console.error('Failed to insert terms acceptance audit:', auditError);
    throw new Error('Failed to record terms acceptance');
  }

  const { error: profileError } = await supabase
    .from('profiles')
    .update({ accepted_terms_version: CURRENT_TERMS_VERSION })
    .eq('id', userId);

  if (profileError) {
    console.error('Failed to update profile terms version:', profileError);
    throw new Error('Failed to record terms acceptance');
  }
  if (mode === 'explicit') announceTermsAccepted(userId);
}
