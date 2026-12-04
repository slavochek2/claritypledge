/**
 * @file room-capture-switch.ts
 * @description P1777: a microphone chosen by hand (in a call's menu) moves the transcript with it, so it never stays on
 * the old device. The archive up to the switch is kept (the tap's stop flushes it), and the tap starts again on the new
 * copy: the transcript does not stop. Not capturing, or mid-recovery: nothing to move (the recovery opens the new choice).
 */
import { useEffect, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { onMicSwitch } from '@/lib/audio/mic-owner';
import type { StoredCapture } from './room-capture-storage';
import { startTapWithRetry } from './room-capture-tap';
import type { MediaHandles } from './room-capture-handles';

/** Positional (the provider's own refs and writers) so the call in RoomCaptureProvider stays one statement. */
export function useFollowMicSwitch(
  media: MutableRefObject<MediaHandles>,
  storedRef: MutableRefObject<StoredCapture | null>,
  reconnectingRef: MutableRefObject<boolean>,
  genRef: MutableRefObject<number>,
  pausedRef: MutableRefObject<boolean>,
  trackEndedRef: MutableRefObject<(roomId: string) => void>,
  startSlices: (roomId: string) => Promise<void>,
  setMicLost: Dispatch<SetStateAction<boolean>>,
  setTapDown: Dispatch<SetStateAction<boolean>>,
): void {
  useEffect(() => onMicSwitch((take) => {
    const h = media.current;
    const roomId = storedRef.current?.roomId;
    if (!h.stream || !roomId || reconnectingRef.current) return true;
    const gen = genRef.current;
    const next = take();
    const old = h.stream;
    h.slices?.stop();
    h.slices = null;
    old.getTracks().forEach((t) => { t.onended = null; t.stop(); });
    h.stream = next;
    h.lastSignalAt = Date.now();
    for (const track of next.getTracks()) track.onended = () => trackEndedRef.current(roomId);
    setMicLost(false);
    if (!pausedRef.current) {
      const current = () => genRef.current === gen && media.current.stream === next;
      void startTapWithRetry(() => startSlices(roomId), current).then((ok) => {
        if (current()) setTapDown(!ok);
      });
    }
    return true;
  }, { follow: true }), [media, storedRef, reconnectingRef, genRef, pausedRef, trackEndedRef, startSlices, setMicLost, setTapDown]);
}
