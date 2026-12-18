/**
 * @file expression.ts
 * @description What the flat drawings draw: an Expression made from the drawn amounts and the head turn. Pure functions.
 */
import type { Blend } from './movements';
import { NO_TURN, anglesOf, type Quat } from './pose';
import { clamp } from './signal';

/** One drawn frame: an amount 0..1 for each movement (by the person's own side) and the mirrored head turn. */
export interface AvatarFrame {
  /** By name, see DRAWN. A missing name is 0. */
  amounts: Blend;
  turn: Quat;
  /** 1: somebody is in view. 0: nobody, nothing is drawn. Missing: 1. */
  presence?: number;
  /** Where the head is in the avatar's frame. Missing: the middle, at its usual size. */
  place?: Place;
}
/** x to the screen-right and y up, in shares of the frame's width; scale 1 is the usual size. Already mirrored. */
export interface Place { x: number; y: number; scale: number }
export const NEUTRAL_FRAME: AvatarFrame = { amounts: {}, turn: NO_TURN };

/** All 0..1 unless noted. L/R = SCREEN side (mirror view: the person's own left shows on the screen-left). */
export interface Expression {
  browUpL: number; browUpR: number; browDownL: number; browDownR: number;
  eyeOpenL: number; eyeOpenR: number;
  smileL: number; smileR: number; frownL: number; frownR: number;
  jawOpen: number; pucker: number; pressL: number; pressR: number; cheekPuff: number;
  /** Degrees. yaw moves the drawing right, pitch moves it down, roll is clockwise (SVG's direction). */
  yaw: number; pitch: number; roll: number;
}

export const POSE_LIMIT_DEG = 30;
export const EYE_OPEN_MAX = 1.3;

function eyeOpen(b: Blend, side: 'Left' | 'Right'): number {
  const v = 1 - (b[`eyeBlink${side}`] ?? 0) + 0.6 * (b[`eyeWide${side}`] ?? 0) - 0.5 * (b[`eyeSquint${side}`] ?? 0);
  return clamp(v, 0, EYE_OPEN_MAX);
}

/** `...Left` maps to screen-left: do not swap. */
export function toExpression({ amounts: b, turn }: AvatarFrame): Expression {
  const g = (n: string) => b[n] ?? 0;
  const { yaw, pitch, roll } = anglesOf(turn);
  const lim = (v: number) => clamp(v, -POSE_LIMIT_DEG, POSE_LIMIT_DEG) || 0;
  return {
    browUpL: Math.max(g('browOuterUpLeft'), g('browInnerUp')),
    browUpR: Math.max(g('browOuterUpRight'), g('browInnerUp')),
    browDownL: g('browDownLeft'),
    browDownR: g('browDownRight'),
    eyeOpenL: eyeOpen(b, 'Left'),
    eyeOpenR: eyeOpen(b, 'Right'),
    smileL: g('mouthSmileLeft'),
    smileR: g('mouthSmileRight'),
    frownL: g('mouthFrownLeft'),
    frownR: g('mouthFrownRight'),
    jawOpen: g('jawOpen'),
    pucker: g('mouthPucker'),
    pressL: g('mouthPressLeft'),
    pressR: g('mouthPressRight'),
    cheekPuff: g('cheekPuff'),
    yaw: lim(yaw),
    pitch: lim(pitch),
    // A positive turn about Z is counter-clockwise in 3D and clockwise in SVG.
    roll: lim(-roll),
  };
}

/** Events in the last 1000 ms. */
export class RateMeter {
  private times: number[] = [];

  tick(nowMs: number): void {
    this.times.push(nowMs);
    this.trim(nowMs);
  }

  perSecond(nowMs: number): number {
    this.trim(nowMs);
    return this.times.length;
  }

  private trim(nowMs: number): void {
    while (this.times.length && nowMs - (this.times[0] ?? nowMs) >= 1000) this.times.shift();
  }
}
