/**
 * @file use-face-loop.ts
 * @description The animation-frame loop of the face-avatar prototype: detect when a new camera frame is due, smooth,
 * publish the expression every frame and the stats four times a second.
 */
import { useCallback, type Dispatch, type MutableRefObject, type RefObject, type SetStateAction } from 'react';
import { NEUTRAL_FRAME, RateMeter } from './expression';
import type { FrameStore } from './expression-store';
import { advanceFrame, computeStats, detectIfDue, type LoopCtx, type Stats } from './face-loop';

const STATS_EVERY_MS = 250;
export const EMPTY_STATS: Stats = { readings: 0, frames: 0, ms: 0, slow: false };

interface LoopDeps {
  ctxRef: MutableRefObject<LoopCtx>;
  videoRef: RefObject<HTMLVideoElement | null>;
  rafRef: MutableRefObject<number>;
  store: FrameStore;
  /** Called once when detection failed too many frames in a row; the loop has already stopped. */
  onFatal: (error: unknown) => void;
  setStats: Dispatch<SetStateAction<Stats>>;
  setNoFace: Dispatch<SetStateAction<boolean>>;
}

/** Nothing from before a stop (warnings, meters, no-face timer) may show on the first frame back. */
function resetLoopState(ctx: LoopCtx): void {
  ctx.failedFrames = 0;
  ctx.lastVideoTime = -1;
  ctx.lastDetectMs = 0;
  ctx.lastDurationMs = 0;
  ctx.target = NEUTRAL_FRAME;
  ctx.current = NEUTRAL_FRAME;
  ctx.steadied = null;
  ctx.reading = null;
  ctx.lastFaceMs = null;
  ctx.lowSince = null;
  ctx.noFaceSince = null;
  ctx.readings = new RateMeter();
  ctx.frames = new RateMeter();
}

export function useFaceLoop({ ctxRef, videoRef, rafRef, store, onFatal, setStats, setNoFace }: LoopDeps) {
  return useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    const ctx = ctxRef.current;
    resetLoopState(ctx);
    store.set(NEUTRAL_FRAME);
    setStats(EMPTY_STATS);
    setNoFace(false);
    let prev = performance.now();
    let lastStats = 0;
    const tick = () => {
      const now = performance.now();
      const failure = detectIfDue(ctx, videoRef.current, now);
      if (failure) { onFatal(failure.error); return; }
      advanceFrame(ctx, now - prev, now);
      prev = now;
      store.set(ctx.current);
      if (now - lastStats > STATS_EVERY_MS) {
        lastStats = now;
        const s = computeStats(ctx, now);
        setStats(s.stats);
        setNoFace(s.noFace);
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }, [ctxRef, videoRef, rafRef, store, onFatal, setStats, setNoFace]);
}
