/**
 * @file room-capture-mute.ts
 * @description P1802 (reverses P1688's "muting never silences capture"): while this person is muted in a call, their
 * room capture is paused, so nothing of them is sent to the transcript or archived. It uses capture's own pause (D3/D13):
 * the stream is held, the tap stops, nothing is sent while paused, the paused heartbeat keeps the seat.
 *
 * Two ways in, both needed:
 *   - The press (useCallMutePause): the call says "muted" before its engine confirms it, and the tap stops right then,
 *     before React renders; the pause rule (decidePauseTransition) then holds it until unmute.
 *   - A microphone opened while muted (holdIfMuted, called by startMedia): a start, a re-attach, a tab takeover, an unplug
 *     recovery, Reconnect. It opens paused, so no new copy of the microphone ever records while muted, whatever track
 *     arrives (a copy from mic-owner is always switched on). A mic switch while paused already starts no tap.
 * Unmute is never acted on here: the pause rule resumes once no reason holds, so a manual pause or /live still holds.
 */
import { useEffect, useState, type Dispatch, type MutableRefObject } from 'react';
import { callMuted, subscribeCallMuted } from '@/lib/audio/call-mute-signal';
import type { CaptureAction, CaptureState } from './room-capture-core';

export { callMuted } from '@/lib/audio/call-mute-signal';

/** The pause reason dispatched for a mute (PAUSE_REQUESTED). */
export const MUTE_PAUSE_REASON = 'muted';

/** At startMedia, before it decides whether to start the tap: muted now means the microphone opens paused. */
export function holdIfMuted(pausedRef: MutableRefObject<boolean>, dispatch: Dispatch<CaptureAction>): void {
  if (!callMuted()) return;
  pausedRef.current = true;
  dispatch({ type: 'PAUSE_REQUESTED', reason: MUTE_PAUSE_REASON });
}

/**
 * Follows the mute signal and returns it, for the pause rule and the bar. At a mute, a running capture is paused at once
 * (`pauseMedia` stops the tap; the live piece it flushes is the run's final piece, recorded before the press, so it is sent
 * when the mute is in this tab and not when it is in another one; the archive keeps the audio up to the press).
 */
export function useCallMutePause(
  stateRef: MutableRefObject<CaptureState>,
  dispatch: Dispatch<CaptureAction>,
  pauseMedia: () => void,
): boolean {
  const [muted, setMuted] = useState(callMuted);
  useEffect(() => subscribeCallMuted(() => {
    const now = callMuted();
    const phase = stateRef.current.phase;
    if (now && (phase === 'capturing' || phase === 'stalled')) {
      dispatch({ type: 'PAUSE_REQUESTED', reason: MUTE_PAUSE_REASON });
      pauseMedia();
    } else if (now && phase === 'paused') {
      // The phase read here lags a render: an unmute may have started a resume whose recorder is still opening. Stopping
      // again marks the capture paused, so that recorder is discarded when it arrives (review round 1, Opus); the dispatch
      // lands after a queued resume, so the state never shows a running capture while muted (review round 2).
      dispatch({ type: 'PAUSE_REQUESTED', reason: MUTE_PAUSE_REASON });
      pauseMedia();
    }
    setMuted(now);
  }), [stateRef, dispatch, pauseMedia]);
  return muted;
}
