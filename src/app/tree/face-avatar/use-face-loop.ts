/**
 * @file use-face-loop.ts
 * @description The animation-frame loop of the face-avatar prototype: detect when a new camera frame is due, smooth,
 * publish the expression every frame and the stats four times a second.
 */
import { useCallback, useEffect, type Dispatch, type MutableRefObject, type RefObject, type SetStateAction } from 'react';
import { watchCameraRate } from './camera-rate';
import { NEUTRAL_FRAME, RateMeter } from './expression';
import type { FrameStore } from './expression-store';
import { advanceFrame, computeStats, detectIfDue, type LoopCtx, type Stats } from './face-loop';
import { isStranger, newStranger } from './personal';
import { newQuietRest } from './quiet-rest';

const STATS_EVERY_MS = 250;
export const EMPTY_STATS: Stats = { readings: 0, frames: 0, ms: 0, slow: false, camera: 0 };

interface LoopDeps {
  ctxRef: MutableRefObject<LoopCtx>;
  videoRef: RefObject<HTMLVideoElement | null>;
  rafRef: MutableRefObject<number>;
  /** Holds the stopper of the camera-rate watcher; the page's stopCamera calls it too. */
  rateStopRef: MutableRefObject<(() => void) | null>;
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
  ctx.newPicture = null;
  ctx.lastDetectMs = 0;
  ctx.lastDurationMs = 0;
  ctx.target = NEUTRAL_FRAME;
  ctx.current = NEUTRAL_FRAME;
  ctx.steadied = null;
  ctx.reading = null;
  ctx.lastFaceMs = null;
  ctx.lowSince = null;
  ctx.fewerReadings = false;
  ctx.jerkySince = null;
  ctx.noFaceSince = null;
  ctx.lastEmptyMs = null;
  ctx.absent = false;
  ctx.home = null;
  ctx.quietRest = newQuietRest();
  // What a setup taught stays; a resting picture nobody asked for belongs to the light and the place it was seen in.
  if (isStranger(ctx.personal)) ctx.personal = newStranger();
  ctx.readings = new RateMeter();
  ctx.frames = new RateMeter();
  ctx.camera = new RateMeter();
}

export function useFaceLoop({ ctxRef, videoRef, rafRef, rateStopRef, store, onFatal, setStats, setNoFace }: LoopDeps) {
  // The page going away must not leave a frame callback on a video nobody watches.
  useEffect(() => () => { rateStopRef.current?.(); rateStopRef.current = null; }, [rateStopRef]);
  return useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    // The old watcher goes first: two of them on one video would count every frame twice.
    rateStopRef.current?.();
    rateStopRef.current = null;
    const ctx = ctxRef.current;
    resetLoopState(ctx);
    const video = videoRef.current;
    if (video) {
      rateStopRef.current = watchCameraRate(video, (n, nowMs) => {
        ctx.newPicture = true;
        for (let i = 0; i < n; i += 1) ctx.camera.tick(nowMs);
      });
    }
    store.set(NEUTRAL_FRAME);
    setStats(EMPTY_STATS);
    setNoFace(false);
    let prev = performance.now();
    let lastStats = 0;
    const tick = () => {
      const now = performance.now();
      if (ctx.paused) {
        // A test recording gets the whole phone: nothing is read, drawn or shown until it ends.
        prev = now;
        rafRef.current = requestAnimationFrame(tick);
        return;
      }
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
  }, [ctxRef, videoRef, rafRef, rateStopRef, store, onFatal, setStats, setNoFace]);
}
