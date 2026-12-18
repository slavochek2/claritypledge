/**
 * @file face-loop.ts
 * @description The per-frame steps of the face-avatar loop as plain functions over one mutable context. No React.
 */
import { NEUTRAL_FRAME, RateMeter, type AvatarFrame } from './expression';
import { detect, type Detection, type Landmarker } from './face-reader';
import type { Blend } from './movements';
import { pointTrust, type FacePoint } from './point-signals';
import { NO_TURN, mirroredTurn, quatFromMatrix, turnToward, type Quat } from './pose';
import { EMPTY_PROFILE, glide, steady, toDrawn, type AmplifyLevel, type Profile } from './signal';

export type Calib = 'none' | 'count' | 'collecting' | 'done' | 'failed';
/** `camera` is what the camera really delivers a second, whatever the reader manages to read of it. */
export interface Stats { readings: number; frames: number; ms: number; slow: boolean; camera: number }

export const MAX_FAILED_FRAMES = 30;
/** No fresh reading for this long, for any reason: the avatar goes back to neutral. */
export const STALE_MS = 700;
export const LIGHT_MIN_INTERVAL_MS = 80;
/** Glide from reading to reading on the drawn frames: short enough for a one-reading flick, long enough to hide steps. */
export const TAU_NORMAL_MS = 20;
export const TAU_LIGHT_MS = 45;
export const TAU_TURN_MS = 45;
export const TAU_STALE_MS = 150;
const SLOW_BELOW = 10;
const SLOW_FOR_MS = 2000;

/** The person's latest reading, for their own inspector and the guided tests. Null when no face is in view. */
export interface Reading { scores: Blend; points: FacePoint[] }

export interface LoopCtx {
  landmarker: Landmarker | null;
  target: AvatarFrame;
  current: AvatarFrame;
  profile: Profile;
  restTurn: Quat;
  /** Scores after noise-aware smoothing; null starts the smoother clean. */
  steadied: Blend | null;
  reading: Reading | null;
  samples: Blend[];
  turnSamples: Quat[];
  calibMode: Calib;
  /** Receives the raw scores of every reading (null: no face) while a guided test records. */
  recorder: ((scores: Blend | null) => void) | null;
  amplify: AmplifyLevel;
  light: boolean;
  /** No face readings while a test recording runs: all of the phone's work goes to the camera picture. */
  paused: boolean;
  /** Has a picture arrived that was not read yet? Null: nobody counts pictures here, the video's clock has to do. */
  newPicture: boolean | null;
  camera: RateMeter;
  readings: RateMeter;
  frames: RateMeter;
  lastDetectMs: number;
  /** The video's currentTime at the last detection: an unchanged value means the camera has not delivered a new frame. */
  lastVideoTime: number;
  lastDurationMs: number;
  /** When the last reading with a face arrived; null until the loop has run once. */
  lastFaceMs: number | null;
  /** First and latest of the empty readings that follow each other with no face and no long gap between them. */
  noFaceSince: number | null;
  lastEmptyMs: number | null;
  lowSince: number | null;
  failedFrames: number;
}

export function createCtx(): LoopCtx {
  return {
    landmarker: null, target: NEUTRAL_FRAME, current: NEUTRAL_FRAME, profile: EMPTY_PROFILE, restTurn: NO_TURN,
    steadied: null, reading: null, samples: [], turnSamples: [], calibMode: 'none', recorder: null, amplify: 'off', light: false, paused: false, newPicture: null,
    camera: new RateMeter(), readings: new RateMeter(), frames: new RateMeter(), lastDetectMs: 0, lastVideoTime: -1, lastDurationMs: 0,
    lastFaceMs: null, noFaceSince: null, lastEmptyMs: null, lowSince: null, failedFrames: 0,
  };
}

/** The counter of pictures has been quiet this long: go by the video's clock again rather than freeze the avatar. */
const COUNTER_QUIET_MS = 250;

/**
 * The clock of a live video also runs between two pictures, so on a fast device it alone would have every picture read
 * twice: double the work, double the readings shown, and half the smoothing.
 */
function isNewPicture(ctx: LoopCtx, video: HTMLVideoElement, now: number): boolean {
  if (video.currentTime === ctx.lastVideoTime) return false;
  return ctx.newPicture !== false || now - ctx.lastDetectMs > COUNTER_QUIET_MS;
}

