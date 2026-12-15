import { useState } from 'react';
import type { TermsChangeSummary } from '@/app/content/terms-changes';
import { supabase } from '@/lib/supabase';
import { needsTermsAcceptance } from '@/app/data/api';
import { saveSignupTick } from '@/app/data/signup-tick';
import { reportUnlessBlip } from '@/lib/report-unless-blip';
import type { TermsPrompt } from '@/app/content/terms-prompt';
import { loadTermsPromptModule } from './load-on-demand';

/** The version this person last accepted. Throws on a failed read: a blip must not look like a stale account. */
export async function getAcceptedTermsVersion(userId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from('profiles')
    .select('accepted_terms_version')
    .eq('id', userId)
    .single();
  if (error) throw error;
  return data?.accepted_terms_version ?? null;
}

/** The popup this person must answer before going on, or null when a banner or nothing is enough. */
export async function blockingTermsPrompt(userId: string): Promise<TermsPrompt | null> {
  if (!(await needsTermsAcceptance(userId))) return null;
  // Agreed at sign-up, a moment ago: save that before asking.
  if (await saveSignupTick(userId).catch((err) => { reportUnlessBlip(err, { context: 'join-signup-terms' }); return false; })) return null;
  try {
    // P1587: the terms history loads when a prompt is worked out, keeping it out of the file every opening downloads.
    const { termsPrompt } = await loadTermsPromptModule();
    const prompt = termsPrompt(await getAcceptedTermsVersion(userId));
    return prompt.mode === 'block' ? prompt : null;
  } catch {
    return { mode: 'block', missed: [] }; // read failed: ask rather than let them through unchecked
  }
}

/** A terms popup in front of a join. `missed` null means no popup is open; cancelling also drops the join. */
export function useJoinTermsPopup(pendingJoinRef: { current: unknown }) {
  const [missed, setMissed] = useState<TermsChangeSummary[] | null>(null);
  const cancel = () => {
    setMissed(null);
    pendingJoinRef.current = null;
  };
  return { missed, setMissed, cancel };
}
