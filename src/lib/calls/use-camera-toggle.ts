/**
 * @file use-camera-toggle.ts
 * @description The camera's on/off press, split from useCall (P1908, quality ratchet). The steps load with the engine.
 */
import { useCallback, type MutableRefObject } from 'react';
import type { CallStatus, CallTile, Session, UseCallDeps } from './call-config';
import { runtime } from './call-loader';

/** What every step of a call reads as it is now. The refs never change. */
export interface CallRefs {
  session: MutableRefObject<Session>;
  gen: MutableRefObject<number>;
  statusRef: MutableRefObject<CallStatus>;
  depsRef: { readonly current: UseCallDeps };
  /** This call's voice in the browser's mute signal. */
  muteKey: symbol;
  limits: { readonly current: { forceRelay: boolean } };
}
export interface CameraSetters {
  setCameraOn: (on: boolean) => void;
  setCameraPending: (on: boolean) => void;
  setCameraError: (on: boolean) => void;
  setCameraSendFailed: (on: boolean) => void;
}

export function useCameraToggle({ session, gen, statusRef, depsRef }: CallRefs, { setCameraOn, setCameraPending, setCameraError, setCameraSendFailed }: CameraSetters, setTiles: (tiles: CallTile[]) => void) {
  return useCallback(async () => {
    const s = session.current;
    const room = s.room;
    if (s.moving && s.videoTracks.length > 0) {
      // P1908: between two rooms there may be no room, and the devices are held; off still stops the hardware at once.
      setCameraOn(false);
      await runtime().releaseCamera(s, room);
      return;
    }
    if (!room || s.cameraBusy) return;
    // A session with a room joined through the engine, so it is loaded (P1749).
    const { cameraOnSteps, releaseCamera, tilesOf } = runtime();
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
      // Open, copy for sending (P1799) and publish: call-camera.ts.
      await cameraOnSteps(s, room, depsRef.current.openCamera, live, { setCameraError, setCameraSendFailed, setCameraOn, setTiles });
    } finally {
      s.cameraBusy = false;
      if (live()) setCameraPending(false);
    }
  }, [setCameraOn, setCameraPending, setCameraError, setCameraSendFailed, setTiles, session, gen, statusRef, depsRef]);
}
