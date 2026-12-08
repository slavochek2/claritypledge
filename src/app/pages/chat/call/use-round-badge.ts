/**
 * @file use-round-badge.ts
 * @description P1778: the badge a round earned, as the server recorded it. Read once the server has verified the
 * 10/10, and again when that moves, when the server says the Listener's agreement earned it (`badgeAgreedAt`), or
 * when the Listener's own position save resolves (`refresh`). The browser never decides the badge; it only re-reads.
 */
import { useCallback, useEffect, useState } from 'react';
import { getRoundBadge, type RoundBadge } from '@/app/data/call-listening-game';

/** A response that arrives after the round, its verification or the signal changed is dropped. A failed read is no badge. */
export function useRoundBadge(roundId: string, verified10At: string | null, badgeAgreedAt: string | null): { badge: RoundBadge | null; refresh: () => void } {
  const [badge, setBadge] = useState<RoundBadge | null>(null);
  const [reads, setReads] = useState(0);
  const refresh = useCallback(() => setReads((n) => n + 1), []);
  useEffect(() => {
    if (!verified10At) { setBadge(null); return undefined; }
    let current = true;
    void getRoundBadge(roundId).then((b) => { if (current) setBadge(b); });
    return () => { current = false; };
  }, [roundId, verified10At, badgeAgreedAt, reads]);
  return { badge, refresh };
}
