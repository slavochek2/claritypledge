/**
 * @file use-call-mic.ts
 * @description The call's microphone, split from useCall (quality ratchet): whether it was lost, opening it again after that,
 * turning one on in a call joined without (P1857 D84), and the Mute button.
 */
import { useCallback, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { CallStatus, CallTile, Session, UseCall, UseCallDeps } from './call-config';
import { runtime } from './call-loader';
import { useMicOn } from './use-mic-on';
import { useToggleMute } from './use-toggle-mute';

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

export function useCallMic(c: {
  session: MutableRefObject<Session>;
  gen: MutableRefObject<number>;
  statusRef: MutableRefObject<CallStatus>;
  depsRef: { readonly current: UseCallDeps };
  muteKey: symbol;
  setMuted: (muted: boolean) => void;
  setTiles: (tiles: CallTile[]) => void;
  setDeviceError: Dispatch<SetStateAction<UseCall['deviceError']>>;
}) {
  const { session, gen, statusRef, depsRef, muteKey, setMuted, setTiles, setDeviceError } = c;
  const { micLost, micLostRef, setLost } = useMicLost();

  /** Marks the microphone lost when this clone's source ends (unplugged). Never reopens it. */
  const watchMic = useCallback((s: Session, clone: MediaStreamTrack) => {
    const onEnded = () => {
      if (session.current === s && s.clone === clone && !s.ending) setLost(true);
    };
    clone.addEventListener('ended', onEnded);
    s.detach.push(() => clone.removeEventListener('ended', onEnded));
  }, [session, setLost]);

  const micOn = useMicOn({ session, gen, depsRef, muteKey, watchMic, setLost, setMuted, setTiles, setDeviceError });
  const toggleMute = useToggleMute({ session, gen, statusRef, muteKey, micOn, setMuted, setTiles });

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
  }, [session, gen, statusRef, depsRef, micLostRef, setLost, watchMic, setMuted, setTiles]);

  return { micLost, setLost, watchMic, micOn, toggleMute, reacquireMic };
}
