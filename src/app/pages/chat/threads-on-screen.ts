/**
 * @file threads-on-screen.ts
 * @description P1908: which message threads the person can see right now, wherever they are open (the call's panel, the chat
 * page, a minimised call's page). A message in one of them is not announced.
 */
import { useEffect } from 'react';

const shown = new Map<string, number>();
const listeners = new Set<(rootId: string) => void>();

export const isThreadOnScreen = (rootId: string): boolean => shown.has(rootId);

/** Told each time a thread comes on screen. */
export function onThreadShown(listener: (rootId: string) => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function useThreadOnScreen(rootId: string, on: boolean): void {
  useEffect(() => {
    if (!on) return;
    shown.set(rootId, (shown.get(rootId) ?? 0) + 1);
    listeners.forEach((l) => l(rootId));
    return () => {
      const left = (shown.get(rootId) ?? 1) - 1;
      if (left > 0) shown.set(rootId, left);
      else shown.delete(rootId);
    };
  }, [rootId, on]);
}
