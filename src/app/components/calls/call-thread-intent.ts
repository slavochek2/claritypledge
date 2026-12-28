/**
 * @file call-thread-intent.ts
 * @description P1908: "open this thread in the call" as a request, as call-people-intent.ts is for the People panel. The call
 * screen unmounts when minimised, so a press outside it leaves a request here; the screen takes it as it mounts, or at once
 * when it is already open.
 */
import { useEffect, useRef } from 'react';

let asked: string | null = null;
const listeners = new Set<() => void>();

export function requestThreadOpen(rootId: string): void {
  asked = rootId;
  listeners.forEach((l) => l());
}

/** Another call began: a request no screen took is not for it. */
export function clearThreadOpen(): void {
  asked = null;
}

/** The call screen: takes a request that waits, and each later one. */
export function useThreadRequests(open: (rootId: string) => void): void {
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => {
    const take = () => {
      const rootId = asked;
      asked = null;
      if (rootId) latest.current(rootId);
    };
    take();
    listeners.add(take);
    return () => void listeners.delete(take);
  }, []);
}
