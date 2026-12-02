/**
 * @file ListeningRoundPointCard.tsx
 * @description P1725 (UAT round 2): the point a listening round is about, drawn as the real point
 * card (FeedPointCard): your own position buttons on the card, and the round partner's position
 * in the owner row above it (the Speaker's, for a watcher), as on a profile's points. A story topic keeps a
 * one-line preview.
 */
import { useEffect, useState } from 'react';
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

/** Reads once per point and person, when visible: the point with your position, and the owner row's position. */
function useRoundPoint(pointId: string, viewerId: string, ownerId: string | null) {
  const visible = useTabVisible();
  const [point, setPoint] = useState<PointWithUserPosition | null>(null);
  const [owner, setOwner] = useState<FeedPointCardOwner | null>(null);
  const [failed, setFailed] = useState(false);
  const loaded = point !== null || failed;
  useEffect(() => {
    if (!visible || loaded) return;
    let live = true;
    void pointsService.getPointWithUserPosition(pointId, viewerId).then(
      (p) => { if (live) { setPoint(p ?? null); if (!p) setFailed(true); } },
      () => { if (live) setFailed(true); },
    );
    if (ownerId) {
      void pointsService.getPositionsForPoint(pointId).then((rows) => {
        const row = rows.find((r) => r.userId === ownerId);
        if (live) setOwner(row ? { id: ownerId, name: row.userName, avatarUrl: row.userAvatarUrl, avatarColor: row.userAvatarColor, hasPledged: row.userHasPledged, position: row.position, isAgent: false } : null);
      }, () => undefined);
    }
    return () => { live = false; };
  }, [pointId, viewerId, ownerId, visible, loaded]);
  return { point, owner, failed };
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
