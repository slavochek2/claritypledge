/**
 * @file use-direct-leave.ts
 * @description P1793: the red button means Leave in a one-on-one call too.
 * - Leave takes only this tab out while the other person is in the call: no `hang_up`, the call goes on, and the server
 *   ends it once one person has been alone for 5 minutes. With nobody else there, or before this tab's join finished, it
 *   ends the call for both as before (P1711 D23), so the last one out never leaves an empty call running.
 * - A lost connection lets go of the call the same way, so Rejoin and Call in the chat can bring the person back.
 * - Rejoin connects to the same call as a takeover join (connectTo with `rejoin`), so a failed rejoin only leaves and its
 *   later end shows as any direct call's does.
 * - `leavesOnly` is also read by page close (use-call-unload.ts): a page in the call with the other person only leaves it.
 *   Sign-out and an account change still end the call for both: that session cannot come back to it.
 */
import { useCallback, useEffect, useRef } from 'react';
import type { CallFailure, CallStatus } from '@/lib/calls/use-call';
import { playEndTone } from '@/lib/calls/call-sounds';
import type { CallState } from '@/app/data/chat-calls';
import { hangUpOwed, type DirectFlowDeps, type Owed, type Ref } from './direct-call-shared';
import type { HeldMedia } from './use-held-media';

/** What Leave did to the direct call: there was none, this tab left it (it goes on), or it ended for both. */
export type DirectLeave = 'none' | 'left' | 'ended';

/** Whether leaving now keeps the call going for the other person. Read at the moment of leaving, never captured. */
export function useLeavesOnly(directRef: Ref<string | null>, awaiting: Ref<'no' | 'started' | 'joining'>, status: CallStatus, othersHere: boolean) {
  const live = useRef({ status, othersHere });
  live.current = { status, othersHere };
  return useCallback(() => {
    const { status: st, othersHere: others } = live.current;
    return directRef.current !== null && awaiting.current === 'no' && (st === 'in-call' || st === 'reconnecting') && others;
  }, [directRef, awaiting]);
}

interface DirectLeaveDeps {
  directRef: Ref<string | null>;
  awaiting: Ref<'no' | 'started' | 'joining'>;
  setDirectCallId: (id: string | null) => void;
  leavesOnly: () => boolean;
  hangUpDirect: () => void;
  connectTo: (callId: string, conversationId: string, video?: boolean, rejoin?: boolean) => void;
  preMutedRef: Ref<boolean>;
  setPreMuted: (muted: boolean) => void;
  engineStatus: CallStatus;
  engineFailure: CallFailure | null;
}

export function useDirectLeave(d: DirectLeaveDeps) {
  const { directRef, awaiting, setDirectCallId, leavesOnly, hangUpDirect, connectTo, preMutedRef, setPreMuted, engineStatus, engineFailure } = d;

  const leaveDirect = useCallback((): DirectLeave => {
    if (!directRef.current) return 'none';
    if (!leavesOnly()) {
      hangUpDirect();
      return 'ended';
    }
    // The join finished (awaiting is 'no'), so no held media or carried mute is left to let go: only the call is.
    directRef.current = null;
    setDirectCallId(null);
    return 'left';
  }, [directRef, leavesOnly, hangUpDirect, setDirectCallId]);

  // A connection the engine gave up on (its reconnects ran out) is not a hang-up: the call goes on for the other person,
  // and this tab lets go of it so Rejoin and Call in the chat work. A join still under way is the join's own to settle.
  useEffect(() => {
    if (engineStatus !== 'failed' || engineFailure !== 'connection_lost') return;
    if (!directRef.current || awaiting.current !== 'no') return;
    directRef.current = null;
    setDirectCallId(null);
  }, [engineStatus, engineFailure, directRef, awaiting, setDirectCallId]);

  /** Back into the same call, muted as before if so; the camera is the leave screen's to turn back on. */
  const rejoinDirect = useCallback((callId: string, conversationId: string, muted: boolean) => {
    preMutedRef.current = muted; // read at once by the join connectTo starts
    setPreMuted(muted);
    connectTo(callId, conversationId, false, true);
  }, [connectTo, preMutedRef, setPreMuted]);

  return { leaveDirect, rejoinDirect };
}

/** The direct flow's ways out of its call, in one place: the hang-up that ends it for both (D23), Leave and Rejoin
 *  (P1793), and whether leaving now keeps it going (read by page close). Split from useDirectCallFlow (quality ratchet).
 *  Positional, as the flow's own values in this order. */
export function useDirectEnd(
  d: DirectFlowDeps,
  directRef: Ref<string | null>,
  awaiting: Ref<'no' | 'started' | 'joining'>,
  setDirectCallId: (id: string | null) => void,
  media: HeldMedia,
  owed: Owed,
  dropJoin: () => boolean,
  merge: (state: CallState) => void,
  connectTo: DirectLeaveDeps['connectTo'],
) {
  const { releaseHeld, preMutedRef, setPreMuted } = media;
  const leavesOnly = useLeavesOnly(directRef, awaiting, d.engineStatus, d.othersHere);
  const hangUpDirect = useCallback(() => {
    const id = directRef.current;
    directRef.current = null;
    if (!id) return;
    // Review round 3 (Opus 11): a join still connecting is not finished by the next call (a group call started now):
    // its camera turn-on and its mute stay with it.
    const owned = dropJoin();
    setDirectCallId(null);
    // Review round 4 (Gemini 1): a join that never reached the engine (a hidden tab waiting to be shown, or still
    // connecting when a group call took over) holds the microphone and camera; nothing else lets them go now. The
    // engine works on its own copy of the microphone, so its join is unaffected. Round 5 (Opus delta M1): media a ring of
    // mine or an Accept holds are theirs.
    if (owned) releaseHeld();
    playEndTone();
    void hangUpOwed(owed, id).then((r) => {
      if (r.ok) merge(r.state);
    });
  }, [merge, releaseHeld, dropJoin, owed, directRef, setDirectCallId]);
  const { leaveDirect, rejoinDirect } = useDirectLeave({
    directRef, awaiting, setDirectCallId, leavesOnly, hangUpDirect, connectTo, preMutedRef, setPreMuted, engineStatus: d.engineStatus, engineFailure: d.engineFailure,
  });
  return { api: { hangUpDirect, leaveDirect, rejoinDirect }, leavesOnly };
}
