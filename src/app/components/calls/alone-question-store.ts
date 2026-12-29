/**
 * @file alone-question-store.ts
 * @description P1965: the open question "Are you still there?", for the places that show it besides the page's dialog: the
 * floating call window (with Stay) and the Android app's small window. The dialog owns the timing and puts the question here,
 * so there is one countdown and one Stay. Apart from the call's context, which the whole app reads: this changes every second.
 */
import { useSyncExternalStore } from 'react';

export interface AloneQuestion {
  secondsLeft: number;
  /** The last Stay did not reach the server. */
  stayFailed: boolean;
  stay: () => void;
}

let current: { owner: object; question: AloneQuestion } | null = null;
const listeners = new Set<() => void>();

/** `null` takes back the owner's own question, never another's. */
export function putAloneQuestion(owner: object, question: AloneQuestion | null): void {
  if (!question && current?.owner !== owner) return;
  current = question && { owner, question };
  listeners.forEach((l) => l());
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

export function useAloneQuestion(): AloneQuestion | null {
  return useSyncExternalStore(subscribe, () => current?.question ?? null, () => null);
}
