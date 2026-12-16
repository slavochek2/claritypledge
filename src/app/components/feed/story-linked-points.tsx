/**
 * @file story-linked-points.tsx
 * @description The points a story argues, opened under its footer's `N points` expander: one `QuotedPointCard` per point on a thread line, in the
 * body-column indent. Shared by the list story card (feed, stake, profile, chat) and the Mirror's draft story card (P1632), so the expansion looks
 * and works the same everywhere.
 */
import { QuotedPointCard } from '@/app/components/shared/quoted-point-card';
import { ThreadLineGroup, ThreadLineItem } from '@/app/components/shared';
import type { Position } from '@/app/components/shared/prototype-types';
import type { PointSummary } from '@/app/types';
import type { StoryPointsAuthor } from './story-points-author';

export function StoryLinkedPoints({ points, author, currentUserId, onPositionSelect }: {
  points: PointSummary[];
  author: StoryPointsAuthor;
  currentUserId?: string;
  onPositionSelect?: (pointId: string, position: Position) => Promise<boolean | undefined>;
}) {
  return (
    /* The expanded points keep the body-column indent (16 + 52 = the old 68px). */
    <div className="sm:pl-[52px]" data-testid="story-linked-points">
      <ThreadLineGroup>
        {points.map((point, index) => (
          <ThreadLineItem key={point.id} isLast={index === points.length - 1}>
            <QuotedPointCard
              point={point}
              authorId={author.id}
              authorName={author.name}
              authorAvatarUrl={author.avatarUrl}
              authorAvatarColor={author.avatarColor}
              authorEarCount={author.earsCount}
              authorHasPledged={author.hasPledged}
              currentUserId={currentUserId}
              onPositionSelect={onPositionSelect ? (pos) => onPositionSelect(point.id, pos) : undefined}
              /* P1424: on a list card the point opens only via its own `Details →`. */
              openViaDetails
            />
          </ThreadLineItem>
        ))}
      </ThreadLineGroup>
    </div>
  );
}
