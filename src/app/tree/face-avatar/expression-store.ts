/**
 * @file expression-store.ts
 * @description A tiny external store for per-frame values, so only the view that draws them re-renders 60 times a second.
 */
import type { AvatarFrame } from './expression';

export interface Store<T> {
  get: () => T;
  set: (value: T) => void;
  subscribe: (listener: () => void) => () => void;
}

export function createStore<T>(initial: T): Store<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (v) => { value = v; listeners.forEach((l) => l()); },
    subscribe: (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
  };
}

export type FrameStore = Store<AvatarFrame>;
