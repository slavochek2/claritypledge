/**
 * @file use-toggle-mute.ts
 * @description The call's Mute button. While the call connects the press is kept on the session; in the call it is done at
 * once; in a call joined without a microphone it opens one (P1857 D84, use-mic-on.ts). Split from useCall (quality ratchet).
 */
import { useCallback, type MutableRefObject } from 'react';
import { setCallMuted } from '@/lib/audio/call-mute-signal';
import type { CallStatus, CallTile, Session } from './call-config';
import { runtime } from './call-loader';

export function useToggleMute({ session, gen, statusRef, muteKey, micOn, setMuted, setTiles }: {
  session: MutableRefObject<Session>;
  gen: MutableRefObject<number>;
  statusRef: MutableRefObject<CallStatus>;
  muteKey: symbol;
  micOn: () => Promise<void>;
  setMuted: (muted: boolean) => void;
  setTiles: (tiles: CallTile[]) => void;
}): () => Promise<void> {
  return useCallback(async () => {
    const s = session.current;
    const clone = s.clone;
    // Review round 2 (Codex 12): the call screen offers Mute while the call connects. Then the press is recorded on the
    // session and the copy it already has; the join publishes by it and brings the published track in line after the
    // publish (the engine would switch a raw track back on when it wraps it, so nothing is muted through it here).
    if (statusRef.current === 'joining' && !s.ending) {
      s.muted = !s.muted;
      setCallMuted(muteKey, s.muted);   // P1802: at the press
      if (clone) clone.enabled = !s.muted;
      s.tap?.muted(s.muted);
      setMuted(s.muted);
      return;
    }
    if (s.ending || (statusRef.current !== 'in-call' && statusRef.current !== 'reconnecting')) return;
    if (!clone) return micOn(); // D84: joined without a microphone
    const myGen = gen.current;
    // P1802: the transcript hears the press now, not once the engine has confirmed it (muteSteps flips s.muted to this).
    setCallMuted(muteKey, !s.muted);
    // Review round 4 (quality ratchet): the steps live in call-mic.ts (muteSteps).
    await runtime().muteSteps(s, clone, () => gen.current === myGen && session.current === s && !s.ending, setMuted, setTiles);
  }, [session, gen, statusRef, muteKey, micOn, setMuted, setTiles]);
}
