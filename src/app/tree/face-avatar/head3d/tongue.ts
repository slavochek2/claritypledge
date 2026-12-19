/**
 * @file tongue.ts
 * @description A tongue of our own for the heads whose file has none that moves (the human head's "tongue out" shape
 * moves no point). Drawn in the human head's resting space, so the same bends that shape a character carry it too.
 * Pure arrays here; the mesh that shows them is built in character-model.
 */
/* eslint-disable @typescript-eslint/no-non-null-assertion -- plain array maths: every index is below the length of the array it reads */
import type { Blend } from '../movements';
import { TONGUE } from '../movements';
import { clamp } from '../signal';
import type { Vec3 } from './sculpt';

/** Open the jaw at least this much at a full tongue, so it comes out between the lips and not through them. */
export const JAW_FLOOR = 0.6;
/** Below this the tongue is not out; it then lies in the mouth, and is drawn once the mouth is open this far. */
export const TONGUE_VISIBLE_FROM = 0.02;
export const MOUTH_SHOWS_FROM = 0.08;

/** The drawn jaw opens at least a little while the tongue is out. Never lowers it; same object when there is no tongue. */
export function withJawFloor(amounts: Blend): Blend {
  const tongue = clamp(amounts[TONGUE] ?? 0, 0, 1);
  if (tongue <= 0) return amounts;
  const floor = JAW_FLOOR * tongue;
  return (amounts.jawOpen ?? 0) >= floor ? amounts : { ...amounts, jawOpen: floor };
}

const BODY_RINGS = 13;
const CAP_RINGS = 7;
export const RINGS = BODY_RINGS + CAP_RINGS;
export const SIDES = 14;

/** Where the tongue lies on the floor of the mouth at rest, and the lower lip it crosses. Measured on the human head. */
const ROOT: Vec3 = [0, -0.47, 0.3];
const LIP_AT = 0.36;
const HALF_WIDTH = 0.15;
const HALF_THICK = 0.032;
/** The tip is rounded like half a sphere this long. */
const CAP = 0.12;
/** How far out it comes: the tip is this far along the tongue. */
const REACH_MIN = 0.4;
const REACH_MORE = 0.38;
/** Lying in the mouth: the tip stays behind the lower lip. */
const REACH_REST = 0.31;
/** Past the lip the tongue curls down; angle in radians per unit of length. */
const CURL = 1.9;

/** Rings of the tongue in rest space, or null while a closed mouth hides it. Ring 0 is at the root, the last is the tip. */
export function tonguePoints(amount: number, jawOpen: number): Float32Array | null {
  const a = clamp(Number.isFinite(amount) ? amount : 0, 0, 1);
  if (a < TONGUE_VISIBLE_FROM && !(jawOpen >= MOUTH_SHOWS_FROM)) return null;
  // Out of the mouth within the first tenth, so that it slides over the lip instead of jumping.
  const length = REACH_REST + (REACH_MIN - REACH_REST) * Math.min(1, a * 10) + REACH_MORE * a;
  const body = length - CAP;
  const out = new Float32Array(RINGS * SIDES * 3);
  let y = ROOT[1], z = ROOT[2], s = 0;
  for (let k = 0; k < RINGS; k++) {
    // Rings run evenly along the body, then round off the tip by a quarter turn.
    const along = k < BODY_RINGS ? (body * k) / (BODY_RINGS - 1) : body + CAP * Math.sin(((k - BODY_RINGS + 1) / CAP_RINGS) * (Math.PI / 2));
    const round = k < BODY_RINGS ? 1 : Math.cos(((k - BODY_RINGS + 1) / CAP_RINGS) * (Math.PI / 2));
    const ds = along - s;
    const angle = (at: number) => Math.min(1.2, CURL * Math.max(0, at - LIP_AT));
    const mid = angle(s + ds / 2);
    y -= Math.sin(mid) * ds; z += Math.cos(mid) * ds; s = along;
    const phi = angle(s);
    // The back end is drawn shut: with the jaw wide open one would look into a hollow tube.
    const root = k === 0 ? 0.02 : 1;
    // Narrower toward the tip, like a real tongue, so the end is not a square tab seen from the front.
    const w = HALF_WIDTH * round * (0.8 + 0.2 * Math.min(1, s / 0.15)) * (1 - 0.4 * (s / length) ** 2) * root, h = HALF_THICK * round * root;
    for (let j = 0; j < SIDES; j++) {
      const t = (j / SIDES) * Math.PI * 2;
      const up = Math.sin(t) * h;
      const o = (k * SIDES + j) * 3;
      out[o] = Math.cos(t) * w;
      out[o + 1] = y + Math.cos(phi) * up;
      out[o + 2] = z + Math.sin(phi) * up;
    }
  }
  return out;
}

/** Triangles joining each ring to the next; the same for every amount. */
export function tongueIndex(): number[] {
  const index: number[] = [];
  for (let k = 0; k < RINGS - 1; k++) {
    for (let j = 0; j < SIDES; j++) {
      const a = k * SIDES + j, b = k * SIDES + ((j + 1) % SIDES), c = a + SIDES, d = b + SIDES;
      index.push(a, c, b, b, c, d);
    }
  }
  return index;
}

/** Colour of each point: pink, with a faint line down the middle of the top. */
export function tongueColours(): Float32Array {
  const out = new Float32Array(RINGS * SIDES * 3);
  const pink = [0.56, 0.06, 0.1], groove = [0.4, 0.035, 0.07];
  for (let k = 0; k < RINGS; k++) {
    for (let j = 0; j < SIDES; j++) {
      const t = (j / SIDES) * Math.PI * 2;
      const line = Math.exp(-(((t - Math.PI / 2) / 0.3) ** 2));
      for (let c = 0; c < 3; c++) out[(k * SIDES + j) * 3 + c] = pink[c]! + (groove[c]! - pink[c]!) * line;
    }
  }
  return out;
}

/** A tongue point clears the lip when it is this far above it. */
const CLEAR = 0.008;
/** The lip under a point is found among obstacle points this close sideways, and not further behind than this. */
const BESIDE = 0.06;
const BEHIND = 0.05;
/** How much less than the ring in front of it a ring may be raised. */
const EASE = 0.006;

/**
 * Lay the tongue over whatever is under it: lower teeth, then the lower lip, then hang in front of it. `obstacle` holds
 * x y z of the lower jaw's surface in the same space as the tongue (after the bends). A ring is moved straight up until
 * each of its points is above every obstacle point beside it that lies no further behind than itself, so the tongue
 * is never inside the lip or behind its front wall, whatever the jaw and the bends did to them. Only y changes.
 */
export function liftClear(tongue: Float32Array, obstacle: Float32Array): void {
  // From the tip back: a ring behind a raised one is raised almost as much, or the back of the tongue would look like
  // the rim of a cup. Raising a ring further never puts it into the lip.
  let before = 0;
  for (let k = RINGS - 1; k >= 0; k--) {
    let lift = Math.max(0, before - EASE);
    for (let j = 0; j < SIDES; j++) {
      const o = (k * SIDES + j) * 3;
      const x = tongue[o]!, y = tongue[o + 1]!, z = tongue[o + 2]!;
      for (let i = 0; i < obstacle.length; i += 3) {
        if (obstacle[i + 2]! < z - BEHIND || Math.abs(obstacle[i]! - x) > BESIDE) continue;
        lift = Math.max(lift, obstacle[i + 1]! + CLEAR - y);
      }
    }
    before = lift;
    if (lift <= 0) continue;
    for (let j = 0; j < SIDES; j++) tongue[(k * SIDES + j) * 3 + 1]! += lift;
  }
}
