import type { PointWithUserPosition, PositionType } from '@/app/types';

// P543 removal logic, shared by `points` and `cloudPoints` -- both must drop a
// point once its last position is withdrawn (P1075 code review: cloudPoints was
// previously only ever written by fetchData, so it went stale after a live removal).
export function removePointPosition(
  points: PointWithUserPosition[],
  pointId: string,
  removedPosition: PositionType | null
): PointWithUserPosition[] {
  return points
    .map(p => {
      if (p.id !== pointId) return p;
      // Use CURRENT totalPositions from state (not stale closure from card)
      const updatedCounts = { ...p.positionCounts };
      if (removedPosition) updatedCounts[removedPosition] = Math.max(0, (updatedCounts[removedPosition] || 0) - 1);
      const newTotal = Math.max(0, p.totalPositions - 1);
      if (newTotal === 0) return null; // mark for removal
      // P1364: the viewer's own position is gone too (only the viewer's own withdrawal calls
      // this) — otherwise a remount, or a Back served from the cache, re-lit the withdrawn
      // button from the stale `userPosition`. Same rule as /stake's removeStakePosition.
      return { ...p, positionCounts: updatedCounts, totalPositions: newTotal, userPosition: undefined };
    })
    .filter((p): p is PointWithUserPosition => p !== null);
}
