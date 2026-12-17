/**
 * @file ListeningPanelHeader.tsx
 * @description P1725 (UAT round 2) and P1767: the one header of the listening-round panel: its name, End round while
 * this person may end the round (on a phone; a desktop call's panel keeps it at its bottom edge, P1857 D42), and X, which
 * goes back to chat while the round carries on. In a call's side panel (D27) × closes the panel, and D42's back arrow
 * with "Back" shows the chat (founder: "chat has to be a back button").
 */
import type { ReactNode } from 'react';
import { ArrowLeft, ChevronDown, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { LISTENING_GAME_UI } from './call-listening-copy';
import { FOCUS_RING, HOVER } from '../chat-kit';

export function ListeningPanelHeader({ onClose, onChat, closeLabel, end, onFold, foldHidden }: {
  onClose?: () => void;
  /** P1857 D27, D42: in a call's side panel the way to the chat is a back arrow with "Back"; × then closes the panel. */
  onChat?: () => void;
  closeLabel: string;
  end?: ReactNode;
  /** On a phone the round stands in a card that folds to one line (P1857). */
  onFold?: () => void;
  /** Out of reach, but its place is kept: End round must not move under the finger that pressed it (P1767). */
  foldHidden?: boolean;
}) {
  return (
    <header data-testid="listening-panel-header" className={cn('flex h-12 shrink-0 items-center gap-1 border-b bg-white/90', onChat ? 'pl-1 pr-3' : 'px-3')}>
      {onChat && (
        <button type="button" data-testid="listening-panel-chat" aria-label={LISTENING_GAME_UI.roundBackLabel} onClick={onChat} className={cn('inline-flex h-10 shrink-0 items-center gap-1 rounded-lg px-2 text-sm font-medium text-foreground', HOVER, FOCUS_RING)}>
          <ArrowLeft className="h-5 w-5" aria-hidden="true" />{LISTENING_GAME_UI.roundBack}
        </button>
      )}
      <span className="min-w-0 flex-1 truncate text-sm font-semibold">{LISTENING_GAME_UI.roundThreadTitle}</span>
      {end}
      {onFold && (
        <button
          type="button"
          data-testid="round-fold"
          aria-label={LISTENING_GAME_UI.foldRound}
          title={LISTENING_GAME_UI.foldRound}
          onClick={onFold}
          className={cn('-mr-1.5 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', foldHidden && 'invisible')}
        >
          <ChevronDown className="h-5 w-5" aria-hidden="true" />
        </button>
      )}
      {onClose && (
        <button
          type="button"
          data-testid="listening-panel-close"
          aria-label={closeLabel}
          title={closeLabel}
          onClick={onClose}
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      )}
    </header>
  );
}
