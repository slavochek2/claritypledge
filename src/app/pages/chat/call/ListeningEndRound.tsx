/**
 * @file ListeningEndRound.tsx
 * @description Ending a round (P1725 UAT 3, P1767): one button at the panel's bottom edge (P1857, D53), and the question
 * it asks, laid over the panel's content right above the button so nothing moves. The Speaker may end at any time, and so
 * may the Listener (P1857, D8), a host always. From the 10/10 view it does not ask.
 */
import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { LISTENING_GAME_UI } from './call-listening-copy';

/** `main`: filled, at 10/10, where ending is the next step and asks nothing (P1857, D8, D53). One button in one place, so
 *  nothing moves when it turns; its test id says which of the two it is. */
export function EndRoundButton({ asking, busy, main = false, onClick }: { asking: boolean; busy: boolean; main?: boolean; onClick: () => void }) {
  return (
    <Button type="button" variant={main ? 'default' : 'outline'} size="sm" className="h-11 w-full text-base [@media(max-height:700px)]:h-10" disabled={busy} aria-expanded={asking} onClick={onClick} data-testid={main ? 'listening-end-round-main' : 'listening-end-round-button'}>
      {LISTENING_GAME_UI.endRound}
    </Button>
  );
}

/** Lies over the panel's content, right above End round, and scrolls by itself, so both answers stay reachable in a short
 *  drawer. */
export function EndRoundQuestion({ busy, onDismiss, onConfirm }: { busy: boolean; onDismiss: () => void; onConfirm: () => void }) {
  useEscapeKeepsGoing(onDismiss);
  return (
    // mt-auto, not justify-end: a question taller than a short panel still scrolls to its top.
    <div className="absolute inset-0 z-20 flex flex-col overflow-y-auto bg-slate-900/20 p-2">
      <div role="group" aria-label={LISTENING_GAME_UI.endRoundConfirm} data-testid="listening-end-confirm" className="mt-auto rounded-lg border bg-white p-3 shadow-lg">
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
