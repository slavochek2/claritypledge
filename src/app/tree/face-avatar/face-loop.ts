/**
 * @file face-loop.ts
 * @description The per-frame steps of the face-avatar loop as plain functions over one mutable context. No React.
 */
import { NEUTRAL_FRAME, RateMeter, type AvatarFrame } from './expression';
import { detect, type Detection, type Landmarker } from './face-reader';
import { readerTrust, withoutHeadEffect, type HeadEffect } from './head-effect';
import { MIDDLE, followHome, glidePlace, placeOf, spotOf, type Spot } from './head-place';
import { TONGUE, type Blend } from './movements';
import { newStranger, personalAmounts, type Personal } from './personal';
import { followProfile, followRanges, followRest, followTurn, noticeUsual, newQuietRest, type QuietRest } from './quiet-rest';
import { pointTrust, type FacePoint } from './point-signals';
import { NO_TURN, mirroredTurn, quatFromMatrix, turnToward, type Quat } from './pose';
import { EMPTY_PROFILE, GAMMA, glide, steady, toDrawn, type AmplifyLevel, type Profile } from './signal';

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
/** The avatar fades away when nobody is in view, and comes back faster than it left. */
export const TAU_LEAVE_MS = 200;
export const TAU_RETURN_MS = 80;
const SLOW_BELOW = 10;
const SLOW_FOR_MS = 2000;
/** Fewer drawn frames a second than this, with the simpler picture already on, and light mode holds back readings. */
const JERKY_BELOW = 30;

/** The person's latest reading, for their own inspector and the guided tests. Null when no face is in view. */
export interface Reading { scores: Blend; points: FacePoint[] }

export interface LoopCtx {
  landmarker: Landmarker | null;
  target: AvatarFrame;
  current: AvatarFrame;
  profile: Profile;
  restTurn: Quat;
  /** What the person's setup taught about the movements the reader misses; null without a setup. */
  personal: Personal;
  quietRest: QuietRest;
  /** What this person's nodding alone does to the scores; null without a setup. */
  headEffect: HeadEffect | null;
  /** The picture numbers (patches.ts) of the picture just read; null when nobody reads them. Only numbers come out. */
  readPatches: ((video: HTMLVideoElement, points: FacePoint[]) => number[] | null) | null;
  /** Keep the resting face up to date even while something records (the scorer on the Mac does). */
  followScores: boolean;
  /** Where the person usually sits. */
  home: Spot | null;
  /** Nobody was in view at the last reading that could tell; true until a face is read again. */
  absent: boolean;
  /** Scores after noise-aware smoothing; null starts the smoother clean. */
  steadied: Blend | null;
  reading: Reading | null;
  samples: Blend[];
  turnSamples: Quat[];
  calibMode: Calib;
  /** Receives the raw scores of every reading (null: no face) while a guided test records. */
  recorder: ((scores: Blend | null, patches?: number[] | null, turn?: Quat | null) => void) | null;
  amplify: AmplifyLevel;
  light: boolean;
  /** Light mode's second step: the simpler picture was not enough to draw smoothly, so readings are held back too. */
  fewerReadings: boolean;
  /** Since when light mode has drawn too few frames. */
  jerkySince: number | null;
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
    personal: newStranger(), headEffect: null, quietRest: newQuietRest(), readPatches: null, followScores: false, home: null, absent: false,
    steadied: null, reading: null, samples: [], turnSamples: [], calibMode: 'none', recorder: null, amplify: 'off', light: false, fewerReadings: false, jerkySince: null, paused: false, newPicture: null,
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
  return video.readyState >= 2 && isNewPicture(ctx, video, now) && (!ctx.fewerReadings || now - ctx.lastDetectMs >= LIGHT_MIN_INTERVAL_MS);
}

/** The learned movements of this reading, strengthened like the others. */
function learnedAmounts(ctx: LoopCtx, patches: number[] | null, scores: Blend, turn: Quat | null, now: number): Blend {
  if (!patches) return {};
  ctx.personal = followRest(ctx.quietRest, ctx.personal, patches, scores, turn, now);
  const smile = Math.max(scores.mouthSmileLeft ?? 0, scores.mouthSmileRight ?? 0);
  const learned = Object.entries(personalAmounts(ctx.personal, patches, turn, smile));
  // Until the resting face of this light is known, a change of light looks like a tongue.
  const sure = learned.filter(([name]) => ctx.quietRest.settled || name !== TONGUE);
  return Object.fromEntries(sure.map(([name, v]) => [name, v ** GAMMA[ctx.amplify]]));
}

function followPlace(ctx: LoopCtx, points: FacePoint[], video: HTMLVideoElement, sinceMs: number) {
  const spot = spotOf(points, video.videoWidth, video.videoHeight);
  if (!spot) return ctx.target.place;
  ctx.home = followHome(ctx.home, spot, sinceMs);
  return placeOf(ctx.home, spot);
}

