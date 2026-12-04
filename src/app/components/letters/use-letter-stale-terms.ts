import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { supabase } from '@/lib/supabase';
import { ACCEPTED_TERMS_VERSIONS } from '@/lib/constants';
import { recordTermsAcceptance } from '@/app/data/api';
import { logDbError } from '@/app/data/db-error-logger';
import { saveSignupTick } from '@/app/data/signup-tick';
import { useOnTermsAccepted } from '@/app/data/terms-accepted-event';

/** P683: a signed-in reader whose terms are behind answers the letter's own popup before opening it. */
export function useLetterStaleTerms(reader: { id: string } | null, letter: unknown, viewState: string) {
  const userId = reader?.id;
  const onCover = !!letter && viewState === 'cover';
  const [showStaleTerms, setShowStaleTerms] = useState(false);
  const [staleTermsResolved, setStaleTermsResolved] = useState(false);

  useEffect(() => {
    if (!userId || !onCover || staleTermsResolved) return;
    let cancelled = false;

    (async () => {
      try {
        const { data, error } = await supabase
          .from('profiles')
          .select('accepted_terms_version')
          .eq('id', userId)
          .single();
        if (cancelled) return; // answered or left while this was on its way
        if (error) {
          // Unknown terms state: don't auto-open the modal; the click-time
          // gate on "Open letter" still applies (staleTermsResolved stays false).
          logDbError('letter-reading stale-terms check', error);
          return;
        }
        const current = data?.accepted_terms_version;
        if (!current || !(ACCEPTED_TERMS_VERSIONS as readonly string[]).includes(current)) {
          // Agreed at sign-up, a moment ago: save that instead of asking.
          const saved = await saveSignupTick(userId).catch((err) => {
            logDbError('letter-reading signup terms', err);
            return false;
          });
          if (cancelled) return;
          if (saved) setStaleTermsResolved(true);
          else setShowStaleTerms(true);
        } else {
          setStaleTermsResolved(true);
        }
      } catch (err) {
        // supabase-js resolves query failures as { error }, so a throw here is
        // not expected; log it and leave the click-time gate in charge.
        console.error('[letter-reading] Stale terms check threw:', err);
      }
    })();
    return () => { cancelled = true; };
  }, [userId, onCover, staleTermsResolved]);

  // P1768: the site's popup can be open too. One answer closes both.
  const resolve = useCallback(() => {
    setShowStaleTerms(false);
    setStaleTermsResolved(true);
  }, []);
  useOnTermsAccepted(userId, resolve);

  const handleStaleTermsAccept = useCallback(async () => {
    if (!userId) return;
    try {
      await recordTermsAcceptance(userId);
      resolve();
    } catch (err) {
      console.error('[letter-reading] Stale terms accept failed:', err);
      toast.error('Could not save your acceptance. Please try again.');
    }
  }, [userId, resolve]);

  return { showStaleTerms, setShowStaleTerms, staleTermsResolved, handleStaleTermsAccept };
}
