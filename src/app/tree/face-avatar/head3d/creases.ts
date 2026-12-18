/**
 * @file creases.ts
 * @description Small skin folds that grow with a movement: between the brows, across the nose bridge, from the nose wing
 * to the mouth corner, and under the lower lid. Each fold is a line on the resting head; points near it are pressed in
 * along their resting direction (before the character's bends, so the light falls into it) and darkened. Pure arrays.
 */
/* eslint-disable @typescript-eslint/no-non-null-assertion -- plain array maths: every index is below the length of the array it reads, and a 0 in place of a missing number would hide a bug */
import type { Blend } from '../movements';
import { clamp } from '../signal';
import type { HeadId } from './three-loader';
import type { Vec3 } from './sculpt';

/** One fold. Several movements may drive it: the strongest counts, they are never added. */
export interface CreaseDef { drivers: string[]; line: Vec3[]; width: number; depth: number; shade: number }

/** The folds with, for each, the points near it: their numbers and how much each takes part (1 on the line, 0 at `width`). */
export interface Creases {
  defs: CreaseDef[];
  at: Uint32Array[];
  weight: Float32Array[];
  /** Every point that any fold touches, once. */
  touched: Uint32Array;
  /** Work space, one number per point. */
  push: Float32Array;
}

function segmentDistance(p: Vec3, a: Vec3, b: Vec3): number {
  const ab: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const len2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2] || 1;
  const t = clamp(((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1] + (p[2] - a[2]) * ab[2]) / len2, 0, 1);
  return Math.hypot(a[0] + ab[0] * t - p[0], a[1] + ab[1] * t - p[1], a[2] + ab[2] * t - p[2]);
}

/** Smooth: 1 on the line, 0 at `width`, flat at both ends so a fold has no edge. */
export const falloff = (distance: number, width: number): number => (distance >= width ? 0 : (1 - (distance / width) ** 2) ** 2);

export function buildCreases(defs: CreaseDef[], rest: Float32Array): Creases {
  const at: Uint32Array[] = [], weight: Float32Array[] = [];
  const touched = new Set<number>();
  const p: Vec3 = [0, 0, 0];
  for (const d of defs) {
    const ids: number[] = [], ws: number[] = [];
    for (let i = 0; i < rest.length / 3; i++) {
      p[0] = rest[i * 3]!; p[1] = rest[i * 3 + 1]!; p[2] = rest[i * 3 + 2]!;
      let near = Infinity;
      for (let k = 0; k + 1 < d.line.length; k++) near = Math.min(near, segmentDistance(p, d.line[k]!, d.line[k + 1]!));
      const w = falloff(near, d.width);
      if (w > 0) { ids.push(i); ws.push(w); touched.add(i); }
    }
    at.push(Uint32Array.from(ids)); weight.push(Float32Array.from(ws));
  }
  return { defs, at, weight, touched: Uint32Array.from([...touched].sort((a, b) => a - b)), push: new Float32Array(rest.length / 3) };
}

/** Each fold's amount, 0..1: the strongest of its movements, held to 1 so nothing is ever pressed in past its depth. */
export function creaseAmounts(c: Creases, drawn: Blend): Float32Array {
  const out = new Float32Array(c.defs.length);
  c.defs.forEach((d, k) => { for (const name of d.drivers) out[k] = Math.max(out[k]!, clamp(drawn[name] ?? 0, 0, 1)); });
  return out;
}

/**
 * Press the folds in. `moved` (points after the movements) is pushed inward along `normals`; `shade` receives, for each
 * point a fold touches, how much darker it should be (0..1). Where folds overlap the deeper one counts. Does nothing, and
 * says so, when every amount is 0, so a face at rest is exactly the face without folds.
 */
export function applyCreases(c: Creases, amounts: Float32Array, normals: Float32Array, moved: Float32Array, shade: Float32Array): boolean {
  if (!amounts.some((a) => a > 0)) return false;
  for (const i of c.touched) { c.push[i] = 0; shade[i] = 0; }
  c.defs.forEach((d, k) => {
    const a = amounts[k]!;
    if (a <= 0) return;
    const ids = c.at[k]!, ws = c.weight[k]!;
    for (let j = 0; j < ids.length; j++) {
      const i = ids[j]!, e = ws[j]! * a;
      c.push[i] = Math.max(c.push[i]!, e * d.depth);
      shade[i] = Math.max(shade[i]!, e * d.shade);
    }
  });
  for (const i of c.touched) {
    const by = c.push[i]!;
    if (by <= 0) continue;
    for (let a = 0; a < 3; a++) moved[i * 3 + a]! -= normals[i * 3 + a]! * by;
  }
  return true;
}

