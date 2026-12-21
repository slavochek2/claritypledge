/**
 * @file TopicOpenMark.tsx
 * @description P1857 round 7, D94 (founder: "not sure if it's intuitive"): the arrow that opens a point or story to its full
 * text says what it does, "Show all" and "Show less", in the choice, while waiting, in the round and in the notice.
 */
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { LISTENING_GAME_UI } from './call-listening-copy';

export function TopicOpenMark({ open }: { open: boolean }) {
  return (
    <span data-testid="topic-open-mark" className="ml-1 flex shrink-0 items-center gap-0.5 text-xs font-medium text-blue-700">
      {open ? LISTENING_GAME_UI.showLess : LISTENING_GAME_UI.showAll}
      <ChevronDown className={cn('h-4 w-4', open && 'rotate-180')} aria-hidden="true" />
    </span>
  );
}
