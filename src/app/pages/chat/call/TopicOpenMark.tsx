/**
 * @file TopicOpenMark.tsx
 * @description P1857 round 7, D94 (founder: "not sure if it's intuitive"): the arrow that opens a point or story to its full
 * text says what it does, "Show all" and "Show less", in the choice, while waiting and in the round. Round 8, D107: in the
 * request notice none of the text shows yet, so the closed mark is given its own words ("See the point").
 */
import { useLanguage } from '@/i18n/use-language';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { LISTENING_GAME_UI } from './call-listening-copy';

/** `closedWord`: the mark is the whole control and says this while closed (D107); it is then the control's size. */
export function TopicOpenMark({ open, closedWord }: { open: boolean; closedWord?: string }) {
  useLanguage();
  return (
    <span data-testid="topic-open-mark" className={cn('flex shrink-0 items-center gap-0.5 font-medium text-blue-700', closedWord ? 'text-sm' : 'ml-1 text-xs')}>
      {open ? LISTENING_GAME_UI.showLess : closedWord ?? LISTENING_GAME_UI.showAll}
      <ChevronDown className={cn('h-4 w-4', open && 'rotate-180')} aria-hidden="true" />
    </span>
  );
}