/** The same fold on the other side of the face: x is mirrored, the person's Left becomes Right. */
function mirrored(d: CreaseDef): CreaseDef {
  return { ...d, drivers: d.drivers.map((n) => n.replace(/Left$/, 'Right')), line: d.line.map(([x, y, z]) => [-x, y, z] as Vec3) };
}

/** `line` is on the screen-left of the head (x < 0), where the person's own Left shows, as in a mirror. */
function pair(stems: string[], line: Vec3[], width: number, depth: number, shade: number): CreaseDef[] {
  const left: CreaseDef = { drivers: stems.map((s) => `${s}Left`), line, width, depth, shade };
  return [left, mirrored(left)];
}

const L = (...v: [number, number, number][]): Vec3[] => v;

/** Measured on the loaded human head (eyes near (±0.33, 0.27, 0.23), nose tip (0, -0.03, 0.84), mouth corners (±0.23, -0.42)). */
const HUMAN: CreaseDef[] = [
  ...pair(['browDown'], L([-0.1, 0.46, 0.595], [-0.09, 0.52, 0.594], [-0.085, 0.58, 0.592], [-0.075, 0.65, 0.566]), 0.055, 0.022, 0.4),
  ...pair(['noseSneer'], L([-0.15, 0.2, 0.477], [-0.09, 0.19, 0.633], [-0.03, 0.2, 0.663]), 0.045, 0.016, 0.35),
  ...pair(['noseSneer'], L([-0.16, 0.11, 0.575], [-0.09, 0.1, 0.695], [-0.03, 0.11, 0.743]), 0.045, 0.016, 0.35),
  ...pair(['noseSneer'], L([-0.17, 0.02, 0.623], [-0.1, 0.01, 0.758], [-0.04, 0.02, 0.796]), 0.045, 0.016, 0.35),
  ...pair(['mouthSmile', 'cheekSquint', 'noseSneer'], L([-0.21, -0.12, 0.618], [-0.27, -0.25, 0.546], [-0.29, -0.4, 0.548]), 0.06, 0.02, 0.35),
  ...pair(['eyeSquint', 'cheekSquint'], L([-0.46, 0.15, 0.383], [-0.39, 0.1, 0.443], [-0.32, 0.085, 0.471], [-0.25, 0.1, 0.489], [-0.2, 0.15, 0.498]), 0.05, 0.014, 0.3),
];

/** Measured on the loaded raccoon head, which is about 0.4 of the human head's size. */
const RACCOON: CreaseDef[] = [
  ...pair(['browDown'], L([-0.04, 0.13, 0.22], [-0.033, 0.17, 0.222], [-0.027, 0.215, 0.215]), 0.022, 0.008, 0.4),
  ...pair(['noseSneer'], L([-0.05, 0.07, 0.214], [-0.03, 0.065, 0.22], [-0.008, 0.07, 0.225]), 0.018, 0.006, 0.35),
  ...pair(['noseSneer'], L([-0.05, 0.03, 0.215], [-0.03, 0.025, 0.223], [-0.008, 0.03, 0.229]), 0.018, 0.006, 0.35),
  ...pair(['mouthSmile', 'cheekSquint', 'noseSneer'], L([-0.055, -0.045, 0.267], [-0.085, -0.075, 0.265], [-0.095, -0.105, 0.258]), 0.025, 0.008, 0.35),
  ...pair(['eyeSquint', 'cheekSquint'], L([-0.2, -0.015, 0.178], [-0.165, -0.04, 0.201], [-0.13, -0.035, 0.207], [-0.105, -0.01, 0.199]), 0.022, 0.006, 0.3),
];

export const CREASES: Record<HeadId, CreaseDef[]> = { human: HUMAN, raccoon: RACCOON };

/** A character's own strength: its depth and darkness, as multiples of the head's table. */
export function scaled(defs: CreaseDef[], depth: number, shade: number): CreaseDef[] {
  return defs.map((d) => ({ ...d, depth: d.depth * depth, shade: clamp(d.shade * shade, 0, 0.9) }));
}
