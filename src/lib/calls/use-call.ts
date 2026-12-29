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
import { useCallMic } from './use-call-mic';
import { useCallMove } from './use-call-move';
import { useCameraToggle, type CallRefs } from './use-camera-toggle';
import { useCallShare } from './use-call-share';
import { useCameraOnJoin } from './use-camera-on-join';
import { useCallEnds } from './use-call-ends';
import { EVEN_HIDDEN, hostHoursLeftOf, keepPassTerms, requestCallPass, type CallPass } from './call-pass';
// P1749: this hook is in the app shell (ChatLayer -> CallProvider). It imports only call-config.ts, which needs no
// engine value; the engine and everything that uses it load through call-runtime.ts when a call joins.
import {
  CALL_CAMERA_CONSTRAINTS,
  CALL_MAX_MS,
  CALL_ROOM_OPTIONS,
  HIDDEN_MAX_MS,
  callConnectOptions,
  emptySession,
  stripUndefined,
  type CallFailure,
  type CallStatus,
  type CallTile,
  type JoinOptions,
  type RemoteGone,
  type Session,
  type UseCall,
  type UseCallDeps,
  type UseCallOptions,
  joinsWhileHidden,
  pageHiddenFor,
} from './call-config';

import { loadCallRuntime, passWithEngine, releaseAny, releaseLateAny, runtime } from './call-loader';
import { tellTapJoined, useRecordingSide } from './use-recording-tap';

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
export type { CallFailure, CallPlace, RoomGoneAnswer, JoinOptions, CallStatus, CallTile, CallRoom, RemoteGone, UseCallDeps, UseCallOptions, UseCall } from './call-config';

// The engine's log level is set in call-runtime.ts, when the engine loads.

const defaultDeps: UseCallDeps = {
  requestPass: (id, signal, evenHidden, room, once, missed) => requestCallPass(id, { signal, room, missed, ...(evenHidden && EVEN_HIDDEN), ...(once && { attempts: 1 }) }),
  acquireMic,
  // P1777: the remembered camera as a wish, the default if it is gone.
  openCamera: () => openWithWish('cam', CALL_CAMERA_CONSTRAINTS),
  createRoom: (options) => new (runtime().Room)(options),
  wrapMicTrack: (track) => new (runtime().LocalAudioTrack)(track, undefined, true),
};

/** False once unmounted (review round 15, Opus H1). Set in a layout effect (round 16, Opus M1 and L1): its cleanup runs in
 *  the commit that unmounts, before a pending join can resume, and under StrictMode it is true again before any child's
 *  mount effect re-runs. A join already under way checks it at each step (round 17, Codex 1). Also runs when a Suspense
 *  boundary above hides this tree (round 17, Opus L3), and a join then in flight is left in 'joining' (round 18, Opus L4):
 *  keep useCall callers outside any boundary that can re-suspend (none above ChatLayer today). The unmount also takes
 *  this call's voice out of the mute signal (P1802). Split from useCall (P1793, quality ratchet). */
function useAlive(muteKey: symbol) {
  const alive = useRef(true);
  useLayoutEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      setCallMuted(muteKey, false);
    };
  }, [muteKey]);
  return alive;
}

/** The camera's on, pending, error and send-failed flags (split from useCall, quality ratchet). */
function useCameraFlags() {
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraPending, setCameraPending] = useState(false);
  const [cameraError, setCameraError] = useState(false);
  const [cameraSendFailed, setCameraSendFailed] = useState(false);
  const resetCamera = useCallback(() => {
    setCameraOn(false);
    setCameraPending(false);
    setCameraError(false);
    setCameraSendFailed(false);
  }, []);
  const view = { cameraOn, cameraPending, cameraError, cameraSendFailed };
  return { ...view, view, setCameraOn, setCameraPending, setCameraError, setCameraSendFailed, resetCamera };
}

