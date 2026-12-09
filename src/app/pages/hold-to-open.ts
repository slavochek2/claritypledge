/**
 * @file hold-to-open.ts
 * @description P1762: pointer handlers that call `open` after the element is pressed and held for 1.5 seconds.
 * Lifting the finger, moving off, or a cancelled touch stops it. Used on the sign-in heading only.
 */
import { useEffect, useRef } from 'react';

export const HOLD_MS = 1500;

/** The timer lives in a ref, so a re-render during the hold cannot orphan it; leaving the page clears it. */
export function useHoldToOpen(open: () => void) {
  const timer = useRef<number | undefined>(undefined);
  const openRef = useRef(open);
  openRef.current = open;
  const stop = () => { if (timer.current !== undefined) window.clearTimeout(timer.current); timer.current = undefined; };
  useEffect(() => stop, []);
  return {
    onPointerDown: () => { stop(); timer.current = window.setTimeout(() => { timer.current = undefined; openRef.current(); }, HOLD_MS); },
    onPointerUp: stop,
    onPointerLeave: stop,
    onPointerCancel: stop,
    onContextMenu: (e: { preventDefault: () => void }) => e.preventDefault(),
  };
}
