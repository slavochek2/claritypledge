/**
 * @file use-camera-on-join.ts
 * @description P1825: `JoinOptions.camera`. The join that asked for the camera gets it turned on (through the call's own
 * toggle) once it reaches 'in-call'. A later join without the option resets the wish, so a superseded join never turns the
 * camera on in the one that replaced it. A join retried right after a failure in the same chat keeps the failed join's mic
 * and camera choices (`withLastChoice`). Split from useCall (quality ratchet).
 */
import { useCallback, useEffect, useRef } from 'react';
import { withLastChoice, type CallStatus, type JoinOptions, type LastJoinChoice } from './call-config';

export function useCameraOnJoin(
  join: (conversationId: string, opts?: JoinOptions) => Promise<void>,
  status: CallStatus,
  toggleCamera: () => Promise<void>,
  cameraOn = false,
  cameraPending = false,
) {
  const want = useRef(false);
  const last = useRef<LastJoinChoice | null>(null);
  /** D84: the chat last joined as someone who may go without a microphone: its Rejoin may too. */
  const optionalIn = useRef<string | null>(null);
  const statusNow = useRef(status);
  statusNow.current = status;
  const joinWithCamera = useCallback(
    (conversationId: string, opts?: JoinOptions) => {
      const chosen = withLastChoice(last, conversationId, opts, statusNow.current);
      if (chosen?.micOptional) optionalIn.current = conversationId;
      const use = optionalIn.current === conversationId ? { ...chosen, micOptional: true } : chosen;
      want.current = !!use?.camera;
      return join(conversationId, use);
    },
    [join],
  );
  // Every join goes through joinWithCamera, which sets the wish afresh, so nothing clears it on idle or failed: a switch's
  // leaving call can commit its idle render after the new join asked for the camera (/finish round 3, Gemini).
  useEffect(() => {
    // A join that connected has used its choices: a later failure is a dropped call, whose rejoin must not bring back the
    // lobby's camera or mic after the person changed them in the call (/finish round 5, Codex and Gemini).
    if (status === 'in-call') last.current = null;
    if (status === 'in-call' && want.current) {
      want.current = false;
      if (!cameraOn && !cameraPending) void toggleCamera(); // already on or opening: the toggle would turn it off
    }
  }, [status, toggleCamera, cameraOn, cameraPending]);
  return joinWithCamera;
}