/** The call's limits as of the last render, read by steps that run outside one (split from useCall, quality ratchet). */
function useLimits({ maxCallMs = CALL_MAX_MS, hiddenMaxMs = HIDDEN_MAX_MS, forceRelay = false }: UseCallOptions) {
  const limits = useRef({ maxCallMs, hiddenMaxMs, forceRelay });
  limits.current = { maxCallMs, hiddenMaxMs, forceRelay };
  return limits;
}

/** P1964: the caller's `onInCall` as of its last render, as one function that never changes (split from useCall, quality ratchet). */
function useTellInCall(onInCall: UseCallOptions['onInCall']) {
  const latest = useRef(onInCall);
  latest.current = onInCall;
  return useCallback((conversationId: string) => latest.current?.(conversationId), []);
}

/** A mute chosen before the call connects lives on the session from the start (split from join, quality ratchet). P1802: a
 *  call that starts muted holds the transcript from its first moment. */
function beginMuted(mine: Session, muted: boolean, setMuted: (m: boolean) => void, muteKey: symbol) {
  mine.muted = muted;
  if (muted) setMuted(true);
  setCallMuted(muteKey, muted);
}

/** D84: wanted on, with no microphone to turn on: muted. Says whether that was so. */
function mutedWithoutMic(mine: Session, setMuted: (m: boolean) => void, muteKey: symbol): boolean {
  if (mine.clone || mine.muted) return false;
  beginMuted(mine, true, setMuted, muteKey);
  return true;
}

/** The pass of a join. P1908: someone coming back to a breakout room that closed meanwhile joins the main room. */
async function passForJoin(requestPass: UseCallDeps['requestPass'], conversationId: string, signal: AbortSignal, opts?: JoinOptions) {
  const hidden = joinsWhileHidden(opts);
  if (!opts?.room) return requestPass(conversationId, signal, hidden);
  const first = await requestPass(conversationId, signal, hidden, opts.room);
  return !first.ok && (first.reason === 'room_closed' || first.reason === 'room_not_yours') ? requestPass(conversationId, signal, hidden, opts.roomOf) : first;
}

/** P1908: the host muted this person moments ago (they refreshed since): they arrive muted, and are told so. */
function mutedByHost(mine: Session, pass: CallPass, setMuted: (m: boolean) => void, setHostMuted: (m: boolean) => void, muteKey: symbol) {
  if (!pass.breakout?.muted) return;
  beginMuted(mine, true, setMuted, muteKey);
  setHostMuted(true);
}

/** P1865: whether the host muted this person. The notice goes once they are unmuted (by their own press); a later host mute raises it again. */
function useHostMuted(muted: boolean) {
  const [hostMuted, setHostMuted] = useState(false);
  useEffect(() => { if (!muted) setHostMuted(false); }, [muted]);
  return [hostMuted, setHostMuted] as const;
}

/** What the engine room says of this page's call (split from useCall, quality ratchet). */
function useRoomFlags() {
  const [muted, setMuted] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [tiles, setTiles] = useState<CallTile[]>([]);
  const [remoteGone, setRemoteGone] = useState<RemoteGone | null>(null);
  const [hostMuted, setHostMuted] = useHostMuted(muted);
  const camera = useCameraFlags();
  return { camera, view: { muted, audioBlocked, tiles, remoteGone, hostMuted }, setMuted, setAudioBlocked, setTiles, setRemoteGone, setHostMuted };
}

/** Sign-out leaves the call. An unmount releases whatever is open, no pending join continues, and the state reads idle so a
 *  StrictMode remount starts clean. (Split from useCall, quality ratchet.) */
function useLetGo({ session, gen, statusRef }: CallRefs, signedIn: boolean, end: (to: 'idle') => Promise<void>, setStatus: (s: CallStatus) => void, setFailure: (f: null) => void, resetFlags: () => void) {
  useEffect(() => {
    if (!signedIn && statusRef.current !== 'idle') void end('idle');
  }, [signedIn, end, statusRef]);
  useEffect(() => () => {
    gen.current += 1;
    const s = session.current;
    session.current = emptySession();
    void releaseAny(s);
    statusRef.current = 'idle';
    setStatus('idle');
    setFailure(null);
    resetFlags();
  }, [resetFlags, session, gen, statusRef, setStatus, setFailure]);
}

