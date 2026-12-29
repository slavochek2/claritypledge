/**
 * @file call-tile-principle.tsx
 * @description P1857 (D11, D21, D40): the opt-in word after a name. Round 3, D40 (founder: "undecided, and then opted in
 * or opted out"): every picture says "Undecided", "Opted in" or "Opted out", in plain grey (never red: red is only Leave,
 * D8). Round 8, D106: each has its icon before the word (the check, a question mark, an X). Yours is a button that opens the
 * principle, to opt in or out; its reach is 44px, larger than it looks. Round 11, D121: until you have opted in it reads
 * "Undecided" (or "Opted out") in the same grey as everyone's, and only your "Opted in" is blue-bordered. Nothing shows until the list of answers has loaded (`state` null), so nobody flashes "Undecided" on a reload.
 * A small picture has no room for a word: someone else's shows the icon alone.
 */
import { copyOf } from '@/i18n/copy';
import { useLanguage } from '@/i18n/use-language';
import { Check, CircleHelp, X } from 'lucide-react';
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

const WORD = copyOf((): Record<OptInState, string> => ({
  in: LISTENING_GAME_UI.optedInMark,
  out: LISTENING_GAME_UI.optedOutMark,
  undecided: LISTENING_GAME_UI.undecidedMark,
}));

/** D106: the mark's icon, in the quiet colour of its word; opted in keeps the blue dot. */
function Icon({ state }: { state: OptInState }) {
  if (state === 'in') return <Dot />;
  const Glyph = state === 'out' ? X : CircleHelp;
  return <Glyph size={12} strokeWidth={2.5} className="shrink-0" aria-hidden="true" />;
}

const MINE = copyOf((): Record<OptInState, string> => ({
  in: LISTENING_GAME_UI.optedInMarkMine,
  out: LISTENING_GAME_UI.optedOutMarkMine,
  undecided: LISTENING_GAME_UI.notOptedInMarkMine,
}));

/** The word stays whole; the name beside it is cut first (the word is `shrink-0`, the name truncates). */
function Word({ state, mine, small = false }: { state: OptInState; mine: boolean; small?: boolean }) {
  useLanguage();
  return (
    <span
      className={cn(
        'flex items-center whitespace-nowrap rounded-full leading-none',
        small ? 'h-4 gap-0.5 px-1 text-[10px]' : 'h-5 gap-1 px-1.5 text-xs',
        mine && state === 'in' ? 'border border-blue-500 bg-neutral-900 font-semibold text-blue-300' : 'bg-black/55 font-medium text-neutral-300',
      )}
    >
      <Icon state={state} />
      {/* A phone's strip (56 px wide) has no room for the word: its icon alone, the button named in full. */}
      <span className={small ? '[@container(max-width:62px)]:hidden' : undefined}>{WORD[state]}</span>
    </span>
  );
}

export function OptInMark({ optedIn, state, small = false, checkOnly = false, onClick }: {
  optedIn: boolean;
  /** D40: the person's answer; null until the list has loaded. Omitted: read from `optedIn` (yes, or no answer). */
  state?: OptInState | null;
  small?: boolean;
  /** D87: an opted-in person's mark is the check alone, with its word kept as the accessible label. */
  checkOnly?: boolean;
  onClick: (() => void) | null;
}) {
  useLanguage();
  const s: OptInState | null = state === undefined ? (optedIn ? 'in' : 'undecided') : state;
  if (!s) return null;
  const checkAlone = s === 'in' && (small || checkOnly);
  if (!onClick) {
    return (
      <span data-testid={s === 'in' ? 'tile-opted-in' : 'tile-opt-in-word'} data-opt-in={s} role="img" aria-label={WORD[s]} title={WORD[s]} className="shrink-0">
        {checkAlone ? <Dot /> : small
          ? <span className="flex rounded-full bg-black/55 p-0.5 text-neutral-300"><Icon state={s} /></span>
          : <Word state={s} mine={false} />}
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
      {checkAlone ? <Dot /> : <Word state={s} mine small={small} />}
    </button>
  );
}
