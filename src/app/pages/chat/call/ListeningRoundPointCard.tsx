/**
 * @file ListeningRoundPointCard.tsx
 * @description P1725 (UAT round 2): the point a listening round is about, drawn as the real point
 * card (FeedPointCard): your own position buttons on the card, and the round partner's position
 * in the owner row above it, as on a profile's points. A story topic keeps a one-line preview.
 */
import { useEffect, useState } from 'react';
import { FeedPointCard, type FeedPointCardOwner } from '@/app/components/feed/feed-point-card';
import { pointsService } from '@/app/data/points-service';
import type { PointWithUserPosition } from '@/app/types';
import { HIDE_CARD_CHROME } from '../AttachmentCard';

function useRoundPoint(pointId: string, viewerId: string, partnerId: string | null) {
  const [point, setPoint] = useState<PointWithUserPosition | null>(null);
  const [owner, setOwner] = useState<FeedPointCardOwner | null>(null);
  useEffect(() => {
    let live = true;
    void pointsService.getPointWithUserPosition(pointId, viewerId).then((p) => { if (live) setPoint(p ?? null); }, () => undefined);
    if (partnerId) {
      void pointsService.getPositionsForPoint(pointId).then((rows) => {
        const row = rows.find((r) => r.userId === partnerId);
        if (live) setOwner(row ? { id: partnerId, name: row.userName, avatarUrl: row.userAvatarUrl, avatarColor: row.userAvatarColor, hasPledged: row.userHasPledged, position: row.position, isAgent: false } : null);
      }, () => undefined);
    }
    return () => { live = false; };
  }, [pointId, viewerId, partnerId]);
  return { point, owner };
}

export function ListeningRoundPointCard({ pointId, viewerId, partnerId, fallbackText }: {
  pointId: string;
  viewerId: string;
  partnerId: string | null;
  fallbackText: string | null;
}) {
  const { point, owner } = useRoundPoint(pointId, viewerId, partnerId);
  if (!point) {
    return fallbackText ? (
      <div data-testid="listening-topic-preview" className="rounded-lg border bg-white px-3 py-2 text-xs shadow-sm">{fallbackText}</div>
    ) : null;
  }
  return (
    <div data-testid="listening-round-point-card" className={HIDE_CARD_CHROME}>
      <FeedPointCard point={point} owner={owner ?? undefined} />
    </div>
  );
}
