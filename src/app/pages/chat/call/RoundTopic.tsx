/**
 * @file RoundTopic.tsx
 * @description The round's point or story. Where there is little room (a phone, or a short window) it is one
 * line that opens on a tap, so it does not push the round down (founder, P1767). P1857 D83: it opens to its whole text in
 * every step, and stays open or closed as it was left when the step changes (use-topic-open.ts).
 */
import { useId } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { ListeningRound } from '@/app/data/call-listening-game';
import type { RoundTopicPreview } from '@/app/data/call-listening-topics';
import { ListeningRoundPointCard } from './ListeningRoundPointCard';
import { ListeningRoundStoryCard } from './ListeningRoundStoryCard';
import { CanvasRoundPointCard } from './CanvasRoundPointCard';
import { CanvasSourceLine } from './CanvasSourceLine';
import { roundPointOwnerId } from './listening-round-point-owner';
import { keptTopicText } from './round-topics';
import { useTopicOpen } from './use-topic-open';

type TopicPreview = RoundTopicPreview | null;

function KindLabel({ kind }: { kind: 'point' | 'story' }) {
  return <span className="mr-1.5 shrink-0 rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-blue-700">{kind}</span>;
}

/** The round's point or story as its card: a canvas point through its canvas (P1779), a point, a story, or the words alone. */
export function RoundTopicCard({ round, viewerId, topicPreview, kind, text }: { round: ListeningRound; viewerId: string; topicPreview: TopicPreview; kind: 'point' | 'story'; text: string | null }) {
  if (round.pointId && topicPreview?.canvas) {
    // P1779 founder UAT: a canvas point is the standard card with working position buttons for either player,
    // under one line naming its canvas, version and box (a tap opens the canvas).
    return (
      <div className="flex flex-col gap-1">
        <CanvasSourceLine source={topicPreview.canvas} />
        <CanvasRoundPointCard
          key={round.pointId}
          point={{ id: round.pointId, text: topicPreview.text, visibility: topicPreview.canvas.visibility ?? 'private', canvas: topicPreview.canvas, position: topicPreview.canvas.position }}
          viewerId={viewerId}
        />
      </div>
    );
  }
  if (round.pointId) return <ListeningRoundPointCard pointId={round.pointId} viewerId={viewerId} ownerId={roundPointOwnerId(round, viewerId)} fallbackText={text} />;
  if (round.storyId) return <ListeningRoundStoryCard storyId={round.storyId} viewerId={viewerId} fallbackText={text} />;
  return (
    <div data-testid="listening-topic-preview" className="rounded-lg border bg-white px-3 py-2 text-xs shadow-sm">
      <KindLabel kind={kind} />
      <span className="break-words text-foreground">{text}</span>
    </div>
  );
}

export function RoundTopic({ round, viewerId, topicPreview }: { round: ListeningRound; viewerId: string; topicPreview: TopicPreview }) {
  const bodyId = useId();
  const kind = round.pointId ? 'point' : round.storyId ? 'story' : topicPreview?.kind;
  const [open, toggle] = useTopicOpen(kind ?? 'point', round.pointId ?? round.storyId ?? round.id);
  if (!kind) return null;
  // The Speaker picked it from their list a moment ago: its words are known before the round's own preview arrives.
  const text = topicPreview?.text ?? keptTopicText(viewerId, kind, round.pointId ?? round.storyId ?? '');
  // A story with an id is read by its card, so a watcher with no preview text yet still gets it; a story known only by a preview needs the words.
  if (kind === 'story' && !text && !round.storyId) return null;
  return (
    <div className="shrink-0" data-testid="listening-round-topic" data-topic-open={open ? '' : undefined}>
      <button
        type="button"
        data-testid="listening-topic-line"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={toggle}
        className="flex min-h-10 w-full items-center rounded-lg border bg-white px-3 text-left text-sm shadow-sm lg:hidden [@media(max-height:700px)]:flex"
      >
        <KindLabel kind={kind} />
        <span className="min-w-0 flex-1 truncate text-foreground">{text ?? ''}</span>
        <ChevronDown className={cn('ml-1 h-4 w-4 shrink-0 text-muted-foreground', open && 'rotate-180')} aria-hidden="true" />
      </button>
      <div id={bodyId} className={open ? 'max-lg:mt-2 [@media(max-height:700px)]:mt-2' : 'max-lg:hidden [@media(max-height:700px)]:hidden'}>
        <RoundTopicCard round={round} viewerId={viewerId} topicPreview={topicPreview} kind={kind} text={text} />
      </div>
    </div>
  );
}
