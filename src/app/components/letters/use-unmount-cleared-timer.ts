import { useEffect, useRef } from 'react';

/** A timer ref whose pending timer is cleared when the component goes away. */
export function useUnmountClearedTimer() {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);
  return timerRef;
}
