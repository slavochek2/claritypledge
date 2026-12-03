/**
 * @file ListeningEndRound.tsx
 * @description P1725 UAT 3 (founder): ending a round is a visible control (not hover-only) and asks for confirmation.
 * The Speaker may end at any time, the Listener once they have answered, a host always. Pulling your strap down asks
 * the same question here (the panel opens on it), so every way to end goes through one confirmation.
 */
import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { LISTENING_GAME_UI } from './call-listening-copy';

export function EndRoundControl({ asking, busy, hideIdle = false, onAsk, onDismiss, onConfirm }: {
  asking: boolean;
  busy: boolean;
  /** The 10/10 view carries its own End round button: no second one under it. */
  hideIdle?: boolean;
  onAsk: () => void;
  onDismiss: () => void;
  onConfirm: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const wasAsking = useRef(asking);
  // Review (Codex): the question replaces the button that was focused, and its answer removes itself. Focus moves to the
  // safe answer when the question opens and back to End round when it closes, but only from inside this control, so a
  // question opened by pulling the strap on a tile does not take focus away from the call.
  useEffect(() => {
    const was = wasAsking.current;
    wasAsking.current = asking;
    if (was === asking) return;
    const active = document.activeElement;
    const ours = !active || active === document.body || Boolean(root.current?.contains(active));
    if (!ours) return;
    const target = asking ? '[data-testid="listening-end-confirm-no"]' : '[data-testid="listening-end-round-button"]';
    root.current?.querySelector<HTMLElement>(target)?.focus();
  }, [asking]);
  return <div ref={root} className="contents">{renderEndRound({ asking, busy, hideIdle, onAsk, onDismiss, onConfirm })}</div>;
}

function renderEndRound({ asking, busy, hideIdle, onAsk, onDismiss, onConfirm }: {
  asking: boolean;
  busy: boolean;
  hideIdle: boolean;
  onAsk: () => void;
  onDismiss: () => void;
  onConfirm: () => void;
}) {
  if (asking) {
    return (
      <div role="group" aria-label={LISTENING_GAME_UI.endRoundConfirm} data-testid="listening-end-confirm" className="shrink-0 rounded-lg border bg-white p-3 shadow-sm">
        <p className="text-sm font-medium text-foreground">{LISTENING_GAME_UI.endRoundConfirm}</p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" className="min-h-10" disabled={busy} onClick={onConfirm} data-testid="listening-end-confirm-yes">
            {LISTENING_GAME_UI.endRound}
          </Button>
          <Button type="button" size="sm" variant="outline" className="min-h-10" onClick={onDismiss} data-testid="listening-end-confirm-no">
            {LISTENING_GAME_UI.keepGoing}
          </Button>
        </div>
      </div>
    );
  }
  if (hideIdle) return null;
  return (
    <Button type="button" variant="outline" size="sm" className="min-h-10 shrink-0 self-center" disabled={busy} onClick={onAsk} data-testid="listening-end-round-button">
      {LISTENING_GAME_UI.endRound}
    </Button>
  );
}
