import type { PointPosition, PointSummary, PositionType, StoryWithAuthor } from '@/app/types';

/** What the card draws, and the vote it reports */
export interface StoryCardData {
  story: StoryWithAuthor;
  linkedPoints: PointSummary[];
  /** Position counts for each linked point - Map<pointId, Record<PositionType, number>> */
  positionCounts: Map<string, Record<PositionType, number>>;
  /** Current user positions - Map<pointId, PointPosition> */
  userPositions: Map<string, PointPosition>;
  /** Profile/story owner positions - Map<pointId, PointPosition>. Drives badges next to author name. */
  profileOwnerPositions?: Map<string, PointPosition>;
  /** Callback when user clicks a position button */
  onPositionClick?: (pointId: string, position: PositionType) => Promise<void>;
}

/** Minimal story shape needed to display a linked story card inside QuotedPoint (one definition, in LinkedStoryCard). */
export type { LinkedStory } from './LinkedStoryCard';

/** Display context for StoryCard - controls what's shown */
export type StoryCardContext = 'profile' | 'point-detail' | 'story-detail';

/** Route generator - defaults to /story/:id and /point/:id */
export interface StoryCardRoutes {
  story?: (id: string) => string;
  point?: (id: string) => string;
  profile?: (id: string) => string;
}
