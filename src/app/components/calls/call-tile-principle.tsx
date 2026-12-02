/**
 * @file call-tile-principle.tsx
 * @description P1725 UAT 3 (founder): the principle is one labelled button, in the same place on your own tile for
 * everyone (bottom-left, above your name): blue "Review principle" before you opt in, a quiet outlined "Principle ✓"
 * after. It opens the same overlay either way (review it, or opt out).
 */
import { FileText } from 'lucide-react';
import { cn } from '@/lib/utils';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';

export function TilePrinciple({ optedIn, onClick, className }: { optedIn: boolean; onClick: () => void; className?: string }) {
  return (
    <button
      type="button"
      data-testid="tile-review-principle"
      data-opted-in={optedIn ? 'true' : undefined}
      aria-label={LISTENING_GAME_UI.reviewPrinciple}
      title={LISTENING_GAME_UI.reviewPrinciple}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className={cn(
        'z-20 inline-flex min-h-10 items-center gap-1.5 rounded-full px-3 text-xs font-semibold shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white',
        optedIn
          ? 'border border-blue-300/70 bg-neutral-900/70 text-white/90 hover:bg-neutral-800'
          : 'bg-blue-600 text-white hover:bg-blue-700',
        className,
      )}
    >
      <FileText className="h-3.5 w-3.5" aria-hidden="true" />
      {optedIn ? LISTENING_GAME_UI.principleDone : LISTENING_GAME_UI.reviewPrinciple}
    </button>
  );
}
