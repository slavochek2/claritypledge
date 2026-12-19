/**
 * @file use-mic-on.ts
 * @description P1857 D84: Unmute in a call that was joined without a microphone. The press opens it (the browser may ask then)
 * and publishes it; refused, the person stays in the call, muted, and the call's notice says so. A press while the new
 * microphone is being published is the next choice and holds.
 */
import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { setCallMuted } from '@/lib/audio/call-mute-signal';
import type { CallTile, Session, UseCall, UseCallDeps } from './call-config';
import { runtime } from './call-loader';

export function useMicOn(c: {
  session: MutableRefObject<Session>;
  gen: MutableRefObject<number>;
  depsRef: { readonly current: UseCallDeps };
  muteKey: symbol;
  watchMic: (s: Session, clone: MediaStreamTrack) => void;
  setLost: (lost: boolean) => void;
  setMuted: (muted: boolean) => void;
  setTiles: (tiles: CallTile[]) => void;
  setDeviceError: Dispatch<SetStateAction<UseCall['deviceError']>>;
}): () => Promise<void> {
  const { session, gen, depsRef, muteKey, watchMic, setLost, setMuted, setTiles, setDeviceError } = c;
  return useCallback(async () => {
    const s = session.current;
    const { room } = s;
    if (!room || s.clone || s.ending) return;
    const myGen = gen.current;
    const live = () => gen.current === myGen && session.current === s && !s.ending;
    if (s.micBusy) {
      if (!s.spare) return; // the browser is still asking
      setCallMuted(muteKey, !s.muted);
      return runtime().muteSteps(s, s.spare.clone, live, setMuted, setTiles);
    }
    s.micBusy = true;
    setDeviceError(null);
    const acquireMic = async () => {
      const stream = await depsRef.current.acquireMic();
      s.muted = false;
      return stream;
    };
    try {
      await runtime().reacquireMicSteps({ s, room, live, depsRef: { current: { ...depsRef.current, acquireMic } }, watchMic, setLost, setMuted, setTiles });
      if (!live()) return;
      if (!s.clone) {
        s.muted = true;
        setMuted(true);
        setTiles(runtime().tilesOf(room, true));
        setDeviceError('mic-off');
      }
      setCallMuted(muteKey, s.muted);
      s.tap?.muted(s.muted);
    } finally {
      s.micBusy = false;
    }
  }, [session, gen, depsRef, muteKey, watchMic, setLost, setMuted, setTiles, setDeviceError]);
}
