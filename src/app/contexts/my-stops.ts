/**
 * @file my-stops.ts
 * @description The transcripts this tab pressed Stop in (P1711 founder UAT, 2026-11-30). After a Stop, the others in the
 * call stop only at their next read (up to 15 s), so for those seconds this person's screen still read "X is transcribing ·
 * Join", inviting a rejoin of the transcript they had just stopped. The offer is not made for a room stopped here; a new
 * transcript is a new room, so it is offered as usual.
 */
import { useSyncExternalStore } from 'react';

const stopped = new Set<string>();
const listeners = new Set<() => void>();

export function noteMyStop(roomId: string): void {
  if (stopped.has(roomId)) return;
  stopped.add(roomId);
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

/** Notes a Stop while its request runs; a Stop that fails is forgotten, since the others then keep recording (review:
 *  Gemini 1, GLM 1). */
export function trackMyStop(roomId: string, request: Promise<void>): Promise<void> {
  noteMyStop(roomId);
  return request.catch((err: unknown) => {
    if (stopped.delete(roomId)) listeners.forEach((l) => l());
    throw err;
  });
}

/** Whether this tab pressed Stop in that room. */
export function useStoppedHere(roomId: string | null | undefined): boolean {
  return useSyncExternalStore(subscribe, () => !!roomId && stopped.has(roomId), () => false);
}

/** Test reset. */
export function _resetMyStopsForTesting(): void {
  stopped.clear();
  listeners.forEach((l) => l());   // review (Gemini 2): a mounted hook reads the reset
}
