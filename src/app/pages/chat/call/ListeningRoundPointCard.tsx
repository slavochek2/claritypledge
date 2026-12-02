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
import type { PointWithUserPosition } from '@/app/types';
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

/** Resolves at once in a visible tab, otherwise when the tab is next shown (metered-services rule 3). */
function whenVisible(): Promise<void> {
  if (!tabHidden()) return Promise.resolve();
  return new Promise((resolve) => {
    const onChange = () => {
      if (tabHidden()) return;
      document.removeEventListener('visibilitychange', onChange);
      resolve();
    };
    document.addEventListener('visibilitychange', onChange);
  });
}

/**
 * The point card's reads, one at a time, each only from a visible tab: the point, its position counts, your
 * position, then the owner row's. Composed from the service's single reads (what getPointWithUserPosition does in
 * one call) so a tab hidden mid-way makes no further request until it is shown again.
 */
async function readRoundPoint(pointId: string, viewerId: string, ownerId: string | null) {
  await whenVisible();
  const base = await pointsService.getPoint(pointId).catch(() => null);
  if (!base) return { point: null, owner: null };
  await whenVisible();
  const positionCounts = await pointsService.getPositionCounts(pointId);
  await whenVisible();
  const mine = await pointsService.getMyPosition(pointId, viewerId).catch(() => null);
  const totalPositions = Object.values(positionCounts).reduce((sum, n) => sum + n, 0);
  const point: PointWithUserPosition = { ...base, positionCounts, totalPositions, userPosition: mine ?? undefined };
  if (!ownerId) return { point, owner: null };
  await whenVisible();
  const rows = await pointsService.getPositionsForPoint(pointId).catch(() => []);
  const row = rows.find((r) => r.userId === ownerId);
  const owner: FeedPointCardOwner | null = row
    ? { id: ownerId, name: row.userName, avatarUrl: row.userAvatarUrl, avatarColor: row.userAvatarColor, hasPledged: row.userHasPledged, position: row.position, isAgent: false }
    : null;
  return { point, owner };
}

/**
 * Reads once per point, viewer and owner, when visible: the point with your position, and the owner row's position.
 * Keyed, so a new point (or person) reads again; a read already started is not repeated when the tab hides and returns.
 */
function useRoundPoint(pointId: string, viewerId: string, ownerId: string | null) {
  const visible = useTabVisible();
  const key = `${pointId}|${viewerId}|${ownerId ?? ''}`;
  const [read, setRead] = useState<PointRead | null>(null);
  const latest = useRef(key);
  const started = useRef<string | null>(null);
  useEffect(() => {
    latest.current = key;
    if (!visible || started.current === key) return;
    started.current = key;
    void readRoundPoint(pointId, viewerId, ownerId).then(
      ({ point, owner }) => { if (latest.current === key) setRead({ key, point, owner, failed: point === null }); },
      () => { if (latest.current === key) setRead({ key, point: null, owner: null, failed: true }); },
    );
  }, [key, visible, pointId, viewerId, ownerId]);
  const current = read?.key === key ? read : null;
  return { point: current?.point ?? null, owner: current?.owner ?? null, failed: current?.failed ?? false };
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
