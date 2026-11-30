/**
 * @file call-presence.ts
 * @description Whether this tab is in a call, readable above the call (P1711 founder UAT, 2026-11-29). The chat layer
 * switches its chat list off on the full-screen pages (/live, /transcribe); a call opened over one of them then had no
 * chat: no name, no Transcribe, no Join, no automatic join and no Clarify. The chat provider sits above the call provider,
 * so the call reports here and the chat list stays on while a call is under way.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router-dom';

let busy = false;
const listeners = new Set<() => void>();

export function setCallPresent(next: boolean): void {
  if (busy === next) return;
  busy = next;
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

export function useCallPresent(): boolean {
  return useSyncExternalStore(subscribe, () => busy, () => false);
}

/** Called by the call provider with whether the call is under way; returns it unchanged. */
export function useReportCallPresent(present: boolean): boolean {
  useEffect(() => {
    setCallPresent(present);
    return () => setCallPresent(false);
  }, [present]);
  return present;
}

/** The chat layer's page, and whether it runs without its chat list there: always inside an embed; on the full-screen
 *  pages (/live, /transcribe) only while this tab is not in a call, since the call screen over them needs its chat. */
export function useChatLayerPlace(): { pathname: string; embedded: boolean } {
  const { pathname, search } = useLocation();
  const inCall = useCallPresent();
  const embed = new URLSearchParams(search).get('embed') === 'true';
  return { pathname, embedded: embed || (!inCall && /^\/(live|transcribe)(\/|$)/.test(pathname)) };
}
