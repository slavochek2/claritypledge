/**
 * @file room-capture-pause.ts
 * @description The one pause/resume rule applied to a running capture (P1307 D3, P1388), split out of room-capture-context.tsx
 * (its size limit). P1802 adds `callMuted`: muted in a call holds the pause until unmute.
 */
import { useEffect, type Dispatch } from 'react';
import { decidePauseTransition, type CaptureAction, type CaptureState } from './room-capture-core';
import { MUTE_PAUSE_REASON } from './room-capture-mute';

export function usePauseResume(
  state: CaptureState,
  pauseLocation: boolean,
  explainBackHolds: number,
  liveSessionActive: boolean,
  manualPaused: boolean,
  userResumed: boolean,
  setUserResumed: (v: boolean) => void,
  pauseMedia: () => void,
  resumeMedia: (roomId: string) => Promise<void>,
  dispatch: Dispatch<CaptureAction>,
  callMuted = false,
): void {
  useEffect(() => {
    const { phase, roomId } = state;
    if (!roomId) return;
    const transition = decidePauseTransition({ phase, pauseLocation, explainBackHolds, liveSessionActive, manualPaused, userResumed, callMuted });
    // A Resume answers the pause it was tapped on; a later automatic pause (/live, an
    // explain-back) must not inherit it (adversarial review, HIGH).
    if (userResumed && (pauseLocation || explainBackHolds > 0)) setUserResumed(false);
    // P1802: a pause the mute made is the mute's alone. A /live record elsewhere only holds a capture that is already
    // paused and never pauses a running one, so it must not keep this one paused once the person unmutes: the unmute
    // counts as the Resume over it. A manual pause, /live in this tab or an explain-back still hold (review round 1, Opus).
    if (!callMuted && phase === 'paused' && state.pauseReason === MUTE_PAUSE_REASON && liveSessionActive && !userResumed
      && !manualPaused && !pauseLocation && explainBackHolds === 0) {
      setUserResumed(true);
      return;
    }
    if (transition === 'pause') {
      dispatch({ type: 'PAUSE_REQUESTED', reason: callMuted ? MUTE_PAUSE_REASON : manualPaused ? 'manual' : pauseLocation ? 'location' : 'explain-back' });
      pauseMedia();
    } else if (transition === 'resume') {
      dispatch({ type: 'RESUME_REQUESTED' });
      void resumeMedia(roomId);
    }
  }, [state, pauseLocation, explainBackHolds, liveSessionActive, manualPaused, userResumed, setUserResumed, pauseMedia, resumeMedia, dispatch, callMuted]);

}
