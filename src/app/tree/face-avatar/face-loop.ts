/**
 * @file face-loop.ts
 * @description The per-frame steps of the face-avatar loop as plain functions over one mutable context. No React.
 */
import {
  LIGHT_MIN_INTERVAL_MS, NEUTRAL, RateMeter, TAU_LIGHT_MS, TAU_NORMAL_MS, ZERO_POSE, rawPose, smooth, toExpression,
  type AmplifyLevel, type Blend, type Expression, type Pose,
} from './expression';
import { detect, type Detection, type Landmarker } from './face-reader';

export type Calib = 'none' | 'count' | 'collecting' | 'done' | 'failed';
export interface Stats { readings: number; frames: number; ms: number; slow: boolean }

export const MAX_FAILED_FRAMES = 30;
export const NO_FACE_MS = 700;
const SLOW_BELOW = 10;
const SLOW_FOR_MS = 2000;

export interface LoopCtx {
  landmarker: Landmarker | null;
  target: Expression;
  current: Expression;
  base: Blend;
  /** The resting head pose (raw degrees) recorded by calibration, subtracted before mirroring. */
  poseBase: Pose;
  samples: Blend[];
  poseSamples: Pose[];
  calibMode: Calib;
  amplify: AmplifyLevel;
  light: boolean;
  readings: RateMeter;
  frames: RateMeter;
  lastDetectMs: number;
  /** The video's currentTime at the last detection: an unchanged value means the camera has not delivered a new frame. */
  lastVideoTime: number;
  lastDurationMs: number;
  noFaceSince: number | null;
  lowSince: number | null;
  failedFrames: number;
}

export function createCtx(): LoopCtx {
  return {
    landmarker: null, target: NEUTRAL, current: NEUTRAL, base: {}, poseBase: ZERO_POSE, samples: [], poseSamples: [], calibMode: 'none', amplify: 'off', light: false,
    readings: new RateMeter(), frames: new RateMeter(), lastDetectMs: 0, lastVideoTime: -1, lastDurationMs: 0, noFaceSince: null, lowSince: null, failedFrames: 0,
  };
}

function shouldDetect(ctx: LoopCtx, video: HTMLVideoElement, now: number): boolean {
  return video.readyState >= 2 && video.currentTime !== ctx.lastVideoTime && (!ctx.light || now - ctx.lastDetectMs >= LIGHT_MIN_INTERVAL_MS);
}

/** A calibration sample: the blendshapes, plus the raw head pose when the frame has a matrix. */
function collectSample(ctx: LoopCtx, d: Detection): void {
  if (d.blend) ctx.samples.push(d.blend);
  if (d.matrix && d.matrix.length >= 16) ctx.poseSamples.push(rawPose(d.matrix));
}

function applyDetection(ctx: LoopCtx, d: Detection, now: number): void {
  ctx.readings.tick(now);
  ctx.lastDurationMs = d.durationMs;
  if (d.blend) {
    ctx.noFaceSince = null;
    if (ctx.calibMode === 'collecting') collectSample(ctx, d);
    ctx.target = toExpression(d.blend, ctx.base, ctx.amplify, d.matrix, ctx.poseBase);
    return;
  }
  ctx.noFaceSince ??= now;
  if (now - ctx.noFaceSince > NO_FACE_MS) ctx.target = NEUTRAL;
}

/** Run one detection. Returns the error only once MAX_FAILED_FRAMES frames failed in a row; a success resets the count. */
function runDetection(ctx: LoopCtx, lm: Landmarker, video: HTMLVideoElement, now: number): { error: unknown } | null {
  ctx.lastDetectMs = now;
  ctx.lastVideoTime = video.currentTime;
  let d: Detection;
  try {
    d = detect(lm, video);
    ctx.failedFrames = 0;
  } catch (error) {
    ctx.failedFrames += 1;
    return ctx.failedFrames >= MAX_FAILED_FRAMES ? { error } : null;
  }
  applyDetection(ctx, d, now);
  return null;
}

/** Detect if one is due this frame. Returns a failure only when the reader should be given up on. */
export function detectIfDue(ctx: LoopCtx, video: HTMLVideoElement | null, now: number): { error: unknown } | null {
  if (!ctx.landmarker || !video || !shouldDetect(ctx, video, now)) return null;
  return runDetection(ctx, ctx.landmarker, video, now);
}

/** Smooth toward the latest target and count the drawn frame. */
export function advanceFrame(ctx: LoopCtx, dtMs: number, now: number): void {
  ctx.current = smooth(ctx.current, ctx.target, dtMs, ctx.light ? TAU_LIGHT_MS : TAU_NORMAL_MS);
  ctx.frames.tick(now);
}

export function computeStats(ctx: LoopCtx, now: number): { stats: Stats; noFace: boolean } {
  const readings = ctx.readings.perSecond(now);
  if (readings < SLOW_BELOW) ctx.lowSince ??= now; else ctx.lowSince = null;
  const slow = ctx.lowSince !== null && now - ctx.lowSince >= SLOW_FOR_MS;
  const noFace = ctx.noFaceSince !== null && now - ctx.noFaceSince > NO_FACE_MS;
  return { stats: { readings, frames: ctx.frames.perSecond(now), ms: ctx.lastDurationMs, slow }, noFace };
}
