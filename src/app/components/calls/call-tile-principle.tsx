/**
 * @file call-tile-principle.tsx
 * @description P1857 (D11): the opt-in mark after a name. Others show a check once they opted in. Yours is always a
 * button that opens the principle, to opt in or out; its reach is 44px, larger than it looks.
 */
import { Check, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';

function Dot({ optedIn }: { optedIn: boolean }) {
  const Icon = optedIn ? Check : X;
  return (
    <span className={cn('flex rounded-full p-0.5 text-white ring-1 ring-white', optedIn ? 'bg-blue-600' : 'bg-red-600')}>
      <Icon size={12} strokeWidth={3} aria-hidden="true" />
    </span>
  );
}

export function OptInMark({ optedIn, onClick }: { optedIn: boolean; onClick: (() => void) | null }) {
  if (!onClick) {
    return optedIn ? <span data-testid="tile-opted-in" role="img" aria-label={LISTENING_GAME_UI.optedInMark} title={LISTENING_GAME_UI.optedInMark} className="shrink-0"><Dot optedIn /></span> : null;
  }
  const label = optedIn ? LISTENING_GAME_UI.optedInMarkMine : LISTENING_GAME_UI.notOptedInMarkMine;
  return (
    <button
      type="button"
      data-testid="tile-review-principle"
      data-opted-in={optedIn ? 'true' : undefined}
      aria-label={label}
      title={label}
      onClick={onClick}
      className="relative shrink-0 rounded-full after:absolute after:-inset-3 after:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
    >
      <Dot optedIn={optedIn} />
    </button>
  );
}
