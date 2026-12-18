/**
 * @file bends.ts
 * @description Small smooth bends that turn the human head into a character. Each changes a point in place. They are
 * applied to the already moved face on every frame, so any mix of movements stays exact.
 */
import { smoothstep } from '../signal';
import type { Vec3 } from './sculpt';

export type Bend = (q: Vec3) => void;

/** 1 at the centre, falling smoothly to 0 outside an ellipsoid of the given radii. */
export const bump = (q: Vec3, c: Vec3, r: Vec3) =>
  Math.exp(-(((q[0] - c[0]) / r[0]) ** 2 + ((q[1] - c[1]) / r[1]) ** 2 + ((q[2] - c[2]) / r[2]) ** 2));

export const push = (c: Vec3, r: Vec3, by: Vec3): Bend => (q) => {
  const w = bump(q, c, r);
  q[0] += by[0] * w; q[1] += by[1] * w; q[2] += by[2] * w;
};

/** The same push on both sides of the face. */
export const pushBoth = (c: Vec3, r: Vec3, by: Vec3): Bend => (q) => {
  const a = bump(q, c, r), b = bump(q, [-c[0], c[1], c[2]], r);
  q[0] += by[0] * (a - b); q[1] += by[1] * (a + b); q[2] += by[2] * (a + b);
};

/** Wider (or narrower) at one height. */
export const widen = (y: number, range: number, by: number): Bend => (q) => { q[0] *= 1 + by * Math.exp(-(((q[1] - y) / range) ** 2)); };

/** Above (or below) a height, distances to it are scaled. */
export const squashAbove = (y: number, k: number): Bend => (q) => { if (q[1] > y) q[1] = y + (q[1] - y) * k; };
export const squashBelow = (y: number, k: number): Bend => (q) => { if (q[1] < y) q[1] = y + (q[1] - y) * k; };

/** Press the human ears flat against the head; characters wear their own. */
export const flattenEars = (limit: number, keep: number): Bend => (q) => {
  const x = Math.abs(q[0]);
  if (x > limit && q[2] < 0.2) q[0] = Math.sign(q[0]) * (limit + (x - limit) * keep);
};

/** Enlarge both eyes. Inside `inner` it is a pure zoom (with `tall` extra height), so lids and eyeball keep fitting. */
export const bigEyes = (eyes: Vec3[], inner: number, outer: number, zoom: number, tall: number, move: Vec3): Bend => (q) => {
  for (const c of eyes) {
    const d: Vec3 = [q[0] - c[0], q[1] - c[1], q[2] - c[2]];
    const w = 1 - smoothstep(inner, outer, Math.hypot(...d));
    if (w <= 0) continue;
    const k = (zoom - 1) * w;
    q[0] += d[0] * k + move[0] * Math.sign(c[0]) * w;
    q[1] += d[1] * (k + zoom * tall * w) + move[1] * w;
    q[2] += d[2] * k + move[2] * w;
  }
};

export const all = (bends: Bend[]): Bend => (q) => { for (const b of bends) b(q); };