function applyDetection(ctx: LoopCtx, d: Detection, video: HTMLVideoElement, now: number): void {
  ctx.readings.tick(now);
  ctx.lastDurationMs = d.durationMs;
  const patches = d.blend && d.points && ctx.readPatches ? ctx.readPatches(video, d.points) : null;
  const turn = quatFromMatrix(d.matrix);
  ctx.recorder?.(d.blend, patches, turn);
  if (!d.blend) {
    // After a gap (a stalled camera) nobody knows what happened in between: start counting again.
    if (ctx.noFaceSince === null || now - (ctx.lastEmptyMs ?? now) > STALE_MS) ctx.noFaceSince = now;
    ctx.lastEmptyMs = now;
    ctx.reading = null;
    return;
  }
  ctx.noFaceSince = null;
  ctx.lastEmptyMs = null;
  const sinceMs = now - (ctx.lastFaceMs ?? now);
  ctx.lastFaceMs = now;
  ctx.absent = false;
  ctx.reading = { scores: d.blend, points: d.points ?? [] };
  if (ctx.calibMode === 'collecting') {
    ctx.samples.push(d.blend);
    if (turn) ctx.turnSamples.push(turn);
  }
  // A guided test measures against a profile that must stand still under it.
  if (!ctx.recorder || ctx.followScores) {
    noticeUsual(ctx.quietRest, d.blend, sinceMs);
    ctx.profile = followRanges(followProfile(ctx.quietRest, ctx.profile, d.blend, now), d.blend, sinceMs);
    ctx.restTurn = followTurn(ctx.quietRest, ctx.restTurn, d.blend, turn, now);
    ctx.personal = { ...ctx.personal, restTurn: ctx.restTurn };
  }
  ctx.steadied = steady(ctx.steadied, d.blend, ctx.profile);
  const drawn = toDrawn(withoutHeadEffect(ctx.steadied, ctx.headEffect, ctx.restTurn, turn), ctx.profile, ctx.amplify, pointTrust(turn, ctx.restTurn));
  const learned = learnedAmounts(ctx, patches, d.blend, turn, now);
  // On some faces the reader does see these movements, on others it never does: the stronger one counts. While the head
  // is tipped the reader takes the nod itself for a lowered brow, so there the learned signal decides.
  const trust = readerTrust(ctx.restTurn, turn);
  for (const [name, v] of Object.entries(learned)) drawn[name] = Math.max(v, (drawn[name] ?? 0) * trust);
  ctx.target = {
    amounts: drawn,
    turn: turn ? mirroredTurn(turn, ctx.restTurn) : ctx.target.turn,
    place: followPlace(ctx, d.points ?? [], video, sinceMs),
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
  applyDetection(ctx, d, video, now);
  return null;
}

/** Detect if one is due this frame. Returns a failure only when the reader should be given up on. */
export function detectIfDue(ctx: LoopCtx, video: HTMLVideoElement | null, now: number): { error: unknown } | null {
  if (ctx.paused || !ctx.landmarker || !video || !shouldDetect(ctx, video, now)) return null;
  return runDetection(ctx, ctx.landmarker, video, now);
}

/** Toward gone or there; the last bit is cut off, so that a gone avatar really stops being drawn. */
function fade(from: number, absent: boolean, dtMs: number): number {
  const to = absent ? 0 : 1;
  const next = from + (to - from) * (1 - Math.exp(-Math.max(dtMs, 0) / (absent ? TAU_LEAVE_MS : TAU_RETURN_MS)));
  return Math.abs(to - next) < 0.01 ? to : next;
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
  if (nobodyInView(ctx, now)) ctx.absent = true;
  const reading = ctx.fewerReadings ? TAU_LIGHT_MS : TAU_NORMAL_MS;
  const turnStep = 1 - Math.exp(-Math.max(dtMs, 0) / (stale ? TAU_STALE_MS : TAU_TURN_MS));
  ctx.current = {
    amounts: glide(ctx.current.amounts, ctx.target.amounts, dtMs, stale ? TAU_STALE_MS : reading),
    turn: turnToward(ctx.current.turn, ctx.target.turn, turnStep),
    presence: fade(ctx.current.presence ?? 1, ctx.absent, dtMs),
    place: glidePlace(ctx.current.place ?? MIDDLE, ctx.target.place ?? MIDDLE, turnStep),
  };
  ctx.frames.tick(now);
}

/** Nobody in view: only a run of fresh empty readings says so. One empty reading and then silence is a stalled camera. */
export function nobodyInView(ctx: LoopCtx, now: number): boolean {
  if (ctx.noFaceSince === null || ctx.lastEmptyMs === null) return false;
  return ctx.lastEmptyMs - ctx.noFaceSince >= STALE_MS && now - ctx.lastEmptyMs <= STALE_MS;
}

/** Light mode simplifies the picture first. It stays with fewer readings once it needed them, or it would go back and forth. */
function stepLightMode(ctx: LoopCtx, frames: number, now: number): void {
  if (!ctx.light) ctx.fewerReadings = false;
  if (!ctx.light || ctx.paused || frames >= JERKY_BELOW) { ctx.jerkySince = null; return; }
  ctx.jerkySince ??= now;
  if (now - ctx.jerkySince >= SLOW_FOR_MS) ctx.fewerReadings = true;
}

export function computeStats(ctx: LoopCtx, now: number): { stats: Stats; noFace: boolean } {
  const readings = ctx.readings.perSecond(now);
  const frames = ctx.frames.perSecond(now);
  stepLightMode(ctx, frames, now);
  if (readings < SLOW_BELOW && !ctx.paused) ctx.lowSince ??= now; else ctx.lowSince = null;
  const slow = ctx.lowSince !== null && now - ctx.lowSince >= SLOW_FOR_MS;
  return { stats: { readings, frames, ms: ctx.lastDurationMs, slow, camera: ctx.camera.perSecond(now) }, noFace: nobodyInView(ctx, now) };
}