function shouldDetect(ctx: LoopCtx, video: HTMLVideoElement, now: number): boolean {
  return video.readyState >= 2 && isNewPicture(ctx, video, now) && (!ctx.light || now - ctx.lastDetectMs >= LIGHT_MIN_INTERVAL_MS);
}

function applyDetection(ctx: LoopCtx, d: Detection, now: number): void {
  ctx.readings.tick(now);
  ctx.lastDurationMs = d.durationMs;
  ctx.recorder?.(d.blend);
  if (!d.blend) {
    // After a gap (a stalled camera) nobody knows what happened in between: start counting again.
    if (ctx.noFaceSince === null || now - (ctx.lastEmptyMs ?? now) > STALE_MS) ctx.noFaceSince = now;
    ctx.lastEmptyMs = now;
    ctx.reading = null;
    return;
  }
  ctx.noFaceSince = null;
  ctx.lastEmptyMs = null;
  ctx.lastFaceMs = now;
  ctx.reading = { scores: d.blend, points: d.points ?? [] };
  const turn = quatFromMatrix(d.matrix);
  if (ctx.calibMode === 'collecting') {
    ctx.samples.push(d.blend);
    if (turn) ctx.turnSamples.push(turn);
  }
  ctx.steadied = steady(ctx.steadied, d.blend, ctx.profile);
  ctx.target = {
    amounts: toDrawn(ctx.steadied, ctx.profile, ctx.amplify, pointTrust(turn, ctx.restTurn)),
    turn: turn ? mirroredTurn(turn, ctx.restTurn) : ctx.target.turn,
  };
}

/** Run one detection. Returns the error only once MAX_FAILED_FRAMES frames failed in a row; a success resets the count. */
function runDetection(ctx: LoopCtx, lm: Landmarker, video: HTMLVideoElement, now: number): { error: unknown } | null {
  ctx.lastDetectMs = now;
  ctx.lastVideoTime = video.currentTime;
  if (ctx.newPicture) ctx.newPicture = false;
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
  if (ctx.paused || !ctx.landmarker || !video || !shouldDetect(ctx, video, now)) return null;
  return runDetection(ctx, ctx.landmarker, video, now);
}

/** Glide toward the latest target, or back to neutral when the last reading is too old, and count the drawn frame. */
export function advanceFrame(ctx: LoopCtx, dtMs: number, now: number): void {
  ctx.lastFaceMs ??= now;
  const stale = now - ctx.lastFaceMs > STALE_MS;
  if (stale) {
    ctx.target = NEUTRAL_FRAME;
    ctx.steadied = null;
    ctx.reading = null;
  }
  const reading = ctx.light ? TAU_LIGHT_MS : TAU_NORMAL_MS;
  const turnStep = 1 - Math.exp(-Math.max(dtMs, 0) / (stale ? TAU_STALE_MS : TAU_TURN_MS));
  ctx.current = {
    amounts: glide(ctx.current.amounts, ctx.target.amounts, dtMs, stale ? TAU_STALE_MS : reading),
    turn: turnToward(ctx.current.turn, ctx.target.turn, turnStep),
  };
  ctx.frames.tick(now);
}

/** Nobody in view: only a run of fresh empty readings says so. One empty reading and then silence is a stalled camera. */
export function nobodyInView(ctx: LoopCtx, now: number): boolean {
  if (ctx.noFaceSince === null || ctx.lastEmptyMs === null) return false;
  return ctx.lastEmptyMs - ctx.noFaceSince >= STALE_MS && now - ctx.lastEmptyMs <= STALE_MS;
}

export function computeStats(ctx: LoopCtx, now: number): { stats: Stats; noFace: boolean } {
  const readings = ctx.readings.perSecond(now);
  if (readings < SLOW_BELOW && !ctx.paused) ctx.lowSince ??= now; else ctx.lowSince = null;
  const slow = ctx.lowSince !== null && now - ctx.lowSince >= SLOW_FOR_MS;
  return { stats: { readings, frames: ctx.frames.perSecond(now), ms: ctx.lastDurationMs, slow, camera: ctx.camera.perSecond(now) }, noFace: nobodyInView(ctx, now) };
}
