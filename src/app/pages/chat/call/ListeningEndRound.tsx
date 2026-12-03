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
  // Review round 28 (Codex): a score change can move the control while it asks (10/10 shows), remounting it; starting
  // from "not asking" lets that mount take focus back from the body.
  const wasAsking = useRef(false);
  const opener = useRef<HTMLElement | null>(null);
  // Review (Codex, rounds 26 and 27): the question replaces or follows the button that opened it, and its answer removes
  // itself. Focus moves to the safe answer when it opens and back to what opened it (else End round) when it closes, but
  // only from inside the round panel, so a question opened by pulling the strap on a tile leaves focus in the call.
  useEffect(() => {
    const was = wasAsking.current;
    wasAsking.current = asking;
    if (was !== asking) moveEndFocus(root.current, asking, opener);
  }, [asking]);
  return <div ref={root} className="contents">{renderEndRound({ asking, busy, hideIdle, onAsk, onDismiss, onConfirm })}</div>;
}

const PANEL = '[data-testid="listening-round-thread"]';

function endRoundIn(panel: Element): HTMLElement | null {
  const buttons = [...panel.querySelectorAll<HTMLElement>('button')];
  return buttons.find((b) => b.textContent?.trim() === LISTENING_GAME_UI.endRound && !b.closest('[data-testid="listening-end-confirm"]')) ?? null;
}

function moveEndFocus(root: HTMLElement | null, asking: boolean, opener: { current: HTMLElement | null }) {
  if (!root) return;
  const panel = root.closest(PANEL) ?? root;
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  if (active && active !== document.body && !panel.contains(active)) return;
  if (asking) {
    opener.current = active && active !== document.body ? active : null;
    root.querySelector<HTMLElement>('[data-testid="listening-end-confirm-no"]')?.focus();
    return;
  }
  // Review round 29 (Codex): a control remounted while asking (10/10 arrived) has no opener; its End round may be the
  // success view's own button, outside this control, so the panel is searched for it last.
  const back = opener.current?.isConnected
    ? opener.current
    : root.querySelector<HTMLElement>('[data-testid="listening-end-round-button"]') ?? endRoundIn(panel);
  opener.current = null;
  back?.focus();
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
      <div role="group" aria-label={LISTENING_GAME_UI.endRoundConfirm} data-testid="listening-end-confirm" className="w-full shrink-0 rounded-lg border bg-white p-3 shadow-sm">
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
    );
  }
  if (hideIdle) return null;
  return (
    <Button type="button" variant="outline" size="sm" className="min-h-10 shrink-0 self-center" disabled={busy} onClick={onAsk} data-testid="listening-end-round-button">
      {LISTENING_GAME_UI.endRound}
    </Button>
  );
}
