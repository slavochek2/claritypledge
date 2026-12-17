/**
 * @file call-tile-principle.tsx
 * @description P1857 (D11, D21, D40): the opt-in word after a name. Round 3, D40 (founder: "undecided, and then opted in
 * or opted out"): every picture says "Undecided", "Opted in" with the check, or "Opted out", in plain grey (never red:
 * red is only Leave, D8). Yours is the same word on a small blue-bordered button that opens the principle, to opt in or
 * out; its reach is 44px, larger than it looks. Nothing shows until the list of answers has loaded (`state` null), so
 * nobody flashes "Undecided" on a reload. A small strip picture has no room for a word: it shows the check alone.
 */
import { Check } from 'lucide-react';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { cn } from '@/lib/utils';
import type { OptInState } from './call-stage-listening';

function Dot() {
  return (
    <span className="flex shrink-0 rounded-full bg-blue-600 p-0.5 text-white ring-1 ring-white">
      <Check size={12} strokeWidth={3} aria-hidden="true" />
    </span>
  );
}

const WORD: Record<OptInState, string> = {
  in: LISTENING_GAME_UI.optedInMark,
  out: LISTENING_GAME_UI.optedOutMark,
  undecided: LISTENING_GAME_UI.undecidedMark,
};

const MINE: Record<OptInState, string> = {
  in: LISTENING_GAME_UI.optedInMarkMine,
  out: LISTENING_GAME_UI.optedOutMarkMine,
  undecided: LISTENING_GAME_UI.notOptedInMarkMine,
};

/** The word stays whole; the name beside it is cut first (the word is `shrink-0`, the name truncates). */
function Word({ state, mine }: { state: OptInState; mine: boolean }) {
  return (
    <span
      className={cn(
        'flex h-5 items-center gap-1 whitespace-nowrap rounded-full px-1.5 text-xs leading-none',
        mine ? 'border border-blue-500 bg-neutral-900 font-semibold text-blue-300' : 'bg-black/55 font-medium text-neutral-300',
      )}
    >
      {state === 'in' && <Dot />}
      {WORD[state]}
    </span>
  );
}

export function OptInMark({ optedIn, state, small = false, onClick }: {
  optedIn: boolean;
  /** D40: the person's answer; null until the list has loaded. Omitted: read from `optedIn` (yes, or no answer). */
  state?: OptInState | null;
  small?: boolean;
  onClick: (() => void) | null;
}) {
  const s: OptInState | null = state === undefined ? (optedIn ? 'in' : 'undecided') : state;
  if (!s) return null;
  if (!onClick) {
    if (small) return s === 'in' ? <span data-testid="tile-opted-in" data-opt-in="in" role="img" aria-label={WORD.in} title={WORD.in} className="shrink-0"><Dot /></span> : null;
    return (
      <span data-testid={s === 'in' ? 'tile-opted-in' : 'tile-opt-in-word'} data-opt-in={s} role="img" aria-label={WORD[s]} title={WORD[s]} className="shrink-0">
        <Word state={s} mine={false} />
      </span>
    );
  }
  return (
    <button
      type="button"
      data-testid="tile-review-principle"
      data-opted-in={s === 'in' ? 'true' : undefined}
      data-opt-in={s}
      aria-label={MINE[s]}
      title={MINE[s]}
      onClick={onClick}
      className="relative shrink-0 rounded-full after:absolute after:-inset-3 after:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
    >
      {small && s === 'in' ? <Dot /> : <Word state={s} mine />}
    </button>
  );
}
