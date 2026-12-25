/**
 * @file use-camera-off-while-away.ts
 * @description P1910: Android stops the camera of an app that is no longer on the screen, and the other person is left with
 * your last picture for about 6 seconds, then your camera stays dead after you return although its button says it is on
 * (P1910, Part 0, questions 1 and 10). So the page switches the camera off itself when it is hidden, which shows your
 * profile picture at once, and on again when you are back. In the floating window the page is not hidden: the camera stays on.
 * Only in the Android app, and only a camera that was on.
 */
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { getStoreAppInfo } from '@/lib/store-app';
import type { UseCall } from '@/lib/calls/call-config';

const hiddenNow = () => document.visibilityState === 'hidden';

function subscribe(l: () => void) {
  document.addEventListener('visibilitychange', l);
  return () => document.removeEventListener('visibilitychange', l);
}

export function useCameraOffWhileAway({ status, cameraOn, cameraPending, toggleCamera }: Pick<UseCall, 'status' | 'cameraOn' | 'cameraPending' | 'toggleCamera'>): void {
  const away = useSyncExternalStore(subscribe, hiddenNow, () => false);
  /** Switched off here, so it is this that switches it on again. */
  const ours = useRef(false);
  const live = status === 'in-call' || status === 'reconnecting';
  useEffect(() => {
    if (!live) { ours.current = false; return; }
    if (getStoreAppInfo()?.shell !== 'capacitor' || cameraPending) return; // it runs again once the camera has settled
    if (away && cameraOn) {
      ours.current = true;
      void toggleCamera();
    } else if (!away && cameraOn) {
      ours.current = false; // on again, whoever did it: switching it off is theirs from here
    } else if (!away && ours.current && !cameraOn && status === 'in-call') {
      ours.current = false;
      void toggleCamera();
    }
  }, [away, live, status, cameraOn, cameraPending, toggleCamera]);
}
