/**
 * @file CanvasRoundPointCard.tsx
 * @description P1779 founder UAT: a canvas point in a listening round is the standard point card (FeedPointCard),
 * as on the canvas page, for whoever can open the canvas: the Speaker asked for a position before the round, and
 * either player during it. The position buttons write through the canvas's own checked write (the ordinary point
 * reads and writes do not admit someone the canvas was only shared with).
 */
import { useLanguage } from '@/i18n/use-language';
import { useRef } from 'react';
import { canvasService } from '@/app/data/canvas-service';
import { FeedPointCard, type FeedPointCardCanvas } from '@/app/components/feed/feed-point-card';
import type { PointWithUserPosition, PositionType } from '@/app/types';
import { HIDE_CARD_CHROME } from '../AttachmentCard';
import { EVERY_WORD } from './use-topic-open';

/** The card shows three lines of a long point, as the round's own card does. */
const THREE_LINES = `[&_[class*=line-clamp-]]:line-clamp-3 ${EVERY_WORD}`;

export interface CanvasRoundPoint {
  id: string;
  text: string;
  visibility: 'public' | 'private';
  canvas: { ownerId: string; name: string; ownerName: string };
  /** the viewer's position, if they hold one */
  position: PositionType | null;
}

function asCardPoint(p: CanvasRoundPoint, viewerId: string): PointWithUserPosition {
  const now = '';
  return {
    id: p.id,
    statement: p.text,
    firstValidatorId: p.canvas.ownerId,
    createdAt: now,
    updatedAt: now,
    tags: [],
    systemTags: [],
    visibility: p.visibility,
    creatorName: p.canvas.ownerName,
    creatorSlug: '',
    positionCounts: { strongly_disagree: 0, disagree: 0, somewhat_disagree: 0, unsure: 0, somewhat_agree: 0, agree: 0, strongly_agree: 0 },
    totalPositions: 0,
    userPosition: p.position
      ? { id: `${p.id}:${viewerId}`, pointId: p.id, userId: viewerId, position: p.position, createdAt: now, updatedAt: now }
      : undefined,
  };
}

export function CanvasRoundPointCard({ point, viewerId, onChange }: { point: CanvasRoundPoint; viewerId: string; onChange?: (position: PositionType | null) => void }) {
  useLanguage();
  // The card reports "saved" after a failed write too (the canvas page re-reads); tell the round only of a real one,
  // and which: the position now held, or null once it is cleared (review rounds 1 and 2).
  const landed = useRef<{ position: PositionType | null } | null>(null);
  const { ownerId, name } = point.canvas;
  const bindings: FeedPointCardCanvas = {
    setPosition: async (position) => {
      landed.current = null;
      await canvasService.setPosition(ownerId, name, point.id, position);
      landed.current = { position };
    },
    removePosition: async () => {
      landed.current = null;
      await canvasService.removePosition(ownerId, name, point.id);
      landed.current = { position: null };
    },
    reader: ownerId !== viewerId,
    sharedLabel: null,
    noAddStory: true,
    ownStoryAdded: true,
  };
  return (
    <div data-testid="listening-canvas-round-point-card" className={`${HIDE_CARD_CHROME} ${THREE_LINES}`}>
      <FeedPointCard point={asCardPoint(point, viewerId)} canvas={bindings} spread={false} decideOnly onPositionSaved={() => { const l = landed.current; landed.current = null; if (l) onChange?.(l.position); }} />
    </div>
  );
}
