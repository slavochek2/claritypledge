/**
 * @file RoundParts.tsx
 * @description P1857 D67 (founder: "Information at the top, action buttons at the bottom"): the two parts of a round's
 * view, on a desktop's panel and a phone's card alike. What is known fills the top and scrolls; what to do is one block at
 * the bottom edge and stays in view.
 */
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

const GAP = 'gap-3 [@media(max-height:700px)]:gap-1.5';

/** The result, then the point or story. Never less than one line of it: a window shorter than that scrolls as a whole (a phone
 *  600 px high or less gives up that line instead, so your slider always shows: round 9, D115). With
 *  nothing to say yet it takes no room from the pictures and Submit. P1857 D83: an opened point or story scrolls in here too,
 *  so what to do stays at the edge. */
export function RoundInfo({ children }: { children: ReactNode }) {
  return (
    <div data-testid="listening-round-info" className={cn('flex min-h-16 flex-1 flex-col overflow-y-auto max-lg:[@media(max-height:600px)]:min-h-0 empty:-mb-px empty:min-h-0 empty:!py-0 px-3 pb-3 pt-3 [@media(max-height:700px)]:pb-1.5 [@media(max-height:700px)]:pt-1.5 [@media(max-height:500px)]:pt-1', GAP)}>
      {children}
    </div>
  );
}

export function RoundActions({ children }: { children: ReactNode }) {
  return (
    <div data-testid="listening-round-actions" className="flex shrink-0 flex-col border-t bg-white/90 px-3 pb-2 pt-3 [@media(max-height:700px)]:pb-1 [@media(max-height:700px)]:pt-1.5">
      {children}
    </div>
  );
}
