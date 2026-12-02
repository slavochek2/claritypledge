/**
 * @file ListeningPanelHeader.tsx
 * @description P1725 (UAT round 2): the one header of the listening-round panel: its name and X.
 * No Back, Cancel or End here: the strap on your card cancels or ends, and X goes back to chat
 * while the round carries on.
 */
import { X } from 'lucide-react';
import { LISTENING_GAME_UI } from './call-listening-copy';

export function ListeningPanelHeader({ onClose, closeLabel }: { onClose: () => void; closeLabel: string }) {
  return (
    <header data-testid="listening-panel-header" className="flex h-12 shrink-0 items-center justify-between gap-2 border-b bg-white/90 px-3">
      <span className="truncate text-sm font-semibold">{LISTENING_GAME_UI.roundThreadTitle}</span>
      <button
        type="button"
        data-testid="listening-panel-close"
        aria-label={closeLabel}
        title={closeLabel}
        onClick={onClose}
        className="inline-flex h-10 w-10 items-center justify-center rounded-full text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <X className="h-5 w-5" aria-hidden="true" />
      </button>
    </header>
  );
}
