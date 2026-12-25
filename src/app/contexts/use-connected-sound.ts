/**
 * @file use-connected-sound.ts
 * @description P1918 D5: one short rising sound when a one-to-one call connects, for each of the two people.
 * Once per call in a tab, at the moment the other person is first seen in a call this tab rang or answered. So it does
 * not play on a rejoin, a reconnect or the other person coming back (it has played for that call), nor after a reload or
 * for a call answered on another device (this tab neither rang nor answered it), nor in a group call, a meeting or an
 * event (those are not direct calls).
 */
import { useEffect } from 'react';
import { playConnectedTone } from '@/lib/calls/call-sounds';

/** The calls this tab rang or answered, the ones seen before they connected, and the ones whose sound has played. Kept
 *  for the tab's life: a handful of ids. */
const own = new Set<string>();
const waited = new Set<string>();
const played = new Set<string>();

/** The ringing flow joins a call this tab rang or answered (not a rejoin, not a call answered on another device). Said by
 *  the flow, because when both people press Call the joined call can be one that was never on this tab's screen. */
export function noteOwnCall(callId: string, isOwn = true): void {
  if (isOwn) own.add(callId);
  else own.delete(callId); // a rejoin: silent also when the first join never saw the other person
}

export function useConnectedSound(directCallId: string | null, inCall: boolean, othersHere: boolean): void {
  useEffect(() => {
    const id = directCallId;
    if (!id || played.has(id)) return;
    // A call that replaces another (End and accept, a call back while in one) becomes the direct call while the old
    // call's people are still on screen. So this call must first be seen not yet connected; only then is "in the call
    // with someone" about this call. An empty call is not that: it would play when someone comes back.
    if (!inCall) {
      waited.add(id);
      return;
    }
    if (!own.has(id) || !othersHere || !waited.has(id)) return;
    played.add(id);
    playConnectedTone();
  }, [directCallId, inCall, othersHere]);
}

/** Tests only: forget every call. */
export function resetConnectedSound(): void {
  own.clear();
  waited.clear();
  played.clear();
}
