/**
 * @file ListeningPanelHeader.tsx
 * @description P1725 (UAT round 2) and P1767: the one header of the listening-round panel: its name, End round while
 * this person may end the round (always in this one place), and X, which goes back to chat while the round carries on.
 */
import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { LISTENING_GAME_UI } from './call-listening-copy';

export function ListeningPanelHeader({ onClose, closeLabel, end }: { onClose?: () => void; closeLabel: string; end?: ReactNode }) {
  return (
    <header data-testid="listening-panel-header" className="flex h-12 shrink-0 items-center gap-1 border-b bg-white/90 px-3">
      <span className="min-w-0 flex-1 truncate text-sm font-semibold">{LISTENING_GAME_UI.roundThreadTitle}</span>
      {end}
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
