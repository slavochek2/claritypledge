/**
 * @file use-resting-on.ts
 * @description P1857 round 9, D113: a notice stays while the pointer rests on it or the keyboard's focus is in it. A finger
 * does not rest: its press ends where it began.
 */
import { useEffect, useState, type FocusEvent, type PointerEvent } from 'react';

/** `shown`: a notice taken away under the pointer says no goodbye, so the next one starts afresh. */
export function useRestingOn(shown = true) {
  const [pointer, setPointer] = useState(false);
  const [focus, setFocus] = useState(false);
  useEffect(() => {
    if (shown) return;
    setPointer(false);
    setFocus(false);
  }, [shown]);
  const rest = {
    onPointerEnter: (e: PointerEvent) => { if (e.pointerType !== 'touch') setPointer(true); },
    onPointerLeave: () => setPointer(false),
    onFocus: () => setFocus(true),
    onBlur: (e: FocusEvent<HTMLElement>) => { if (!e.currentTarget.contains(e.relatedTarget)) setFocus(false); },
  };
  return { resting: pointer || focus, rest };
}
