/**
 * @file use-end-question-focus.ts
 * @description P1725 / P1767: where the keyboard focus goes when the end question opens and closes (ListeningEndRound.tsx).
 */
import { useEffect, useRef, type RefObject } from 'react';

/** The header's, or the 10/10 view's when that appeared under the question. */
const BUTTON = '[data-testid="listening-end-round-button"], [data-testid="listening-end-round-main"]';
const KEEP_GOING = '[data-testid="listening-end-confirm-no"]';

/**
 * Focus moves to the safe answer when the question opens and back to what opened it (else End round) when it closes, but
 * only from inside the panel: a question opened by pulling the strap on a tile leaves focus in the call (P1725).
 */
export function useEndQuestionFocus(panel: RefObject<HTMLElement | null>, asking: boolean) {
  const wasAsking = useRef(false);
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const was = wasAsking.current;
    wasAsking.current = asking;
    if (was !== asking) moveEndFocus(panel.current, asking, opener);
  }, [panel, asking]);
}

function moveEndFocus(panel: HTMLElement | null, asking: boolean, opener: { current: HTMLElement | null }) {
  if (!panel) return;
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  if (active && active !== document.body && !panel.contains(active)) return;
  if (asking) {
    opener.current = active && active !== document.body ? active : null;
    panel.querySelector<HTMLElement>(KEEP_GOING)?.focus();
    return;
  }
  const back = opener.current?.isConnected ? opener.current : panel.querySelector<HTMLElement>(BUTTON);
  opener.current = null;
  back?.focus();
}
