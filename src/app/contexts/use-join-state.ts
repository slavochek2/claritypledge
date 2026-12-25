/**
 * @file use-join-state.ts
 * @description A join the direct-call flow started (connectTo), and what it owns. Split from use-direct-call-flow.ts
 * (review round 5h, quality ratchet; moved to its own file in P1793 for the same reason).
 */
import { useCallback, useRef } from 'react';
import type { HeldMedia } from './use-held-media';
import { useJoinCamera } from './use-join-camera';

export function useJoinState(media: Pick<HeldMedia, 'wantVideo' | 'clearPreMute' | 'heldCam' | 'setPreview'>) {
  const { wantVideo, clearPreMute } = media;
  // 'started' until the engine reports joining, then 'joining' until it settles.
  const awaiting = useRef<'no' | 'started' | 'joining'>('no');
  // Review round 5 (Gemini delta 4): the join's own video choice, fixed when it starts, so an Accept or a ring that takes
  // media while it connects never decides whether its camera turns on.
  const joinVideo = useRef(false);
  // Review round 5 (Opus delta M1, L1): whether the held media, the video choice and the carried Mute are still the join's.
  // A ring started while it connects takes them over, and so does an Accept until it goes ahead or not (review round 5d,
  // Opus N5); the join is still ended if it fails.
  const joinMedia = useRef(false);
  // Review round 5i (Opus F1): a join to a call already answered (Call in its chat: on another device of mine, or both
  // pressed Call) that fails only leaves; hanging up would end a call another device of mine may be in.
  const rejoined = useRef<string | null>(null);
  /** The join under way is no longer wanted: its wait and its video choice go, and its media, its video choice and its
   *  carried mute only if they are still its own (review round 3, Opus 11; round 5, Opus H1 and delta M1). True when they
   *  were, so the caller lets the held media go; a ring of mine or an Accept holding them keeps them. */
  const dropJoin = useCallback(() => {
    const owned = awaiting.current !== 'no' && joinMedia.current;
    awaiting.current = 'no';
    joinVideo.current = false;
    joinMedia.current = false;
    if (owned) {
      wantVideo.current = false;
      clearPreMute();
    }
    return owned;
  }, [wantVideo, clearPreMute]);
  const joinCamera = useJoinCamera(joinVideo, joinMedia, media);
  return { awaiting, joinVideo, joinMedia, rejoined, dropJoin, joinCamera };
}
