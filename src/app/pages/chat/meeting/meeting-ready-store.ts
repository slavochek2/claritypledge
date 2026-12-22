/**
 * @file meeting-ready-store.ts
 * @description P1748 §3, P1820 §4: "Your meeting's ready" shows to the host in every call of their meeting, however
 * it started. This remembers only which meetings' cards were closed in the call under way; the call's end forgets it,
 * so the next call shows the card again. In memory only.
 */
import { useSyncExternalStore } from 'react';

const closed = new Set<string>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function dismissMeetingReady(conversationId: string): void {
  if (closed.has(conversationId)) return;
  closed.add(conversationId);
  emit();
}

/** P1857 D110: once a second person is in the call the card has done its work and closes by itself, once: opened again with
 *  the (i), it stays. */
const met = new Set<string>();
export function closeOnceMet(conversationId: string): void {
  if (met.has(conversationId)) return;
  met.add(conversationId);
  dismissMeetingReady(conversationId);
}

/** The (i) beside the call's title: the closed card shows again (founder UAT, like Meet's meeting details). */
export function showMeetingReady(conversationId: string): void {
  if (closed.delete(conversationId)) emit();
}

/** The call ended: the next call in this meeting shows the card again. */
export function resetMeetingReady(conversationId: string): void {
  met.delete(conversationId);
  if (closed.delete(conversationId)) emit();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** True while the card has not been closed in this call. */
export function useMeetingReady(conversationId: string | null): boolean {
  return useSyncExternalStore(subscribe, () => (conversationId ? !closed.has(conversationId) : false));
}
