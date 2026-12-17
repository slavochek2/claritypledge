/**
 * @file ListeningPanelHeader.tsx
 * @description P1725 (UAT round 2) and P1767: the one header of the listening-round panel: its name, End round while
 * this person may end the round (always in this one place), and X, which goes back to chat while the round carries on.
 */
import type { ReactNode } from 'react';
import { ChevronDown, MessageSquare, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { LISTENING_GAME_UI } from './call-listening-copy';
import { SECONDARY_PILL_COLOURS } from '@/app/components/canvas/canvas-pill-styles';

export function ListeningPanelHeader({ onClose, onChat, closeLabel, end, onFold, foldHidden }: {
  onClose?: () => void;
  /** P1857 D27: in a call's side panel the way to the chat is its own button; × then closes the panel. */
  onChat?: () => void;
  closeLabel: string;
  end?: ReactNode;
  /** On a phone the round stands in a card that folds to one line (P1857). */
  onFold?: () => void;
  /** Out of reach, but its place is kept: End round must not move under the finger that pressed it (P1767). */
  foldHidden?: boolean;
}) {
  return (
    <header data-testid="listening-panel-header" className="flex h-12 shrink-0 items-center gap-1 border-b bg-white/90 px-3">
      <span className="min-w-0 flex-1 truncate text-sm font-semibold">{LISTENING_GAME_UI.roundThreadTitle}</span>
      {onChat && (
        <button type="button" data-testid="listening-panel-chat" onClick={onChat} className={cn('inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', SECONDARY_PILL_COLOURS)}>
          <MessageSquare className="h-4 w-4" aria-hidden="true" />{LISTENING_GAME_UI.backToChat}
        </button>
      )}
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
