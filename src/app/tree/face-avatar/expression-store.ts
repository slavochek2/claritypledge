/**
 * @file expression-store.ts
 * @description A tiny external store for the per-frame Expression, so only the avatar view re-renders 60 times a second.
 */
import type { Expression } from './expression';

export interface ExpressionStore {
  get: () => Expression;
  set: (e: Expression) => void;
  subscribe: (listener: () => void) => () => void;
}

export function createExpressionStore(initial: Expression): ExpressionStore {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (e) => { value = e; listeners.forEach((l) => l()); },
    subscribe: (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
  };
}
