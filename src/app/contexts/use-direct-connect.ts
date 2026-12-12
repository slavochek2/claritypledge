/**
 * @file use-direct-connect.ts
 * @description P1711 D16-D23 and P1799: what a direct call connects with, split from call-provider.tsx so it can be
 * tested on its own.
 */
import { useCallback, useRef, type MutableRefObject } from 'react';
import { signOutUnderWay } from '@/app/data/before-sign-out';
import type { JoinOptions } from '@/lib/calls/use-call';

/** D16-D23: what the direct flow connects with: the call screen opens, then the call starts; a video call turns the
 *  camera on. P1799 review r1: a direct call already recording asks Join / Leave first (`ask`, set once the notice
 *  exists); Leave leaves the direct call as Leave does (`leave`, P1793). As in useStartRoom, a newer press, Leave, a
 *  sign-out or another account while it asks stops it: each moves the provider's counter (`attempt`) on. A call stopped so
 *  is left too, unless a newer direct call has taken its place (leaving would end that one). */
export function useDirectConnect(
  cameraOn: boolean, toggleCamera: () => Promise<unknown>,
  start: (id: string, opts?: JoinOptions) => Promise<void>, setScreenOpen: (open: boolean) => void,
  ask: { current: ((id: string, current?: () => boolean) => Promise<boolean>) | null }, leave: { current: (() => void) | null },
  attempt: MutableRefObject<number>,
) {
  const turnCameraOn = useCallback(async () => {
    if (!cameraOn) await toggleCamera();
  }, [cameraOn, toggleCamera]);
  const connects = useRef(0);
  const connect = useCallback(async (id: string, opts?: JoinOptions) => {
    const mine = ++attempt.current;
    const nth = ++connects.current;
    const current = () => attempt.current === mine && !signOutUnderWay();
    const join = !ask.current || (await ask.current(id, current));
    if (!join || !current()) {
      if (connects.current === nth) leave.current?.();
      return;
    }
    setScreenOpen(true);
    await start(id, opts);
  }, [start, setScreenOpen, ask, leave, attempt]);
  return { turnCameraOn, connect };
}
