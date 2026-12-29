/**
 * @file CanvasTopicGroups.tsx
 * @description P1779: canvas points in the round picker, after the chat's own topics, under a heading per canvas (its
 * title, and its owner's name when it is not yours). Each row is the point and its box, in the canvas's own order.
 * P1857 round 7, D94: each canvas is folded until its heading is pressed; while a search is typed every canvas with a hit
 * is open (the list holds only hits then).
 */
import { useLanguage } from '@/i18n/use-language';
import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { EligibleRoundTopic } from '@/app/data/call-listening-game';
import { LISTENING_GAME_UI } from './call-listening-copy';
import { boxTitle, canvasTopicGroups, type CanvasGroup } from './canvas-topic-filter';

function CanvasGroupItem({ group: g, viewerId, open, onToggle, onPick }: {
  group: CanvasGroup; viewerId: string; open: boolean; onToggle: () => void; onPick: (topic: EligibleRoundTopic) => void;
}) {
  const listId = `listening-canvas-points-${g.canvasId}`;
  return (
    <li data-testid={`listening-canvas-group-${g.canvasId}`}>
      <button
        type="button"
        data-testid={`listening-canvas-heading-${g.canvasId}`}
        aria-expanded={open}
        aria-controls={listId}
        onClick={onToggle}
        className="flex min-h-10 w-full items-center gap-1 rounded-lg px-2.5 text-left text-xs font-semibold text-muted-foreground hover:bg-blue-50"
      >
        <span className="min-w-0 flex-1 truncate">
          {g.title}
          {g.ownerId !== viewerId && g.ownerName ? ` · ${g.ownerName}` : ''}
        </span>
        <ChevronDown className={cn('h-4 w-4 shrink-0', open && 'rotate-180')} aria-hidden="true" />
      </button>
      <ul id={listId} hidden={!open}>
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
  );
}

export function CanvasTopicGroups({ topics, viewerId, onPick, onLoadMore, searching = false }: {
  topics: readonly EligibleRoundTopic[];
  viewerId: string;
  onPick: (topic: EligibleRoundTopic) => void;
  onLoadMore?: () => void;
  /** A search is typed: every canvas listed holds a hit, so each is open. */
  searching?: boolean;
}) {
  useLanguage();
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = (id: string) => setOpened((was) => {
    const next = new Set(was);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  return (
    <>
      {canvasTopicGroups(topics).map((g) => (
        <CanvasGroupItem key={g.canvasId} group={g} viewerId={viewerId} open={searching || opened.has(g.canvasId)} onToggle={() => toggle(g.canvasId)} onPick={onPick} />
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
