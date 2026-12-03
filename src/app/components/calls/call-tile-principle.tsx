/**
 * @file call-tile-principle.tsx
 * @description P1725 UAT 3 (founder): the principle is one labelled button, in the same place on your own tile for
 * everyone (bottom-left, above your name): blue "Review principle" before you opt in, a quiet outlined "Principle ✓"
 * after. It opens the same overlay either way (review it, or opt out). It sits inside the tile's size container, so a
 * short tile (a phone grid) shows it as a 40px icon in the same place, clear of the avatar (the label is its name).
 */
import { Check, FileText } from 'lucide-react';
import { cn } from '@/lib/utils';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';

export function TilePrinciple({ optedIn, onClick, className }: { optedIn: boolean; onClick: () => void; className?: string }) {
  return (
    <button
      type="button"
      data-testid="tile-review-principle"
      data-opted-in={optedIn ? 'true' : undefined}
      title={LISTENING_GAME_UI.reviewPrinciple}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className={cn(
        // Visual QA (phones): on a short tile the label would cover the avatar and the name, so it becomes a 40px round
        // icon button; the label stays its accessible name (sr-only), and shows again once the tile is tall enough.
        'z-20 inline-flex min-h-10 min-w-10 items-center justify-center gap-1.5 rounded-full text-xs font-semibold shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white [@container_(min-height:150px)]:px-3',
        optedIn
          ? 'border border-blue-300/70 bg-neutral-900/70 text-white/90 hover:bg-neutral-800'
          : 'bg-blue-600 text-white hover:bg-blue-700',
        className,
      )}
    >
      <FileText className="h-3.5 w-3.5" aria-hidden="true" />
      {/* Review round 28 (Codex): as an icon, opted in still shows its check (the label carries one when shown). */}
      {optedIn && <Check className="-ml-1 h-3 w-3 [@container_(min-height:150px)]:hidden" aria-hidden="true" />}
      <span className="sr-only [@container_(min-height:150px)]:not-sr-only">
        {optedIn ? LISTENING_GAME_UI.principleDone : LISTENING_GAME_UI.reviewPrinciple}
      </span>
    </button>
  );
}
