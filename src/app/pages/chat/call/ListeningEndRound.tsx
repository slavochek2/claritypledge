/**
 * @file ListeningEndRound.tsx
 * @description Ending a round (P1725 UAT 3, P1767): one button in the panel's header, and the question it asks, laid over
 * the panel's content right under the header so nothing moves. The Speaker may end at any time, the Listener once they
 * have answered, a host always. Pulling your strap down asks the same question here. From the 10/10 view neither asks.
 */
import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { LISTENING_GAME_UI } from './call-listening-copy';

/** `main`: filled, for the 10/10 view of a phone held sideways, where ending is the main action but has room only here. */
export function EndRoundButton({ asking, busy, main = false, onClick }: { asking: boolean; busy: boolean; main?: boolean; onClick: () => void }) {
  return (
    <Button type="button" variant={main ? 'default' : 'outline'} size="sm" className="min-h-10 shrink-0" disabled={busy} aria-expanded={asking} onClick={onClick} data-testid="listening-end-round-button">
      {LISTENING_GAME_UI.endRound}
    </Button>
  );
}

/** Lies over the panel's content and scrolls by itself, so both answers stay reachable in a short drawer. */
export function EndRoundQuestion({ busy, onDismiss, onConfirm }: { busy: boolean; onDismiss: () => void; onConfirm: () => void }) {
  useEscapeKeepsGoing(onDismiss);
  return (
    <div className="absolute inset-0 z-20 overflow-y-auto bg-slate-900/20 p-2">
      <div role="group" aria-label={LISTENING_GAME_UI.endRoundConfirm} data-testid="listening-end-confirm" className="rounded-lg border bg-white p-3 shadow-lg">
        <p className="text-sm font-medium text-foreground">{LISTENING_GAME_UI.endRoundConfirm}</p>
        {/* Design system rule 7 (review rounds 28, 29): the main action filled, backing out ghost, stacked with the main
            action on top. One column at every width (the panel is narrow), so reading, visual and Tab order agree. */}
        <div className="mt-2 flex flex-col gap-2">
          <Button type="button" size="sm" className="min-h-10" disabled={busy} onClick={onConfirm} data-testid="listening-end-confirm-yes">
            {LISTENING_GAME_UI.endRound}
          </Button>
          <Button type="button" size="sm" variant="ghost" className="min-h-10 text-muted-foreground" onClick={onDismiss} data-testid="listening-end-confirm-no">
            {LISTENING_GAME_UI.keepGoing}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Escape answers the question, wherever the focus is. Handled on the document, before the call's own Escape on the window,
 *  which minimises the call unless the key was already handled. */
function useEscapeKeepsGoing(onDismiss: () => void) {
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      dismiss.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
}
