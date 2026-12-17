/**
 * @file call-tile-principle.tsx
 * @description P1857 (D11): the opt-in mark after a name. Others show a check once they opted in. Yours is always a
 * button that opens the principle, to opt in or out; its reach is 44px, larger than it looks. Round 2, D21: while you
 * have not opted in, yours is the word "Opt in" on a small blue-bordered button, never a red ✗ (red is only Leave, D8).
 */
import { Check } from 'lucide-react';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';

function Dot() {
  return (
    <span className="flex rounded-full bg-blue-600 p-0.5 text-white ring-1 ring-white">
      <Check size={12} strokeWidth={3} aria-hidden="true" />
    </span>
  );
}

/** D21: the word stays whole; the name beside it is cut first (it is `shrink-0`, the name truncates). */
function OptInWord() {
  return <span className="flex h-5 items-center whitespace-nowrap rounded-full border border-blue-500 bg-neutral-900 px-2 text-xs font-semibold leading-none text-blue-300">{LISTENING_GAME_UI.optInMark}</span>;
}

export function OptInMark({ optedIn, onClick }: { optedIn: boolean; onClick: (() => void) | null }) {
  if (!onClick) {
    return optedIn ? <span data-testid="tile-opted-in" role="img" aria-label={LISTENING_GAME_UI.optedInMark} title={LISTENING_GAME_UI.optedInMark} className="shrink-0"><Dot /></span> : null;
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
      {optedIn ? <Dot /> : <OptInWord />}
    </button>
  );
}
