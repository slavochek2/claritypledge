/**
 * @file use-call-devices.ts
 * @description P1777 D1: one call's device choice: the microphone follows a switch made by hand (mic-owner opens the new
 * device first), the camera is swapped in place while on (remembered only while off), and the call's sound goes to the
 * chosen speaker, and a press that starts sound the browser held back. Split from use-call.ts (quality ratchet); it shares that hook's session, generation and state writers.
 */
import { useCallback, useEffect, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { onMicSwitch, switchMic as switchMicOwner } from '@/lib/audio/mic-owner';
import { applySpeaker, cameraBusy, exactConstraints, rememberDevice, trackDeviceId } from './call-devices';
import { CALL_CAMERA_CONSTRAINTS, type CallStatus, type CallTile, type Session, type UseCall, type UseCallDeps } from './call-config';
import { runtime } from './call-loader';

async function openExactly(deviceId: string): Promise<MediaStreamTrack> {
  const stream = await navigator.mediaDevices.getUserMedia({ video: exactConstraints(deviceId, CALL_CAMERA_CONSTRAINTS) });
  const [track] = stream.getVideoTracks();
  stream.getTracks().forEach((t) => { if (t !== track) t.stop(); });
  if (!track) throw new Error('no camera track');
  return track;
}

/** Positional (useCall's own refs and state writers, in this order) so the call in useCall stays one statement. */
export function useCallDevices(
  session: MutableRefObject<Session>,
  gen: MutableRefObject<number>,
  statusRef: MutableRefObject<CallStatus>,
  depsRef: { readonly current: UseCallDeps },
  watchMic: (s: Session, clone: MediaStreamTrack) => void,
  setLost: (lost: boolean) => void,
  setMuted: (muted: boolean) => void,
  setTiles: (tiles: CallTile[]) => void,
  setDeviceError: Dispatch<SetStateAction<UseCall['deviceError']>>,
  setCameraPending: (pending: boolean) => void,
  setAudioBlocked: (blocked: boolean) => void,
): Pick<UseCall, 'switchMic' | 'switchCamera' | 'setSpeaker' | 'deviceInUse' | 'startAudio'> {
  // P1777 D1: a microphone chosen by hand moves this call's published microphone with it (mic-owner opens it first).
  // Not in a call: nothing to move. Connecting: the menu is not offered then; a switch that lands meanwhile is applied
  // by the join itself, which opens the remembered device.
  useEffect(() => onMicSwitch(async (take) => {
    const s = session.current;
    const room = s.room;
    if (!room || !s.clone || s.ending || s.micBusy) return !s.micBusy;
    if (statusRef.current !== 'in-call' && statusRef.current !== 'reconnecting') return true;
    const myGen = gen.current;
    const live = () => gen.current === myGen && session.current === s && !s.ending;
    s.micBusy = true;
    try {
      const ok = await runtime().switchMicSteps({ s, room, live, depsRef, watchMic, setLost, setMuted, setTiles }, take);
      if (live()) setDeviceError(ok ? null : 'mic');
      return ok;
    } finally {
      s.micBusy = false;
    }
  }), [session, gen, statusRef, depsRef, watchMic, setLost, setMuted, setTiles, setDeviceError]);

  /** P1777 D1: a camera chosen by hand. Off: remembered only, and the camera stays off. On: the new camera opens first
   *  (exactly that one, no fallback, so nobody is shown through a camera they did not choose), then replaces the old. A
   *  phone that holds one camera at a time refuses that: the old one is let go first, and comes back if the new one fails. */
  const switchCamera = useCallback(async (deviceId: string) => {
    const s = session.current;
    const room = s.room;
    if (!room || s.videoTracks.length === 0) {
      rememberDevice('cam', deviceId);
      return true;
    }
    if (s.cameraBusy) return false;
    const myGen = gen.current;
    const live = () => gen.current === myGen && session.current === s;
    /** Leave stops it at once, wherever the switch stands by then. */
    const open = async (id: string) => {
      const opened = await openExactly(id);
      if (s.abort.signal.aborted) opened.stop();
      else s.abort.signal.addEventListener('abort', () => opened.stop(), { once: true });
      return opened;
    };
    s.cameraBusy = true;
    setCameraPending(true);
    try {
      let track: MediaStreamTrack | undefined;
      let busy = false;
      try {
        track = await open(deviceId);
      } catch (e) {
        busy = cameraBusy(e);
      }
      // The camera was turned off, or the call moved on, while the new one opened: it is let go, never shown.
      if (track && (!live() || s.videoTracks.length === 0)) {
        track.stop();
        return false;
      }
      const ok = track
        ? await runtime().switchCameraSteps(s, room, track, live)
        : busy && (await runtime().switchCameraAlone(s, room, deviceId, open, live));
      if (live()) {
        setDeviceError(ok ? null : 'cam');
        if (ok) rememberDevice('cam', deviceId);
        if (ok || busy) setTiles(runtime().tilesOf(room, s.muted)); // busy: the old camera may have come back as a new picture
      }
      return ok;
    } finally {
      s.cameraBusy = false;
      if (live()) setCameraPending(false);
    }
  }, [session, gen, setCameraPending, setDeviceError, setTiles]);

  /** P1777 D1: the call's sound goes to this speaker, on every remote voice now and on those that arrive later. */
  const setSpeaker = useCallback(async (deviceId: string) => {
    const els = [...session.current.audio.values()];
    const results = await Promise.all(els.map((el) => applySpeaker(el, deviceId)));
    const ok = results.every(Boolean);
    if (ok) rememberDevice('speaker', deviceId);
    setDeviceError(ok ? null : 'speaker');
    return ok;
  }, [session, setDeviceError]);

  const deviceInUse = useCallback((kind: 'mic' | 'cam') => {
    const s = session.current;
    return trackDeviceId(kind === 'mic' ? s.clone : s.videoTracks[s.videoTracks.length - 1]);
  }, [session]);

  /** Starts remote audio the browser refused to play. Runs only on the person's press (a browser needs one). */
  const startAudio = useCallback(async () => {
    const s = session.current;
    const room = s.room;
    if (!room) return;
    try {
      await room.startAudio();
    } catch {
      // still blocked: the button stays
    }
    if (session.current === s) setAudioBlocked(!room.canPlaybackAudio);
  }, [session, setAudioBlocked]);

  /** Review round 4 (Gemini 1): a device that will not open fails before any listener runs, so the call's notice is set
   *  here too ("the existing microphone notice says so"). */
  const pickMic = useCallback(async (deviceId: string) => {
    const s = session.current;
    const ok = await switchMicOwner(deviceId);
    if (!ok && session.current === s && s.room && !s.ending) setDeviceError('mic');
    return ok;
  }, [session, setDeviceError]);

  return { switchMic: pickMic, switchCamera, setSpeaker, deviceInUse, startAudio };
}
