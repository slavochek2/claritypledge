/**
 * @file use-call.ts
 * @description P1688: one call's state machine, behind one hook.
 *
 * idle -> joining -> in-call <-> reconnecting -> leaving -> idle | failed(reason).
 *
 * Microphone: `acquireMic()` hands this call a stream it owns. The call publishes a CLONE of that
 * track, never the original, and the engine is told NOT to stop local tracks on unpublish. The call
 * stops its own clone and its own stream on leave, so room capture's copy is never touched.
 * Mute uses the engine's own mute on the published track: for a track the caller supplied, the
 * engine only sets `enabled` on that same clone (it never stops or re-acquires it; see the engine
 * source lines quoted in the P1688 report). No audio-processing option is set anywhere: echo
 * cancelling stays at the browser default.
 *
 * Every await re-checks a generation counter, as room capture does: a leave, an unmount or a newer
 * join during any wait ends that attempt and releases what it opened. Every attempt owns exactly one
 * teardown, so a late finisher can only ever touch its own attempt.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { acquireMic } from '@/lib/audio/mic-owner';
import { setCallMuted } from '@/lib/audio/call-mute-signal';
import { openWithWish } from './call-devices';
import { useCallDevices } from './use-call-devices';
import { useCallShare } from './use-call-share';
import { requestCallPass } from './call-pass';
// P1749: this hook is in the app shell (ChatLayer -> CallProvider). It imports only call-config.ts, which needs no
// engine value; the engine and everything that uses it load through call-runtime.ts when a call joins.
import {
  CALL_CAMERA_CONSTRAINTS,
  CALL_MAX_MS,
  CALL_ROOM_OPTIONS,
  HIDDEN_MAX_MS,
  callConnectOptions,
  emptySession,
  type CallFailure,
  type CallStatus,
  type CallTile,
  type JoinOptions,
  type Session,
  type UseCall,
  type UseCallDeps,
  type UseCallOptions,
} from './call-config';

import { loadCallRuntime, passWithEngine, releaseAny, releaseLateAny, runtime } from './call-loader';

export {
  CALL_CAMERA_CONSTRAINTS,
  CALL_VIDEO_MAX_BITRATE,
  ROOM_CALL_MAX_MS,
  isFinalEnd,
  CALL_MAX_MS,
  CAMERA_PUBLISH_ATTEMPTS,
  HIDDEN_MAX_MS,
  RELEASE_TIMEOUT_MS,
  RECONNECT_MAX_ATTEMPTS,
  RECONNECT_MAX_TOTAL_MS,
  callReconnectPolicy,
  CALL_ROOM_OPTIONS,
  callConnectOptions,
} from './call-config';
export type { CallFailure, JoinOptions, CallStatus, CallTile, CallRoom, UseCallDeps, UseCallOptions, UseCall } from './call-config';

// The engine's log level is set in call-runtime.ts, when the engine loads.

const defaultDeps: UseCallDeps = {
  requestPass: (id, signal) => requestCallPass(id, { signal }),
  acquireMic,
  // P1777: the remembered camera as a wish, the default if it is gone.
  openCamera: () => openWithWish('cam', CALL_CAMERA_CONSTRAINTS),
  createRoom: (options) => new (runtime().Room)(options),
  wrapMicTrack: (track) => new (runtime().LocalAudioTrack)(track, undefined, true),
};

/** "Microphone lost": the state for the screen and a ref read by the steps that run outside a render. */
function useMicLost() {
  const [micLost, setMicLost] = useState(false);
  const micLostRef = useRef(false);
  const setLost = useCallback((lost: boolean) => {
    micLostRef.current = lost;
    setMicLost(lost);
  }, []);
  return { micLost, micLostRef, setLost };
}

