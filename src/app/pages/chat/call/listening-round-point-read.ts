/**
 * @file listening-round-point-read.ts
 * @description P1725: the round point card's reads, one request at a time, each only from a visible tab
 * (metered-services rule 3) and only while the read is live. An abandoned read rejects with an AbortError
 * and makes no further request; a service error degrades (only a missing point fails the card).
 */
import type { FeedPointCardOwner } from '@/app/components/feed/feed-point-card';
import { pointsService } from '@/app/data/points-service';
import type { PointWithUserPosition, PositionType } from '@/app/types';

const tabHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

const ZERO_COUNTS: Record<PositionType, number> = {
  strongly_disagree: 0, disagree: 0, somewhat_disagree: 0, unsure: 0, somewhat_agree: 0, agree: 0, strongly_agree: 0,
};

/** Resolves at once in a visible tab, otherwise when the tab is next shown; rejects when the read is abandoned. */
function whenVisible(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(new DOMException('abandoned', 'AbortError'));
  if (!tabHidden()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const listeners = {
      change: () => {
        if (tabHidden()) return;
        stop();
        resolve();
      },
      abort: () => {
        stop();
        reject(new DOMException('abandoned', 'AbortError'));
      },
    };
    function stop() {
      document.removeEventListener('visibilitychange', listeners.change);
      signal.removeEventListener('abort', listeners.abort);
    }
    document.addEventListener('visibilitychange', listeners.change);
    signal.addEventListener('abort', listeners.abort);
  });
}

/**
 * Makes one request only from a visible tab and only while the read is live. The check and the call run in the
 * same synchronous step: an `await` between them would let the tab hide, or the card unmount (StrictMode's
 * simulated unmount included), after the check and before the request. The await before the check is just as
 * load-bearing: it lets a synchronous effect cleanup (StrictMode's mount, cleanup, remount) abort the first read
 * before it requests anything, so never short-cut it with a check-and-call ahead of the loop.
 */
export async function gated<T>(signal: AbortSignal, call: () => Promise<T>): Promise<T> {
  for (;;) {
    await whenVisible(signal);
    if (signal.aborted) throw new DOMException('abandoned', 'AbortError');
    if (!tabHidden()) {
      const result = await call();
      // Abandoned while the request was out: reject, so the read never carries on to the next one.
      if (signal.aborted) throw new DOMException('abandoned', 'AbortError');
      return result;
    }
  }
}

/**
 * The point card's reads, one at a time, each only from a visible tab: the point, its position counts, your
 * position, then the owner row's. Composed from the service's single reads (what getPointWithUserPosition does in
 * one call) so a tab hidden mid-way makes no further request until it is shown again, and an abandoned read (the
 * card closed, or another point) makes none at all. Only a missing point fails the card; the rest degrade.
 */
async function readSteps(pointId: string, viewerId: string, ownerId: string | null, signal: AbortSignal) {
  // Each fallback sits inside its request, so a service error degrades while an abandoned read rejects at once.
  const base = await gated(signal, () => pointsService.getPoint(pointId).catch(() => null));
  if (!base) return { point: null, owner: null };
  const positionCounts = await gated(signal, () => pointsService.getPositionCounts(pointId).catch(() => ZERO_COUNTS));
  const mine = await gated(signal, () => pointsService.getMyPosition(pointId, viewerId).catch(() => null));
  const totalPositions = Object.values(positionCounts).reduce((sum, n) => sum + n, 0);
  const point: PointWithUserPosition = { ...base, positionCounts, totalPositions, userPosition: mine ?? undefined };
  if (!ownerId) return { point, owner: null };
  const rows = await gated(signal, () => pointsService.getPositionsForPoint(pointId).catch(() => []));
  const row = rows.find((r) => r.userId === ownerId);
  const owner: FeedPointCardOwner | null = row
    ? { id: ownerId, name: row.userName, avatarUrl: row.userAvatarUrl, avatarColor: row.userAvatarColor, hasPledged: row.userHasPledged, position: row.position, isAgent: false }
    : null;
  return { point, owner };
}

/**
 * Reads the round point. Rejects with an AbortError when the read is abandoned at any point before it
 * settles: the gates stop it between requests, and this final check covers every return (a missing point, no
 * owner row, or the owner row) once the last request is back.
 */
export async function readRoundPoint(pointId: string, viewerId: string, ownerId: string | null, signal: AbortSignal) {
  const result = await readSteps(pointId, viewerId, ownerId, signal);
  if (signal.aborted) throw new DOMException('abandoned', 'AbortError');
  return result;
}
