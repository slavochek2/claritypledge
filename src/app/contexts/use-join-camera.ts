/**
 * @file use-join-camera.ts
 * @description P1918: the camera choice of an answered direct call that is not connected yet. The engine has no camera until
 * the call connects, so the Connecting… screen shows and changes the join's own choice (`joinVideo`, use-join-state).
 */
import { useCallback, useReducer } from 'react';
import { stopStream, type Ref } from './direct-call-shared';
import type { HeldMedia } from './use-held-media';

export function useJoinCamera(joinVideo: Ref<boolean>, joinMedia: Ref<boolean>, { heldCam, setPreview }: Pick<HeldMedia, 'heldCam' | 'setPreview'>) {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const toggleJoinCamera = useCallback(async () => {
    joinVideo.current = !joinVideo.current;
    // Off is a privacy action: a camera this join holds stops at once. One a ring or an Accept took over is theirs.
    if (!joinVideo.current && joinMedia.current && heldCam.current) {
      stopStream(heldCam.current);
      heldCam.current = null;
      setPreview(null);
    }
    redraw();
  }, [joinVideo, joinMedia, heldCam, setPreview]);
  return { joinCameraOn: joinVideo.current, toggleJoinCamera };
}

export type JoinCamera = ReturnType<typeof useJoinCamera>;