export function useCall(options: UseCallOptions): UseCall {
  const { signedIn, maxCallMs = CALL_MAX_MS, hiddenMaxMs = HIDDEN_MAX_MS, forceRelay = false } = options;
  const depsRef = useRef<UseCallDeps>({ ...defaultDeps });
  depsRef.current = { ...defaultDeps, ...stripUndefined(options) };
  const [status, setStatus] = useState<CallStatus>('idle');
  const [failure, setFailure] = useState<CallFailure | null>(null);
  const [muted, setMuted] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraPending, setCameraPending] = useState(false);
  const [cameraError, setCameraError] = useState(false);
  const [cameraSendFailed, setCameraSendFailed] = useState(false);
  const { micLost, micLostRef, setLost } = useMicLost();
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [deviceError, setDeviceError] = useState<UseCall['deviceError']>(null);
  const [tiles, setTiles] = useState<CallTile[]>([]);
  const [eventMeeting, setEventMeeting] = useState(false);

  const gen = useRef(0);
  /** False once unmounted (review round 15, Opus H1). Set in a layout effect (round 16, Opus M1 and L1): its cleanup runs in
   *  the commit that unmounts, before a pending join can resume, and under StrictMode it is true again before any child's
   *  mount effect re-runs. A join already under way checks it at each step (round 17, Codex 1). Also runs when a Suspense
   *  boundary above hides this tree (round 17, Opus L3), and a join then in flight is left in 'joining' (round 18, Opus L4):
   *  keep useCall callers outside any boundary that can re-suspend (none above ChatLayer today). */
  const alive = useRef(true);
  /** P1802: this call's voice in the mute signal every room capture in the browser reads. */
  const muteKey = useRef(Symbol('call')).current;
  useLayoutEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      setCallMuted(muteKey, false);
    };
  }, [muteKey]);
  const session = useRef<Session>(emptySession());
  const statusRef = useRef<CallStatus>('idle');
  // P1780: the screen share's state and its start/stop (use-call-share.ts).
  const shareState = useCallShare(session, gen, statusRef);
  const { setShare, resetShare, onJoined } = shareState;
  const limits = useRef({ maxCallMs, hiddenMaxMs, forceRelay });
  limits.current = { maxCallMs, hiddenMaxMs, forceRelay };

  const move = useCallback((next: CallStatus) => {
    statusRef.current = next;
    setStatus(next);
  }, []);

  const resetFlags = useCallback(() => {
    setTiles([]);
    resetShare();
    setMuted(false);
    // P1802: at a join's start, and once an end has released the call (after a transcript that stops with the call has
    // stopped, on the way out): a capture that runs on after the call resumes.
    setCallMuted(muteKey, false);
    setCameraOn(false);
    setCameraPending(false);
    setCameraError(false);
    setCameraSendFailed(false);
    setAudioBlocked(false);
    setDeviceError(null);
    setLost(false);
  }, [resetShare, setLost, muteKey]);

  /** Marks the microphone lost when this clone's source ends (unplugged). Never reopens it. */
  const watchMic = useCallback((s: Session, clone: MediaStreamTrack) => {
    const onEnded = () => {
      if (session.current === s && s.clone === clone && !s.ending) setLost(true);
    };
    clone.addEventListener('ended', onEnded);
    s.detach.push(() => clone.removeEventListener('ended', onEnded));
  }, [setLost]);

  /**
   * Ends the current attempt and lands on `to`. Reads `leaving` for every kind of end while the
   * release is in flight. A second end during the release joins the first; only a person's Leave may
   * change where it lands. A newer attempt (or an unmount) makes the final state writes skip.
   */
  const end = useCallback(async (to: 'idle' | CallFailure) => {
    const s = session.current;
    if (s.ending) {
      if (to === 'idle') s.target = 'idle';
      await s.ending;
      return;
    }
    s.target = to;
    const myGen = ++gen.current;
    move('leaving');
    s.ending = (async () => {
      await releaseAny(s);
      if (gen.current !== myGen) return;
      if (session.current === s) session.current = emptySession();
      resetFlags();
      if (s.target === 'idle') {
        setFailure(null);
        move('idle');
      } else {
        setFailure(s.target);
        move('failed');
      }
    })();
    await s.ending;
  }, [move, resetFlags]);

  const join = useCallback(async (conversationId: string, opts?: JoinOptions) => {
    // P1711 review round 15 (Opus H1): an unmounted hook never joins. A caller still holding `join` (a switch that was
    // waiting on the old call's leave when its provider was remounted) would otherwise open the microphone and connect
    // with nothing on screen to end the call.
    if (!alive.current) return;
    if (statusRef.current !== 'idle' && statusRef.current !== 'failed') return;
    const myGen = ++gen.current;
    // Round 17 (Codex 1, GLM 5): a join already past its start stops at its next step once the hook is gone, also in the
    // commit that unmounts it, before the passive cleanup moves `gen` on.
    const stale = () => gen.current !== myGen || !alive.current;
    const mine = emptySession();
    session.current = mine;
    const endMine = (to: 'idle' | CallFailure) => {
      if (session.current === mine) void end(to);
    };
    resetFlags();
    // A mute chosen while a direct call rang, or pressed while this call connects (review round 2, Codex 12), lives on
    // the session from the start; the publish below reads it then.
    mine.muted = !!opts?.muted;
    if (mine.muted) setMuted(true);
    setCallMuted(muteKey, mine.muted);   // P1802: a call that starts muted holds the transcript from its first moment
    setFailure(null);
    move('joining');
    const deps = depsRef.current;
    // P1749: the engine chunk loads alongside the pass request, or before it after a failed load (passWithEngine). Caught
    // here so a failure is never an unhandled rejection; passWithEngine reads it.
    const engineLoad = loadCallRuntime();
    engineLoad.catch(() => undefined);

    try {
      const result = await passWithEngine(engineLoad, () => !stale(), () => deps.requestPass(conversationId, mine.abort.signal));
      if (stale()) return;
      if (!result.ok) return await end(result.reason);
      // Review round 1 (Codex 8): the pass names its call; a direct join connects only to the call it was asked for.
      if (opts?.callId && result.pass.callId !== opts.callId) return await end('call_over');

      // P1749: passWithEngine waited for the engine too, so it is loaded here, before anything is opened.
      const rt = runtime();

      let stream: MediaStream;
      try {
        stream = await deps.acquireMic();
      } catch {
        if (stale()) return;
        return await end('mic_refused');
      }
      mine.micStream = stream;
      if (stale()) return await rt.releaseLate(mine);
      const original = stream.getAudioTracks()[0];
      if (!original) return await end('mic_refused');
      const clone = original.clone();
      mine.clone = clone;
      watchMic(mine, clone);

      // Rule 3: a hidden page opens no connection. The pass request already refuses one, and the microphone
      // prompt can outlast the page being shown.
      if (document.visibilityState === 'hidden') return await end('unavailable');
      const room = deps.createRoom(CALL_ROOM_OPTIONS);
      mine.room = room;
      mine.shareAllowed = result.pass.share === true;
      const onPlayback = rt.wireRoomEvents(room, { mine, stale, move, endMine, setTiles, setAudioBlocked, setShare });

      await room.connect(result.pass.url, result.pass.token, callConnectOptions(limits.current.forceRelay));
      if (stale()) return await rt.releaseLate(mine);
      // Review round 4 (quality ratchet): the publish and its mute steps live in call-mic.ts (publishMic).
      if (!(await rt.publishMic(room, clone, mine, deps.wrapMicTrack, stale))) return await rt.releaseLate(mine);
      setMuted(mine.muted);

      setEventMeeting(rt.startCallLimits(mine, endMine, limits, result.pass.meetingLatestEnd));

      setTiles(rt.tilesOf(room, mine.muted));
      onJoined(room, mine);
      onPlayback();
      move('in-call');
    } catch {
      // Any throw after the pass (a refused connect, a failed publish, an engine that cannot be created) releases the whole attempt.
      // P1749: a throw before the engine loaded has opened nothing, and releaseLate is only reachable through the engine.
      if (stale()) return await releaseLateAny(mine);
      await end('failed');
    }
  }, [end, move, onJoined, resetFlags, setShare, watchMic, muteKey]);

  const leave = useCallback(async () => {
    const s = session.current;
    if (statusRef.current === 'idle' && !s.room && !s.micStream) return;
    await end('idle');
  }, [end]);

  /** P1711 review round 2 (Codex 5): the server ended this call (the hour, the month's limit), and the page learned it
   *  first: leave as ended, so the end message shows with OK. Nothing open: nothing to end. */
  const endedByServer = useCallback(async () => {
    const s = session.current;
    if (statusRef.current === 'idle' && !s.room && !s.micStream) return;
    // Review round 73 (Codex 1): the server ends a call by removing its people before it deletes the room, so a release
    // already under way may be heading for "removed" or a lost connection. That end was this one, so it lands as ended;
    // a person's own Leave (idle) and any other failure keep where they were going.
    if (s.ending && (s.target === 'removed' || s.target === 'connection_lost')) s.target = 'ended';
    await end('ended');
  }, [end]);

  const toggleMute = useCallback(async () => {
    const s = session.current;
    const clone = s.clone;
    // Review round 2 (Codex 12): the call screen offers Mute while the call connects. Then the press is recorded on the
    // session and the copy it already has; the join publishes by it and brings the published track in line after the
    // publish (the engine would switch a raw track back on when it wraps it, so nothing is muted through it here).
    if (statusRef.current === 'joining' && !s.ending) {
      s.muted = !s.muted;
      setCallMuted(muteKey, s.muted);   // P1802: at the press
      if (clone) clone.enabled = !s.muted;
      setMuted(s.muted);
      return;
    }
    if (!clone || s.ending || (statusRef.current !== 'in-call' && statusRef.current !== 'reconnecting')) return;
    const myGen = gen.current;
    // P1802: the transcript hears the press now, not once the engine has confirmed it (muteSteps flips s.muted to this).
    setCallMuted(muteKey, !s.muted);
    // Review round 4 (quality ratchet): the steps live in call-mic.ts (muteSteps).
    await runtime().muteSteps(s, clone, () => gen.current === myGen && session.current === s && !s.ending, setMuted, setTiles);
  }, [muteKey]);

  const toggleCamera = useCallback(async () => {
    const s = session.current;
    const room = s.room;
    if (!room || s.cameraBusy) return;
    // A session with a room joined through the engine, so it is loaded (P1749).
    const { publishCamera, releaseCamera, tilesOf } = runtime();
    const myGen = gen.current;
    const live = () => gen.current === myGen && session.current === s;
    if (s.videoTracks.length > 0) {
      // Off is a privacy action: it works in any state that has a camera and stops the hardware at once.
      s.cameraBusy = true;
      setCameraPending(true);
      try {
        await releaseCamera(s, room);
      } finally {
        s.cameraBusy = false;
        if (live()) {
          setCameraPending(false);
          setCameraOn(false);
          setTiles(tilesOf(room, s.muted));
        }
      }
      return;
    }
    if (statusRef.current !== 'in-call') return;
    s.cameraBusy = true;
    setCameraPending(true);
    setCameraError(false);
    setCameraSendFailed(false);
    try {
      let stream: MediaStream;
      try {
        stream = await depsRef.current.openCamera();
      } catch {
        if (live()) setCameraError(true);
        return;
      }
      const track = stream.getVideoTracks()[0];
      if (!track || !live()) {
        stream.getTracks().forEach((t) => t.stop());
        if (!track && live()) setCameraError(true);
        return;
      }
      s.videoTracks.push(track);
      if (!(await publishCamera(s, room, track, live))) {
        stream.getTracks().forEach((t) => t.stop());
        await releaseCamera(s, room);
        if (live()) {
          // The camera opened; it is the sending that failed, whatever the reason.
          setCameraError(true);
          setCameraSendFailed(true);
        }
        return;
      }
      if (!live()) {
        await releaseCamera(s, room);
        return;
      }
      setCameraOn(true);
      setTiles(tilesOf(room, s.muted));
    } finally {
      s.cameraBusy = false;
      if (live()) setCameraPending(false);
    }
  }, []);

  const reacquireMic = useCallback(async () => {
    const s = session.current;
    const room = s.room;
    if (!room || s.micBusy || !micLostRef.current) return;
    if (statusRef.current !== 'in-call' && statusRef.current !== 'reconnecting') return;
    const myGen = gen.current;
    const live = () => gen.current === myGen && session.current === s;
    s.micBusy = true;
    try {
      await runtime().reacquireMicSteps({ s, room, live, depsRef, watchMic, setLost, setMuted, setTiles });
    } finally {
      s.micBusy = false;
    }
  }, [micLostRef, setLost, watchMic]);

  // P1777 D1: device choice (use-call-devices.ts).
  const { switchMic, switchCamera, setSpeaker, deviceInUse, startAudio } = useCallDevices(session, gen, statusRef, depsRef, watchMic, setLost, setMuted, setTiles, setDeviceError, setCameraPending, setAudioBlocked);

  // Sign-out leaves the call.
  useEffect(() => {
    if (!signedIn && statusRef.current !== 'idle') void end('idle');
  }, [signedIn, end]);

  // Unmount: whatever is open is released, no pending join continues, and the state reads idle so a StrictMode remount starts clean.
  useEffect(() => {
    return () => {
      gen.current += 1;
      const s = session.current;
      session.current = emptySession();
      void releaseAny(s);
      statusRef.current = 'idle';
      setStatus('idle');
      setFailure(null);
      resetFlags();
    };
  }, [resetFlags]);

  return {
    status, failure, muted, cameraOn, cameraPending, cameraError, cameraSendFailed, micLost, audioBlocked, deviceError, tiles, eventMeeting,
    ...shareState.view,
    join, leave, endedByServer, toggleMute, toggleCamera, reacquireMic, startAudio, switchMic, switchCamera, setSpeaker, deviceInUse,
  };
}

function stripUndefined(o: UseCallOptions): Partial<UseCallDeps> {
  const out: Partial<UseCallDeps> = {};
  if (o.requestPass) out.requestPass = o.requestPass;
  if (o.acquireMic) out.acquireMic = o.acquireMic;
  if (o.openCamera) out.openCamera = o.openCamera;
  if (o.createRoom) out.createRoom = o.createRoom;
  if (o.wrapMicTrack) out.wrapMicTrack = o.wrapMicTrack;
  return out;
}
