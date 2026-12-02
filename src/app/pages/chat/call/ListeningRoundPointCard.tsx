/**
 * @file ListeningRoundPointCard.tsx
 * @description P1725 (UAT round 2): the point a listening round is about, drawn as the real point
 * card (FeedPointCard): your own position buttons on the card, and the round partner's position
 * in the owner row above it (the Speaker's, for a watcher), as on a profile's points. A story topic keeps a
 * one-line preview.
 */
import { useEffect, useRef, useState } from 'react';
import { FeedPointCard, type FeedPointCardOwner } from '@/app/components/feed/feed-point-card';
import { pointsService } from '@/app/data/points-service';
import type { PointWithUserPosition, PositionType } from '@/app/types';
import { HIDE_CARD_CHROME } from '../AttachmentCard';

/** Metered-services rule 3: a hidden tab makes no requests; the reads wait until the tab is shown. */
function useTabVisible(): boolean {
  const read = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';
  const [visible, setVisible] = useState(read);
  useEffect(() => {
    const onChange = () => setVisible(read());
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);
  return visible;
}

type PointRead = { key: string; point: PointWithUserPosition | null; owner: FeedPointCardOwner | null; failed: boolean };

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
 * The point card's reads, one at a time, each only from a visible tab: the point, its position counts, your
 * position, then the owner row's. Composed from the service's single reads (what getPointWithUserPosition does in
 * one call) so a tab hidden mid-way makes no further request until it is shown again, and an abandoned read (the
 * card closed, or another point) makes none at all. Only a missing point fails the card; the rest degrade.
 */
async function readRoundPoint(pointId: string, viewerId: string, ownerId: string | null, signal: AbortSignal) {
  await whenVisible(signal);
  const base = await pointsService.getPoint(pointId).catch(() => null);
  if (!base) return { point: null, owner: null };
  await whenVisible(signal);
  const positionCounts = await pointsService.getPositionCounts(pointId).catch(() => ZERO_COUNTS);
  await whenVisible(signal);
  const mine = await pointsService.getMyPosition(pointId, viewerId).catch(() => null);
  const totalPositions = Object.values(positionCounts).reduce((sum, n) => sum + n, 0);
  const point: PointWithUserPosition = { ...base, positionCounts, totalPositions, userPosition: mine ?? undefined };
  if (!ownerId) return { point, owner: null };
  await whenVisible(signal);
  const rows = await pointsService.getPositionsForPoint(pointId).catch(() => []);
  const row = rows.find((r) => r.userId === ownerId);
  const owner: FeedPointCardOwner | null = row
    ? { id: ownerId, name: row.userName, avatarUrl: row.userAvatarUrl, avatarColor: row.userAvatarColor, hasPledged: row.userHasPledged, position: row.position, isAgent: false }
    : null;
  return { point, owner };
}

/**
 * Reads once per point, viewer and owner: the point with your position, and the owner row's position. Keyed, so a
 * new point (or person) reads again and an earlier one coming back reads again too; a read in flight keeps going
 * when the tab hides (it waits between requests) and is abandoned when the key changes or the card unmounts.
 */
function useRoundPoint(pointId: string, viewerId: string, ownerId: string | null) {
  const visible = useTabVisible();
  const key = `${pointId}|${viewerId}|${ownerId ?? ''}`;
  const [read, setRead] = useState<PointRead | null>(null);
  const readKey = useRef<string | null>(null);
  const inflight = useRef(new Map<string, AbortController>());
  useEffect(() => {
    const running = inflight.current;
    return () => { for (const c of running.values()) c.abort(); running.clear(); };
  }, []);
  useEffect(() => {
    for (const [k, c] of inflight.current) {
      if (k !== key) { c.abort(); inflight.current.delete(k); }
    }
    // Leaving a point forgets that it was read, so coming back to it always reads again (what it shows meanwhile
    // stays on screen until the new read settles).
    if (readKey.current !== key) readKey.current = null;
    if (!visible || readKey.current === key || inflight.current.has(key)) return;
    const ctrl = new AbortController();
    inflight.current.set(key, ctrl);
    const settle = (next: PointRead) => {
      if (inflight.current.get(key) !== ctrl) return;
      inflight.current.delete(key);
      readKey.current = key;
      setRead(next);
    };
    void readRoundPoint(pointId, viewerId, ownerId, ctrl.signal).then(
      ({ point, owner }) => settle({ key, point, owner, failed: point === null }),
      () => { if (!ctrl.signal.aborted) settle({ key, point: null, owner: null, failed: true }); },
    );
  }, [key, visible, pointId, viewerId, ownerId]);
  const current = read?.key === key ? read : null;
  // A failure counts only once this key's own read has settled: coming back to a point that failed shows the
  // loading placeholder while it reads again, rather than nothing.
  const settled = readKey.current === key;
  return { point: current?.point ?? null, owner: current?.owner ?? null, failed: settled && (current?.failed ?? false) };
}

export function ListeningRoundPointCard({ pointId, viewerId, ownerId, fallbackText }: {
  pointId: string;
  viewerId: string;
  /** Whose position the owner row shows: your round partner's, or the Speaker's for a watcher. */
  ownerId: string | null;
  fallbackText: string | null;
}) {
  const { point, owner, failed } = useRoundPoint(pointId, viewerId, ownerId);
  if (!point) {
    if (fallbackText) {
      return <div data-testid="listening-topic-preview" className="rounded-lg border bg-white px-3 py-2 text-xs shadow-sm">{fallbackText}</div>;
    }
    // While loading, hold the card's place so the panel does not jump when it arrives; a failed read leaves nothing.
    return failed ? null : <div data-testid="listening-round-point-loading" aria-hidden="true" className="h-16 rounded-lg border bg-white/70" />;
  }
  return (
    <div data-testid="listening-round-point-card" className={HIDE_CARD_CHROME}>
      <FeedPointCard point={point} owner={owner ?? undefined} />
    </div>
  );
}
