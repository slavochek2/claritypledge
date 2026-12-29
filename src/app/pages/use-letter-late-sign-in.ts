/**
 * @file use-letter-late-sign-in.ts
 * @description P710 / P1935: what a private letter opened through its link does when someone signs in after it loaded.
 */
import { useEffect } from 'react';
import { claimLetterDelivery, getLetterForReadingByToken } from '@/app/data/letters-service';
import type { LetterDelivery } from '@/app/types';
import { reportUnlessBlip } from '@/lib/report-unless-blip';

export function useLetterLateSignIn(
  userId: string | undefined,
  token: string | null,
  delivery: LetterDelivery | null,
  onNotTheirs: () => void,
): void {
  // P710: Late-auth claim — if the user authenticates after the initial load
  // (e.g. magic-link hash processed after the anon-token path already ran),
  // claim the delivery so write operations can proceed.
  useEffect(() => {
    if (!userId || !token || !delivery) return;
    if (delivery.receiver_profile_id) return; // already claimed
    claimLetterDelivery(token).catch((err) =>
      reportUnlessBlip(err, { context: 'letter-reading.lateAuthClaim' })
    );
  }, [userId, token, delivery?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // P1935: a letter opened through its link while nobody was signed in carries no verdict on the reader. When someone then
  // signs in (their own sign-in link in another tab), ask the server whether it is addressed to them, as a fresh load does.
  // The letter stays up meanwhile, so its own reader sees no reload (P694). One person replacing another needs nothing
  // here: ChatProvider remounts every page then (P1560).
  useEffect(() => {
    if (!userId || !token || delivery?.is_intended_recipient !== null) return;
    let stale = false;
    getLetterForReadingByToken(token)
      .then((again) => {
        // The verdict compares addresses; a letter already linked to this account is theirs whatever their address is now.
        const answer = again?.delivery;
        if (stale || answer?.is_intended_recipient !== false || answer.receiver_profile_id === userId) return;
        onNotTheirs();
      })
      .catch(() => {}); // the read logs its own failure; the letter stays as it was
    return () => { stale = true; };
  }, [userId, token, delivery?.id]); // eslint-disable-line react-hooks/exhaustive-deps
}
