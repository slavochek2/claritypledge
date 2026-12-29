/**
 * @file use-direct-leave.ts
 * @description How this tab leaves its one-on-one call, by the reason it goes (P1920, after P1793).
 * - P1920: the red button ('hang-up') and starting a group, event or meeting call ('switch', D3) end the call for both,
 *   as a phone call ends (P1711 D23 again). So does a press while this tab's own Rejoin still connects. A join back into a
 *   call answered on another device of mine (D8) is that device's call: a press while it connects drops only the join.
 * - Leave in a direct call's recording join notice ('decline') keeps P1793's rule: only this tab goes while the other
 *   person is in the call; with nobody else there, or before this tab's first join finished, it ends for both.
 * - P1963 (founder, reversing P1949): a call end from Android or a headset ('system') follows that same rule, since it may
 *   come with nobody pressing anything. Call in the chat then joins the running call back, as this person's own call.
 * - A lost connection (or a takeover by another tab) lets go of the call without a hang-up, so Rejoin and Call in the chat
 *   can bring the person back; a press or a switch in the render before that let-go sends none either.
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

/** P1920: why this tab leaves its direct call, named at each call site. `hang-up`: the red button (call screen, call bar,
 *  floating window). `switch`: starting or joining a group, event or meeting call (D3). Both end the call for both.
 *  `decline`: Leave in the recording join notice, or a connect overtaken while it asks; P1793's leave rule, unchanged.
 *  `system`: Android or a headset ended the call from outside the page (P1963); the same rule. */
export type DirectDeparture = 'hang-up' | 'switch' | 'decline' | 'system';

/** Whether leaving now keeps the call going for the other person. Read at the moment of leaving, never captured.
 *  P1920: `endsForBoth` (a red-button press or a switch) keeps only the let-go of a lost or taken-over connection; page
 *  close passes nothing and keeps P1793's whole rule (D2).
 *  Review round 1 (Opus 1): while this tab reconnects, the engine has unwound everyone else (a full reconnect removes
 *  them until it is back), so the people seen when it was last in the call decide: the other person is still connected
 *  to the server, and a Leave or a reload now must not end the call for them. */
export function useLeavesOnly(directRef: Ref<string | null>, awaiting: Ref<'no' | 'started' | 'joining'>, status: CallStatus, othersHere: boolean, failure: CallFailure | null = null) {
  const live = useRef({ status, othersHere, othersInCall: false, failure });
  // Review round 2 (Gemini 4): outside a call the memory is cleared, so a later call never reads the last one's.
  const othersInCall = status === 'in-call' ? othersHere : status === 'reconnecting' && live.current.othersInCall;
  live.current = { status, othersHere, othersInCall, failure };
  return useCallback((endsForBoth = false) => {
    const { status: st, othersHere: others, othersInCall, failure: fail } = live.current;
    if (directRef.current === null || awaiting.current !== 'no') return false;
    // Review round 7 (Gemini 1, 2): a lost or taken-over connection is let go without a hang-up (the effect below), and
    // a page close or a switch in the moment before that effect runs leaves it the same way.
    if (st === 'failed') return fail === 'connection_lost' || fail === 'taken_over';
    if (endsForBoth) return false;
    return st === 'in-call' ? others : st === 'reconnecting' && othersInCall;
  }, [directRef, awaiting]);
}

interface DirectLeaveDeps {
  directRef: Ref<string | null>;
  awaiting: Ref<'no' | 'started' | 'joining'>;
  /** The call a Rejoin or Call in the chat is joining back into (connectTo's `rejoin`), until that join is in the call. */
  rejoined: Ref<string | null>;
  dropJoin: () => boolean;
  releaseHeld: () => void;
  setDirectCallId: (id: string | null) => void;
  leavesOnly: (endsForBoth?: boolean) => boolean;
  hangUpDirect: () => void;
  connectTo: (callId: string, conversationId: string, video?: boolean, rejoin?: boolean) => void;
  preMutedRef: Ref<boolean>;
  setPreMuted: (muted: boolean) => void;
  engineStatus: CallStatus;
  engineFailure: CallFailure | null;
}

