/**
 * @file use-camera-on-join.ts
 * @description P1825: `JoinOptions.camera`. The join that asked for the camera gets it turned on (through the call's own
 * toggle) once it reaches 'in-call'. A later join without the option resets the wish, so a superseded join never turns the
 * camera on in the one that replaced it. Split from useCall (quality ratchet).
 */
import { useCallback, useEffect, useRef } from 'react';
import type { CallStatus, JoinOptions } from './call-config';

export function useCameraOnJoin(
  join: (conversationId: string, opts?: JoinOptions) => Promise<void>,
  status: CallStatus,
  toggleCamera: () => Promise<void>,
  cameraOn = false,
  cameraPending = false,
) {
  const want = useRef(false);
  const joinWithCamera = useCallback(
    (conversationId: string, opts?: JoinOptions) => {
      want.current = !!opts?.camera;
      return join(conversationId, opts);
    },
    [join],
  );
  // Every join goes through joinWithCamera, which sets the wish afresh, so nothing clears it on idle or failed: a switch's
  // leaving call can commit its idle render after the new join asked for the camera (/finish round 3, Gemini).
  useEffect(() => {
    if (status === 'in-call' && want.current) {
      want.current = false;
      if (!cameraOn && !cameraPending) void toggleCamera(); // already on or opening: the toggle would turn it off
    }
  }, [status, toggleCamera, cameraOn, cameraPending]);
  return joinWithCamera;
}
