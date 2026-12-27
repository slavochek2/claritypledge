import { supabase } from '@/lib/supabase';
import { CURRENT_TERMS_VERSION } from '@/lib/constants';
import { isTermsBehind } from '@/lib/terms-version';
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
 * @param announce - false when the caller announces itself, once it has seen the profile saved (P1926: a save
 *   finished after the app closed must not close a popup before that)
 */
export async function recordTermsAcceptance(
  userId: string,
  mode: 'explicit' | 'notice' = 'explicit',
  announce = true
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

  // P1893: a notice left open on an older build can be answered after a newer version was accepted elsewhere.
  const { data: profile, error: readError } = await supabase
    .from('profiles')
    .select('accepted_terms_version')
    .eq('id', userId)
    .maybeSingle();
  if (readError) {
    console.error('Failed to read profile terms version:', readError);
    throw new Error('Failed to record terms acceptance');
  }

  const saved = profile?.accepted_terms_version ?? null;
  if (isTermsBehind(saved)) {
    const { error: profileError } = await moveProfileUp(userId, saved);
    if (profileError) {
      console.error('Failed to update profile terms version:', profileError);
      throw new Error('Failed to record terms acceptance');
    }
  }
  if (mode === 'explicit' && announce) announceTermsAccepted(userId);
}

/**
 * Check if user needs to accept updated terms.
 * @param userId - The user's UUID
 * @returns true if user needs to accept terms, false if current
 */
export async function needsTermsAcceptance(userId: string): Promise<boolean> {
  if (!isValidUUID(userId)) {
    console.error('Invalid userId format:', userId);
    return true; // Fail safe - require acceptance if invalid
  }
  const { data, error } = await supabase
    .from('profiles')
    .select('accepted_terms_version')
    .eq('id', userId)
    .single();

  if (error || !data) return true;
  if (!isTermsBehind(data.accepted_terms_version)) return false;
  // P1926: their tap reached the server but the app closed before the profile was moved.
  return !(await healFromRecord(userId, data.accepted_terms_version ?? null));
}

/** Only over the version just read: another device may have saved a newer one in between. */
function moveProfileUp(userId: string, saved: string | null) {
  const update = supabase.from('profiles').update({ accepted_terms_version: CURRENT_TERMS_VERSION }).eq('id', userId);
  return saved === null ? update.is('accepted_terms_version', null) : update.eq('accepted_terms_version', saved);
}

/**
 * P1926: an acceptance of these terms already on record means the person answered; the device's
 * own note of the tap can be lost when Android closes the app. Returns true when that record is
 * found (the profile is moved up, best effort); a failed or empty lookup returns false, so they
 * are asked. Never records one.
 */
async function healFromRecord(userId: string, saved: string | null): Promise<boolean> {
  try {
    const { data, error } = await supabase
      .from('terms_acceptances')
      .select('terms_version')
      .eq('user_id', userId)
      .eq('terms_version', CURRENT_TERMS_VERSION)
      .limit(1)
      .maybeSingle();
    if (error || !data) return false;
    // They answered: catching the profile up is best effort, retried on the next open.
    const { error: updateError } = await moveProfileUp(userId, saved);
    if (updateError) console.error('Failed to catch the profile up to its terms record:', updateError.message);
    return true;
  } catch {
    return false;
  }
}
