/**
 * @file use-shrink-after.ts
 * @description P1799 (founder 2026-12-10, as Google Meet): the call's status labels show in full when something starts
 * or changes, then shrink after a few seconds. `signature` names what is on show; a new one shows them in full again.
 * `hold` keeps them full while they have something to say (a warning, a countdown, a note); when it ends they stay full
 * for another `ms` (review r1: a cleared warning must not vanish at once).
 */
import { useEffect, useState } from 'react';

export const SHRINK_AFTER_MS = 5000;
/** Call activity opened by hovering closes this long after the pointer leaves, so crossing the gap to it does not close it. */
export const HOVER_CLOSE_MS = 300;

export function useShrinkAfter(signature: string, hold: boolean, ms = SHRINK_AFTER_MS): boolean {
  // Every change of signature is a new showing, even back to an earlier one (running, paused, running again).
  const key = `${signature}|${hold}`;
  const [prev, setPrev] = useState(key);
  const [showing, setShowing] = useState(0);
  if (prev !== key) {
    setPrev(key);
    setShowing(showing + 1);
  }
  // Which showing has shrunk: a new one is full again without a state reset in the effect.
  const [shrunkFor, setShrunkFor] = useState<number | null>(null);
  useEffect(() => {
    if (hold) return;
    const t = setTimeout(() => setShrunkFor(showing), ms);
    return () => clearTimeout(t);
  }, [showing, hold, ms]);
  return !hold && shrunkFor === showing;
}
