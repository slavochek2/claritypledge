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
import type { DirectFlow } from './direct-call-shared';

/** The calls this tab rang or answered, the ones seen before they connected, and the ones whose sound has played. Kept
 *  for the tab's life: a handful of ids. */
const mine = new Set<string>();
const waited = new Set<string>();
const played = new Set<string>();

export function useConnectedSound(direct: Pick<DirectFlow, 'outgoing' | 'incoming' | 'directCallId'>, inCall: boolean, othersHere: boolean): void {
  const rang = direct.outgoing?.callId ?? null;
  const answered = direct.incoming?.answering ? direct.incoming.callId : null;
  const id = direct.directCallId;
  useEffect(() => {
    if (rang) mine.add(rang);
    if (answered) mine.add(answered);
    if (!id || !mine.has(id) || played.has(id)) return;
    // A call that replaces another (End and accept, a call back while in one) becomes the direct call while the old
    // call's people are still on screen. So this call must first be seen not yet connected; only then is "in the call
    // with someone" about this call.
    if (!inCall || !othersHere) {
      waited.add(id);
      return;
    }
    if (!waited.has(id)) return;
    played.add(id);
    playConnectedTone();
  }, [rang, answered, id, inCall, othersHere]);
}

/** Tests only: forget every call. */
export function resetConnectedSound(): void {
  mine.clear();
  waited.clear();
  played.clear();
}
