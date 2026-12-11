/**
 * @file use-host-waiting.ts
 * @description P1825 §3/§5: which meeting call the host is in, and that meeting's waiting list for every piece of the call's
 * UI (chip, popup, People section, minimised pill, floating window). `MeetingWaitingWatcher` decides once whether this tab is
 * the host of the live meeting call and publishes it here; the pieces only read, so none of them repeats the gating. For
 * anyone who is not the host (or outside a meeting call) the list is empty and `isHost` is false.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { usePageVisible } from '../chat-hooks';
import { useMeetingWaiting } from './meeting-waiting-store';

/** How often a member who is not the host re-reads whether they are now (the host left while the meeting was open). */
export const HOST_RECHECK_MS = 20000;

let hostCall: string | null = null;
const listeners = new Set<() => void>();

/** The watcher publishes the live meeting call this tab hosts (null when none). */
export function setHostCall(conversationId: string | null): void {
  if (hostCall === conversationId) return;
  hostCall = conversationId;
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** A member who is not the host re-reads who is, so a new host starts seeing waiters without a reload. */
export function useHostRecheck(host: boolean, reload: () => void) {
  const visible = usePageVisible();
  useEffect(() => {
    if (host || !visible) return;
    const t = window.setInterval(reload, HOST_RECHECK_MS);
    return () => window.clearInterval(t);
  }, [host, visible, reload]);
}

/** Whether the People panel's waiting section shows: for the host of this meeting, while someone waits or a notice is on. */
export function useWaitingSectionShown(conversationId: string | null): boolean {
  const { conversationId: host, people, notices } = useHostWaiting();
  return host !== null && host === conversationId && (people.length > 0 || notices.length > 0);
}

/** The current call's waiting list for the host; empty and `isHost: false` for everyone else. Never starts a read itself. */
export function useHostWaiting() {
  const conversationId = useSyncExternalStore(subscribe, () => hostCall, () => null);
  const waiting = useMeetingWaiting(conversationId, false);
  return { ...waiting, conversationId, isHost: conversationId !== null, count: waiting.people.length };
}