export function useDirectLeave(d: DirectLeaveDeps) {
  const { directRef, awaiting, rejoined, dropJoin, releaseHeld, setDirectCallId, leavesOnly, hangUpDirect, connectTo, preMutedRef, setPreMuted, engineStatus, engineFailure } = d;

  /** P1920: the call this tab's own Rejoin is joining back into, until that join settles. `rejoined` alone cannot tell it
   *  from a join into a call answered on another device of mine (D8), which connectTo marks the same way. */
  const ownRejoin = useRef<string | null>(null);
  // Review round 1 (Gemini 1, 2): forgotten once the join settles any way (in the call, failed, or back to idle), so a
  // later takeover join into the same call is never mistaken for it.
  useEffect(() => {
    if (engineStatus === 'in-call' || engineStatus === 'failed' || engineStatus === 'idle') ownRejoin.current = null;
  }, [engineStatus]);
  /** P1963: the call the phone took this person out of, until they are back in it: a join back into it is their own too,
   *  however often it is tried and whatever call came in between, so the red button during it ends the call for both. */
  const takenOut = useRef<string | null>(null);
  useEffect(() => {
    if (engineStatus === 'in-call' && directRef.current === takenOut.current) takenOut.current = null;
  }, [engineStatus, directRef]);

  const leaveDirect = useCallback((departure: DirectDeparture): DirectLeave => {
    const id = directRef.current;
    const own = id !== null && (ownRejoin.current === id || takenOut.current === id);
    ownRejoin.current = null;
    if (!id) return 'none';
    const endsForBoth = departure === 'hang-up' || departure === 'switch';
    if (rejoined.current === id && endsForBoth && own) {
      // P1920: the red button (or a switch) while this tab's own Rejoin still connects ends the call for both.
      rejoined.current = null;
      hangUpDirect();
      return 'ended';
    }
    // Review round 1 (Opus 2): Leave while a Rejoin (or Call in the chat after leaving) still connects drops that join
    // and leaves; the person who stayed keeps the call, as a page close in that state already does (use-call-unload.ts).
    // P1920: still so for a join into a call answered on another device of mine (D8), and for a declined notice.
    if (rejoined.current === id) {
      directRef.current = null;
      rejoined.current = null;
      const owned = dropJoin();
      setDirectCallId(null);
      if (owned) releaseHeld();
      return 'left';
    }
    if (!leavesOnly(endsForBoth)) {
      hangUpDirect();
      return 'ended';
    }
    // The join finished (awaiting is 'no'), so no held media or carried mute is left to let go: only the call is.
    directRef.current = null;
    setDirectCallId(null);
    if (departure === 'system') {
      takenOut.current = id;
      playEndTone(); // the only sign to a person whose phone is in a pocket
    }
    return 'left';
  }, [directRef, rejoined, dropJoin, releaseHeld, leavesOnly, hangUpDirect, setDirectCallId]);

  // A connection the engine gave up on (its reconnects ran out) is not a hang-up: the call goes on for the other person,
  // and this tab lets go of it so Rejoin and Call in the chat work. A join still under way is the join's own to settle.
  // Review round 1 (Opus 5): a takeover (the same person joined from another tab or device) lets go the same way, so
  // closing this tab no longer ends the call the person has just moved to.
  useEffect(() => {
    if (engineStatus !== 'failed' || (engineFailure !== 'connection_lost' && engineFailure !== 'taken_over')) return;
    if (!directRef.current || awaiting.current !== 'no') return;
    directRef.current = null;
    setDirectCallId(null);
  }, [engineStatus, engineFailure, directRef, awaiting, setDirectCallId]);

  /** Back into the same call, muted as before if so; the camera is the leave screen's to turn back on. */
  const rejoinDirect = useCallback((callId: string, conversationId: string, muted: boolean) => {
    // Review round 1 (GLM 2): a second Rejoin press before the leave screen re-renders finds this tab already joining
    // the call (Leave cleared it, the first press set it again) and starts no second join (two call passes).
    if (directRef.current === callId) return;
    preMutedRef.current = muted; // read at once by the join connectTo starts
    setPreMuted(muted);
    connectTo(callId, conversationId, false, true);
    ownRejoin.current = callId; // P1920: after connectTo, which marks it `rejoined`
  }, [connectTo, preMutedRef, setPreMuted, directRef]);

  return { leaveDirect, rejoinDirect };
}

/** The direct flow's ways out of its call, in one place: the hang-up that ends it for both (D23), leaving by a named
 *  reason (P1920) and Rejoin (P1793), and whether leaving now keeps it going (read by page close). Split from useDirectCallFlow (quality ratchet).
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
  rejoined: Ref<string | null>,
) {
  const { releaseHeld, preMutedRef, setPreMuted } = media;
  const leavesOnly = useLeavesOnly(directRef, awaiting, d.engineStatus, d.othersHere, d.engineFailure);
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
    // P1920 (founder decision, metered-services rule 3, sixth exception): sent at once even from a hidden tab, since End
    // call in the floating window is pressed while the main tab is hidden; only the retry waits for the tab.
    void hangUpOwed(owed, id).then((r) => {
      if (r.ok) merge(r.state);
    });
  }, [merge, releaseHeld, dropJoin, owed, directRef, setDirectCallId]);
  const { leaveDirect, rejoinDirect } = useDirectLeave({
    directRef, awaiting, rejoined, dropJoin, releaseHeld, setDirectCallId, leavesOnly, hangUpDirect, connectTo, preMutedRef, setPreMuted, engineStatus: d.engineStatus, engineFailure: d.engineFailure,
  });
  return { api: { hangUpDirect, leaveDirect, rejoinDirect }, leavesOnly };
}