export function useCall(options: UseCallOptions): UseCall {
  const { signedIn } = options;
  const depsRef = useRef<UseCallDeps>({ ...defaultDeps });
  depsRef.current = { ...defaultDeps, ...stripUndefined(options) };
  const [status, setStatus] = useState<CallStatus>('idle');
  const [failure, setFailure] = useState<CallFailure | null>(null);
  const flags = useRoomFlags();
  const { camera, setMuted, setTiles, setHostMuted, setAudioBlocked } = flags;
  const { cameraOn, cameraPending, resetCamera, setCameraPending } = camera;
  const [deviceError, setDeviceError] = useState<UseCall['deviceError']>(null);
  const [eventMeeting, setEventMeeting] = useState(false);
  const [hostHoursLeft, setHostHoursLeft] = useState<UseCall['hostHoursLeft']>(null);

  const gen = useRef(0);
  /** P1802: this call's voice in the mute signal every room capture in the browser reads. */
  const muteKey = useRef(Symbol('call')).current;
  const alive = useAlive(muteKey);
  const session = useRef<Session>(emptySession());
  const statusRef = useRef<CallStatus>('idle');
  const limits = useLimits(options);
  const refs = { session, gen, statusRef, depsRef, muteKey, limits };
  const tellInCall = useTellInCall(options.onInCall);
  const { micLost, setLost, watchMic, micOn, toggleMute, reacquireMic } = useCallMic({ ...refs, setMuted, setTiles, setDeviceError });
  // P1780: the screen share's state and its start/stop (use-call-share.ts).
  const shareState = useCallShare(session, gen, statusRef);
  const { setShare, resetShare, onJoined } = shareState;
  // P1799: the recording this call reports its tracks to, and the joined room it reads (use-recording-tap.ts).
  const { tapRef, room } = useRecordingSide(options.recordingTap ?? null, session);

  const move = useCallback((next: CallStatus) => {
    statusRef.current = next;
    setStatus(next);
  }, []);

  const resetFlags = useCallback(() => {
    setTiles([]);
    setHostHoursLeft(null);
    resetShare();
    setMuted(false);
    setHostMuted(false);
    // P1802: at a join's start, and once an end has released the call (after a transcript that stops with the call has
    // stopped, on the way out): a capture that runs on after the call resumes.
    setCallMuted(muteKey, false);
    resetCamera();
    setAudioBlocked(false);
    setDeviceError(null);
    setLost(false);
  }, [resetShare, setLost, muteKey, resetCamera, setHostMuted, setMuted, setTiles, setAudioBlocked]);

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

  // P1908: an engine room's events, and the moves between the main room and its breakout rooms (use-call-move.ts).
  const { places, setPlace, resetPlace, wire } = useCallMove(refs, status, { ...flags, onRoomGone: options.onRoomGone, end, move, onJoined, setShare });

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
    mine.tap = tapRef.current;
    session.current = mine;
    const endMine = (to: 'idle' | CallFailure) => {
      if (session.current === mine) void end(to);
    };
    resetFlags();
    resetPlace();
    // A mute chosen while a direct call rang, or pressed while this call connects (review round 2, Codex 12), lives on
    // the session from the start; the publish below reads it then.
    beginMuted(mine, !!opts?.muted, setMuted, muteKey);
    setFailure(null);
    move('joining');
    const deps = depsRef.current;
    // P1749: the engine chunk loads alongside the pass request, or before it after a failed load (passWithEngine). Caught
    // here so a failure is never an unhandled rejection; passWithEngine reads it.
    const engineLoad = loadCallRuntime();
    engineLoad.catch(() => undefined);

    try {
      const result = await passWithEngine(engineLoad, () => !stale(), () => passForJoin(deps.requestPass, conversationId, mine.abort.signal, opts));
      if (stale()) return;
      if (!result.ok) return await end(result.reason);
      // Review round 1 (Codex 8): the pass names its call; a direct join connects only to the call it was asked for.
      if (opts?.callId && result.pass.callId !== opts.callId) return await end('call_over');

      mutedByHost(mine, result.pass, setMuted, setHostMuted, muteKey);
      // P1749: passWithEngine waited for the engine too, so it is loaded here, before anything is opened.
      const rt = runtime();

      const mic = await rt.openJoinMic(mine, deps.acquireMic, opts);
      if (stale()) return await rt.releaseLate(mine);
      if (mic === 'refused') return await end('mic_refused');
      const { clone } = mine;
      if (clone) watchMic(mine, clone);
      mutedWithoutMic(mine, setMuted, muteKey); // wanted and refused: they join muted

      // Rule 3: a hidden page opens no connection. The pass request already refuses one, and the microphone
      // prompt can outlast the page being shown. P1847: but for a one-on-one call the person just placed or accepted.
      if (pageHiddenFor(opts)) return await end('unavailable');
      const room = deps.createRoom(CALL_ROOM_OPTIONS);
      mine.room = room;
      keepPassTerms(mine, result.pass);
      const onPlayback = wire(mine, room, stale);

      await room.connect(result.pass.url, result.pass.token, callConnectOptions(limits.current.forceRelay));
      if (stale()) return await rt.releaseLate(mine);
      // Review round 4 (quality ratchet): the publish and its mute steps live in call-mic.ts (publishMic).
      if (clone && !(await rt.publishMic(room, clone, mine, deps.wrapMicTrack, stale))) return await rt.releaseLate(mine);
      setMuted(mine.muted);
      tellTapJoined(mine, clone); // P1799

      setEventMeeting(rt.startCallLimits(mine, endMine, limits, result.pass.meetingLatestEnd));
      setHostHoursLeft(hostHoursLeftOf(result.pass));

      setTiles(rt.tilesOf(room, mine.muted));
      onJoined(room, mine);
      setPlace(mine, rt.placeOf(result.pass), conversationId, result.pass);
      onPlayback();
      move('in-call');
      if (mutedWithoutMic(mine, setMuted, muteKey)) void micOn(); // Unmute was pressed while this connected
    } catch {
      // Any throw after the pass (a refused connect, a failed publish, an engine that cannot be created) releases the whole attempt.
      // P1749: a throw before the engine loaded has opened nothing, and releaseLate is only reachable through the engine.
      if (stale()) return await releaseLateAny(mine);
      return await end('failed');
    }
    tellInCall(conversationId); // P1964: outside the try, so nothing the caller does with it can end the call
  }, [end, move, onJoined, resetFlags, resetPlace, setPlace, wire, watchMic, muteKey, alive, tapRef, micOn, limits, setMuted, setHostMuted, setTiles, tellInCall]);

  const { leave, endedByServer } = useCallEnds(session, statusRef, end);

  const toggleCamera = useCameraToggle(refs, camera, setTiles);

  // P1777 D1: device choice (use-call-devices.ts).
  const devices = useCallDevices(session, gen, statusRef, depsRef, watchMic, setLost, setMuted, setTiles, setDeviceError, setCameraPending, setAudioBlocked);

  useLetGo(refs, signedIn, end, setStatus, setFailure, resetFlags);

  const joinWithCamera = useCameraOnJoin(join, status, toggleCamera, cameraOn, cameraPending); // P1825: JoinOptions.camera
  return {
    status, failure, ...flags.view, ...camera.view, micLost, deviceError, eventMeeting, hostHoursLeft,
    ...shareState.view,
    join: joinWithCamera, leave, endedByServer, toggleMute, toggleCamera, reacquireMic, room, ...devices, ...places,
  };
}
