/**
 * @file use-end-round-ask.ts
 * @description P1725 UAT 3: whether a round's end awaits confirmation (see ListeningEndRound.tsx).
 */
import { useCallback, useState } from 'react';

/** Confirmation state for one round: asked here (a button) or from the call (the strap, `externalAsk`). */
export function useEndRoundAsk(externalAsk: boolean, onExternalDismiss?: () => void) {
  const [askedHere, setAskedHere] = useState(false);
  const ask = useCallback(() => setAskedHere(true), []);
  const dismiss = useCallback(() => {
    setAskedHere(false);
    onExternalDismiss?.();
  }, [onExternalDismiss]);
  return { asking: askedHere || externalAsk, ask, dismiss };
}

