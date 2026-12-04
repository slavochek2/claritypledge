/**
 * @file use-direct-call-flow.ts
 * @description P1711 D16-D23: a direct call the Telegram way. Ring first; nobody connects to the engine before the answer.
 * - The caller (D22): takes the microphone (and the camera for video), rings, shows Calling… then Ringing…, and connects
 *   when `answered_at` arrives. Declined, busy and no answer each end the ringing with their own outcome. Cancel, page
 *   close and sign-out send `cancel`; at the server's deadline the caller's tab sends `expire`.
 * - The person called (D21): an incoming call from D20's read or a live event. The first ringing tab reports `ringing`.
 *   Accept takes the microphone first, then `accept`, then connects; Decline sends `decline`. Already in a call, Accept is
 *   "End and accept": the new call is accepted first, then the old one is left (hung up if it was direct).
 * - Ending (D23): End call sends `hang_up`, which ends it for both; the other tab leaves as soon as it sees the ended row.
 *
 * The engine part (pass, connect, publish) is the provider's `useCall`; this hook decides WHEN to join and when to leave.
 * Review round 4 (quality ratchet): the held media (use-held-media.ts), the caller's timers (use-outgoing-timers.ts) and
 * the person called (use-incoming-call.ts) are their own hooks; the types and plain helpers are in direct-call-shared.ts.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { playEndTone, primeCallSound } from '@/lib/calls/call-sounds';
import { whenVisible } from '@/lib/visible-poll';
import { ringCall, type ChatCall } from '@/app/data/chat-calls';
import { signOutUnderWay } from '@/app/data/before-sign-out';
import { useDirectCalls } from './use-direct-calls';
import {
  hangUpOwed,
  ringLive,
  stopStream,
  takeOwed,
  useOutgoingState,
  withdraw,
  withdrawStaleRing,
  type DirectFlow,
  type DirectFlowDeps,
  type InMedia,
  type Outgoing,
  type OutgoingPhase,
  type Ref,
} from './direct-call-shared';
import { endMineOnUnload, endPendingRings, takeDirectToEnd, trackRing, useCallEnds, useUnloadState } from './use-call-unload';
import { useHeldMedia, type HeldMedia } from './use-held-media';
import { useOutgoingTimers } from './use-outgoing-timers';
import { useIncomingCall, useIncomingState } from './use-incoming-call';

export type { DirectFlow, Incoming, IncomingClosed, Outgoing, OutgoingPhase } from './direct-call-shared';
export { RETRY_MIN_MS, RETRY_SPREAD_MS } from './direct-call-shared';

/** How a direct call's end reads for the caller still ringing it; null closes the screen (cancelled from another of my
 *  devices, the chat deleted). */
function outcomeOf(call: ChatCall): OutgoingPhase | null {
  if (call.endReason === 'declined') return 'declined';
  if (call.endReason === 'busy') return 'busy';
  if (call.endReason === 'missed') return 'no_answer';
  return null;
}

/** Reads a ref and empties it. */
function take<T>(ref: Ref<T | null>): T | null {
  const value = ref.current;
  ref.current = null;
  return value;
}

/** A join this hook started (connectTo), and what it owns. Split from useDirectCallFlow (review round 5h, quality ratchet). */
function useJoinState(wantVideo: Ref<boolean>, clearPreMute: () => void) {
  // 'started' until the engine reports joining, then 'joining' until it settles.
  const awaiting = useRef<'no' | 'started' | 'joining'>('no');
  // Review round 5 (Gemini delta 4): the join's own video choice, fixed when it starts, so an Accept or a ring that takes
  // media while it connects never decides whether its camera turns on.
  const joinVideo = useRef(false);
  // Review round 5 (Opus delta M1, L1): whether the held media, the video choice and the carried Mute are still the join's.
  // A ring started while it connects takes them over, and so does an Accept until it goes ahead or not (review round 5d,
  // Opus N5); the join is still ended if it fails.
  const joinMedia = useRef(false);
  // Review round 5i (Opus F1): a join to a call already answered (Call in its chat: on another device of mine, or both
  // pressed Call) that fails only leaves; hanging up would end a call another device of mine may be in.
  const rejoined = useRef<string | null>(null);
  /** The join under way is no longer wanted: its wait and its video choice go, and its media, its video choice and its
   *  carried mute only if they are still its own (review round 3, Opus 11; round 5, Opus H1 and delta M1). True when they
   *  were, so the caller lets the held media go; a ring of mine or an Accept holding them keeps them. */
  const dropJoin = useCallback(() => {
    const owned = awaiting.current !== 'no' && joinMedia.current;
    awaiting.current = 'no';
    joinVideo.current = false;
    joinMedia.current = false;
    if (owned) {
      wantVideo.current = false;
      clearPreMute();
    }
    return owned;
  }, [wantVideo, clearPreMute]);
  return { awaiting, joinVideo, joinMedia, rejoined, dropJoin };
}

