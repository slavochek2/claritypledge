/**
 * @file room-capture-holds.ts
 * @description The explain-back hold on room capture (P1307 D13): any microphone user pauses capture while it holds one, and
 * each release is counted once. Moved out of room-capture-context.tsx (its size limit), unchanged.
 */
import { useCallback, useState } from 'react';

/** The number of holds now, and `holdPause`, which takes one and returns its release (safe to call twice). */
export function useExplainBackHolds(): [number, (reason: string) => () => void] {
  const [holds, setHolds] = useState(0);
  const holdPause = useCallback((reason: string) => {
    void reason;
    setHolds((n) => n + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      setHolds((n) => Math.max(0, n - 1));
    };
  }, []);
  return [holds, holdPause];
}
