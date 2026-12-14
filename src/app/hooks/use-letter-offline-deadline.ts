/**
 * @file use-letter-offline-deadline.ts
 * @description The letter page never spins forever (P1369 Scope v2; moved out of the page, P1848).
 */
import { useEffect, type RefObject } from 'react';
import { networkMark } from '@/lib/network-outcome';
import { SLOW_GIVE_UP_MS } from '@/lib/offline-read-wait';
import { confirmOnline } from '@/lib/supabase-probe';

/**
 * P1369 Scope v2 ("nothing ever spins forever"): if the letter has not loaded after this long —
 * the network hangs, or auth is stuck refreshing a token offline — the page shows the copy it
 * last showed (with the strip) or the needs-connection body.
 */
const LETTER_OFFLINE_DEADLINE_MS = 5_000;
/** The part of that deadline spent asking whether the server is reachable (P1848). */
const LETTER_PROBE_MS = 2_000;

/**
 * After the deadline, a page still loading shows the stored copy. When the browser already says it is offline there
 * is nothing to wait for: the page's load is gated on auth settling, which offline can take the whole deadline
 * (P1369 review R7). On a server that answers, the load gets until SLOW_GIVE_UP_MS; then the stored copy shows as `slow`
 * ("updating", not "offline").
 */
export function useLetterOfflineDeadline(
  pageState: string | null,
  pageStateRef: RefObject<string>,
  showOfflineCopy: (slow?: boolean) => Promise<void>,
  reconnectKey: number,
): void {
  const waiting = pageState === 'loading';
  useEffect(() => {
    if (!waiting) return;
    const browserOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    const mark = networkMark();
    let cancelled = false;
    const show = (slow: boolean) => {
      if (!cancelled && pageStateRef.current === 'loading') void showOfflineCopy(slow);
    };
    let t = setTimeout(async () => {
      if (pageStateRef.current !== 'loading') return;
      // P1848: slow is not offline. While the server answers, the load goes on (the loader says when it is long).
      if (!(await confirmOnline(mark, LETTER_PROBE_MS))) show(false);
      else if (!cancelled) t = setTimeout(() => show(true), SLOW_GIVE_UP_MS - LETTER_OFFLINE_DEADLINE_MS);
    }, browserOffline ? 0 : LETTER_OFFLINE_DEADLINE_MS - LETTER_PROBE_MS);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [waiting, pageStateRef, showOfflineCopy, reconnectKey]);
}