export function useDirectCallFlow(d: DirectFlowDeps): DirectFlow {
  const [outgoing, setOutgoing, outRef] = useOutgoingState(); // every write reaches outRef at once (review round 5v)
  const inState = useIncomingState();
  const { setAnswering, reset: resetIncoming } = inState;
  const [directCallId, setDirectCallId] = useState<string | null>(null);
  const directRef = useRef(directCallId);
  directRef.current = directCallId;
  // Review round 2 (Codex 3): the call going out and the call coming in are cancelled separately. A Decline (or an Accept)
  // makes only the incoming answer stale, never a ring still going out, and the other way round.
  const outSeq = useRef(0);
  const inSeq = useRef(0);
  const media = useHeldMedia(outRef, outSeq);
  const { heldMic, heldCam, wantVideo, preMutedRef, setPreMuted, clearPreMute, setPreview, releaseHeld, takeMedia } = media;
  const dRef = useRef(d);
  dRef.current = d;
  const { awaiting, joinVideo, joinMedia, rejoined, dropJoin } = useJoinState(wantVideo, clearPreMute);
  const { tokenRef, leftToRing, ending, owed, pendingRings } = useUnloadState(d.accessToken, d.account);

  /** An incoming answer that did not go ahead lets go of the media it took, unless a call of mine is still going out with
   *  them (review round 2, Codex 3). */
  const inMedia = useRef<InMedia | null>(null);
  const releaseForIncoming = useCallback(() => {
    const before = inMedia.current;
    inMedia.current = null;
    // Review round 5d (Opus N5): a direct call still connecting gets back the media the Accept took over, unless a ring of
    // mine has taken them since.
    if (before?.joinOwned && awaiting.current !== 'no' && !ringLive(outRef.current)) joinMedia.current = true;
    // Review round 5 (Opus L1): a direct call still connecting keeps its media too, so its join asks for nothing again.
    // Review round 5d (Opus N6): the camera note on screen is then a connected call's, never the Accept's, so it stays.
    if (!ringLive(outRef.current) && !joinMedia.current) {
      releaseHeld(true);
      return;
    }
    // Review round 5d (Opus N4, N7): the Accept changed nothing shared, so only a camera it opened itself is stopped.
    const opened = before?.opened;
    if (opened && heldCam.current === opened) {
      stopStream(opened);
      heldCam.current = null;
      // Review round 5e (Opus R4): no camera is held now. A ring whose own camera lost the race to this one never showed
      // it, so it goes on with the camera off, as its screen says, rather than turn one on when answered.
      wantVideo.current = false;
    }
  }, [releaseHeld, heldCam, wantVideo, awaiting, joinMedia, outRef]);

  // ── how a call ended, for whoever was watching it ────────────────────────────────────────────────────────────────
  const onEnd = useCallback((call: ChatCall) => {
    const out = outRef.current;
    if (out && out.callId === call.id && ringLive(out)) {
      releaseHeld();
      const phase = outcomeOf(call);
      setOutgoing(phase ? { ...out, phase } : null);
    }
    if (directRef.current === call.id) {
      // D23: the other person hung up (or the sweep ended it): leave at once, a short tone and "The call has ended." (founder, 2026-11-26).
      directRef.current = null;
      setDirectCallId(null);
      if (dropJoin()) releaseHeld();
      // Review round 2 (Codex 5): a call ended at the hour or at the month's limit says so, with OK (D8); only a hang-up
      // (and the other ends) close quietly. The reason goes with it, so the message does not wait on a second read of the
      // row (review round 67, Codex 2). The provider says it and leaves the engine, as it knows what the engine's own end
      // already shows (review round 70, Codex 1).
      if (call.endReason === 'hour' || call.endReason === 'budget') void dRef.current.endedByServer(call, call.endReason);
      else dRef.current.quietEnd(call);
    }
    setAnswering((a) => (a?.callId === call.id ? null : a));
  }, [releaseHeld, setAnswering, dropJoin, outRef, setOutgoing]);

  // accept() reads "was it answered elsewhere" after an await: the map captured when Accept was pressed cannot hold an
  // answer that arrived since (a ringing call has no answeredAt by definition), so it reads the latest map through a ref.
  // Review round 5k (quality ratchet): the ref is useDirectCalls' own, written in the same render.
  // Review round 67 (Codex 3): only the call this tab is in, and its own ring, show why they ended.
  const needsReason = useCallback((id: string) => directRef.current === id || outRef.current?.callId === id, [outRef]);
  const { calls, callsRef, merge, endedCall } = useDirectCalls(d.account, onEnd, needsReason);

  // ── the account changed (sign-out, another person): drop everything, cancel what still rings ────────────────────
  useEffect(() => {
    const account = d.account;
    return () => {
      const out = outRef.current;
      // The token now, not at the effect's start (it may have been refreshed since): useUnloadState keeps it this account's own.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      const token = tokenRef.current;
      // Review round 5 (Opus L2): an answered direct call is ended for both, as on page close, rather than leave the other
      // person alone until the server's sweep.
      // Review round 5c (Gemini delta 2, GLM delta 1): so is a last-moment answer still waiting on a new ring, now, by the
      // account it belongs to, not later in the next account's name.
      // Review round 5 (Gemini delta 6): all three refs are cleared now, not at the next render, so a page close or a join
      // waiting for the tab in between acts on nothing of the old account's.
      // Review round 5e (Gemini 6, Opus N8 residual): so are a cancel or an expiry whose reply is still out.
      // A ring the server already has is cancelled first, as on page close.
      // Review round 5e (Gemini 1): an Accept still in flight is over, so Call works for the next account; one the server
      // may have taken is hung up (round 5g, Opus N2), and so is every earlier one still owed (round 5h, Owed).
      take(inMedia);
      // Review round 5k (Codex 4, Gemini 1): a takeover still connecting is the other device's call (takeDirectToEnd).
      // Review round 5n (Codex 1): and a ring whose request is still out, once its reply names the call (endPendingRings).
      if (account) void endMineOnUnload(token, ending, out, take(leftToRing), takeDirectToEnd(directRef, rejoined), ...takeOwed(owed));
      if (account) void endPendingRings(token, pendingRings);
      outRef.current = null;
      // These are counters, not page elements: bumping them here makes every reply still in flight for the old account stale.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      ++outSeq.current;
      // eslint-disable-next-line react-hooks/exhaustive-deps
      ++inSeq.current;
      dropJoin();
      releaseHeld();
      setOutgoing(null);
      resetIncoming();
      setDirectCallId(null);
      setPreMuted(false);
    };
  }, [d.account, releaseHeld, setPreMuted, resetIncoming, dropJoin, ending, tokenRef, leftToRing, owed, rejoined, pendingRings, outRef, setOutgoing]);

  // Review round 5h (Opus F3): replies still in flight when a sign-out ends my calls are stale (counters, not page
  // elements). The ring and the direct call go from state too: outRef and directRef are read back from it on each render,
  // so a render before the account change would bring them back and the account cleanup would end them a second time.
  // Review round 5j (Codex 4, Gemini F3): the Accept still out and the media held for my calls go now too, so Call is not
  // left blocked and the microphone not left on if the sign-out itself then fails.
  const staleReplies = useCallback(() => {
    // Review round 5w (Gemini 2): the direct call is left here too. A failed sign-out keeps the account, so nothing else
    // would leave it, and with the call gone from state its end could no longer reach the engine.
    if (directRef.current) void dRef.current.leaveEngine();
    ++outSeq.current;
    ++inSeq.current;
    inMedia.current = null;
    dropJoin();
    releaseHeld();
    setOutgoing(null);
    setDirectCallId(null);
  }, [dropJoin, releaseHeld, setOutgoing]);
  useCallEnds({ tokenRef, outRef, directRef, rejoined, leftRef: leftToRing, owed, ending }, staleReplies, pendingRings);

  // ── held media: let go once the engine has its own copy, or has given up ────────────────────────────────────────
  // Only for a join this hook started (connectTo): a 'failed' left over from an earlier call is not this join's answer.
  // The engine copies the held microphone (mic-owner), so holding it until then means no second permission prompt.
  useEffect(() => {
    const st = d.engineStatus;
    if (awaiting.current === 'no') return;
    if (st === 'joining') {
      awaiting.current = 'joining';
      return;
    }
    if (awaiting.current !== 'joining' || (st !== 'in-call' && st !== 'failed' && st !== 'idle')) return;
    const owned = joinMedia.current;
    joinMedia.current = false;
    if (st === 'in-call') {
      awaiting.current = 'no';
      // Review round 5j (Opus F1): a takeover now in the call is this tab's call, which a page close here ends.
      rejoined.current = null;
      const turnOn = joinVideo.current && !d.cameraOn;
      joinVideo.current = false;
      // Review round 5 (Opus delta M1): media a ring of mine took over are that ring's, not this join's to let go.
      if (owned) {
        stopStream(heldMic.current);
        heldMic.current = null;
        setPreMuted(false);
        // Review round 3 (Gemini 6, GLM 3): the camera held is let go whether or not this call wants video: a camera
        // opened for a video ring of mine that an audio Accept replaced belongs to no call, and must not stay on.
        stopStream(heldCam.current);
        heldCam.current = null;
        setPreview(null);
      }
      if (turnOn) void dRef.current.turnCameraOn();
    } else if (st === 'failed' || st === 'idle') {
      awaiting.current = 'no';
      joinVideo.current = false;
      if (owned) {
        wantVideo.current = false;
        releaseHeld();
      }
      // The engine never connected this answered call: end it for both rather than leave the other person waiting.
      const id = take(directRef); // review round 5m (Gemini 1): a reply read before the next render sees it gone
      if (id) {
        setDirectCallId(null);
        if (rejoined.current !== id) void hangUpOwed(owed, id);
      }
    }
  }, [d.engineStatus, d.cameraOn, releaseHeld, heldMic, heldCam, wantVideo, setPreMuted, setPreview, awaiting, joinMedia, joinVideo, rejoined, owed]);

  /** Connects to an answered direct call. A hidden tab waits until it is shown (the pass is refused while hidden). */
  /** `video`: the caller's own choice (an Accept's, review round 5c Opus L-1); otherwise the held media's. */
  const connectTo = useCallback((callId: string, conversationId: string, video?: boolean, rejoin = false) => {
    rejoined.current = rejoin ? callId : null;
    // Switching from another direct call (End and accept, or a call back while in one): that one ends for both (D21).
    const old = directRef.current;
    if (old && old !== callId) void hangUpOwed(owed, old);
    // Review round 2 (Codex 3): a ring of mine still going out to someone else is taken back (an Accept of an incoming
    // call while I was calling). A ring not yet answered by the server is made stale; its answer withdraws it.
    const out = outRef.current;
    if (ringLive(out)) {
      const replaced = out.callId ? out.callId !== callId : out.conversationId !== conversationId;
      if (replaced) {
        ++outSeq.current;
        if (out.callId) void withdraw(out.callId, ending, merge);
      }
    }
    // The held microphone now belongs to this call: the outgoing call's end must not let it go.
    outRef.current = null;
    inMedia.current = null;
    directRef.current = callId;
    setDirectCallId(callId);
    setOutgoing(null);
    awaiting.current = 'started';
    joinVideo.current = video ?? wantVideo.current;
    joinMedia.current = true;
    // Review round 1 (Codex 8): a join put off until the tab is shown runs only if this call is still the direct call
    // (it may have ended meanwhile), and asks the engine for this call and no other.
    const go = () => {
      if (directRef.current !== callId) return;
      // Review round 3 (Opus 3): the mute chosen while ringing goes to the join once; a later Unmute on the connecting
      // screen is the engine's own and is not undone when the call connects.
      const muted = preMutedRef.current;
      clearPreMute();
      void dRef.current.connect(conversationId, { muted, callId });
    };
    // Review round 6b (quality ratchet): one expression, so passing endedCall to the timers keeps this file in its limit.
    void (document.visibilityState === 'hidden' ? whenVisible(go) : go());
  }, [merge, preMutedRef, clearPreMute, wantVideo, ending, awaiting, joinMedia, joinVideo, rejoined, owed, outRef, setOutgoing]);

  // ── the caller ───────────────────────────────────────────────────────────────────────────────────────────────────
  const ring = useCallback((conversationId: string, video: boolean, onStart?: () => void) => {
    // Review round 5e (Gemini 1): while an Accept waits on the server, Call does nothing: the ring would take over the
    // camera the Accept opened, and a refused Accept would then stop it under the ring. Review round 5m coverage (Gemini
    // 5): nor during a sign-out, whose login would be gone before anything could end the ring.
    if (!dRef.current.account || ringLive(outRef.current) || inMedia.current || signOutUnderWay()) return;
    // Review round 3 (Gemini 5): Call in the chat of the direct call this tab has answered (still connecting) opens nothing:
    // the media held for that join stay with it, and the provider has already opened the call screen.
    const cur = directRef.current ? callsRef.current.get(directRef.current)?.call : undefined;
    if (cur && cur.conversationId === conversationId && !cur.endedAt) return;
    // Review round 5 (Opus M1, delta L1): a call in another chat still connecting gives up its held media and its video
    // choice with them, so this ring opens its own; that call is still ended if its join fails.
    if (joinMedia.current) {
      joinMedia.current = false;
      joinVideo.current = false;
      releaseHeld();
    }
    // Review round 5g (Gemini 5): only a ring that goes ahead stops a dictation or a voice note (D2), not a press ignored.
    onStart?.();
    const mine = ++outSeq.current;
    // Review round 3 (Opus 4): a Mute chosen on an earlier ring that was never answered is not this call's.
    clearPreMute();
    primeCallSound();
    // Review round 5 (Gemini delta 1): written through at once, so a late answer's reply sees this new ring.
    const start: Outgoing = { conversationId, video, callId: null, phase: 'starting', refusal: null };
    setOutgoing(start);
    void (async () => {
      const ok = await takeMedia(video, true, () => outSeq.current === mine);
      if (outSeq.current !== mine) return;
      if (!ok) {
        setOutgoing({ conversationId, video, callId: null, phase: 'refused', refusal: 'mic_refused' });
        return;
      }
      // Review round 5k (Opus 3): marked as sent, so a stale reply in this chat leaves its call to this ring.
      setOutgoing({ ...start, sent: true });
      const res = await trackRing(pendingRings, ringCall(conversationId, video));
      if (!res) return; // a sign-out took it and has ended its call (review round 5i, Opus F3)
      // Cancelled while the ring was out: take it back (withdrawStaleRing says which replies).
      if (outSeq.current !== mine) return withdrawStaleRing(res, ending, merge, directRef, rejoined, outRef, leftToRing);
      if (!res.ok) {
        releaseHeld();
        setOutgoing({ conversationId, video, callId: null, phase: 'refused', refusal: res.reason });
        return;
      }
      merge(res.state);
      const id = res.state.call.id;
      if (res.status === 'answered') {
        // Review round 2 (Codex 6): the answered call is the one this tab is already in (Call pressed on an old call line
        // while the call was minimised): nothing to join, so the held microphone and camera are let go here.
        // Review round 3: since Gemini 5 this is reached mostly when both pressed Call in one chat and this tab's Accept
        // already connects to it; that join still needs the held microphone, so it keeps it (the join lets it go).
        if (directRef.current === id) {
          if (awaiting.current === 'no') releaseHeld();
          setOutgoing(null);
          return;
        }
        // Review round 5 (Gemini 4): the other person ended it before this answer arrived (its end was not this tab's call
        // then, so nothing applied it): nobody to join, so the screen closes quietly, as Accept does in the same race.
        if (endedCall(id)) {
          releaseHeld();
          setOutgoing(null);
          return;
        }
        // Both pressed Call (D17): the other's ring was accepted for me, by this request. Otherwise the call was already
        // answered (on another device of mine, D8) and this joins it: a failure there only leaves (review round 5i, Opus F1).
        // Review round 5k (Codex 1): a last-moment answer to my own expired ring, handed to this ring (leftToRing), is
        // this tab's call too, so a failed join hangs it up rather than leave the other person waiting alone.
        connectTo(id, conversationId, undefined, !res.answeredHere && leftToRing.current?.id !== id);
        return;
      }
      if (res.status === 'busy' || res.status === 'ended') {
        releaseHeld();
        setOutgoing({ conversationId, video, callId: id, phase: res.status === 'busy' ? 'busy' : 'no_answer', refusal: null });
        return;
      }
      setOutgoing({ conversationId, video, callId: id, phase: res.state.call.rangAt ? 'ringing' : 'calling', refusal: null });
      // The end crossed this answer (the other person declined before it arrived): it was ignored then, since the call
      // was not this tab's yet. Apply it now, or the screen would say Calling… with no deadline.
      const fin = endedCall(id);
      if (fin) onEnd(fin);
    })();
  }, [connectTo, endedCall, merge, onEnd, releaseHeld, takeMedia, clearPreMute, ending, awaiting, joinMedia, joinVideo, pendingRings, leftToRing, callsRef, rejoined, outRef, setOutgoing]);

  useOutgoingTimers({ outgoing, calls, outRef, directRef, rejoined, leftToRing, ending, setOutgoing, connectTo, merge, endedCall, media }, owed);

  const closeOutgoing = useCallback(() => {
    const out = outRef.current;
    ++outSeq.current;
    releaseHeld();
    setOutgoing(null); // review rounds 5u (Gemini 2), 5v: the ref goes at once too (useOutgoingState)
    if (out?.callId && ringLive(out)) void withdraw(out.callId, ending, merge);
  }, [merge, releaseHeld, ending, outRef, setOutgoing]);

  // ── the person called ────────────────────────────────────────────────────────────────────────────────────────────
  // The person called: incoming, accept, decline, dismissIncoming.
  const incomingApi = useIncomingCall({
    account: d.account, calls, callsRef, state: inState, merge, endedCall, dRef, outRef, inSeq, inMedia, joinMedia, media, releaseForIncoming, connectTo, owed,
  });

  const hangUpDirect = useCallback(() => {
    const id = take(directRef);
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
  }, [merge, releaseHeld, dropJoin, owed]);

  return {
    calls,
    outgoing,
    ...incomingApi,
    incomingClosed: inState.incomingClosed,
    directCallId,
    ...mediaApi(media, outgoing !== null || directCallId !== null),
    ring,
    closeOutgoing,
    clearIncomingClosed: inState.clearClosed,
    hangUpDirect,
  };
}

/** What the screens read from the held media: the preview, the camera note and the controls before the call connects.
 *  Split from useDirectCallFlow (review round 5h, quality ratchet). */
function mediaApi(media: HeldMedia, directOnScreen: boolean) {
  return {
    preview: media.preview,
    // Review round 5 (Gemini 2): the note belongs to a direct call on screen, never to a group call joined later.
    cameraRefused: media.cameraRefused && directOnScreen,
    preMuted: media.preMuted,
    togglePreMute: media.togglePreMute,
    preCameraOn: media.preview !== null,
    togglePreCamera: media.togglePreCamera,
    switchPreCamera: media.switchPreCamera,
  };
}
