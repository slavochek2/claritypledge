/**
 * @file CanvasTopicGroups.tsx
 * @description P1779: canvas points in the round picker, after the chat's own topics, under a heading per canvas (its
 * title, and its owner's name when it is not yours). Each row is the point and its box, in the canvas's own order.
 */
import { Button } from '@/components/ui/button';
import type { EligibleRoundTopic } from '@/app/data/call-listening-game';
import { LISTENING_GAME_UI } from './call-listening-copy';
import { boxTitle, canvasTopicGroups } from './canvas-topic-filter';

export function CanvasTopicGroups({ topics, viewerId, onPick, onLoadMore }: {
  topics: readonly EligibleRoundTopic[];
  viewerId: string;
  onPick: (topic: EligibleRoundTopic) => void;
  onLoadMore?: () => void;
}) {
  const groups = canvasTopicGroups(topics);
  return (
    <>
      {groups.map((g) => (
        <li key={g.canvasId} data-testid={`listening-canvas-group-${g.canvasId}`}>
          <p className="px-2.5 pb-1 pt-3 text-xs font-semibold text-muted-foreground">
            {g.title}
            {g.ownerId !== viewerId && g.ownerName ? ` · ${g.ownerName}` : ''}
          </p>
          <ul>
            {g.topics.map((t) => (
              <li key={`canvas:${t.canvas?.id}:${t.id}`}>
                <button
                  type="button"
                  data-testid={`listening-topic-point-${t.id}`}
                  onClick={() => onPick(t)}
                  className="flex min-h-11 w-full flex-col items-start rounded-lg px-2.5 py-2 text-left text-sm hover:bg-blue-50"
                >
                  <span className="line-clamp-2 min-w-0">{t.label}</span>
                  {boxTitle(t.canvas?.box) && <span className="text-xs text-muted-foreground">{boxTitle(t.canvas?.box)}</span>}
                </button>
              </li>
            ))}
          </ul>
        </li>
      ))}
      {onLoadMore && (
        <li className="flex justify-center p-2">
          <Button type="button" variant="outline" data-testid="listening-canvas-more" onClick={onLoadMore} className="min-h-10">
            {LISTENING_GAME_UI.moreCanvasPoints}
          </Button>
        </li>
      )}
    </>
  );
}
