/**
 * @file use-point-listening-summaries.ts
 * @description P1725: shared, visibility-guarded hook for batch-fetching point-linked
 * listening round summaries in ConversationPane and PointsPanel (zero N+1, zero hidden-tab reads).
 */
import { useEffect, useMemo, useState } from 'react';
import {
  getPointListeningSummaries,
  isHiddenTabDeferredError,
  onListeningCheck,
  type PointListeningSummary,
} from '@/app/data/call-listening-game';

const isHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

export function usePointListeningSummariesLoader(
  conversationId: string | null | undefined,
  pointIds: readonly string[],
  enabled = true,
): Record<string, PointListeningSummary[]> {
  const [summaries, setSummaries] = useState<Record<string, PointListeningSummary[]>>({});

  const key = useMemo(
    () => Array.from(new Set(pointIds.filter(Boolean))).sort().join(','),
    [pointIds],
  );

  useEffect(() => {
    if (!enabled || !conversationId || !key) {
      setSummaries({});
      return;
    }

    const ids = key.split(',');
    let alive = true;
    let staleWhileHidden = false;
    let inFlight = false;
    let dirty = false;

    const refresh = async () => {
      if (!alive) return;
      if (inFlight) { dirty = true; return; }
      if (isHidden()) { staleWhileHidden = true; return; }
      inFlight = true;
      try {
        do {
          dirty = false;
          if (isHidden()) { staleWhileHidden = true; return; }
          staleWhileHidden = false;
          const data = await getPointListeningSummaries(conversationId, ids);
          if (alive) setSummaries(data);
        } while (dirty && alive);
      } catch (err) {
        if (isHiddenTabDeferredError(err)) {
          staleWhileHidden = true;
        } else {
          console.error('[point-listening-summaries] load failed:', err);
        }
      } finally {
        inFlight = false;
      }
    };

    void refresh();

    const unsub = onListeningCheck((check) => {
      if (check.conversationId === conversationId && check.revealedAt !== null) {
        void refresh();
      }
    });

    const onVisibility = () => {
      if (!isHidden() && staleWhileHidden) void refresh();
    };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);

    return () => {
      alive = false;
      unsub();
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [enabled, conversationId, key]);

  return summaries;
}
