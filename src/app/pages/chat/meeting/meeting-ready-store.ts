/**
 * @file meeting-ready-store.ts
 * @description P1748 §3: which meetings show the "Your meeting's ready" card in their call. In memory only: closing it hides it, the link stays valid.
 */
import { useSyncExternalStore } from 'react';

const ready = new Set<string>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function markMeetingReady(conversationId: string): void {
  if (ready.has(conversationId)) return;
  ready.add(conversationId);
  emit();
}

export function dismissMeetingReady(conversationId: string): void {
  if (ready.delete(conversationId)) emit();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export function useMeetingReady(conversationId: string | null): boolean {
  return useSyncExternalStore(subscribe, () => (conversationId ? ready.has(conversationId) : false));
}
