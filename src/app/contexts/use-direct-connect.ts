/**
 * @file use-direct-connect.ts
 * @description P1711 D16-D23 and P1799: what a direct call connects with, split from call-provider.tsx so it can be
 * tested on its own.
 */
import { useCallback } from 'react';
import type { JoinOptions } from '@/lib/calls/use-call';

/** D16-D23: what the direct flow connects with: the call screen opens, then the call starts; a video call turns the
 *  camera on. P1799 review r1: a direct call already recording asks Join / Leave first (`ask`, set once the notice
 *  exists); Leave leaves the direct call as Leave does (`leave`, P1793). */
export function useDirectConnect(
  cameraOn: boolean, toggleCamera: () => Promise<unknown>,
  start: (id: string, opts?: JoinOptions) => Promise<void>, setScreenOpen: (open: boolean) => void,
  ask: { current: ((id: string) => Promise<boolean>) | null }, leave: { current: (() => void) | null },
) {
  const turnCameraOn = useCallback(async () => {
    if (!cameraOn) await toggleCamera();
  }, [cameraOn, toggleCamera]);
  const connect = useCallback(async (id: string, opts?: JoinOptions) => {
    if (ask.current && !(await ask.current(id))) {
      leave.current?.();
      return;
    }
    setScreenOpen(true);
    await start(id, opts);
  }, [start, setScreenOpen, ask, leave]);
  return { turnCameraOn, connect };
}
